// Package sandbox runs one untrusted command with no network, no view of the
// judge, and hard limits on time, memory, processes, output and disk.
//
// Three processes take part in every run:
//
//	judge    calls Run, collects output, and gives up on anything that hangs
//	init     first process of the private namespaces; builds the file view, keeps
//	         the clock, and kills everything at the end
//	program  the student's command, as a user with no privileges
//
// init and the step that starts the program are this same binary, started again.
// That is why every main function (and TestMain) must call RunChild first.
package sandbox

import (
	"errors"
	"fmt"
	"path/filepath"
	"syscall"
	"time"
)

// Paths a program sees. Everything except WorkDir and /tmp is read-only.
const (
	ProgramDir = "/program"  // Spec.ProgramDir
	WorkDir    = "/box/work" // current directory, empty at the start of each run
)

// Limits for one run. Zero fields take the value from DefaultLimits.
type Limits struct {
	Time      time.Duration // wall time, counted from the moment the program starts
	Memory    int64         // bytes, for all processes and files of the run together
	Processes int           // processes and threads
	Output    int64         // bytes, for stdout and for stderr separately
	FileSize  int64         // bytes, for any single file
	Disk      int64         // bytes, for all files together; these also count as memory
}

var DefaultLimits = Limits{
	Time:      time.Second,
	Memory:    256 << 20,
	Processes: 64,
	Output:    1 << 20,
	FileSize:  16 << 20,
	Disk:      16 << 20,
}

// Smaller limits would stop the sandbox's own start-up step, not the program.
const minMemory = 16 << 20

// Only this much stderr is kept; writing more is allowed up to Limits.Output.
const keepStderr = 64 << 10

// Spec describes one run.
type Spec struct {
	Args  []string // Args[0] must be an absolute path inside the sandbox
	Env   []string // added to a small fixed environment
	Stdin []byte

	// ProgramDir is a host directory shown read-only at /program. Optional.
	// Every parent directory must be open to all users (see Sandbox.TempDir).
	ProgramDir string

	// OutputDir is a host directory that receives the files left in WorkDir when
	// the program exits with code 0. Used for compiling. Optional.
	OutputDir string

	Limits Limits

	withoutSyscallFilter bool // for tests that prove the other layers work alone
}

// Exceeded names the limit that ended a run.
type Exceeded string

const (
	None   Exceeded = ""
	Time   Exceeded = "time"
	Memory Exceeded = "memory"
	Output Exceeded = "output"
)

// Result of a run that took place. A crash is a Result with Exceeded == None and
// a Signal or a non-zero ExitCode.
type Result struct {
	Stdout   []byte
	Stderr   []byte
	ExitCode int            // -1 when ended by a signal
	Signal   syscall.Signal // 0 when the program exited by itself
	Exceeded Exceeded
	WallTime time.Duration
	CPUTime  time.Duration // all processes of the run
	// PeakMemory covers the whole run. With a memory group it includes files the
	// kernel cached for the program, so it can read a little high.
	PeakMemory int64
}

// ErrStart means Args[0] could not be started, for example because it is missing.
var ErrStart = errors.New("cannot start program")

func (l Limits) withDefaults() Limits {
	d := DefaultLimits
	if l.Time == 0 {
		l.Time = d.Time
	}
	if l.Memory == 0 {
		l.Memory = d.Memory
	}
	if l.Processes == 0 {
		l.Processes = d.Processes
	}
	if l.Output == 0 {
		l.Output = d.Output
	}
	if l.FileSize == 0 {
		l.FileSize = d.FileSize
	}
	if l.Disk == 0 {
		l.Disk = d.Disk
	}
	return l
}

func (s Spec) validate() error {
	if len(s.Args) == 0 || !filepath.IsAbs(s.Args[0]) {
		return errors.New("sandbox: Args[0] must be an absolute path")
	}
	l := s.Limits
	if l.Time <= 0 || l.Processes <= 0 || l.Output <= 0 || l.FileSize <= 0 || l.Disk <= 0 {
		return fmt.Errorf("sandbox: limits must be positive: %+v", l)
	}
	if l.Memory < minMemory {
		return fmt.Errorf("sandbox: memory limit must be at least %d MB", minMemory>>20)
	}
	return nil
}
