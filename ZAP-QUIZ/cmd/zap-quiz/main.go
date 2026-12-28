// Command zap-quiz is the service of the live quiz.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"regexp"
	"strings"
	"syscall"
	"time"

	"zap-quiz/internal/game"
	"zap-quiz/internal/hub"
	"zap-quiz/internal/library"
	"zap-quiz/internal/live"
	"zap-quiz/internal/login"
	"zap-quiz/internal/web"
)

// Cloud Run allows 10 seconds between SIGTERM and SIGKILL.
const stopTime = 8 * time.Second

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{ReplaceAttr: cloudNames})))
	if err := run(); err != nil {
		slog.Error("quiz service stopped", "error", err.Error())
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

type config struct {
	port, redis, mongo, database, api string
	origins                           []string
	pattern                           *regexp.Regexp
}

func readConfig(env func(string) string) (config, error) {
	var missing []string
	must := func(name string) string {
		value := env(name)
		if value == "" {
			missing = append(missing, name)
		}
		return value
	}
	c := config{
		port: env("PORT"), redis: must("REDIS_URL"), mongo: must("MONGODB_URI"),
		database: must("MONGODB_DATABASE"), api: must("API_URL"),
	}
	origins, pattern := must("CORS_ORIGINS"), env("CORS_ORIGIN_REGEX")
	if len(missing) > 0 {
		return config{}, fmt.Errorf("not set: %s", strings.Join(missing, ", "))
	}
	if c.port == "" {
		c.port = "8080"
	}
	// A JSON list, as for the API, or names with commas.
	if json.Unmarshal([]byte(origins), &c.origins) != nil {
		for _, origin := range strings.Split(origins, ",") {
			c.origins = append(c.origins, strings.TrimSpace(origin))
		}
	}
	if pattern != "" {
		var err error
		if c.pattern, err = regexp.Compile(`\A(?:` + pattern + `)\z`); err != nil {
			return config{}, errors.New("CORS_ORIGIN_REGEX is no pattern")
		}
	}
	return c, nil
}

func run() error {
	c, err := readConfig(os.Getenv)
	if err != nil {
		return err
	}
	store, err := live.Open(c.redis)
	if err != nil {
		return err
	}
	defer store.Close()
	lib, err := library.Open(c.mongo, c.database)
	if err != nil {
		return err
	}
	play := game.New(store, lib)
	server := &web.Server{
		Game: play, Hub: hub.New(play), Library: lib, Login: login.New(lib.Database, c.api),
		Origins: c.origins, Pattern: c.pattern,
	}
	httpServer := &http.Server{
		Addr: ":" + c.port, Handler: server.Handler(),
		ReadHeaderTimeout: 10 * time.Second, ReadTimeout: 30 * time.Second,
	}
	go saveLeftOvers(play, lib)

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, os.Interrupt)
	defer stop()
	stopped := make(chan struct{})
	go func() {
		defer close(stopped)
		<-ctx.Done()
		deadline, cancel := context.WithTimeout(context.Background(), stopTime)
		defer cancel()
		server.Hub.Stop(deadline)
		httpServer.Shutdown(deadline)
		saved := make(chan struct{})
		go func() { play.Wait(); close(saved) }()
		select {
		case <-saved:
		case <-deadline.Done(): // the next start saves it
		}
		lib.Close(deadline)
	}()
	slog.Info("quiz service started", "port", c.port)
	if err := httpServer.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	<-stopped // ListenAndServe returns when Shutdown begins, not when it is done
	return nil
}

// saveLeftOvers saves quizzes that were finished when a copy stopped too early.
func saveLeftOvers(play *game.Game, lib *library.Store) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	quizzes, err := lib.List(ctx, 50, library.Live)
	if err != nil {
		slog.Error("running quizzes cannot be read", "error", err.Error())
		return
	}
	ids := make([]string, len(quizzes))
	for i, q := range quizzes {
		ids[i] = q.ID
	}
	all, err := play.Live.Overviews(ctx, ids)
	if err != nil {
		slog.Error("Redis cannot be read", "error", err.Error())
		return
	}
	play.SaveFinished(ctx, ids, all)
}
