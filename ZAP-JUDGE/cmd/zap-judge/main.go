// Command zap-judge is the judge service.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"zap-judge/internal/sandbox"
)

func main() {
	sandbox.RunChild()
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, nil)))
	if err := run(); err != nil {
		slog.Error("judge stopped", "error", err)
		os.Exit(1)
	}
}

func run() error {
	// Without a working sandbox the judge must not start at all.
	box, err := sandbox.New("/var/lib/zap-judge")
	if err != nil {
		return err
	}
	slog.Info("sandbox ready", "memoryLimit", box.MemoryMethod())

	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}
	server := &http.Server{Addr: ":" + port, Handler: routes(box.MemoryMethod()), ReadHeaderTimeout: 10 * time.Second}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, os.Interrupt)
	defer stop()
	go func() {
		<-ctx.Done()
		// Cloud Run allows 10 seconds between SIGTERM and SIGKILL.
		deadline, cancel := context.WithTimeout(context.Background(), 8*time.Second)
		defer cancel()
		server.Shutdown(deadline)
	}()
	if err := server.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

// Cloud Run keeps /healthz for itself, so the route is /health.
func routes(memoryMethod string) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]string{"status": "ok", "memoryLimit": memoryMethod})
	})
	return mux
}
