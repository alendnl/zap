package language

import (
	"fmt"
	"strings"
)

const (
	source = "/program/" // where the sandbox shows Program.dir
	mb     = 1 << 20

	javacArchive = "/usr/lib/zap-judge/javac.jsa" // made by prepare-languages.sh
)

type language struct {
	file     string
	compile  []string // or a syntax check
	compiled bool     // the program is what compile leaves behind, not the source
	native   bool     // runs without an interpreter or virtual machine
	run      func(memoryMB int64, marker string) []string
	env      []string
	memory   int64 // default limit

	outOfMemory func(failure) bool
}

// The versions, file names and optimisation flags are those of the first executor, so
// that results stay the same. The C++ flags must match prepare-languages.sh.
var languages = map[string]language{
	"python": {
		file:        "solution.py",
		compile:     []string{"/usr/bin/python3", "-c", checkPython},
		run:         command("/usr/bin/python3", source+"solution.py"),
		memory:      256 * mb,
		outOfMemory: pythonOutOfMemory,
	},
	"node": {
		file:        "solution.js",
		compile:     []string{"/usr/bin/node", "--check", source + "solution.js"},
		run:         runNode,
		memory:      512 * mb,
		outOfMemory: nodeOutOfMemory,
	},
	"c": {
		file:        "solution.c",
		compile:     []string{"/usr/bin/gcc", "-O2", source + "solution.c", "-o", "solution", "-lm"},
		compiled:    true,
		native:      true,
		run:         command(source + "solution"),
		memory:      256 * mb,
		outOfMemory: nativeOutOfMemory,
	},
	"cpp": {
		file:        "solution.cpp",
		compile:     []string{"/usr/bin/g++", "-std=c++23", "-O3", source + "solution.cpp", "-o", "solution"},
		compiled:    true,
		native:      true,
		run:         command(source + "solution"),
		memory:      256 * mb,
		outOfMemory: nativeOutOfMemory,
	},
	"java": {
		file: "Solution.java",
		compile: []string{"/usr/bin/javac",
			// Only how the compiler itself runs. It is short-lived, so the quick first
			// compiler tier and its classes loaded in advance halve its time.
			"-J-XX:+UseSerialGC", "-J-XX:TieredStopAtLevel=1", "-J-Xmx512m",
			"-J-XX:SharedArchiveFile=" + javacArchive, "-J-Xlog:disable",
			// Joining strings the plain way starts about 45 ms faster in every test.
			"-XDstringConcat=inline",
			"-d", ".", source + "Solution.java"},
		compiled:    true,
		run:         runJava,
		memory:      512 * mb,
		outOfMemory: javaOutOfMemory,
	},
}

// aliases are the names of the languages that the first executor accepted.
var aliases = map[string]string{
	"python": "python", "py": "python", "python3": "python",
	"node": "node", "js": "node", "javascript": "node",
	"java": "java", "cpp": "cpp", "c++": "cpp", "c": "c",
}

// Name returns the name that this package uses for a language, or "" if there is none.
func Name(alias string) string { return aliases[strings.ToLower(strings.TrimSpace(alias))] }

// checkPython does what "python3 -m py_compile" does, but writes to the work area
// because the source directory is read-only.
const checkPython = `import py_compile, sys
try: py_compile.compile("/program/solution.py", "solution.pyc", doraise=True)
except py_compile.PyCompileError as e: sys.exit(e.msg)`

func command(args ...string) func(int64, string) []string {
	return func(int64, string) []string { return args }
}

// heapMB leaves room in the memory limit for what a runtime needs besides its heap.
// A full heap is then reported by the runtime, and a program that fits is not killed
// because the runtime was slow to clean up.
func heapMB(memoryMB, reserveMB int64) int64 { return max(memoryMB-reserveMB, memoryMB/2) }

func runNode(memoryMB int64, _ string) []string {
	return []string{"/usr/bin/node", fmt.Sprintf("--max-old-space-size=%d", heapMB(memoryMB, 80)), source + "solution.js"}
}

func runJava(memoryMB int64, marker string) []string {
	return []string{"/usr/bin/java",
		"-XX:+UseSerialGC", // the others need more than one processor to pay off
		fmt.Sprintf("-Xmx%dm", heapMB(memoryMB, 80)), "-Xms64m",
		// With one processor Java often has no time to compile a recursive method before
		// the default 1 MB is full, so recursion that works on two processors crashed.
		"-Xss4m",
		// Wait ten times longer before the slow, thorough compiler starts. It competes
		// with the program for the one processor. Long loops still reach it at once.
		"-XX:Tier4InvocationThreshold=50000", "-XX:Tier4MinInvocationThreshold=6000",
		"-XX:Tier4CompileThreshold=150000", "-XX:Tier4BackEdgeThreshold=400000",
		"-XX:-UsePerfData", "-Xlog:disable",
		// Java prints this command, marker included, when it runs out of memory. A
		// program that only prints "OutOfMemoryError" does not know the marker.
		"-XX:+DisplayVMOutputToStderr", "-XX:OnOutOfMemoryError=: " + marker,
		"-cp", source, "Solution"}
}
