package sandbox

import (
	"unsafe"

	"golang.org/x/sys/unix"
)

// The filter refuses system calls that student code never needs and that have a
// history of kernel bugs or reach around the other limits. It is a list of what is
// forbidden, not of what is allowed: five language runtimes on two processor types
// use too many calls to list safely. Refused calls return an error, so a runtime
// that merely tries one carries on.
var refusedCalls = append([]uint32{
	// new namespaces, mounts and roots
	unix.SYS_UNSHARE, unix.SYS_SETNS, unix.SYS_MOUNT, unix.SYS_UMOUNT2, unix.SYS_PIVOT_ROOT, unix.SYS_CHROOT,
	unix.SYS_FSOPEN, unix.SYS_FSCONFIG, unix.SYS_FSMOUNT, unix.SYS_FSPICK, unix.SYS_MOVE_MOUNT, unix.SYS_OPEN_TREE,
	unix.SYS_MOUNT_SETATTR, unix.SYS_NAME_TO_HANDLE_AT, unix.SYS_OPEN_BY_HANDLE_AT,
	// other processes
	unix.SYS_PTRACE, unix.SYS_PROCESS_VM_READV, unix.SYS_PROCESS_VM_WRITEV, unix.SYS_PIDFD_GETFD, unix.SYS_KCMP,
	// leaving the one processor a run is given
	unix.SYS_SCHED_SETAFFINITY,
	// parts of the kernel with many past bugs
	unix.SYS_BPF, unix.SYS_PERF_EVENT_OPEN, unix.SYS_USERFAULTFD, unix.SYS_IO_URING_SETUP, unix.SYS_IO_URING_ENTER,
	unix.SYS_IO_URING_REGISTER, unix.SYS_KEYCTL, unix.SYS_ADD_KEY, unix.SYS_REQUEST_KEY, unix.SYS_FANOTIFY_INIT,
	// memory that belongs to no process, which polling would miss
	unix.SYS_MEMFD_CREATE, unix.SYS_MEMFD_SECRET, unix.SYS_SHMGET, unix.SYS_MSGGET, unix.SYS_SEMGET, unix.SYS_MQ_OPEN,
	// running the machine
	unix.SYS_REBOOT, unix.SYS_KEXEC_LOAD, unix.SYS_KEXEC_FILE_LOAD, unix.SYS_INIT_MODULE, unix.SYS_FINIT_MODULE,
	unix.SYS_DELETE_MODULE, unix.SYS_SWAPON, unix.SYS_SWAPOFF, unix.SYS_ACCT, unix.SYS_QUOTACTL, unix.SYS_SYSLOG,
	unix.SYS_SETTIMEOFDAY, unix.SYS_CLOCK_SETTIME, unix.SYS_CLOCK_ADJTIME, unix.SYS_ADJTIMEX, unix.SYS_SETHOSTNAME,
	unix.SYS_SETDOMAINNAME, unix.SYS_VHANGUP, unix.SYS_NFSSERVCTL,
}, refusedCallsArch...)

const newNamespaceFlags = unix.CLONE_NEWUSER | unix.CLONE_NEWNS | unix.CLONE_NEWNET | unix.CLONE_NEWPID |
	unix.CLONE_NEWIPC | unix.CLONE_NEWUTS | unix.CLONE_NEWCGROUP

// Offsets in struct seccomp_data, which the kernel hands to the filter.
const (
	offsetCall = 0
	offsetArch = 4
	offsetArg0 = 16 // low half; both supported processors are little-endian
)

func buildSyscallFilter() []unix.SockFilter {
	load := func(offset uint32) unix.SockFilter {
		return unix.SockFilter{Code: unix.BPF_LD | unix.BPF_W | unix.BPF_ABS, K: offset}
	}
	// jump skips yes instructions when the test holds and no instructions otherwise.
	jump := func(test uint16, k uint32, yes, no uint8) unix.SockFilter {
		return unix.SockFilter{Code: unix.BPF_JMP | test | unix.BPF_K, K: k, Jt: yes, Jf: no}
	}
	answer := func(k uint32) unix.SockFilter {
		return unix.SockFilter{Code: unix.BPF_RET | unix.BPF_K, K: k}
	}
	refuse := func(e unix.Errno) unix.SockFilter { return answer(unix.SECCOMP_RET_ERRNO | uint32(e)) }
	allow := answer(unix.SECCOMP_RET_ALLOW)

	f := []unix.SockFilter{
		// Call numbers mean something else in 32-bit mode, so forbid it outright.
		load(offsetArch),
		jump(unix.BPF_JEQ, auditArch, 1, 0),
		answer(unix.SECCOMP_RET_KILL_PROCESS),
		load(offsetCall),
		jump(unix.BPF_JGE, 0x40000000, 0, 1), // the x32 variant of x86-64
		refuse(unix.ENOSYS),
		// Its flags are behind a pointer the filter cannot read. With ENOSYS the C
		// library falls back to clone.
		jump(unix.BPF_JEQ, unix.SYS_CLONE3, 0, 1),
		refuse(unix.ENOSYS),
	}
	for _, call := range refusedCalls {
		f = append(f, jump(unix.BPF_JEQ, call, 0, 1), refuse(unix.EPERM))
	}
	return append(f,
		jump(unix.BPF_JEQ, unix.SYS_CLONE, 0, 4),
		load(offsetArg0),
		jump(unix.BPF_JSET, newNamespaceFlags, 0, 1),
		refuse(unix.EPERM),
		allow,
		// Only sockets between the program's own processes. Some other kinds, such as
		// vsock, are not covered by the network namespace.
		jump(unix.BPF_JEQ, unix.SYS_SOCKET, 0, 3),
		load(offsetArg0),
		jump(unix.BPF_JEQ, unix.AF_UNIX, 1, 0),
		refuse(unix.EACCES),
		allow,
	)
}

// installSyscallFilter applies to the calling thread and to whatever it executes.
func installSyscallFilter() error {
	filter := buildSyscallFilter()
	program := unix.SockFprog{Len: uint16(len(filter)), Filter: &filter[0]}
	_, _, e := unix.RawSyscall(unix.SYS_SECCOMP, unix.SECCOMP_SET_MODE_FILTER, 0, uintptr(unsafe.Pointer(&program)))
	if e != 0 {
		return e
	}
	return nil
}
