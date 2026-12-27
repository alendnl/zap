package main

import (
	"errors"
	"fmt"
	"strconv"
	"time"

	"zap-judge/internal/server"
	"zap-judge/internal/store"
	"zap-judge/internal/teststore"
)

type config struct {
	port    string
	play    bool             // the plain compiler instead of submissions
	store   store.Config     // not for play
	caller  *server.Caller   // nil: do not check
	storage teststore.Reader // nil: no big tests
}

// readConfig uses the names and defaults of ZAP-BE (app/config.py). JUDGE_MODE,
// TEST_STORAGE_BUCKET and JUDGE_LEASE_SECONDS are new.
func readConfig(env func(string) string) (config, error) {
	get := func(name, fallback string) string {
		if value := env(name); value != "" {
			return value
		}
		return fallback
	}
	c := config{port: get("PORT", "8080")}
	account := "TASKS_SERVICE_ACCOUNT"
	switch mode := get("JUDGE_MODE", "judge"); mode {
	case "judge":
		if err := c.readJudge(get); err != nil {
			return config{}, err
		}
	case "play":
		c.play, account = true, "API_SERVICE_ACCOUNT"
	default:
		return config{}, fmt.Errorf("JUDGE_MODE must be judge or play, not %q", mode)
	}
	// As in ZAP-BE, no project means local development. On Cloud Run, which sets
	// K_SERVICE, the check cannot be left out by mistake.
	if env("GCP_PROJECT_ID") != "" || env("K_SERVICE") != "" {
		for _, name := range []string{"TASKS_OIDC_AUDIENCE", account} {
			if env(name) == "" {
				return config{}, fmt.Errorf("%s is not set", name)
			}
		}
		c.caller = server.NewCaller(env("TASKS_OIDC_AUDIENCE"), env(account))
	}
	return c, nil
}

func (c *config) readJudge(get func(name, fallback string) string) error {
	lease, err := strconv.Atoi(get("JUDGE_LEASE_SECONDS", "60"))
	if err != nil || lease <= 0 {
		return errors.New("JUDGE_LEASE_SECONDS must be a positive number")
	}
	c.store = store.Config{
		URI:                get("MONGODB_URI", get("MONGO_URI", "")),
		ProductionDatabase: get("PRODUCTION_DATABASE_NAME", "zap_platform_prod"),
		QADatabase:         get("QA_DATABASE_NAME", "zap_platform_lower"),
		Lease:              time.Duration(lease) * time.Second,
	}
	if c.store.URI == "" {
		return errors.New("MONGODB_URI is not set")
	}
	if bucket := get("TEST_STORAGE_BUCKET", ""); bucket != "" {
		c.storage = teststore.NewBucket(bucket)
	}
	return nil
}
