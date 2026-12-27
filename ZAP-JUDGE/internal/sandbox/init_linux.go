package sandbox

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
)

const (
	initName = "zap-sandbox-init"
	execName = "zap-sandbox-exec"
)

// File numbers in init.
const (
	fdControl = 3 // config first; when it closes, stop the run
	fdReport  = 4
	fdGroup   = 5 // only with a version 2 memory group
)

// File numbers in the exec step. All close by themselves when the program starts.
const (
	fdExecConfig = 3
	fdExecError  = 4
	fdExecGroup  = 5
)

type initConfig struct {
	Root          string
	Args          []string
	Env           []string
	ProgramDir    string
	OutputDir     string
	Limits        Limits
	CPU           int
	PollMemory    bool
	GroupFile     string // version 1 memory group, see memoryGroup.fileForInit
	SyscallFilter bool
	AnyCPU        bool // for a test only
}

type initReport struct {
	Error      string // the sandbox failed
	StartError string // the program could not be started
	ExitCode   int
	Signal     syscall.Signal
	WallTime   time.Duration
	CPUTime    time.Duration
	PeakMemory int64
	Stopped    Exceeded // set when init stopped the run
}

// RunChild takes over the process when it was started as a sandbox step, and never
// returns in that case. Call it first in main.
func RunChild() {
	switch os.Args[0] {
	case initName:
		runInit()
	case execName:
		runExec()
	}
}

func runInit() {
	closeAllOnExec()
	control := os.NewFile(fdControl, "control")
	var report initReport
	var cfg initConfig
	err := json.NewDecoder(control).Decode(&cfg)
	group := fdGroup
	if err == nil && cfg.GroupFile != "" {
		group, err = unix.Open(cfg.GroupFile, unix.O_WRONLY|unix.O_CLOEXEC, 0) // not visible after enterRoot
	}
	if err == nil {
		err = enterRoot(cfg)
	}
	if err == nil {
		err = superviseProgram(cfg, control, group, &report)
	}
	if err != nil {
		report.Error = err.Error()
	}
	json.NewEncoder(os.NewFile(fdReport, "report")).Encode(report)
	os.Exit(0) // the kernel now kills anything left in this process namespace
}

// closeAllOnExec keeps every file except stdin, stdout and stderr from the next
// program. That includes files the judge itself inherited: Cloud Run starts the
// container with several of its own still open.
func closeAllOnExec() {
	if err := unix.CloseRange(3, math.MaxUint32, unix.CLOSE_RANGE_CLOEXEC); err != nil {
		panic(fmt.Sprintf("close_range: %v", err)) // never go on with files leaking
	}
}

func superviseProgram(cfg initConfig, control *os.File, group int, report *initReport) error {
	pid, execError, err := startExec(cfg, group)
	if err != nil {
		return err
	}

	// The first reason to stop wins.
	var once sync.Once
	stop := func(why Exceeded) {
		once.Do(func() { report.Stopped = why })
		unix.Kill(-1, unix.SIGKILL) // everything in the namespace except init
	}
	go func() {
		io.Copy(io.Discard, control)
		stop(None)
	}()

	// This pipe closes when the exec step turns into the program.
	message, _ := io.ReadAll(execError)
	start := time.Now()
	report.StartError = string(message)
	timer := time.AfterFunc(cfg.Limits.Time, func() { stop(Time) })
	var poll *memoryPoller
	if cfg.PollMemory {
		poll = pollMemory(cfg.Limits.Memory, func() { stop(Memory) })
	}

	var status unix.WaitStatus
	if err := reapUntil(pid, &status); err != nil {
		return err
	}
	report.WallTime = time.Since(start)
	timer.Stop()
	if poll != nil {
		report.PeakMemory = poll.finish()
	}
	once.Do(func() {}) // too late for a reason to stop; also orders the read of Stopped

	unix.Kill(-1, unix.SIGKILL)
	if err := reapUntil(-1, nil); err != nil {
		return err
	}
	var usage unix.Rusage
	if err := unix.Getrusage(unix.RUSAGE_CHILDREN, &usage); err != nil {
		return err
	}
	report.CPUTime = time.Duration(usage.Utime.Nano() + usage.Stime.Nano())
	report.PeakMemory = max(report.PeakMemory, usage.Maxrss<<10)

	report.ExitCode = -1
	if status.Signaled() {
		report.Signal = status.Signal()
	} else {
		report.ExitCode = status.ExitStatus()
	}
	if cfg.OutputDir != "" && report.ExitCode == 0 {
		return collectOutput(cfg.Limits.Disk)
	}
	return nil
}

// reapUntil collects dead children, including orphans that the kernel handed to
// init, until pid has ended. With pid -1 it continues until none are left.
func reapUntil(pid int, status *unix.WaitStatus) error {
	for {
		var ws unix.WaitStatus
		got, err := unix.Wait4(-1, &ws, 0, nil)
		switch {
		case err == unix.EINTR:
		case err == unix.ECHILD && pid == -1:
			return nil
		case err != nil:
			return fmt.Errorf("wait: %w", err)
		case got == pid:
			*status = ws
			return nil
		}
	}
}

// startExec starts the exec step. The returned pipe carries an error message if
// the program cannot be started, and just closes if it can.
func startExec(cfg initConfig, group int) (pid int, execError *os.File, err error) {
	configRead, configWrite, err := os.Pipe()
	if err != nil {
		return 0, nil, err
	}
	defer configRead.Close()
	defer configWrite.Close()
	execError, errorWrite, err := os.Pipe()
	if err != nil {
		return 0, nil, err
	}
	defer errorWrite.Close()

	files := []uintptr{0, 1, 2, configRead.Fd(), errorWrite.Fd()}
	if !cfg.PollMemory {
		files = append(files, uintptr(group))
	}
	pid, err = syscall.ForkExec("/proc/self/exe", []string{execName}, &syscall.ProcAttr{
		Env:   []string{"GOMAXPROCS=1"},
		Files: files,
		Sys:   &syscall.SysProcAttr{Setsid: true},
	})
	if err != nil {
		return 0, nil, fmt.Errorf("start exec step: %w", err)
	}
	return pid, execError, json.NewEncoder(configWrite).Encode(cfg)
}

// runExec gives up every privilege and becomes the program.
func runExec() {
	closeAllOnExec()
	err := becomeProgram()
	io.WriteString(os.NewFile(fdExecError, "error"), err.Error())
	os.Exit(1)
}

func becomeProgram() error {
	var cfg initConfig
	if err := json.NewDecoder(os.NewFile(fdExecConfig, "config")).Decode(&cfg); err != nil {
		return err
	}
	// Join the memory group last-minute, so init's own memory is not counted.
	if !cfg.PollMemory {
		if _, err := unix.Write(fdExecGroup, []byte("0")); err != nil {
			return fmt.Errorf("join memory group: %w", err)
		}
	}
	if err := setProcessLimits(cfg); err != nil {
		return err
	}

	// The settings below belong to a thread. Exec keeps those of the calling thread.
	runtime.LockOSThread()
	if err := dropPrivileges(); err != nil {
		return err
	}
	if err := os.Chdir(WorkDir); err != nil {
		return err
	}
	env := append([]string{
		"PATH=/usr/local/bin:/usr/bin:/bin",
		"HOME=" + WorkDir,
		"LANG=C.UTF-8",
	}, cfg.Env...)
	// Cloud Run shows several processors but pays for one. A program busy on all of
	// them uses up the allowance and freezes the judge with it, for seconds at worst.
	// One processor for the whole run also makes timing fair.
	if !cfg.AnyCPU {
		var cpu unix.CPUSet
		cpu.Set(cfg.CPU)
		if err := unix.SchedSetaffinity(0, &cpu); err != nil {
			return fmt.Errorf("choose processor: %w", err)
		}
	}
	// init must get the processor on time even when 64 busy processes want it too.
	if err := unix.Setpriority(unix.PRIO_PROCESS, 0, 19); err != nil {
		return fmt.Errorf("priority: %w", err)
	}
	// Late, because this step's own threads count until the program replaces them.
	if err := setLimit(unix.RLIMIT_NPROC, uint64(cfg.Limits.Processes), uint64(cfg.Limits.Processes)); err != nil {
		return fmt.Errorf("limit processes: %w", err)
	}
	if cfg.SyscallFilter {
		if err := installSyscallFilter(); err != nil {
			return fmt.Errorf("system call filter: %w", err)
		}
	}
	return fmt.Errorf("%s: %w", cfg.Args[0], syscall.Exec(cfg.Args[0], cfg.Args, env))
}

func setProcessLimits(cfg initConfig) error {
	type limit struct {
		name       string
		id         int
		soft, hard uint64
	}
	l := cfg.Limits
	limits := []limit{
		{"file size", unix.RLIMIT_FSIZE, uint64(l.FileSize), uint64(l.FileSize)},
		{"open files", unix.RLIMIT_NOFILE, 256, 256},
		{"core", unix.RLIMIT_CORE, 0, 0},
		{"locked memory", unix.RLIMIT_MEMLOCK, 0, 0},
		{"message queues", unix.RLIMIT_MSGQUEUE, 0, 0},
		{"stack", unix.RLIMIT_STACK, 8 << 20, 64 << 20}, // g++ raises its own to 64 MB
	}
	if cfg.PollMemory {
		// Counts writable memory a process asked for, not the large address ranges
		// Java and Node only reserve. The margin keeps the poller as the judge of
		// normal excess; this stops one process from racing far past it.
		data := uint64(l.Memory + pollBackstop)
		limits = append(limits, limit{"data", unix.RLIMIT_DATA, data, data})
	}
	for _, x := range limits {
		if err := setLimit(x.id, x.soft, x.hard); err != nil {
			return fmt.Errorf("limit %s: %w", x.name, err)
		}
	}
	return nil
}

func setLimit(id int, soft, hard uint64) error {
	var current unix.Rlimit
	if err := unix.Getrlimit(id, &current); err != nil {
		return err
	}
	hard = min(hard, current.Max) // raising a hard limit needs real root
	return unix.Setrlimit(id, &unix.Rlimit{Cur: min(soft, hard), Max: hard})
}

func dropPrivileges() error {
	for c := uintptr(0); ; c++ {
		if err := unix.Prctl(unix.PR_CAPBSET_DROP, c, 0, 0, 0); errors.Is(err, unix.EINVAL) {
			break // past the last capability this kernel knows
		} else if err != nil {
			return fmt.Errorf("drop capability %d: %w", c, err)
		}
	}
	if err := unix.Setgroups(nil); err != nil {
		return fmt.Errorf("setgroups: %w", err)
	}
	if err := unix.Setresgid(studentID, studentID, studentID); err != nil {
		return fmt.Errorf("setresgid: %w", err)
	}
	// Leaving user 0 also clears every remaining capability.
	if err := unix.Setresuid(studentID, studentID, studentID); err != nil {
		return fmt.Errorf("setresuid: %w", err)
	}
	if err := unix.Prctl(unix.PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0); err != nil {
		return fmt.Errorf("no_new_privs: %w", err)
	}
	return nil
}

// collectOutput copies regular files from the work directory to Spec.OutputDir.
// Every program process is dead by now, so nothing can change underneath it.
func collectOutput(budget int64) error {
	return filepath.WalkDir(WorkDir, func(path string, d os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(WorkDir, path)
		target := filepath.Join(outputMount, rel)
		if d.IsDir() {
			if rel == "." {
				return nil
			}
			return os.Mkdir(target, 0o755)
		}
		if !d.Type().IsRegular() {
			return nil // links, pipes and sockets are never needed
		}
		info, err := d.Info()
		if err != nil {
			return err
		}
		// A sparse file can claim far more than it used on disk.
		if budget -= info.Size(); budget < 0 {
			return errors.New("output files are too large")
		}
		return copyFile(path, target, info.Mode().Perm()&0o755|0o444)
	})
}

func copyFile(from, to string, mode os.FileMode) error {
	in, err := os.Open(from)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(to, os.O_CREATE|os.O_EXCL|os.O_WRONLY, mode)
	if err != nil {
		return err
	}
	_, err = io.Copy(out, in)
	return errors.Join(err, out.Close())
}
