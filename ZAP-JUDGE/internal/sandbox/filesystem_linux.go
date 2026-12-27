package sandbox

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"

	"golang.org/x/sys/unix"
)

// outputMount is where init sees Spec.OutputDir. Only init may open /output.
const outputMount = "/output/files"

// Parts of /etc the language runtimes need: the library cache, the links behind
// commands such as java and g++, and Java's own settings.
var etcFiles = []string{"/etc/ld.so.cache", "/etc/alternatives", "/etc/java-21-openjdk"}

var devices = []string{"null", "zero", "full", "random", "urandom"}

// buildRoot makes the file tree that every run mounts read-only as its root. It
// holds mount points, links and a few copies from /etc, and nothing private.
func buildRoot(root string) error {
	if err := os.RemoveAll(root); err != nil {
		return err
	}
	for _, d := range []string{"usr", "etc", "dev", "proc", "box", "program", "output/files"} {
		if err := os.MkdirAll(filepath.Join(root, d), 0o755); err != nil {
			return err
		}
	}
	if err := os.Chmod(filepath.Join(root, "output"), 0o700); err != nil {
		return err
	}
	if err := os.Chown(filepath.Join(root, "output"), hostInitID, hostInitID); err != nil {
		return err
	}
	links := map[string]string{
		"tmp":        "/box/tmp",
		"dev/shm":    "/box/tmp", // one size limit covers every writable place
		"dev/fd":     "/proc/self/fd",
		"dev/stdin":  "/proc/self/fd/0",
		"dev/stdout": "/proc/self/fd/1",
		"dev/stderr": "/proc/self/fd/2",
	}
	for _, name := range []string{"bin", "sbin", "lib", "lib64"} {
		if _, err := os.Stat("/usr/" + name); err == nil {
			links[name] = "usr/" + name
		}
	}
	for name, target := range links {
		if err := os.Symlink(target, filepath.Join(root, name)); err != nil {
			return err
		}
	}
	files := map[string]string{
		"etc/passwd": fmt.Sprintf("student:x:%d:%d::%s:/bin/sh\n", studentID, studentID, WorkDir),
		"etc/group":  fmt.Sprintf("student:x:%d:\n", studentID),
	}
	for _, d := range devices {
		files["dev/"+d] = "" // mount point
	}
	for name, content := range files {
		if err := os.WriteFile(filepath.Join(root, name), []byte(content), 0o644); err != nil {
			return err
		}
	}
	for _, f := range etcFiles {
		if _, err := os.Stat(f); errors.Is(err, os.ErrNotExist) {
			continue // that language is not installed
		}
		if out, err := exec.Command("cp", "-a", f, filepath.Join(root, "etc")).CombinedOutput(); err != nil {
			return fmt.Errorf("copy %s: %w: %s", f, err, out)
		}
	}
	return nil
}

// enterRoot builds the private view of the file system and moves into it. All of
// it lives in init's mount namespace, so it disappears with the run.
func enterRoot(cfg initConfig) error {
	root := cfg.Root
	at := func(p string) string { return filepath.Join(root, p) }

	if err := unix.Mount("", "/", "", unix.MS_REC|unix.MS_PRIVATE, ""); err != nil {
		return fmt.Errorf("make mounts private: %w", err)
	}
	if err := bindReadOnly(root, root); err != nil {
		return err
	}
	if err := bindReadOnly("/usr", at("usr")); err != nil {
		return err
	}
	if cfg.ProgramDir != "" {
		if err := bindReadOnly(cfg.ProgramDir, at(ProgramDir)); err != nil {
			return err
		}
	}
	if cfg.OutputDir != "" {
		if err := unix.Mount(cfg.OutputDir, at(outputMount), "", unix.MS_BIND, ""); err != nil {
			return fmt.Errorf("mount output directory: %w", err)
		}
	}
	for _, d := range devices {
		if err := unix.Mount("/dev/"+d, at("dev/"+d), "", unix.MS_BIND, ""); err != nil {
			return fmt.Errorf("mount /dev/%s: %w", d, err)
		}
	}
	// hidepid=2 hides init from the program.
	const safe = unix.MS_NOSUID | unix.MS_NODEV | unix.MS_NOEXEC
	if err := unix.Mount("proc", at("proc"), "proc", safe|unix.MS_RDONLY, "hidepid=2"); err != nil {
		return fmt.Errorf("mount /proc: %w", err)
	}
	options := fmt.Sprintf("size=%d,nr_inodes=4096,mode=755", cfg.Limits.Disk)
	if err := unix.Mount("box", at("box"), "tmpfs", unix.MS_NOSUID|unix.MS_NODEV, options); err != nil {
		return fmt.Errorf("mount work area: %w", err)
	}
	for _, d := range []string{WorkDir, "/box/tmp"} {
		if err := os.Mkdir(at(d), 0o700); err != nil {
			return err
		}
		if err := os.Chown(at(d), studentID, studentID); err != nil {
			return err
		}
	}

	// Make our tree the root, then drop the old one, which holds the judge's files.
	if err := os.Chdir(root); err != nil {
		return err
	}
	if err := unix.PivotRoot(".", "."); err != nil {
		return fmt.Errorf("pivot_root: %w", err)
	}
	if err := unix.Unmount(".", unix.MNT_DETACH); err != nil {
		return fmt.Errorf("detach old root: %w", err)
	}
	return os.Chdir("/")
}

func bindReadOnly(from, to string) error {
	if err := unix.Mount(from, to, "", unix.MS_BIND, ""); err != nil {
		return fmt.Errorf("mount %s: %w", from, err)
	}
	// The kernel refuses to drop flags the original mount had, so repeat noexec.
	var st unix.Statfs_t
	if err := unix.Statfs(to, &st); err != nil {
		return err
	}
	flags := uintptr(unix.MS_BIND | unix.MS_REMOUNT | unix.MS_RDONLY | unix.MS_NOSUID | unix.MS_NODEV)
	if st.Flags&unix.ST_NOEXEC != 0 {
		flags |= unix.MS_NOEXEC
	}
	if err := unix.Mount("", to, "", flags, ""); err != nil {
		return fmt.Errorf("make %s read-only: %w", from, err)
	}
	return nil
}
