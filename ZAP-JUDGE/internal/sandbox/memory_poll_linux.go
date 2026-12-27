package sandbox

import (
	"os"
	"strconv"
	"time"

	"golang.org/x/sys/unix"
)

const (
	pollInterval = 2 * time.Millisecond
	// How far past the limit a single process may ask for memory before the kernel
	// refuses. It must leave room for what runtimes request but never touch.
	pollBackstop = 128 << 20
	// Some memory belongs to no process, such as data waiting in sockets. It shows
	// only as less free memory on the machine, which the judge may use a little of
	// too. This check assumes one run at a time.
	machineMargin = 128 << 20
)

type memoryPoller struct {
	limit      int64
	peak       int64
	available  int64 // free memory of the machine when the run started
	stop, done chan struct{}
}

// pollMemory calls exceeded when the run uses more than limit. It runs in init,
// where /proc shows the processes of this run and nothing else.
func pollMemory(limit int64, exceeded func()) *memoryPoller {
	p := &memoryPoller{limit: limit, available: machineAvailable(), stop: make(chan struct{}), done: make(chan struct{})}
	go func() {
		defer close(p.done)
		tick := time.NewTicker(pollInterval)
		defer tick.Stop()
		for {
			if p.measure() {
				exceeded()
				return
			}
			select {
			case <-tick.C:
			case <-p.stop:
				return
			}
		}
	}()
	return p
}

// finish stops polling and returns the highest total seen.
func (p *memoryPoller) finish() int64 {
	close(p.stop)
	<-p.done
	return p.peak
}

func (p *memoryPoller) measure() (over bool) {
	pids := processIDs()
	var total int64
	for _, pid := range pids {
		status, _ := os.ReadFile("/proc/" + pid + "/status")
		total += (field(string(status), "RssAnon") + field(string(status), "RssShmem")) << 10
	}
	files := workAreaBytes()
	if total+files > p.limit && len(pids) > 1 {
		// Memory shared after a fork was counted once per process. Look again with
		// the slower figure that splits shared memory fairly.
		total = 0
		for _, pid := range pids {
			smaps, _ := os.ReadFile("/proc/" + pid + "/smaps_rollup")
			total += (field(string(smaps), "Pss_Anon") + field(string(smaps), "Pss_Shmem")) << 10
		}
	}
	p.peak = max(p.peak, total+files)
	if total+files > p.limit {
		return true
	}
	return p.available-machineAvailable() > p.limit+machineMargin
}

func machineAvailable() int64 {
	meminfo, _ := os.ReadFile("/proc/meminfo")
	return field(string(meminfo), "MemAvailable") << 10
}

func processIDs() []string {
	dir, err := os.Open("/proc")
	if err != nil {
		return nil
	}
	defer dir.Close()
	names, _ := dir.Readdirnames(-1)
	pids := names[:0]
	for _, n := range names {
		if _, err := strconv.Atoi(n); err == nil && n != "1" { // 1 is init
			pids = append(pids, n)
		}
	}
	return pids
}

func workAreaBytes() int64 {
	var st unix.Statfs_t
	if unix.Statfs("/box", &st) != nil {
		return 0
	}
	return int64(st.Blocks-st.Bfree) * int64(st.Bsize)
}
