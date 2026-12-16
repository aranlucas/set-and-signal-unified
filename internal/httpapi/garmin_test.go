package httpapi

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/aranlucas/set-and-signal-unified/internal/garmin"
	"github.com/aranlucas/set-and-signal-unified/internal/store"
)

// The Garmin callback is public. It must only finish a connection in the
// browser that started it, or in a browser signed in to the starting account
// (Android finishes in a Custom Tab that holds the session, not the cookie).
func TestGarminCallbackOnlyFromTheStartingBrowserOrAccount(t *testing.T) {
	e := newTestEnv(t)
	if err := e.st.CreateUser(store.User{ID: "u2", Name: "Bob"}); err != nil {
		t.Fatal(err)
	}
	var exchanges atomic.Int32
	issuer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/oauth2/register":
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusCreated)
			_, _ = w.Write([]byte(`{"client_id":"product-client"}`))
		case "/oauth2/token":
			// Reaching the token exchange shows the callback passed the browser check.
			exchanges.Add(1)
			w.WriteHeader(http.StatusServiceUnavailable)
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(issuer.Close)
	service, err := garmin.New(e.st, []byte("fixture-encryption-secret"), issuer.URL, issuer.URL+"/mcp", testOrigin)
	if err != nil {
		t.Fatal(err)
	}
	e.srv.Garmin = service

	connect := func() (string, *http.Cookie) {
		t.Helper()
		resp, body := e.do(http.MethodPost, "/api/garmin/connect", "{}", "cookie")
		destination, _ := body["url"].(string)
		u, err := url.Parse(destination)
		if resp.StatusCode != http.StatusOK || err != nil || u.Query().Get("state") == "" {
			t.Fatalf("connect = %d %v", resp.StatusCode, body)
		}
		for _, c := range resp.Cookies() {
			if c.Name == "garmin_oauth" && c.Value != "" && c.HttpOnly && c.Path == "/api/garmin/callback" && c.SameSite == http.SameSiteLaxMode && c.MaxAge == 600 {
				return u.Query().Get("state"), c
			}
		}
		t.Fatalf("connect did not bind the browser: %v", resp.Cookies())
		return "", nil
	}
	callback := func(state, auth string) (int, string) {
		t.Helper()
		resp, body := e.do(http.MethodGet, "/api/garmin/callback?code=one-time-code&state="+url.QueryEscape(state), "", auth)
		return resp.StatusCode, errOf(body)
	}

	for name, auth := range map[string]string{
		"no binding":      "",
		"another account": "raw:gymsid=" + e.cookieVal("u2"),
	} {
		state, _ := connect()
		if status, message := callback(state, auth); status != http.StatusBadRequest || !strings.Contains(message, "another browser") {
			t.Errorf("%s: %d %q", name, status, message)
		}
	}
	if exchanges.Load() != 0 || service.Linked("u1") || service.Linked("u2") {
		t.Fatalf("foreign callback reached the token exchange %d times", exchanges.Load())
	}

	for name, auth := range map[string]func(*http.Cookie) string{
		"starting browser":         func(c *http.Cookie) string { return "raw:garmin_oauth=" + c.Value },
		"starting account session": func(*http.Cookie) string { return "raw:gymsid=" + e.cookieVal("u1") },
	} {
		before := exchanges.Load()
		state, cookie := connect()
		if status, message := callback(state, auth(cookie)); exchanges.Load() != before+1 || strings.Contains(message, "another browser") {
			t.Errorf("%s was refused: %d %q", name, status, message)
		}
	}
}
