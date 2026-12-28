package main

import (
	"strings"
	"testing"
)

func TestConfig(t *testing.T) {
	good := map[string]string{
		"REDIS_URL": "r", "MONGODB_URI": "m", "MONGODB_DATABASE": "d", "API_URL": "a",
		"CORS_ORIGINS": `["https://a.test"]`, "CORS_ORIGIN_REGEX": "https://b[.]test|https://c[.]test",
	}
	env := func(name string) string { return good[name] }
	c, err := readConfig(env)
	if err != nil || c.port != "8080" || c.origins[0] != "https://a.test" {
		t.Fatal(c, err)
	}
	if !c.pattern.MatchString("https://c.test") || c.pattern.MatchString("https://b.test.bad") || c.pattern.MatchString("xhttps://c.test") {
		t.Error("the pattern must fit the whole origin")
	}
	good["CORS_ORIGINS"] = "https://a.test, https://d.test"
	if c, _ = readConfig(env); len(c.origins) != 2 || c.origins[1] != "https://d.test" {
		t.Error(c.origins)
	}
	delete(good, "REDIS_URL")
	delete(good, "API_URL")
	if _, err = readConfig(env); err == nil || !strings.Contains(err.Error(), "REDIS_URL, API_URL") {
		t.Error(err)
	}
}
