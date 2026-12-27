package main

import (
	"bytes"
	"log/slog"
	"strings"
	"testing"
)

func TestConfig(t *testing.T) {
	read := func(settings ...string) (config, error) {
		return readConfig(func(name string) string {
			for _, s := range settings {
				if value, ok := strings.CutPrefix(s, name+"="); ok {
					return value
				}
			}
			return ""
		})
	}
	c, err := read("MONGO_URI=mongodb://db")
	if err != nil || c.port != "8080" || c.store.URI != "mongodb://db" || c.store.ProductionDatabase != "zap_platform_prod" ||
		c.store.QADatabase != "zap_platform_lower" || c.store.Lease.Seconds() != 60 || c.caller != nil || c.storage != nil {
		t.Errorf("defaults: %+v, %v", c, err)
	}
	c, err = read("MONGODB_URI=mongodb://db", "MONGO_URI=other", "PORT=1", "QA_DATABASE_NAME=q", "JUDGE_LEASE_SECONDS=5",
		"TEST_STORAGE_BUCKET=b", "GCP_PROJECT_ID=p", "TASKS_OIDC_AUDIENCE=a", "TASKS_SERVICE_ACCOUNT=s")
	if err != nil || c.port != "1" || c.store.URI != "mongodb://db" || c.store.QADatabase != "q" || c.store.Lease.Seconds() != 5 ||
		c.caller == nil || c.caller.Audience != "a" || c.caller.Email != "s" || c.storage == nil {
		t.Errorf("all set: %+v, %v", c, err)
	}
	c, err = read("JUDGE_MODE=play", "K_SERVICE=zap-judge-play", "TASKS_OIDC_AUDIENCE=a", "API_SERVICE_ACCOUNT=api", "TASKS_SERVICE_ACCOUNT=s")
	if err != nil || !c.play || c.port != "8080" || c.caller == nil || c.caller.Audience != "a" || c.caller.Email != "api" {
		t.Errorf("play: %+v, %v", c, err)
	}
	for _, bad := range [][]string{
		{"MONGODB_URI=x", "JUDGE_MODE=Play"},
		{"JUDGE_MODE=play", "K_SERVICE=zap-judge-play", "TASKS_OIDC_AUDIENCE=a", "TASKS_SERVICE_ACCOUNT=s"},
		{},
		{"MONGODB_URI=x", "JUDGE_LEASE_SECONDS=soon"},
		{"MONGODB_URI=x", "K_SERVICE=zap-judge"},
		{"MONGODB_URI=x", "GCP_PROJECT_ID=p", "TASKS_OIDC_AUDIENCE=a"},
	} {
		if _, err := read(bad...); err == nil {
			t.Errorf("%v: no error", bad)
		}
	}
}

func TestCloudNames(t *testing.T) {
	var out bytes.Buffer
	log := slog.New(slog.NewJSONHandler(&out, &slog.HandlerOptions{ReplaceAttr: cloudNames}))
	log.Warn("hello", slog.Group("ms", "level", 1))
	if s := out.String(); !strings.Contains(s, `"severity":"WARNING","message":"hello","ms":{"level":1}`) {
		t.Error(s)
	}
}
