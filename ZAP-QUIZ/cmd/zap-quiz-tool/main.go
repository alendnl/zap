// Command zap-quiz-tool does the jobs around the database that a normal request never does.
// It needs MONGODB_URI and MONGODB_DATABASE.
//
//	zap-quiz-tool indexes             make the indexes
//	zap-quiz-tool migrate --dry-run   show what migrate --apply would write
//	zap-quiz-tool migrate --apply     bring over the quizzes of the first version
//	zap-quiz-tool check               compare the old and the new quizzes
package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"
	"time"

	"zap-quiz/internal/library"
)

func main() {
	if err := run(strings.Join(os.Args[1:], " ")); err != nil {
		fmt.Fprintln(os.Stderr, "Error:", err)
		os.Exit(1)
	}
}

func run(command string) error {
	var do func(context.Context, *library.Store) error
	switch command {
	case "indexes":
		do = func(ctx context.Context, s *library.Store) error { return s.MakeIndexes(ctx) }
	case "migrate --dry-run", "migrate --apply":
		do = func(ctx context.Context, s *library.Store) error {
			return migrate(ctx, s.Database, command == "migrate --apply", os.Stdout)
		}
	case "check":
		do = func(ctx context.Context, s *library.Store) error { return compare(ctx, s.Database, os.Stdout) }
	default:
		return errors.New("use: indexes, migrate --dry-run, migrate --apply or check")
	}
	uri, database := os.Getenv("MONGODB_URI"), os.Getenv("MONGODB_DATABASE")
	if uri == "" || database == "" {
		return errors.New("MONGODB_URI and MONGODB_DATABASE must be set")
	}
	store, err := library.Open(uri, database)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()
	defer store.Close(ctx)
	fmt.Println("Database:", database)
	if err := do(ctx, store); err != nil {
		return err
	}
	fmt.Println("Done.")
	return nil
}
