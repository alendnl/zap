// Command zap-judge is the judge service, and with JUDGE_MODE=play the plain compiler.
package main

import (
	"context"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"zap-judge/internal/judge"
	"zap-judge/internal/language"
	"zap-judge/internal/play"
	"zap-judge/internal/sandbox"
	"zap-judge/internal/server"
	"zap-judge/internal/store"
)

// Cloud Run allows 10 seconds between SIGTERM and SIGKILL. A submission that does not end
// in finishTime is stopped and given back, which must be done by stopTime. A run of the
// plain compiler has the same time.
const (
	finishTime = 4 * time.Second
	stopTime   = 9 * time.Second
)

// A machine that lives renews its lease this many times before it would run out. This is
// also how often it looks whether the student cancelled: every 5 seconds.
const renewals = 12

func main() {
	sandbox.RunChild()
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{ReplaceAttr: cloudNames})))
	if err := run(); err != nil {
		slog.Error("judge stopped", "error", err.Error())
		os.Exit(1)
	}
}

// cloudNames uses the names that Cloud Logging understands.
func cloudNames(groups []string, a slog.Attr) slog.Attr {
	if len(groups) == 0 {
		switch a.Key {
		case slog.LevelKey:
			a.Key = "severity"
			if a.Value.String() == "WARN" {
				a.Value = slog.StringValue("WARNING")
			}
		case slog.MessageKey:
			a.Key = "message"
		}
	}
	return a
}

func run() error {
	c, err := readConfig(os.Getenv)
	if err != nil {
		return err
	}
	var db *store.Store // nil for play
	if !c.play {
		if db, err = store.Open(c.store); err != nil {
			// Not the error itself, which can quote the address and its password.
			return errors.New("MONGODB_URI cannot be used, or its host name cannot be found")
		}
		// Connecting takes a while, so begin before the sandbox is ready.
		go db.Ping(context.Background())
	}
	if c.caller != nil {
		go c.caller.LoadKeys(context.Background())
	}

	// Without a working sandbox the judge must not start at all.
	box, err := sandbox.New("/var/lib/zap-judge")
	if err != nil {
		return err
	}
	slog.Info("sandbox ready", "memoryLimit", box.MemoryMethod(), "play", c.play)
	runner := language.NewRunner(box)
	var handler http.Handler
	if c.play {
		player := play.New(runner)
		handler = server.PlayHandler(box.MemoryMethod(), c.caller, player.Run, player.RunBatch)
	} else {
		handler = server.Handler(box.MemoryMethod(), c.caller, judge.New(db, c.storage, runner, c.store.Lease/renewals).Handle)
	}

	// Requests get this context, so that long work can be stopped.
	jobs, stopJobs := context.WithCancelCause(context.Background())
	defer stopJobs(nil)
	httpServer := &http.Server{
		Addr:              ":" + c.port,
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
		BaseContext:       func(net.Listener) context.Context { return jobs },
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, os.Interrupt)
	defer stop()
	stopped := make(chan struct{})
	go func() {
		defer close(stopped)
		<-ctx.Done()
		time.AfterFunc(finishTime, func() { stopJobs(judge.ErrShutdown) })
		deadline, cancel := context.WithTimeout(context.Background(), stopTime)
		defer cancel()
		httpServer.Shutdown(deadline)
		if db != nil {
			db.Close(deadline)
		}
	}()
	if err := httpServer.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	<-stopped // ListenAndServe returns when Shutdown begins, not when it is done
	return nil
}
