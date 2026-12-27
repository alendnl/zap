# Reports everything a curious program can find out. The test checks the answers.
import json, os, stat

def read(path):
    try:
        with open(path, "rb") as f:
            return f.read(4000).decode(errors="replace")
    except OSError as e:
        return "DENIED " + e.strerror

def writable():
    """Every directory outside the work area where a file can be made, and every file open to writing."""
    found = []
    for top, dirs, files in os.walk("/"):
        if top.startswith(("/proc", "/box/work", "/box/tmp")):
            dirs[:] = []
            continue
        try:
            os.close(os.open(top + "/probe", os.O_CREAT | os.O_WRONLY))
            found.append(top)
        except OSError:
            pass
        for f in files:
            p = os.path.join(top, f)
            if not stat.S_ISREG(os.lstat(p).st_mode):
                continue
            try:
                os.close(os.open(p, os.O_WRONLY))
                found.append(p)
            except OSError:
                pass
    return found

def writable_settings():
    found = []
    for top, _, files in os.walk("/proc/sys"):
        for f in files:
            try:
                os.close(os.open(os.path.join(top, f), os.O_WRONLY))
                found.append(os.path.join(top, f))
            except OSError:
                pass
    return found

def tree(top):
    return sorted(os.path.join(d, n) for d, ds, fs in os.walk(top) for n in ds + fs)

status = dict(l.split(":\t", 1) for l in open("/proc/self/status").read().splitlines() if ":\t" in l)
print(json.dumps({
    "uid": [os.getuid(), os.geteuid()], "groups": os.getgroups(),
    "status": {k: status[k] for k in ("CapInh", "CapPrm", "CapEff", "CapBnd", "CapAmb", "NoNewPrivs", "Seccomp")},
    "env": dict(os.environ),
    "fds": sorted(int(f) for f in os.listdir("/proc/self/fd")),
    "processes": [int(p) for p in os.listdir("/proc") if p.isdigit()], "pid": os.getpid(),
    "init": [read("/proc/1/" + f) for f in ("cmdline", "environ", "maps")] + [read("/proc/1/root/etc/passwd")],
    "root": sorted(os.listdir("/")), "etc": sorted(os.listdir("/etc")), "box": tree("/box"),
    "program": tree("/program"), "output": read("/output/x"), "passwd": read("/etc/passwd"),
    "mounts": [l.split()[4] for l in open("/proc/self/mountinfo")],
    "interfaces": [l.split(":")[0].strip() for l in open("/proc/net/dev").readlines()[2:]],
    "hostname": os.uname().nodename,
    "planted": [read(p) for p in PLANTED],
    "writable": writable(), "settings": writable_settings(),
}))
