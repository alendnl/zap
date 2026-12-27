package sandbox

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
)

// Host users that stand in for "root" and the student inside a run. Neither has
// any rights on the host, so root inside the sandbox is nobody outside it.
const (
	hostInitID    = 60000
	hostStudentID = 60001
	studentID     = 1000 // the student's user id as seen inside
)

// How long the judge waits beyond the time limit before it stops trusting init.
const initGrace = 5 * time.Second

// Sandbox is safe for concurrent use.
type Sandbox struct {
	root   string // read-only file tree that every run starts from
	tmp    string
	memory *memoryLimiter

	memoryMethod string

	cpus    []int // processors this process may use
	nextCPU atomic.Int64
}

// New prepares the sandbox under dir and picks the first way of limiting memory that
// works in a real run on this machine. It fails if isolation itself does not work.
func New(dir string) (*Sandbox, error) { return newSandbox(dir, memoryMethods()) }

func newSandbox(dir string, methods []memoryMethod) (*Sandbox, error) {
	s := &Sandbox{root: dir + "/root", tmp: dir + "/tmp"}
	if err := os.MkdirAll(s.tmp, 0o755); err != nil {
		return nil, err
	}
	if err := buildRoot(s.root); err != nil {
		return nil, fmt.Errorf("sandbox: prepare file tree: %w", err)
	}
	var allowed unix.CPUSet
	if err := unix.SchedGetaffinity(0, &allowed); err != nil {
		return nil, fmt.Errorf("sandbox: list processors: %w", err)
	}
	for cpu := 0; len(s.cpus) < allowed.Count(); cpu++ {
		if allowed.IsSet(cpu) {
			s.cpus = append(s.cpus, cpu)
		}
	}
	var problems []string
	for _, method := range methods {
		memory, err := method.setup()
		if err == nil {
			s.memory = memory
			err = s.selfTest()
		}
		if err == nil {
			s.memoryMethod = method.name
			if len(problems) > 0 {
				s.memoryMethod += " (" + strings.Join(problems, "; ") + ")"
			}
			return s, nil
		}
		problems = append(problems, method.name+": "+err.Error())
	}
	return nil, fmt.Errorf("sandbox: nothing works here: %s", strings.Join(problems, "; "))
}

// selfTest proves with two real runs that a harmless program works and that one
// which eats memory is stopped.
func (s *Sandbox) selfTest() error {
	// The first run on a new machine reads everything from a cold disk.
	limits := Limits{Time: 10 * time.Second, Memory: 32 << 20}
	r, err := s.Run(context.Background(), Spec{Args: []string{"/usr/bin/true"}, Limits: limits})
	if err != nil {
		return err
	}
	if r.ExitCode != 0 || r.Exceeded != None {
		return fmt.Errorf("self-test failed: %+v", r)
	}
	// tail keeps the last line in memory, and /dev/zero is one endless line.
	r, err = s.Run(context.Background(), Spec{Args: []string{"/usr/bin/tail", "/dev/zero"}, Limits: limits})
	if err != nil {
		return err
	}
	if r.Exceeded != Memory {
		return fmt.Errorf("self-test: the memory limit did not hold: %+v", r)
	}
	return nil
}

// MemoryMethod says how memory is limited, and why the better methods were not used.
func (s *Sandbox) MemoryMethod() string { return s.memoryMethod }

// TempDir makes a directory that can be used as Spec.ProgramDir or Spec.OutputDir.
// The caller removes it.
func (s *Sandbox) TempDir() (string, error) {
	d, err := os.MkdirTemp(s.tmp, "")
	if err != nil {
		return "", err
	}
	return d, os.Chmod(d, 0o755)
}

// Run runs one program and returns when nothing of it is left. An error means the
// run did not take place or was cancelled; it says nothing about the program.
func (s *Sandbox) Run(ctx context.Context, spec Spec) (Result, error) {
	spec.Limits = spec.Limits.withDefaults()
	if err := spec.validate(); err != nil {
		return Result{}, err
	}
	if err := ctx.Err(); err != nil {
		return Result{}, err
	}
	if spec.OutputDir != "" {
		// init writes the files, and it is not root on the host.
		if err := os.Chown(spec.OutputDir, hostInitID, hostInitID); err != nil {
			return Result{}, err
		}
	}

	group, err := s.memory.newGroup(spec.Limits.Memory)
	if err != nil {
		return Result{}, fmt.Errorf("sandbox: memory group: %w", err)
	}
	defer group.remove()

	p, err := startInit(spec, group)
	if err != nil {
		return Result{}, err
	}
	defer p.close()

	err = json.NewEncoder(p.control).Encode(initConfig{
		Root:          s.root,
		Args:          spec.Args,
		Env:           spec.Env,
		ProgramDir:    spec.ProgramDir,
		OutputDir:     spec.OutputDir,
		Limits:        spec.Limits,
		CPU:           s.cpus[int(s.nextCPU.Add(1))%len(s.cpus)],
		PollMemory:    group == nil,
		GroupFile:     group.fileForInit(),
		SyscallFilter: !spec.withoutSyscallFilter,
		AnyCPU:        spec.onAnyCPU,
	})
	if err != nil {
		p.cmd.Process.Kill()
	}

	var stdout, stderr []byte
	var report initReport
	var reportErr error
	var readers sync.WaitGroup
	tooMuch := make(chan struct{}, 2)
	exceeded := func() { tooMuch <- struct{}{} }
	readers.Go(func() { stdout = capture(p.stdout, spec.Limits.Output, spec.Limits.Output, exceeded) })
	readers.Go(func() { stderr = capture(p.stderr, spec.Limits.Output, spec.Limits.Output, exceeded) })
	readers.Go(func() { reportErr = json.NewDecoder(p.report).Decode(&report) })

	// The pipes end when init is gone, and the kernel kills the whole run with it.
	finished := make(chan struct{})
	go func() { readers.Wait(); close(finished) }()

	outputExceeded, memoryExceeded := false, false
	stop := func() {
		p.control.Close() // init kills the program, then reports as usual
		p.killAfter(initGrace)
	}
	p.killAfter(spec.Limits.Time + 2*initGrace)
	memoryCheck := time.NewTicker(20 * time.Millisecond)
	defer memoryCheck.Stop()

	cancelled := ctx.Done()
wait:
	for {
		select {
		case <-finished:
			break wait
		case <-cancelled:
			cancelled = nil
			stop()
		case <-tooMuch:
			outputExceeded = true
			stop()
		case <-memoryCheck.C:
			// The kernel may have killed only one process; end the others too.
			if !memoryExceeded && group.exceeded() {
				memoryExceeded = true
				stop()
			}
		}
	}
	p.timer.Stop()
	p.cmd.Wait()

	if err := ctx.Err(); err != nil {
		return Result{}, err
	}
	memoryExceeded = memoryExceeded || group.exceeded() || report.Stopped == Memory
	switch {
	case report.StartError != "":
		return Result{}, fmt.Errorf("%w: %s", ErrStart, report.StartError)
	case report.Error != "" && !memoryExceeded:
		return Result{}, fmt.Errorf("sandbox: %s", report.Error)
	case p.killed.Load():
		return Result{}, errors.New("sandbox: init did not answer and was killed")
	case reportErr != nil:
		return Result{}, fmt.Errorf("sandbox: init ended without a report: %w: %s", reportErr, stderr)
	}

	r := Result{
		Stdout:     stdout,
		Stderr:     stderr,
		ExitCode:   report.ExitCode,
		Signal:     report.Signal,
		WallTime:   report.WallTime,
		CPUTime:    report.CPUTime,
		PeakMemory: report.PeakMemory,
	}
	if peak := group.peak(); peak > 0 {
		r.PeakMemory = peak // covers all processes, not only the largest
	}
	switch {
	case memoryExceeded:
		r.Exceeded = Memory
	case outputExceeded || len(tooMuch) > 0:
		r.Exceeded = Output
	case report.Stopped == Time:
		r.Exceeded = Time
	}
	return r, nil
}

// stdinFile holds the input in a sealed memory file. Unlike a pipe, it cannot
// block the judge when the program does not read it.
func stdinFile(data []byte) (*os.File, error) {
	fd, err := unix.MemfdCreate("stdin", unix.MFD_CLOEXEC|unix.MFD_ALLOW_SEALING)
	if err != nil {
		return nil, fmt.Errorf("stdin: %w", err)
	}
	f := os.NewFile(uintptr(fd), "stdin")
	if _, err = f.Write(data); err == nil {
		_, err = f.Seek(0, io.SeekStart)
	}
	if err == nil {
		_, err = unix.FcntlInt(f.Fd(), unix.F_ADD_SEALS, unix.F_SEAL_WRITE|unix.F_SEAL_GROW|unix.F_SEAL_SHRINK|unix.F_SEAL_SEAL)
	}
	if err != nil {
		f.Close()
		return nil, fmt.Errorf("stdin: %w", err)
	}
	return f, nil
}

func startInit(spec Spec, group *memoryGroup) (p *initProcess, err error) {
	p = &initProcess{}
	var childEnds []*os.File
	defer func() {
		for _, f := range childEnds {
			f.Close()
		}
		if err != nil {
			p.close()
		}
	}()

	stdin, err := stdinFile(spec.Stdin)
	if err != nil {
		return p, err
	}
	childEnds = append(childEnds, stdin)

	var pipeErr error
	fromChild := func(ours **os.File) *os.File {
		r, w, err := os.Pipe()
		if err != nil {
			pipeErr = err
			return nil
		}
		*ours = r
		childEnds = append(childEnds, w)
		return w
	}
	stdout, stderr, report := fromChild(&p.stdout), fromChild(&p.stderr), fromChild(&p.report)
	control, controlWrite, err := os.Pipe()
	if err = errors.Join(err, pipeErr); err != nil {
		return p, err
	}
	p.control = controlWrite
	childEnds = append(childEnds, control)

	cmd := exec.Command("/proc/self/exe")
	cmd.Args = []string{initName}
	cmd.Env = []string{"GOMAXPROCS=2"} // never the judge's environment
	cmd.Dir = "/"
	cmd.Stdin, cmd.Stdout, cmd.Stderr = stdin, stdout, stderr
	cmd.ExtraFiles = []*os.File{control, report} // fdControl, fdReport
	if group != nil && group.procs != nil {
		cmd.ExtraFiles = append(cmd.ExtraFiles, group.procs) // fdGroup
	}
	ids := func(student int) []syscall.SysProcIDMap {
		return []syscall.SysProcIDMap{
			{ContainerID: 0, HostID: hostInitID, Size: 1},
			{ContainerID: studentID, HostID: student, Size: 1},
		}
	}
	cmd.SysProcAttr = &syscall.SysProcAttr{
		Cloneflags: unix.CLONE_NEWUSER | unix.CLONE_NEWNS | unix.CLONE_NEWNET |
			unix.CLONE_NEWPID | unix.CLONE_NEWIPC | unix.CLONE_NEWUTS,
		UidMappings:                ids(hostStudentID),
		GidMappings:                ids(hostStudentID),
		GidMappingsEnableSetgroups: true,
		Credential:                 &syscall.Credential{Uid: 0, Gid: 0},
	}
	if err := cmd.Start(); err != nil {
		return p, fmt.Errorf("sandbox: start: %w", err)
	}
	p.cmd = cmd
	return p, nil
}
