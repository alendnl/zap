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
	store   store.Config
	caller  *server.Caller   // nil: do not check
	storage teststore.Reader // nil: no big tests
}

// readConfig uses the names and defaults of ZAP-BE (app/config.py). TEST_STORAGE_BUCKET
// is new.
func readConfig(env func(string) string) (config, error) {
	get := func(name, fallback string) string {
		if value := env(name); value != "" {
			return value
		}
		return fallback
	}
	lease, err := strconv.Atoi(get("TASKS_EXECUTION_LEASE_SECONDS", "120"))
	if err != nil || lease <= 0 {
		return config{}, errors.New("TASKS_EXECUTION_LEASE_SECONDS must be a positive number")
	}
	c := config{
		port: get("PORT", "8080"),
		store: store.Config{
			URI:                get("MONGODB_URI", env("MONGO_URI")),
			ProductionDatabase: get("PRODUCTION_DATABASE_NAME", "zap_platform_prod"),
			QADatabase:         get("QA_DATABASE_NAME", "zap_platform_lower"),
			Lease:              time.Duration(lease) * time.Second,
		},
	}
	if c.store.URI == "" {
		return config{}, errors.New("MONGODB_URI is not set")
	}
	if bucket := env("TEST_STORAGE_BUCKET"); bucket != "" {
		c.storage = teststore.NewBucket(bucket)
	}
	// As in ZAP-BE, no project means local development. On Cloud Run, which sets
	// K_SERVICE, the check cannot be left out by mistake.
	if env("GCP_PROJECT_ID") != "" || env("K_SERVICE") != "" {
		for _, name := range []string{"TASKS_OIDC_AUDIENCE", "TASKS_SERVICE_ACCOUNT"} {
			if env(name) == "" {
				return config{}, fmt.Errorf("%s is not set", name)
			}
		}
		c.caller = server.NewCaller(env("TASKS_OIDC_AUDIENCE"), env("TASKS_SERVICE_ACCOUNT"))
	}
	return c, nil
}
