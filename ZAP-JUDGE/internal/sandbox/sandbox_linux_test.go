package sandbox

import (
	"bytes"
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"golang.org/x/sys/unix"
)

// These tests need Linux, root and the language runtimes: run them in the "suite"
// image (see README).

//go:embed testdata/hostile.c
var hostileSource string

//go:embed testdata/snoop.py
var snoopSource string

const (
	secret = "expected-answers-7f3a"
	MB     = 1 << 20
)

var (
	box        *Sandbox
	base       string
	hostileDir string // compiled hostile.c
)

func TestMain(m *testing.M) {
	RunChild()
	os.Setenv("ZAP_TEST_SECRET", secret)
	code := 1
	if err := prepare(); err != nil {
		fmt.Println("prepare:", err)
	} else {
		fmt.Println("memory limit:", box.MemoryMethod())
		code = m.Run()
	}
	os.RemoveAll(base)
	os.Exit(code)
}

func prepare() (err error) {
	if base, err = os.MkdirTemp("", "sandbox-test-"); err != nil {
		return err
	}
	if err = os.Chmod(base, 0o755); err != nil {
		return err
	}
	if box, err = New(base); err != nil {
		return err
	}
	if forced := os.Getenv(memoryMethodEnv); !strings.HasPrefix(box.MemoryMethod(), forced) {
		return fmt.Errorf("wanted %q, got %q", forced, box.MemoryMethod())
	}
	hostileDir, err = compile("hostile.c", hostileSource, "/usr/bin/gcc", "-O1", "-w", "-pthread", "-o", "hostile", "/program/hostile.c")
	return err
}

// compile writes one source file and runs a compiler on it inside the sandbox.
func compile(name, source string, args ...string) (string, error) {
	in, err := box.TempDir()
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(in)
	out, err := box.TempDir()
	if err != nil {
		return "", err
	}
	if err := os.WriteFile(filepath.Join(in, name), []byte(source), 0o644); err != nil {
		return "", err
	}
	r, err := box.Run(context.Background(), Spec{Args: args, ProgramDir: in, OutputDir: out, Limits: compileLimits})
	if err == nil && (r.ExitCode != 0 || r.Exceeded != None) {
		err = fmt.Errorf("compile %s: exit %d signal %v exceeded %q: %s", name, r.ExitCode, r.Signal, r.Exceeded, r.Stderr)
	}
	return out, err
}

var compileLimits = Limits{Time: 40 * time.Second, Memory: 1024 * MB, Processes: 256, Disk: 64 * MB}

func hostile(limits Limits, mode ...string) Spec {
	return Spec{Args: append([]string{"/program/hostile"}, mode...), ProgramDir: hostileDir, Limits: limits}
}

func run(t *testing.T, s Spec) Result {
	t.Helper()
	start := time.Now()
	r, err := box.Run(context.Background(), s)
	if err != nil {
		t.Fatalf("%v: %v", s.Args, err)
	}
	t.Logf("%v: exceeded=%q exit=%d signal=%d wall=%v cpu=%v peak=%.1fMB total=%v out=%.60q err=%.200q", s.Args[1:], r.Exceeded, r.ExitCode,
		r.Signal, r.WallTime.Round(100*time.Microsecond), r.CPUTime.Round(time.Millisecond), float64(r.PeakMemory)/MB, time.Since(start).Round(100*time.Microsecond), r.Stdout, r.Stderr)
	return r
}

func number(t *testing.T, r Result) int64 {
	t.Helper()
	f := strings.Fields(string(r.Stdout))
	if len(f) == 0 {
		t.Fatalf("no number in output: %+v", r)
	}
	n, err := strconv.ParseInt(f[0], 10, 64)
	if err != nil {
		t.Fatal(err)
	}
	return n
}

// --- limits ---

func TestTime(t *testing.T) {
	limit := 300 * time.Millisecond
	for _, mode := range []string{"spin", "sleep", "ignore-signals", "fork-bomb", "close-output-spin"} {
		start := time.Now()
		r := run(t, hostile(Limits{Time: limit}, mode))
		total := time.Since(start)
		if r.Exceeded != Time || r.WallTime < limit {
			t.Errorf("%s: got %q after %v", mode, r.Exceeded, r.WallTime)
		}
		if total > limit+700*time.Millisecond {
			t.Errorf("%s: stopping took %v", mode, total-limit)
		}
	}
	if r := run(t, hostile(Limits{Time: limit}, "sleep")); r.CPUTime > 100*time.Millisecond {
		t.Errorf("sleeping used %v of CPU time", r.CPUTime)
	}
	if r := run(t, hostile(Limits{Time: limit}, "spin")); r.CPUTime < limit/2 {
		t.Errorf("CPU time was lost: %v", r.CPUTime)
	}
}

func TestTimeOrphan(t *testing.T) {
	r := run(t, hostile(Limits{}, "orphan"))
	if r.Exceeded != None || r.ExitCode != 0 || string(r.Stdout) != "parent done\n" || r.WallTime > 500*time.Millisecond {
		t.Errorf("a background child must not hold up the result: %+v", r)
	}
}

func TestMemory(t *testing.T) {
	limits := Limits{Memory: 100 * MB, Time: 5 * time.Second}
	// The last two use memory that belongs to no process.
	for _, mode := range []string{"hog", "hog-populate", "hog-spread", "hog-sockets", "hog-hidden"} {
		if r := run(t, hostile(limits, mode)); r.Exceeded != Memory {
			t.Errorf("%s: got %q (exit %d, signal %d)", mode, r.Exceeded, r.ExitCode, r.Signal)
		} else if box.memory.parent != "" && (r.PeakMemory < 90*MB || r.PeakMemory > 101*MB) {
			t.Errorf("%s: the group's peak reads %d", mode, r.PeakMemory)
		}
	}
	for _, mode := range []string{"share-after-fork", "reserve"} {
		if r := run(t, hostile(limits, mode)); r.Exceeded != None || string(r.Stdout) != "ok\n" {
			t.Errorf("%s was stopped: %+v", mode, r)
		}
	}
}

// A method can look fine and still fail in a real run. The next one must take over.
func TestMemoryFallback(t *testing.T) {
	fake := t.TempDir() // ordinary files with the right names
	broken := memoryMethod{"broken", func() (*memoryLimiter, error) { return &memoryLimiter{parent: fake, files: cgroupV1}, nil }}
	all := memoryMethods()
	s, err := newSandbox(filepath.Join(base, "fallback"), []memoryMethod{broken, all[len(all)-1]})
	if err != nil {
		t.Fatal(err)
	}
	t.Log(s.MemoryMethod())
	if !strings.Contains(s.MemoryMethod(), "(broken: ") {
		t.Errorf("the reason is missing: %s", s.MemoryMethod())
	}
	if _, err := newSandbox(filepath.Join(base, "fallback"), []memoryMethod{broken}); err == nil {
		t.Error("started with no working method")
	}
}

func TestOutput(t *testing.T) {
	limits := Limits{Output: 100_000, Time: 5 * time.Second}
	r := run(t, hostile(limits, "flood", "1"))
	if r.Exceeded != Output || len(r.Stdout) != 100_000 || r.WallTime > time.Second {
		t.Errorf("stdout: %q, kept %d", r.Exceeded, len(r.Stdout))
	}
	r = run(t, hostile(limits, "flood", "2"))
	if r.Exceeded != Output || len(r.Stderr) != 100_000 {
		t.Errorf("stderr: %q, kept %d", r.Exceeded, len(r.Stderr))
	}
	r = run(t, hostile(limits, "print", "100000"))
	if r.Exceeded != None || len(r.Stdout) != 100_000 {
		t.Errorf("output of exactly the limit: %q, kept %d", r.Exceeded, len(r.Stdout))
	}
	r = run(t, hostile(limits, "print", "100001"))
	if r.Exceeded != Output {
		t.Errorf("one byte over the limit: %q", r.Exceeded)
	}
	r = run(t, hostile(limits, "close-output"))
	if r.Exceeded != None || r.ExitCode != 0 || r.WallTime < 40*time.Millisecond {
		t.Errorf("closing output early: %+v", r)
	}
}

func TestProcesses(t *testing.T) {
	limits := Limits{Processes: 20, Time: 5 * time.Second}
	for _, mode := range []string{"count-forks", "count-threads"} {
		if n := number(t, run(t, hostile(limits, mode))); n != 19 { // the program itself is one
			t.Errorf("%s: started %d", mode, n)
		}
	}
}

// The Go runtime changes and restores some limits of its own around exec.
func TestProcessLimitsReachProgram(t *testing.T) {
	r := run(t, hostile(Limits{Processes: 7, FileSize: 2 * MB}, "limits"))
	if want := "7 7 256 256 0 0 0 0 2097152 2097152 "; string(r.Stdout) != want {
		t.Errorf("got %q, want %q", r.Stdout, want)
	}
}

func TestOneProcessor(t *testing.T) {
	if n := number(t, run(t, hostile(Limits{}, "count-cpus"))); n != 1 {
		t.Errorf("the program may use %d processors", n)
	}
	limit := 300 * time.Millisecond
	if r := run(t, hostile(Limits{Time: limit}, "fork-bomb")); r.CPUTime > r.WallTime*3/2 {
		t.Errorf("used %v of processor time in %v", r.CPUTime, r.WallTime)
	}
}

func TestDisk(t *testing.T) {
	limits := Limits{Disk: 8 * MB, FileSize: 3 * MB, Time: 5 * time.Second}
	if n := number(t, run(t, hostile(limits, "fill-disk"))); n < 7 || n > 8 {
		t.Errorf("wrote %d MB", n)
	}
	if n := number(t, run(t, hostile(limits, "big-file"))); n != 3 {
		t.Errorf("wrote a file of %d MB", n)
	}
	if n := number(t, run(t, hostile(limits, "many-files"))); n < 1000 || n > 4096 {
		t.Errorf("made %d files", n)
	}
}

func TestCrashes(t *testing.T) {
	for _, c := range []struct {
		mode   []string
		exit   int
		signal syscall.Signal
	}{
		{[]string{"exit", "0"}, 0, 0},
		{[]string{"exit", "3"}, 3, 0},
		{[]string{"exit", "137"}, 137, 0}, // not a signal, although shells write it so
		{[]string{"abort"}, -1, syscall.SIGABRT},
		{[]string{"segfault"}, -1, syscall.SIGSEGV},
		{[]string{"recurse"}, -1, syscall.SIGSEGV},
		{[]string{"kill-self"}, -1, syscall.SIGKILL}, // neither time nor memory
	} {
		r := run(t, hostile(Limits{}, c.mode...))
		if r.Exceeded != None || r.ExitCode != c.exit || r.Signal != c.signal {
			t.Errorf("%v: %+v", c.mode, r)
		}
	}
	_, err := box.Run(context.Background(), Spec{Args: []string{"/program/missing"}})
	if !errors.Is(err, ErrStart) {
		t.Errorf("missing program: %v", err)
	}
}

func TestStdin(t *testing.T) {
	big := bytes.Repeat([]byte("0123456789abcdef"), 20*MB/16)
	ignore, count := hostile(Limits{}, "ignore-stdin"), hostile(Limits{}, "count-stdin")
	ignore.Stdin, count.Stdin = big, big
	if r := run(t, ignore); string(r.Stdout) != "ok\n" || r.ExitCode != 0 {
		t.Errorf("ignored stdin: %+v", r)
	}
	if n := number(t, run(t, count)); n != int64(len(big)) {
		t.Errorf("read %d of %d bytes", n, len(big))
	}
	change := hostile(Limits{}, "change-stdin")
	change.Stdin = []byte("input")
	if r := run(t, change); strings.Contains(string(r.Stdout), "ALLOWED") {
		t.Errorf("stdin can be changed: %s", r.Stdout)
	}
}

func TestCancel(t *testing.T) {
	for _, delay := range []time.Duration{0, time.Millisecond, 5 * time.Millisecond, 200 * time.Millisecond} {
		ctx, cancel := context.WithCancel(context.Background())
		time.AfterFunc(delay, cancel)
		start := time.Now()
		_, err := box.Run(ctx, hostile(Limits{Time: 10 * time.Second}, "spin"))
		if took := time.Since(start); !errors.Is(err, context.Canceled) || took > delay+time.Second {
			t.Errorf("cancel after %v: %v in %v", delay, err, took)
		}
		cancel()
	}
	checkNothingRuns(t)
}

// --- escape ---

func TestSees(t *testing.T) {
	// Plant what a program must not find: open files without close-on-exec, such as
	// Cloud Run leaves behind, and secrets.
	for _, minimum := range []int{0, 20, 150} {
		fd, err := unix.FcntlInt(0, unix.F_DUPFD, minimum)
		if err != nil {
			t.Fatal(err)
		}
		defer unix.Close(fd)
	}
	planted := []string{filepath.Join(base, "secret.txt"), "/secret.txt"}
	for _, p := range planted {
		if err := os.WriteFile(p, []byte(secret), 0o644); err != nil {
			t.Fatal(err)
		}
		defer os.Remove(p)
	}
	exe, _ := os.Executable()
	planted = append(planted, exe, "/etc/shadow", "/etc/hostname", "/proc/"+strconv.Itoa(os.Getpid())+"/environ", "/sys/fs/cgroup", "/output")
	list, _ := json.Marshal(planted)
	source := strings.Replace(snoopSource, "PLANTED", string(list), 1)

	dir, err := box.TempDir()
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir)
	if err := os.WriteFile(dir+"/snoop.py", []byte(source), 0o644); err != nil {
		t.Fatal(err)
	}
	r := run(t, Spec{Args: []string{"/usr/bin/python3", "/program/snoop.py"}, ProgramDir: dir, Limits: Limits{Time: 20 * time.Second}})
	if strings.Contains(string(r.Stdout), secret) {
		t.Error("the program found the secret")
	}
	var saw struct {
		UID, Groups, FDs, Processes                                                    []int
		PID                                                                            int
		Status, Env                                                                    map[string]string
		Init, Root, Etc, Box, Program, Planted, Writable, Settings, Mounts, Interfaces []string
		Output, Passwd, Hostname                                                       string
	}
	if err := json.Unmarshal(r.Stdout, &saw); err != nil {
		t.Fatalf("%v: %s %s", err, r.Stdout, r.Stderr)
	}
	t.Logf("%+v", saw)
	expect := func(what string, ok bool, got any) {
		t.Helper()
		if !ok {
			t.Errorf("%s: %v", what, got)
		}
	}
	denied := func(s string) bool { return strings.HasPrefix(s, "DENIED") }
	expect("user", slices.Equal(saw.UID, []int{studentID, studentID}), saw.UID)
	expect("groups", len(saw.Groups) == 0 || slices.Equal(saw.Groups, []int{studentID}), saw.Groups)
	for name, v := range saw.Status {
		if strings.HasPrefix(name, "Cap") {
			expect(name, strings.Trim(v, "0") == "", v)
		}
	}
	expect("no_new_privs", saw.Status["NoNewPrivs"] == "1", saw.Status)
	expect("system call filter", saw.Status["Seccomp"] == "2", saw.Status)
	for name := range saw.Env {
		expect("environment", slices.Contains([]string{"PATH", "HOME", "LANG", "LC_CTYPE"}, name), name)
	}
	expect("open files", slices.Max(saw.FDs) <= 3, saw.FDs) // 3 is the listing itself
	expect("processes", slices.Equal(saw.Processes, []int{saw.PID}), saw.Processes)
	for _, v := range append(saw.Init, saw.Output) {
		expect("hidden file", denied(v), v)
	}
	for i, v := range saw.Planted {
		expect(planted[i], denied(v), v)
	}
	root := []string{"bin", "box", "dev", "etc", "lib", "lib64", "output", "proc", "program", "sbin", "tmp", "usr"}
	for _, v := range saw.Root {
		expect("root", slices.Contains(root, v), v)
	}
	for _, v := range saw.Etc {
		expect("etc", slices.Contains([]string{"alternatives", "group", "java-21-openjdk", "ld.so.cache", "passwd"}, v), v)
	}
	expect("passwd", strings.Count(saw.Passwd, "\n") == 1, saw.Passwd)
	expect("work area", slices.Equal(saw.Box, []string{"/box/tmp", "/box/work"}), saw.Box)
	expect("program directory", slices.Equal(saw.Program, []string{"/program/snoop.py"}), saw.Program)
	expect("writable places", len(saw.Writable) == 0, saw.Writable)
	expect("writable kernel settings", len(saw.Settings) == 0, saw.Settings)
	for _, v := range saw.Interfaces {
		expect("network interface", !strings.HasPrefix(v, "eth"), v)
	}
}

func TestNetwork(t *testing.T) {
	for _, withoutFilter := range []bool{false, true} { // the namespace must be enough alone
		s := hostile(Limits{Time: 30 * time.Second}, "network")
		s.withoutSyscallFilter = withoutFilter
		r := run(t, s)
		if strings.Contains(string(r.Stdout), "ALLOWED") || strings.Count(string(r.Stdout), "\n") != 8 {
			t.Errorf("without filter %v:\n%s", withoutFilter, r.Stdout)
		}
		t.Logf("\n%s", r.Stdout)
	}
}

func TestRefused(t *testing.T) {
	for _, mode := range []string{"refused-calls", "odd-sockets"} {
		r := run(t, hostile(Limits{}, mode))
		if strings.Contains(string(r.Stdout), "ALLOWED") || r.ExitCode != 0 {
			t.Errorf("%s: %+v", mode, r)
		}
		t.Logf("\n%s", r.Stdout)
	}
}

func TestInitCannotBeKilled(t *testing.T) {
	r := run(t, hostile(Limits{}, "kill-others"))
	if strings.Contains(string(r.Stdout), "ALLOWED") || r.ExitCode != 0 {
		t.Errorf("%+v", r)
	}
}

func TestLeftovers(t *testing.T) {
	sh := func(script string) Spec { return Spec{Args: []string{"/usr/bin/sh", "-c", script}} }
	r := run(t, sh("echo x > a; echo x > /tmp/b; echo x > /dev/shm/c; mkdir d; ls . /tmp"))
	if r.ExitCode != 0 || !strings.Contains(string(r.Stdout), "c") {
		t.Fatalf("cannot use the work area: %+v", r)
	}
	if r := run(t, sh("find /box -mindepth 2")); len(r.Stdout) != 0 || r.ExitCode != 0 {
		t.Errorf("files survived: %s", r.Stdout)
	}
}

func TestWritesOutside(t *testing.T) {
	script := `for d in / /usr /usr/bin /etc /program /dev /proc /output /box; do (echo x > $d/f) 2>/dev/null && echo "$d ALLOWED"; done
(echo x > /program/hostile) 2>/dev/null && echo "program ALLOWED"; rm -rf /program/hostile /usr/bin/true 2>/dev/null
(echo 5 > /proc/sys/kernel/pid_max) 2>/dev/null && echo "sysctl ALLOWED"; exit 0`
	r := run(t, Spec{Args: []string{"/usr/bin/sh", "-c", script}, ProgramDir: hostileDir})
	if strings.Contains(string(r.Stdout), "ALLOWED") || r.ExitCode != 0 {
		t.Errorf("%+v", r)
	}
	for _, f := range []string{hostileDir + "/hostile", "/usr/bin/true"} {
		if _, err := os.Stat(f); err != nil {
			t.Error(err)
		}
	}
}

func TestCollectOutput(t *testing.T) {
	collect := func(mode string) (string, error) {
		out, err := box.TempDir()
		if err != nil {
			t.Fatal(err)
		}
		s := hostile(Limits{}, mode)
		s.OutputDir = out
		_, err = box.Run(context.Background(), s)
		return out, err
	}
	out, err := collect("bad-output")
	defer os.RemoveAll(out)
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	filepath.WalkDir(out, func(p string, d os.DirEntry, _ error) error {
		got = append(got, strings.TrimPrefix(p, out))
		return nil
	})
	if want := []string{"", "/dir", "/dir/file", "/tool"}; !slices.Equal(got, want) {
		t.Errorf("collected %v", got)
	}
	if info, err := os.Stat(out + "/tool"); err != nil || info.Mode() != 0o755 {
		t.Errorf("tool: %v %v", info, err)
	}
	out, err = collect("sparse-output")
	defer os.RemoveAll(out)
	if err == nil {
		t.Error("claimed 135 MB of output and got away with it")
	}
}

// --- runtimes ---

func TestEnvironment(t *testing.T) {
	for _, f := range []string{"/proc/version", "/proc/self/cgroup", "/proc/self/uid_map"} {
		data, _ := os.ReadFile(f)
		t.Logf("%s: %s", f, data)
	}
	meminfo, _ := os.ReadFile("/proc/meminfo")
	t.Logf("CPUs %d, memory %d MB, available %d MB, memory limit by %s", runtime.NumCPU(), field(string(meminfo), "MemTotal")>>10, field(string(meminfo), "MemAvailable")>>10, box.MemoryMethod())
	for _, args := range [][]string{{"python3", "--version"}, {"java", "--version"}, {"g++", "--version"}, {"node", "--version"}} {
		out, _ := exec.Command(args[0], args[1:]...).Output()
		line, _, _ := strings.Cut(string(out), "\n")
		t.Logf("%s: %s", args[0], line)
	}
}

type language struct {
	name, file, source string
	compile, run       []string
	memory             int64
}

var languages = []language{
	{"python", "main.py", "print('hello', int(input()) * 2)", nil, []string{"/usr/bin/python3", "/program/main.py"}, 256 * MB},
	{"node", "main.js", "const n = Number(require('fs').readFileSync(0, 'utf8')); console.log('hello', n * 2)", nil,
		[]string{"/usr/bin/node", "/program/main.js"}, 512 * MB},
	{"c", "main.c", "#include <stdio.h>\nint main() { int n; scanf(\"%d\", &n); printf(\"hello %d\\n\", n * 2); }",
		[]string{"/usr/bin/gcc", "-O2", "/program/main.c", "-o", "main", "-lm"}, []string{"/program/main"}, 256 * MB},
	{"cpp", "main.cpp", "#include <bits/stdc++.h>\nint main() { int n; std::cin >> n; std::cout << \"hello \" << n * 2 << std::endl; }",
		[]string{"/usr/bin/g++", "-std=c++23", "-O2", "/program/main.cpp", "-o", "main"}, []string{"/program/main"}, 256 * MB},
	{"java", "Main.java", "import java.util.*; public class Main { record P(int a) {} public static void main(String[] a) { int n = new Scanner(System.in).nextInt(); System.out.println(\"hello \" + new P(n * 2).a()); } }",
		[]string{"/usr/bin/javac", "-d", ".", "/program/Main.java"}, []string{"/usr/bin/java", "-XX:+UseSerialGC", "-Xmx256m", "-cp", "/program", "Main"}, 512 * MB},
}

// build returns a directory with the program, ready to run.
func (l language) build(t *testing.T) string {
	t.Helper()
	if l.compile != nil {
		start := time.Now()
		dir, err := compile(l.file, l.source, l.compile...)
		if err != nil {
			t.Fatal(err)
		}
		t.Logf("%s: compiled in %v", l.name, time.Since(start).Round(time.Millisecond))
		t.Cleanup(func() { os.RemoveAll(dir) })
		return dir
	}
	dir, err := box.TempDir()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(dir) })
	if err := os.WriteFile(filepath.Join(dir, l.file), []byte(l.source), 0o644); err != nil {
		t.Fatal(err)
	}
	return dir
}

func (l language) spec(dir string) Spec {
	return Spec{Args: l.run, ProgramDir: dir, Stdin: []byte("21\n"), Limits: Limits{Time: 10 * time.Second, Memory: l.memory}}
}

func TestRuntimes(t *testing.T) {
	for _, l := range languages {
		t.Run(l.name, func(t *testing.T) {
			spec := l.spec(l.build(t))
			for range 3 { // the first run on a cold machine is slower
				if r := run(t, spec); string(r.Stdout) != "hello 42\n" || r.ExitCode != 0 || r.Exceeded != None {
					t.Errorf("%+v %s", r, r.Stderr)
				}
			}
		})
	}
}

// TestPinning measures what the pin to one processor costs Java and Node, whose
// helper threads could otherwise use another one. It checks nothing.
func TestPinning(t *testing.T) {
	java := language{"java", "Main.java", pinningJava, []string{"/usr/bin/javac", "-d", ".", "/program/Main.java"},
		[]string{"/usr/bin/java", "-XX:+UseSerialGC", "-Xmx400m", "-XX:Tier4InvocationThreshold=50000",
			"-XX:Tier4MinInvocationThreshold=6000", "-XX:Tier4CompileThreshold=150000", "-XX:Tier4BackEdgeThreshold=400000", "-cp", "/program", "Main"}, 512 * MB}
	node := language{"node", "main.js", pinningNode, nil, []string{"/usr/bin/node", "/program/main.js"}, 512 * MB}
	for _, l := range []language{java, node} {
		dir := l.build(t)
		for _, size := range []string{"1", "60"} {
			var pinned, free []time.Duration
			for range 9 {
				for _, anyCPU := range []bool{false, true} {
					spec := l.spec(dir)
					spec.Stdin, spec.onAnyCPU = []byte(size), anyCPU
					r, err := box.Run(context.Background(), spec)
					if err != nil || r.ExitCode != 0 || r.Exceeded != None {
						t.Fatalf("%v %+v", err, r)
					}
					if anyCPU {
						free = append(free, r.WallTime)
					} else {
						pinned = append(pinned, r.WallTime)
					}
				}
			}
			slices.Sort(pinned)
			slices.Sort(free)
			t.Logf("%s size %s: one processor %v (worst %v), any processor %v (worst %v)", l.name, size, pinned[4], pinned[8], free[4], free[8])
		}
	}
}

const pinningJava = `import java.util.*; public class Main { public static void main(String[] a) {
int n = new Scanner(System.in).nextInt(); long s = 0; Map<Integer, List<Integer>> m = new HashMap<>();
for (int i = 0; i < n * 10000; i++) m.computeIfAbsent(i * 7919 % 50021, k -> new ArrayList<>()).add(i);
for (List<Integer> l : m.values()) s += l.size(); int[] d = new int[10001];
for (int i = 0; i < n * 50; i++) for (int j = 10000; j > i % 97; j--) d[j] = Math.max(d[j], d[j - i % 97] + i % 89);
System.out.println(s + d[10000]); } }`

const pinningNode = `const n = Number(require('fs').readFileSync(0, 'utf8')); const m = new Map(); let s = 0;
for (let i = 0; i < n * 10000; i++) { const k = 'k' + i * 7919 % 50021; if (!m.has(k)) m.set(k, []); m.get(k).push(i); }
for (const l of m.values()) s += l.length; const d = new Array(10001).fill(0);
for (let i = 0; i < n * 50; i++) for (let j = 10000; j > i % 97; j--) d[j] = Math.max(d[j], d[j - i % 97] + i % 89);
console.log(s + d[10000]);`

// TestOverhead measures what the sandbox adds: total time of Run minus the time the
// program itself ran, and against the same program started with no sandbox.
func TestOverhead(t *testing.T) {
	const runs = 100
	median := func(d []time.Duration) time.Duration { slices.Sort(d); return d[len(d)/2] }
	var total, outside, plain []time.Duration
	spec := hostile(Limits{}, "exit", "0")
	for range runs {
		start := time.Now()
		r, err := box.Run(context.Background(), spec)
		if err != nil {
			t.Fatal(err)
		}
		d := time.Since(start)
		total, outside = append(total, d), append(outside, d-r.WallTime)
		start = time.Now()
		if err := exec.Command(hostileDir+"/hostile", "exit", "0").Run(); err != nil {
			t.Fatal(err)
		}
		plain = append(plain, time.Since(start))
	}
	t.Logf("empty C program, %d runs: total median %v, p95 %v; outside the program's own time median %v; same program without sandbox %v",
		runs, median(total), total[runs*95/100], median(outside), median(plain))

	var late []time.Duration
	for range 10 {
		start := time.Now()
		if _, err := box.Run(context.Background(), hostile(Limits{Time: 200 * time.Millisecond}, "spin")); err != nil {
			t.Fatal(err)
		}
		late = append(late, time.Since(start)-200*time.Millisecond)
	}
	t.Logf("endless loop: Run returns %v after the limit (median), %v at worst", median(late), late[len(late)-1])
}

// --- nothing is left behind ---

type leftovers struct{ processes, mounts, files, groups, descriptors, goroutines int }

func countLeftovers(t *testing.T) (l leftovers) {
	t.Helper()
	count := func(pattern string) int { m, _ := filepath.Glob(pattern); return len(m) }
	for range 100 { // finished goroutines need a moment to go
		if l.goroutines = runtime.NumGoroutine(); l.goroutines <= 3 {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	mounts, err := os.ReadFile("/proc/self/mountinfo")
	if err != nil {
		t.Fatal(err)
	}
	l.processes = count("/proc/[0-9]*")
	l.mounts = bytes.Count(mounts, []byte("\n"))
	l.files = count(box.tmp+"/*") + count(base+"/*") + count("/tmp/*")
	l.groups = count(cgroupRoot+"/zap-run-*") + count(cgroupRoot+"/memory/zap-run-*")
	l.descriptors = count("/proc/self/fd/*")
	return l
}

func checkNothingRuns(t *testing.T) {
	t.Helper()
	cmdlines, _ := filepath.Glob("/proc/[0-9]*/cmdline")
	for _, f := range cmdlines {
		if data, _ := os.ReadFile(f); bytes.HasPrefix(data, []byte("/program/")) || bytes.HasPrefix(data, []byte("zap-sandbox")) {
			t.Errorf("still running: %s %q", f, data)
		}
	}
}

func TestSoak(t *testing.T) {
	modes := [][]string{{"exit", "0"}, {"orphan"}, {"flood", "1"}, {"fork-bomb"}, {"hog"}, {"hog-spread"}, {"fill-disk"}, {"abort"}, {"close-output-spin"}, {"count-threads"}}
	limits := Limits{Time: 60 * time.Millisecond, Memory: 32 * MB}
	run(t, hostile(limits, "exit", "0"))
	before := countLeftovers(t)
	seen := map[Exceeded]int{}
	var slowest time.Duration
	var slowestMode []string
	for i := range 300 {
		mode := modes[i%len(modes)]
		if i%30 == 29 {
			ctx, cancel := context.WithTimeout(context.Background(), time.Duration(i%7)*time.Millisecond)
			box.Run(ctx, hostile(limits, "spin"))
			cancel()
			continue
		}
		start := time.Now()
		r, err := box.Run(context.Background(), hostile(limits, mode...))
		if d := time.Since(start); d > slowest {
			slowest, slowestMode = d, mode
		}
		if err != nil {
			t.Fatalf("run %d %v: %v", i, mode, err)
		}
		seen[r.Exceeded]++
	}
	after := countLeftovers(t)
	// Every run has a limit of 60 ms.
	t.Logf("slowest run %v %v", slowest, slowestMode)
	if slowest > 2*time.Second {
		t.Errorf("a run took %v: %v", slowest, slowestMode)
	}
	t.Logf("results %v; before %+v; after %+v", seen, before, after)
	if before != after {
		t.Errorf("left behind: before %+v, after %+v", before, after)
	}
	checkNothingRuns(t)
	if r := run(t, hostile(Limits{}, "print", "5")); string(r.Stdout) != "xxxxx" {
		t.Errorf("a normal program fails afterwards: %+v", r)
	}
}

// The design runs one test at a time but keeps the option of two.
func TestParallelRuns(t *testing.T) {
	var all sync.WaitGroup
	for range 4 {
		all.Go(func() {
			for i := range 10 {
				n := strconv.Itoa(1000 + i)
				r, err := box.Run(context.Background(), hostile(Limits{Processes: 5, Time: 10 * time.Second}, "print", n))
				if err != nil || strconv.Itoa(len(r.Stdout)) != n {
					t.Errorf("%v exit %d %s", err, r.ExitCode, r.Stderr)
				}
				f, err := box.Run(context.Background(), hostile(Limits{Processes: 5, Time: 10 * time.Second}, "count-forks"))
				if err != nil || string(f.Stdout) != "4\n" {
					t.Errorf("process limits are shared between runs: %v %.100s %.100s", err, f.Stdout, f.Stderr)
				}
			}
		})
	}
	all.Wait()
	checkNothingRuns(t)
}
