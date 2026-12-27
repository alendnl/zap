package sandbox

import (
	"os"
	"os/exec"
	"sync/atomic"
	"time"
)

// initProcess is the judge's view of a running init.
type initProcess struct {
	cmd            *exec.Cmd
	control        *os.File // closing it tells init to stop the run
	report         *os.File
	stdout, stderr *os.File

	timer  *time.Timer
	killed atomic.Bool
}

// killAfter replaces the deadline after which init itself is killed. The kernel
// then kills everything else in the run.
func (p *initProcess) killAfter(d time.Duration) {
	if p.timer != nil {
		p.timer.Stop()
	}
	p.timer = time.AfterFunc(d, func() {
		p.killed.Store(true)
		p.cmd.Process.Kill()
	})
}

func (p *initProcess) close() {
	if p.timer != nil {
		p.timer.Stop()
	}
	for _, f := range []*os.File{p.control, p.report, p.stdout, p.stderr} {
		if f != nil {
			f.Close()
		}
	}
}
