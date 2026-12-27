package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestRoutes(t *testing.T) {
	h := routes("cgroup v2")
	for _, c := range []struct {
		method, path string
		code         int
	}{{"GET", "/health", 200}, {"POST", "/health", 405}, {"GET", "/", 404}, {"POST", "/run", 404}} {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest(c.method, c.path, nil))
		if w.Code != c.code {
			t.Errorf("%s %s: got %d, want %d", c.method, c.path, w.Code, c.code)
		}
		if c.code == http.StatusOK && !strings.Contains(w.Body.String(), "cgroup v2") {
			t.Errorf("body: %s", w.Body)
		}
	}
}
