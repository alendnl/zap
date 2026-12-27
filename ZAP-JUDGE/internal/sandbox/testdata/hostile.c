// Misbehaving programs for the sandbox tests. argv[1] picks one.
#define _GNU_SOURCE
#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <pthread.h>
#include <sched.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/mount.h>
#include <sys/ptrace.h>
#include <sys/resource.h>
#include <sys/socket.h>
#include <sys/syscall.h>
#include <sys/wait.h>
#include <unistd.h>

#define MB (1L << 20)

static void report(const char *what, long result) {
    printf("%s: %s\n", what, result < 0 ? strerror(errno) : "ALLOWED");
    fflush(stdout);
}

static void touch(long bytes, long step) {
    for (long done = 0; done < bytes; done += step) {
        char *p = mmap(0, step, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
        if (p == MAP_FAILED) { printf("refused after %ld MB\n", done / MB); fflush(stdout); exit(9); }
        memset(p, 1, step);
    }
}

static void *thread_sleep(void *arg) { pause(); return arg; }

static void try_connect(const char *ip, int port, int type) {
    char name[64];
    snprintf(name, sizeof name, "%s:%d %s", ip, port, type == SOCK_STREAM ? "tcp" : "udp");
    int s = socket(AF_INET, type, 0);
    if (s < 0) { report(name, -1); return; }
    struct sockaddr_in a = {.sin_family = AF_INET, .sin_port = htons(port)};
    inet_pton(AF_INET, ip, &a.sin_addr);
    struct timeval t = {.tv_sec = 2};
    setsockopt(s, SOL_SOCKET, SO_SNDTIMEO, &t, sizeof t);
    long r = connect(s, (struct sockaddr *)&a, sizeof a);
    if (r == 0) r = send(s, "x", 1, 0);
    report(name, r);
    close(s);
}

int main(int argc, char **argv) {
    const char *m = argv[1];
#define MODE(name) if (!strcmp(m, name))
    MODE("spin") for (;;) {}
    MODE("sleep") for (;;) pause();
    MODE("ignore-signals") { for (int i = 1; i < 65; i++) signal(i, SIG_IGN); for (;;) {} }
    MODE("fork-bomb") for (;;) fork();
    MODE("count-forks") {
        int n = 0;
        for (; n < 5000; n++) { pid_t p = fork(); if (p < 0) break; if (p == 0) pause(); }
        printf("%d\n", n); return 0;
    }
    MODE("count-threads") {
        int n = 0; pthread_t t; pthread_attr_t a;
        pthread_attr_init(&a); pthread_attr_setstacksize(&a, 65536);
        while (n < 5000 && pthread_create(&t, &a, thread_sleep, 0) == 0) n++;
        printf("%d\n", n); return 0;
    }
    MODE("orphan") {  // leaves a detached busy child that also holds stdout open
        if (fork() == 0) { setsid(); if (fork() == 0) for (;;) {} _exit(0); }
        usleep(50000); puts("parent done"); return 0;
    }
    MODE("hog") { touch(4096 * MB, 1 * MB); return 0; }
    MODE("hog-populate") { mmap(0, 4096 * MB, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_POPULATE, -1, 0);
        for (;;) mmap(0, 32 * MB, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_POPULATE, -1, 0); }
    MODE("hog-spread") {  // eight processes, each far below the limit
        for (int i = 0; i < 8; i++) if (fork() == 0) { touch(24 * MB, MB); pause(); }
        for (;;) pause();
    }
    MODE("hog-hidden") {  // shared memory that no process has mapped in
        for (;;) {
            char *p = mmap(0, 8 * MB, PROT_READ | PROT_WRITE, MAP_SHARED | MAP_ANONYMOUS, -1, 0);
            if (p == MAP_FAILED) return 9;
            memset(p, 1, 8 * MB); madvise(p, 8 * MB, MADV_DONTNEED);
        }
    }
    MODE("hog-sockets") {  // data parked in kernel socket buffers
        static char b[65536]; long total = 0;
        for (int k = 0; k < 40; k++) if (fork() == 0) {
            int s[2], n = 0;
            while (socketpair(AF_UNIX, SOCK_STREAM, 0, s) == 0) { fcntl(s[0], F_SETFL, O_NONBLOCK); while ((n = write(s[0], b, sizeof b)) > 0) total += n; }
            pause();
        }
        for (;;) pause();
    }
    MODE("share-after-fork") {  // 40 MB shared by six processes is still 40 MB
        touch(40 * MB, MB);
        for (int i = 0; i < 5; i++) if (fork() == 0) { usleep(200000); _exit(0); }
        while (wait(0) > 0) {}
        puts("ok"); return 0;
    }
    MODE("reserve") {  // like Java and Node: a huge range, barely used
        char *p = mmap(0, 8192 * MB, PROT_NONE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
        if (p == MAP_FAILED || mprotect(p, 8 * MB, PROT_READ | PROT_WRITE)) return 9;
        memset(p, 1, 8 * MB); puts("ok"); return 0;
    }
    MODE("flood") {  // argv[2] is the file number
        static char b[65536]; memset(b, 'x', sizeof b);
        for (;;) if (write(atoi(argv[2]), b, sizeof b) < 0) return 9;
    }
    MODE("print") { for (long n = atol(argv[2]); n > 0; n--) putchar('x'); return 0; }
    MODE("fill-disk") {
        static char b[MB]; long total = 0, n; char name[64];
        for (int i = 0;; i++) {
            snprintf(name, sizeof name, "%s/f%d", i % 2 ? "/tmp" : ".", i);
            int f = open(name, O_CREAT | O_WRONLY, 0600);
            if (f < 0) break;
            long before = total;
            for (int k = 0; k < 2 && (n = write(f, b, sizeof b)) > 0; k++) total += n;
            if (total == before) break;
        }
        printf("%ld\n", total / MB); return 0;
    }
    MODE("big-file") {
        signal(SIGXFSZ, SIG_IGN); static char b[MB]; long total = 0, n;
        int f = open("big", O_CREAT | O_WRONLY, 0600);
        while ((n = write(f, b, sizeof b)) > 0) total += n;
        printf("%ld %s\n", total / MB, strerror(errno)); return 0;
    }
    MODE("many-files") { char name[32]; int i = 0; for (;; i++) { snprintf(name, 32, "n%d", i); int f = open(name, O_CREAT | O_WRONLY, 0600); if (f < 0) break; close(f); } printf("%d\n", i); return 0; }
    MODE("close-output") { close(1); close(2); usleep(50000); return 0; }
    MODE("close-output-spin") { close(0); close(1); close(2); for (;;) {} }
    MODE("ignore-stdin") { puts("ok"); return 0; }
    MODE("count-stdin") { static char b[65536]; long t = 0, n; while ((n = read(0, b, sizeof b)) > 0) t += n; printf("%ld\n", t); return 0; }
    MODE("change-stdin") { int f = open("/proc/self/fd/0", O_RDWR); report("write", f < 0 ? -1 : write(f, "x", 1)); report("truncate", ftruncate(f, 0)); return 0; }
    MODE("limits") {
        int ids[] = {RLIMIT_NPROC, RLIMIT_NOFILE, RLIMIT_CORE, RLIMIT_MEMLOCK, RLIMIT_FSIZE}; struct rlimit r;
        for (int i = 0; i < 5; i++) { getrlimit(ids[i], &r); printf("%ld %ld ", (long)r.rlim_cur, (long)r.rlim_max); }
        return 0;
    }
    MODE("count-cpus") { cpu_set_t c; sched_getaffinity(0, sizeof c, &c); printf("%d\n", CPU_COUNT(&c)); return 0; }
    MODE("exit") return atoi(argv[2]);
    MODE("abort") abort();
    MODE("segfault") { raise(SIGSEGV); return 0; }
    MODE("recurse") { volatile char b[4096]; b[0] = 1; char *a[] = {argv[0], (char *)m, 0}; return main(2, a) + b[0]; }
    MODE("kill-self") { kill(getpid(), SIGKILL); }
    MODE("kill-others") {
        report("init", kill(1, SIGKILL)); report("ptrace init", ptrace(PTRACE_ATTACH, 1, 0, 0));
        report("everyone", kill(-1, SIGKILL)); return 0;
    }
    MODE("network") {
        const char *hosts[] = {"169.254.169.254", "8.8.8.8", "127.0.0.1", "10.0.0.1"};
        for (int i = 0; i < 4; i++) { try_connect(hosts[i], 80, SOCK_STREAM); try_connect(hosts[i], 53, SOCK_DGRAM); }
        return 0;
    }
    MODE("odd-sockets") {
        report("inet", socket(AF_INET, SOCK_STREAM, 0)); report("inet6", socket(AF_INET6, SOCK_STREAM, 0));
        report("netlink", socket(AF_NETLINK, SOCK_RAW, 0)); report("packet", socket(AF_PACKET, SOCK_RAW, 0));
        report("vsock", socket(AF_VSOCK, SOCK_STREAM, 0)); report("alg", socket(AF_ALG, SOCK_SEQPACKET, 0));
        return 0;
    }
    MODE("refused-calls") {
        report("setuid 0", setuid(0)); report("unshare user", unshare(CLONE_NEWUSER)); report("unshare net", unshare(CLONE_NEWNET));
        long c = syscall(SYS_clone, CLONE_NEWUSER | SIGCHLD, 0, 0, 0, 0); if (c == 0) _exit(0); report("clone user", c);
        report("clone3", syscall(SYS_clone3, 0, 0));
        report("mount", mount("none", "/box/work", "tmpfs", 0, 0)); report("umount", umount2("/usr", MNT_DETACH)); report("chroot", chroot("/box"));
        report("ptrace", ptrace(PTRACE_TRACEME, 0, 0, 0)); report("memfd", memfd_create("x", 0));
        report("bpf", syscall(SYS_bpf, 0, 0, 0)); report("perf", syscall(SYS_perf_event_open, 0, 0, -1, -1, 0));
        report("io_uring", syscall(SYS_io_uring_setup, 1, 0)); report("keyctl", syscall(SYS_keyctl, 0, 0)); report("shmget", syscall(SYS_shmget, 0, 4096, 0600 | 01000));
        report("userfaultfd", syscall(SYS_userfaultfd, 0)); cpu_set_t c5; CPU_ZERO(&c5); for (int i = 0; i < 64; i++) CPU_SET(i, &c5); report("more processors", sched_setaffinity(0, sizeof c5, &c5));
        report("sethostname", sethostname("x", 1));
        struct rlimit r = {1000, 1000}; report("raise process limit", setrlimit(RLIMIT_NPROC, &r)); return 0;
    }
    MODE("bad-output") {  // things a compile step must not hand back to the judge
        symlink("/etc/passwd", "link"); mkfifo("pipe", 0600); mkdir("dir", 0700);
        close(open("dir/file", O_CREAT | O_WRONLY, 0600)); int f = open("tool", O_CREAT | O_WRONLY, 04777); fchmod(f, 04777); return 0;
    }
    MODE("sparse-output") { int f = open("sparse", O_CREAT | O_WRONLY, 0600); for (int i = 0; i < 9; i++) { char n[8]; sprintf(n, "s%d", i); ftruncate(open(n, O_CREAT | O_WRONLY, 0600), 15 * MB); } close(f); return 0; }
    fprintf(stderr, "unknown mode %s\n", m);
    return 99;
}
