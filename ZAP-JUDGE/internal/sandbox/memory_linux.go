package sandbox

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"golang.org/x/sys/unix"
)

// One memory limit covers the whole run. Linux control groups do this exactly.
// Where they are not available, init adds up the memory of all processes every
// few milliseconds instead (memory_poll_linux.go).

const cgroupRoot = "/sys/fs/cgroup"

// memoryMethodEnv forces one method by name, such as "polling", for tests.
const memoryMethodEnv = "ZAP_SANDBOX_MEMORY"

type memoryLimiter struct {
	parent string // directory that holds the groups; empty when polling
	files  groupFiles
	next   atomic.Int64
}

// groupFiles names the files of one control group version.
type groupFiles struct {
	limit, swapLimit, peak, events string
}

var (
	cgroupV2 = groupFiles{"memory.max", "memory.swap.max", "memory.peak", "memory.events"}
	cgroupV1 = groupFiles{"memory.limit_in_bytes", "memory.memsw.limit_in_bytes", "memory.max_usage_in_bytes", "memory.oom_control"}
)

type memoryMethod struct {
	name  string
	setup func() (*memoryLimiter, error)
}

// memoryMethods lists the ways to limit memory, best first.
func memoryMethods() []memoryMethod {
	all := []memoryMethod{
		{"cgroup v2", setupCgroupV2},
		{"cgroup v1", setupCgroupV1},
		{"polling", func() (*memoryLimiter, error) { return &memoryLimiter{}, nil }},
	}
	forced := os.Getenv(memoryMethodEnv)
	if forced == "" {
		return all
	}
	return slices.DeleteFunc(all, func(m memoryMethod) bool { return m.name != forced })
}

// setupCgroupV2 turns on the memory controller for groups made by the judge. The
// kernel allows that only in a group with no processes of its own, so the judge
// first moves into a group beside them.
func setupCgroupV2() (*memoryLimiter, error) {
	controllers, err := os.ReadFile(cgroupRoot + "/cgroup.controllers")
	if err != nil {
		return nil, err
	}
	if !strings.Contains(" "+strings.TrimSpace(string(controllers))+" ", " memory ") {
		return nil, errors.New("no memory controller")
	}
	own := cgroupRoot + "/zap-judge"
	if err := os.MkdirAll(own, 0o755); err != nil {
		return nil, err
	}
	pids, err := os.ReadFile(cgroupRoot + "/cgroup.procs")
	if err != nil {
		return nil, err
	}
	for _, pid := range strings.Fields(string(pids)) {
		err := os.WriteFile(own+"/cgroup.procs", []byte(pid), 0)
		if err != nil && !errors.Is(err, unix.ESRCH) { // it may have ended meanwhile
			return nil, err
		}
	}
	if err := os.WriteFile(cgroupRoot+"/cgroup.subtree_control", []byte("+memory"), 0); err != nil {
		return nil, err
	}
	return &memoryLimiter{parent: cgroupRoot, files: cgroupV2}, nil
}

func setupCgroupV1() (*memoryLimiter, error) {
	parent := cgroupRoot + "/memory"
	if _, err := os.Stat(parent + "/" + cgroupV1.limit); err != nil {
		return nil, err
	}
	return &memoryLimiter{parent: parent, files: cgroupV1}, nil
}

// memoryGroup is the control group of one run. A nil group means polling.
type memoryGroup struct {
	dir   string
	files groupFiles
	procs *os.File // version 2: the exec step joins the group through this
}

// fileForInit is the file init must open to let the exec step join a version 1
// group. That version compares the user who opened the file with the user of the
// process that joins, and Cloud Run's root is not the machine's real root, so it may
// not move other users' processes. Version 2 instead asks for rights over the parent
// group, which only the judge has.
func (g *memoryGroup) fileForInit() string {
	if g == nil || g.files != cgroupV1 {
		return ""
	}
	return g.dir + "/cgroup.procs"
}

func (m *memoryLimiter) newGroup(limit int64) (*memoryGroup, error) {
	if m.parent == "" {
		return nil, nil
	}
	g := &memoryGroup{
		dir:   filepath.Join(m.parent, fmt.Sprintf("zap-run-%d-%d", os.Getpid(), m.next.Add(1))),
		files: m.files,
	}
	if err := os.Mkdir(g.dir, 0o755); err != nil {
		return nil, err
	}
	err := os.WriteFile(g.dir+"/"+g.files.limit, []byte(strconv.FormatInt(limit, 10)), 0)
	if err == nil {
		// Without this, a machine with swap would let programs exceed the limit.
		// The files are missing when the kernel has no swap accounting.
		swap := "0"
		if g.files == cgroupV1 {
			swap = strconv.FormatInt(limit, 10) // here the file means memory plus swap
		}
		os.WriteFile(g.dir+"/"+g.files.swapLimit, []byte(swap), 0)
		// Version 2 only: kill the whole group, not just its largest process.
		os.WriteFile(g.dir+"/memory.oom.group", []byte("1"), 0)
		if g.files == cgroupV1 {
			// Only this file: the limit stays with the judge. The student is another
			// user and cannot see the group at all.
			err = os.Chown(g.dir+"/cgroup.procs", hostInitID, hostInitID)
		} else {
			g.procs, err = os.OpenFile(g.dir+"/cgroup.procs", os.O_WRONLY, 0)
		}
	}
	if err != nil {
		g.remove()
		return nil, err
	}
	return g, nil
}

func (g *memoryGroup) remove() {
	if g == nil {
		return
	}
	if g.procs != nil {
		g.procs.Close()
	}
	// The kernel can report "busy" for a moment after the last process ends.
	for range 50 {
		if err := os.Remove(g.dir); err == nil || errors.Is(err, os.ErrNotExist) {
			return
		}
		time.Sleep(2 * time.Millisecond)
	}
}

// exceeded reports whether the kernel killed a process for lack of memory.
func (g *memoryGroup) exceeded() bool {
	if g == nil {
		return false
	}
	data, err := os.ReadFile(g.dir + "/" + g.files.events)
	return err == nil && field(string(data), "oom_kill") > 0
}

func (g *memoryGroup) peak() int64 {
	if g == nil {
		return 0
	}
	return readNumber(g.dir + "/" + g.files.peak)
}

func readNumber(path string) int64 {
	data, _ := os.ReadFile(path)
	n, _ := strconv.ParseInt(strings.TrimSpace(string(data)), 10, 64)
	return n
}

// field finds "name value" or "name: value kB" in a kernel text file.
func field(text, name string) int64 {
	for line := range strings.Lines(text) {
		f := strings.Fields(line)
		if len(f) >= 2 && strings.TrimSuffix(f[0], ":") == name {
			n, _ := strconv.ParseInt(f[1], 10, 64)
			return n
		}
	}
	return 0
}
