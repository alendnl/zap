package sandbox

import (
	"testing"

	"golang.org/x/sys/unix"
)

func TestField(t *testing.T) {
	const status = "Name:\tx\nRssAnon:\t    1234 kB\nRssShmem:\t       5 kB\n"
	if got := field(status, "RssAnon"); got != 1234 {
		t.Errorf("RssAnon = %d", got)
	}
	if got := field("oom 3\noom_kill 2\n", "oom_kill"); got != 2 {
		t.Errorf("oom_kill = %d", got)
	}
	if got := field(status, "Missing"); got != 0 {
		t.Errorf("Missing = %d", got)
	}
}

// A jump that lands in the wrong place would silently allow a call, so run the
// filter here, one instruction at a time.
func TestSyscallFilter(t *testing.T) {
	filter := buildSyscallFilter()
	run := func(arch, call, arg0 uint32) uint32 {
		data := map[uint32]uint32{offsetCall: call, offsetArch: arch, offsetArg0: arg0}
		var a uint32
		for i := 0; ; i++ {
			switch in := filter[i]; in.Code {
			case unix.BPF_LD | unix.BPF_W | unix.BPF_ABS:
				a = data[in.K]
			case unix.BPF_RET | unix.BPF_K:
				return in.K
			default:
				var yes bool
				switch in.Code &^ unix.BPF_JMP {
				case unix.BPF_JEQ:
					yes = a == in.K
				case unix.BPF_JGE:
					yes = a >= in.K
				case unix.BPF_JSET:
					yes = a&in.K != 0
				default:
					t.Fatalf("unexpected instruction %+v", in)
				}
				if yes {
					i += int(in.Jt)
				} else {
					i += int(in.Jf)
				}
			}
		}
	}
	const allow = unix.SECCOMP_RET_ALLOW
	refuse := func(e unix.Errno) uint32 { return unix.SECCOMP_RET_ERRNO | uint32(e) }
	check := func(name string, got, want uint32) {
		t.Helper()
		if got != want {
			t.Errorf("%s: got %#x, want %#x", name, got, want)
		}
	}
	for _, call := range refusedCalls {
		check("refused call", run(auditArch, call, 0), refuse(unix.EPERM))
	}
	check("read", run(auditArch, unix.SYS_READ, 0), allow)
	check("execve", run(auditArch, unix.SYS_EXECVE, 0), allow)
	check("clone thread", run(auditArch, unix.SYS_CLONE, unix.CLONE_VM|unix.CLONE_THREAD), allow)
	check("clone user namespace", run(auditArch, unix.SYS_CLONE, unix.CLONE_NEWUSER), refuse(unix.EPERM))
	check("clone3", run(auditArch, unix.SYS_CLONE3, 0), refuse(unix.ENOSYS))
	check("unix socket", run(auditArch, unix.SYS_SOCKET, unix.AF_UNIX), allow)
	check("inet socket", run(auditArch, unix.SYS_SOCKET, unix.AF_INET), refuse(unix.EACCES))
	check("vsock", run(auditArch, unix.SYS_SOCKET, unix.AF_VSOCK), refuse(unix.EACCES))
	check("other processor", run(1, unix.SYS_READ, 0), unix.SECCOMP_RET_KILL_PROCESS)
	check("x32", run(auditArch, 0x40000000, 0), refuse(unix.ENOSYS))
}
