package httpapi

import (
	"crypto/rand"
	"crypto/rsa"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"github.com/go-jose/go-jose/v4"
	"github.com/golang-jwt/jwt/v5"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/aranlucas/set-and-signal-unified/internal/ai"
	"github.com/aranlucas/set-and-signal-unified/internal/auth"
	"github.com/aranlucas/set-and-signal-unified/internal/config"
	"github.com/aranlucas/set-and-signal-unified/internal/oauth"
	"github.com/aranlucas/set-and-signal-unified/internal/presence"
	"github.com/aranlucas/set-and-signal-unified/internal/push"
	"github.com/aranlucas/set-and-signal-unified/internal/store"
)

const (
	testOrigin = "http://localhost:8080"
)

type testEnv struct {
	signer *rsa.PrivateKey
	t      *testing.T
	url    string
	st     *store.Store
	sess   *auth.Sessions
	srv    *Server
	client *http.Client
	bearer string // OAuth access token for u1
}

func newTestEnv(t *testing.T) *testEnv {
	t.Helper()
	return newTestEnvCfg(t, config.Config{
		Port: "0", Origin: testOrigin, PublicURL: testOrigin, RPName: "Set & Signal", SessionDays: 90,
	})
}

func newTestEnvCfg(t *testing.T, cfg config.Config) *testEnv {
	t.Helper()
	dir := t.TempDir()
	cfg.DataDir = dir
	cfg.DBPath = filepath.Join(dir, "opengym.db")
	if cfg.PublicURL == "" {
		cfg.PublicURL = cfg.Origin
	}

	st, err := store.Open(dir)
	if err != nil {
		t.Fatalf("store open: %v", err)
	}
	t.Cleanup(func() { _ = st.DB.Close() })
	sess, err := auth.NewSessions(dir, cfg.SessionDays)
	if err != nil {
		t.Fatalf("sessions: %v", err)
	}

	e := &testEnv{t: t, st: st, sess: sess}
	pres := presence.New()
	psh, err := push.New(dir, st, "mailto:test@localhost")
	if err != nil {
		t.Fatalf("push: %v", err)
	}
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	e.signer = key
	keys, err := (&jose.JSONWebKey{Key: &key.PublicKey, KeyID: "test", Algorithm: "RS256"}).MarshalJSON()
	if err != nil {
		t.Fatal(err)
	}
	jwks := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write(append(append([]byte(`{"keys":[`), keys...), ']', '}'))
	}))
	t.Cleanup(jwks.Close)
	oauthSrv := oauth.NewWithJWKS(cfg, st, sess, jwks.URL)
	e.srv = &Server{
		Cfg: cfg, ST: st, Sess: sess, Push: psh, Presence: pres,
		OAuth: oauthSrv,
	}
	ts := httptest.NewTestServer(t, Router(e.srv))
	e.client = ts.Client()
	e.url = ts.URL

	if err := st.CreateUser(store.User{ID: "u1", Name: "Alice"}); err != nil {
		t.Fatalf("seed user: %v", err)
	}
	if _, err := st.DB.Exec("INSERT INTO oidc_identities(provider,subject,user_id,created) VALUES ('shared','sub1','u1','')"); err != nil {
		t.Fatal(err)
	}
	token := jwt.NewWithClaims(jwt.SigningMethodRS256, jwt.MapClaims{"iss": oauth.Issuer, "aud": cfg.PublicURL + "/mcp", "exp": time.Now().Add(time.Hour).Unix(), "scope": "workset", "sub": "sub1"})
	token.Header["kid"] = "test"
	tok, err := token.SignedString(key)
	if err != nil {
		t.Fatalf("seed oauth token: %v", err)
	}
	e.bearer = tok
	return e
}

// cookieVal mints a session cookie for uid at their CURRENT session version,
// so tests stay valid across logout/all bumps.
func (e *testEnv) cookieVal(uid string) string {
	e.t.Helper()
	u, err := e.st.UserByID(uid)
	if err != nil || u == nil {
		e.t.Fatalf("cookie user %s: %v", uid, err)
	}
	val, _ := e.sess.Make(u.ID, u.SV)
	return val
}

// do issues a JSON request against the test server. authMode: "", "cookie",
// "bearer", or "raw:<literal Cookie header>".
func (e *testEnv) do(method, path, body, authMode string) (*http.Response, map[string]any) {
	e.t.Helper()
	var rd io.Reader
	if body != "" {
		rd = strings.NewReader(body)
	}
	req, err := http.NewRequest(method, e.url+path, rd)
	if err != nil {
		e.t.Fatalf("%s %s: %v", method, path, err)
	}
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	switch {
	case authMode == "cookie":
		req.Header.Set("Cookie", "gymsid="+e.cookieVal("u1"))
	case authMode == "admin":
		req.Header.Set("Cookie", "gymsid="+e.cookieVal("u1"))
	case authMode == "bearer":
		req.Header.Set("Authorization", "Bearer "+e.bearer)
	case strings.HasPrefix(authMode, "raw:"):
		req.Header.Set("Cookie", strings.TrimPrefix(authMode, "raw:"))
	}

	resp, err := e.client.Do(req)
	if err != nil {
		e.t.Fatalf("%s %s: %v", method, path, err)
	}
	defer func() { _ = resp.Body.Close() }()
	raw, _ := io.ReadAll(resp.Body)

	var m map[string]any
	if len(raw) > 0 && strings.Contains(resp.Header.Get("Content-Type"), "json") {
		if err := json.Unmarshal(raw, &m); err != nil {
			e.t.Fatalf("%s %s: non-object JSON body %q", method, path, raw)
		}
	}
	return resp, m
}

// getState fetches u1's state blob through GET /api/data.
func (e *testEnv) getState(authMode string) map[string]any {
	e.t.Helper()
	resp, body := e.do(http.MethodGet, "/api/data", "", authMode)
	if resp.StatusCode != 200 {
		e.t.Fatalf("GET /api/data = %d", resp.StatusCode)
	}
	state, _ := body["state"].(map[string]any)
	return state
}

func errOf(m map[string]any) string {
	s, _ := m["error"].(string)
	return s
}

// ---------- route-contract table ----------

func TestRouteContract(t *testing.T) {
	e := newTestEnv(t)

	cases := []struct {
		name         string
		method, path string
		body, auth   string
		status       int
		err          string // exact {"error": ...} when non-empty
		check        func(t *testing.T, resp *http.Response, body map[string]any)
	}{
		// public surface
		{
			"health is public", "GET", "/api/health", "", "", 200, "",
			func(t *testing.T, _ *http.Response, b map[string]any) {
				if b["ok"] != true || b["users"] != float64(1) {
					t.Fatalf("health body = %v", b)
				}
			},
		},
		{
			"config is public", "GET", "/api/config", "", "", 200, "",
			func(t *testing.T, _ *http.Response, b map[string]any) {
				if b["invite_only"] != nil {
					t.Fatalf("config body = %v", b)
				}
			},
		},
		{"unknown route is 404 not found", "GET", "/api/nope", "", "", 404, "not found", nil},

		// /api/me: cookie-only
		{"me unauthenticated", "GET", "/api/me", "", "", 401, "not signed in", nil},
		{"me rejects bearer (cookie-only upstream)", "GET", "/api/me", "", "bearer", 401, "not signed in", nil},
		{
			"me via cookie", "GET", "/api/me", "", "cookie", 200, "",
			func(t *testing.T, _ *http.Response, b map[string]any) {
				u, _ := b["user"].(map[string]any)
				if u["id"] != "u1" || u["name"] != "Alice" || u["admin"] != false {
					t.Fatalf("me body = %v", b)
				}
			},
		},

		// whole-state sync: GET accepts both credentials, PUT is cookie-only
		{"data GET unauthenticated", "GET", "/api/data", "", "", 401, "not signed in", nil},
		{
			"data GET via bearer", "GET", "/api/data", "", "bearer", 200, "",
			func(t *testing.T, _ *http.Response, b map[string]any) {
				if _, present := b["state"]; !present {
					t.Fatalf("data body missing state key: %v", b)
				}
			},
		},

		// granular edits: any credential
		{"routine unauthenticated", "POST", "/api/routine", `{}`, "", 401, "not signed in", nil},
		{"week unauthenticated", "POST", "/api/week", `{}`, "", 401, "not signed in", nil},
		{"dayplan unauthenticated", "POST", "/api/dayplan", `{}`, "", 401, "not signed in", nil},
		{"bodyweight unauthenticated", "POST", "/api/bodyweight", `{}`, "", 401, "not signed in", nil},
		{"settings unauthenticated", "POST", "/api/settings", `{}`, "", 401, "not signed in", nil},

		// auth flows
		{"logout-all unauthenticated", "POST", "/api/logout/all", "", "", 401, "not signed in", nil},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			resp, body := e.do(tc.method, tc.path, tc.body, tc.auth)
			if resp.StatusCode != tc.status {
				t.Fatalf("status = %d, want %d (body %v)", resp.StatusCode, tc.status, body)
			}
			if tc.err != "" && errOf(body) != tc.err {
				t.Fatalf("error = %q, want %q", errOf(body), tc.err)
			}
			if tc.check != nil {
				tc.check(t, resp, body)
			}
		})
	}
}

// ---------- logout ----------

func TestLogoutClearsCookie(t *testing.T) {
	e := newTestEnv(t)
	resp, body := e.do("POST", "/api/logout", "", "cookie")
	if resp.StatusCode != 200 || body["ok"] != true {
		t.Fatalf("logout = %d %v", resp.StatusCode, body)
	}
	sc := resp.Header.Get("Set-Cookie")
	if !strings.Contains(sc, "gymsid=;") || !strings.Contains(sc, "Max-Age=0") ||
		!strings.Contains(sc, "HttpOnly") || !strings.Contains(sc, "SameSite=Lax") ||
		!strings.Contains(sc, "Path=/") {
		t.Fatalf("clear Set-Cookie = %q", sc)
	}
}

func TestLogoutAllInvalidatesEveryCookie(t *testing.T) {
	e := newTestEnv(t)
	stale := "raw:gymsid=" + e.cookieVal("u1")

	resp, body := e.do("POST", "/api/logout/all", "", stale)
	if resp.StatusCode != 200 || body["ok"] != true {
		t.Fatalf("logout/all = %d %v", resp.StatusCode, body)
	}
	if !strings.Contains(resp.Header.Get("Set-Cookie"), "Max-Age=0") {
		t.Fatalf("logout/all Set-Cookie = %q", resp.Header.Get("Set-Cookie"))
	}

	// The pre-bump cookie is dead everywhere…
	if resp, b := e.do("GET", "/api/me", "", stale); resp.StatusCode != 401 {
		t.Fatalf("stale cookie me = %d %v", resp.StatusCode, b)
	}
	// …but a fresh mint at the new version still works.
	if resp, _ := e.do("GET", "/api/me", "", "cookie"); resp.StatusCode != 200 {
		t.Fatalf("fresh cookie me = %d", resp.StatusCode)
	}
}

func TestRouteContractAdminActivityPush(t *testing.T) {
	e := newTestEnv(t)

	cases := []struct {
		name         string
		method, path string
		body, auth   string
		status       int
		err          string
		asAdmin      bool // flip ADMIN_SUBS on before the request
	}{
		{"push public-key is public", "GET", "/api/push/public-key", "", "", 200, "", false},
		{"activity rejects bearer (cookie-only)", "POST", "/api/activity", `{"active":true}`, "bearer", 401, "not signed in", false},
		{"activity unauthenticated", "POST", "/api/activity", `{}`, "", 401, "not signed in", false},
		{"push subscribe rejects bearer", "POST", "/api/push/subscribe", `{"subscription":{}}`, "bearer", 401, "not signed in", false},
		{"push subscribe invalid payload", "POST", "/api/push/subscribe", `{"subscription":{"endpoint":"https://x"}}`, "cookie", 400, "", false},
		{"push unsubscribe rejects bearer", "POST", "/api/push/unsubscribe", `{}`, "bearer", 401, "not signed in", false},
		// Rest timers require a numeric duration within the supported range.
		{"rest-timer rejects nonnumeric seconds", "POST", "/api/push/rest-timer", `{"seconds":"soon"}`, "cookie", 400, "bad json", false},
		{"rest-timer requires seconds", "POST", "/api/push/rest-timer", `{}`, "cookie", 400, "", false},
		{"rest-timer cancel ok", "POST", "/api/push/rest-timer/cancel", `{}`, "cookie", 200, "", false},
		{"admin users unauthenticated", "GET", "/api/admin/users", "", "", 401, "not signed in", false},
		{"admin users rejects bearer", "GET", "/api/admin/users", "", "bearer", 401, "not signed in", false},
		{"admin users forbidden for non-admin session", "GET", "/api/admin/users", "", "cookie", 403, "forbidden", false},
		{"admin user drill-down unauthenticated", "GET", "/api/admin/user?id=u1", "", "", 401, "not signed in", false},
		{"admin disable unauthenticated", "POST", "/api/admin/user/disable", `{"id":"u1"}`, "", 401, "not signed in", false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if tc.asAdmin {
				e.srv.Cfg.AdminSubs = []string{"sub1"}
			}
			resp, body := e.do(tc.method, tc.path, tc.body, tc.auth)
			if resp.StatusCode != tc.status {
				t.Fatalf("status = %d, want %d (body %v)", resp.StatusCode, tc.status, body)
			}
			if tc.err != "" && errOf(body) != tc.err {
				t.Fatalf("error = %q, want %q", errOf(body), tc.err)
			}
		})
	}
}

func TestAdminUsersRowsAndDrillDown(t *testing.T) {
	e := newTestEnv(t)

	if err := e.st.MutateState("u1", func(raw jsontext.Value) (jsontext.Value, error) {
		return []byte(`{"unit":"lb","_ts":1724438400000,"routines":[{"id":"push","name":"Push Day","emoji":"💪","ex":[{},{}]},{"id":"pull","name":"Pull","emoji":"🧲"}],"bodyweight":[{"d":"2026-08-01","w":80}],"workouts":[{"d":"2026-08-20"},{"d":"2026-08-22"}]}`), nil
	}); err != nil {
		t.Fatal(err)
	}
	if err := e.st.UpsertPushSub(store.PushSub{Endpoint: "https://push.example/1", UserID: "u1", P256DH: "p", Auth: "a", Created: "2026-08-23T00:00:00Z"}); err != nil {
		t.Fatal(err)
	}
	e.srv.Cfg.AdminSubs = []string{"sub1"}

	resp, body := e.do("GET", "/api/admin/users", "", "admin")
	if resp.StatusCode != 200 {
		t.Fatalf("admin/users = %d %v", resp.StatusCode, body)
	}
	users, _ := body["users"].([]any)
	row := users[0].(map[string]any)
	lastSync, _ := row["lastSync"].(float64) // MutateState stamps its own _ts
	if lastSync == 0 {
		t.Fatalf("lastSync missing: %v", row)
	}
	if row["id"] != "u1" || row["workouts"] != float64(2) || row["lastWorkout"] != "2026-08-22" ||
		row["hasPush"] != true || row["live"] != nil ||
		row["disabled"] != false || row["admin"] != true || row["invitedBy"] != nil {
		t.Fatalf("admin row = %v", row)
	}
	if body["invite_only"] != nil || body["now"] == nil {
		t.Fatalf("envelope = %v", body)
	}

	// Drill-down reverses workouts and summarizes routines.
	resp, d := e.do("GET", "/api/admin/user?id=u1", "", "admin")
	if resp.StatusCode != 200 {
		t.Fatalf("admin/user = %d %v", resp.StatusCode, d)
	}
	ws, _ := d["workouts"].([]any)
	if len(ws) != 2 || ws[0].(map[string]any)["d"] != "2026-08-22" {
		t.Fatalf("drill-down workouts = %v", ws)
	}
	rs, _ := d["routines"].([]any)
	if rs[0].(map[string]any)["count"] != float64(2) || len(rs) != 2 {
		t.Fatalf("drill-down routines = %v", rs)
	}
	if d["unit"] != "lb" {
		t.Fatalf("drill-down unit = %v", d["unit"])
	}

	// Missing unit falls back to the new-profile default.
	if _, err := e.st.DB.Exec(`UPDATE user_state SET state = '{"_ts":5}' WHERE user_id = 'u1'`); err != nil {
		t.Fatal(err)
	}
	_, d = e.do("GET", "/api/admin/user?id=u1", "", "admin")
	if d["unit"] != "lb" {
		t.Fatalf("default unit = %v", d["unit"])
	}

	if resp, b := e.do("GET", "/api/admin/user?id=ghost", "", "admin"); resp.StatusCode != 404 || errOf(b) != "no such user" {
		t.Fatalf("unknown drill-down = %d %v", resp.StatusCode, b)
	}
}

func TestAdminDisable(t *testing.T) {
	e := newTestEnv(t)
	if err := e.st.CreateUser(store.User{ID: "boss", Name: "Boss"}); err != nil {
		t.Fatal(err)
	}
	if _, err := e.st.DB.Exec("INSERT INTO oidc_identities(provider,subject,user_id,created) VALUES ('shared','boss-sub','boss','')"); err != nil {
		t.Fatal(err)
	}
	e.srv.Cfg.AdminSubs = []string{"sub1", "boss-sub"}

	// Admin cannot disable an admin.
	if resp, b := e.do("POST", "/api/admin/user/disable", `{"id":"boss"}`, "admin"); resp.StatusCode != 400 || errOf(b) != "cannot disable an admin" {
		t.Fatalf("disable admin = %d %v", resp.StatusCode, b)
	}
	// Unknown id → 404.
	if resp, b := e.do("POST", "/api/admin/user/disable", `{"id":"ghost"}`, "admin"); resp.StatusCode != 404 || errOf(b) != "no such user" {
		t.Fatalf("disable ghost = %d %v", resp.StatusCode, b)
	}

	// Disabling a regular user works and drops their presence entry.
	if err := e.st.CreateUser(store.User{ID: "u2", Name: "Bob"}); err != nil {
		t.Fatal(err)
	}
	e.srv.Presence.Set("u2", presence.Info{Name: "live"})
	resp, b := e.do("POST", "/api/admin/user/disable", `{"id":"u2","disabled":true}`, "admin")
	if resp.StatusCode != 200 || b["ok"] != true || b["disabled"] != true {
		t.Fatalf("disable u2 = %d %v", resp.StatusCode, b)
	}
	u, _ := e.st.UserByID("u2")
	if u == nil || !u.Disabled {
		t.Fatalf("u2 not disabled: %+v", u)
	}
	if e.srv.Presence.Live("u2") != nil {
		t.Fatal("disabled user still live")
	}

	// Re-enable flips the flag back.
	resp, b = e.do("POST", "/api/admin/user/disable", `{"id":"u2","disabled":false}`, "admin")
	if resp.StatusCode != 200 || b["disabled"] != false {
		t.Fatalf("re-enable u2 = %d %v", resp.StatusCode, b)
	}
}

func TestActivityHeartbeat(t *testing.T) {
	e := newTestEnv(t)
	e.srv.Cfg.AdminSubs = []string{"sub1"}

	resp, body := e.do("POST", "/api/activity",
		`{"active":true,"name":" Squat ","exIdx":1,"exTotal":5,"setsDone":2,"setsTotal":15,"startedAt":1724430000000}`,
		"cookie")
	if resp.StatusCode != 200 || body["ok"] != true {
		t.Fatalf("activity = %d %v", resp.StatusCode, body)
	}
	live := e.srv.Presence.Live("u1")
	if live == nil || live.Name != " Squat " || live.ExIdx != 1 || live.ExTotal != 5 ||
		live.SetsDone != 2 || live.SetsTotal != 15 || live.StartedAt.UnixMilli() != 1724430000000 {
		t.Fatalf("presence after heartbeat = %+v", live)
	}

	// The admin dashboard sees it with millisecond stamps.
	_, users := e.do("GET", "/api/admin/users", "", "admin")
	row := users["users"].([]any)[0].(map[string]any)
	liveMap, _ := row["live"].(map[string]any)
	if liveMap == nil || liveMap["name"] != " Squat " || liveMap["updatedAt"] == nil {
		t.Fatalf("admin live view = %v", row["live"])
	}

	// active:false drops the entry.
	if resp, _ := e.do("POST", "/api/activity", `{"active":false}`, "cookie"); resp.StatusCode != 200 {
		t.Fatal("activity goodbye failed")
	}
	if e.srv.Presence.Live("u1") != nil {
		t.Fatal("presence survived goodbye")
	}
}

func TestPushSubscribeUnsubscribe(t *testing.T) {
	e := newTestEnv(t)

	resp, body := e.do("GET", "/api/push/public-key", "", "")
	if resp.StatusCode != 200 || body["key"] != e.srv.Push.PublicKey() {
		t.Fatalf("public-key = %d %v", resp.StatusCode, body)
	}

	sub := `{"subscription":{"endpoint":"https://push.example/sub1","keys":{"p256dh":"P","auth":"A"}}}`
	if resp, b := e.do("POST", "/api/push/subscribe", sub, "cookie"); resp.StatusCode != 200 || b["ok"] != true {
		t.Fatalf("subscribe = %d %v", resp.StatusCode, b)
	}
	subs, err := e.st.SubsByUser("u1")
	if err != nil || len(subs) != 1 || subs[0].Endpoint != "https://push.example/sub1" || subs[0].P256DH != "P" || subs[0].Auth != "A" {
		t.Fatalf("stored subs = %v %v", subs, err)
	}

	// Re-subscribing replaces the endpoint's keys.
	replacement := `{"subscription":{"endpoint":"https://push.example/sub1","keys":{"p256dh":"P2","auth":"A2"}}}`
	if resp, _ := e.do("POST", "/api/push/subscribe", replacement, "cookie"); resp.StatusCode != 200 {
		t.Fatal("re-subscribe failed")
	}
	if subs, err := e.st.SubsByUser("u1"); err != nil || len(subs) != 1 || subs[0].P256DH != "P2" || subs[0].Auth != "A2" {
		t.Fatalf("re-subscribe did not replace keys: %v, %v", subs, err)
	}

	// Unsubscribe only touches the caller's own endpoint; another user's
	// endpoint survives.
	if err := e.st.CreateUser(store.User{ID: "u9", Name: "Zoe"}); err != nil {
		t.Fatal(err)
	}
	if err := e.st.UpsertPushSub(store.PushSub{Endpoint: "https://push.example/zoe", UserID: "u9", P256DH: "z", Auth: "z", Created: "2026-08-23T00:00:00Z"}); err != nil {
		t.Fatal(err)
	}
	if resp, b := e.do("POST", "/api/push/unsubscribe", `{"endpoint":"https://push.example/zoe"}`, "cookie"); resp.StatusCode != 200 || b["ok"] != true {
		t.Fatalf("unsubscribe foreign = %d %v", resp.StatusCode, b)
	}
	if ok, _ := e.st.AnySubFor("u9"); !ok {
		t.Fatal("foreign sub was deleted")
	}
	if resp, _ := e.do("POST", "/api/push/unsubscribe", `{"endpoint":"https://push.example/sub1"}`, "cookie"); resp.StatusCode != 200 {
		t.Fatal("unsubscribe own failed")
	}
	if ok, _ := e.st.AnySubFor("u1"); ok {
		t.Fatal("own sub survived unsubscribe")
	}

	// Rest timers arm through the service seam without error.
	if resp, b := e.do("POST", "/api/push/rest-timer", `{"seconds":90}`, "cookie"); resp.StatusCode != 200 || b["ok"] != true {
		t.Fatalf("rest-timer = %d %v", resp.StatusCode, b)
	}
	if resp, b := e.do("POST", "/api/push/rest-timer", `{"seconds":45}`, "cookie"); resp.StatusCode != 200 {
		t.Fatalf("rest-timer numeric duration = %d %v", resp.StatusCode, b)
	}
	if resp, b := e.do("POST", "/api/push/rest-timer/cancel", `{}`, "cookie"); resp.StatusCode != 200 || b["ok"] != true {
		t.Fatalf("rest-timer cancel = %d %v", resp.StatusCode, b)
	}
}

// ---------- task 12: AI proxy ----------

func TestAIStatus(t *testing.T) {
	e := newTestEnv(t)

	// Public route; disabled until a key is wired.
	resp, body := e.do("GET", "/api/ai/status", "", "")
	if resp.StatusCode != 200 || body["enabled"] != false {
		t.Fatalf("status = %d %v", resp.StatusCode, body)
	}

	e.srv.Cfg.ZeroRouterModel = "openai/gpt-4o-mini"
	e.srv.AI = &ai.Client{APIKey: "", Model: e.srv.Cfg.ZeroRouterModel}
	_, body = e.do("GET", "/api/ai/status", "", "")
	if body["model"] != "openai/gpt-4o-mini" || body["enabled"] != false {
		t.Fatalf("status model/enabled = %v", body)
	}
}

func TestAINextWorkoutUnconfigured(t *testing.T) {
	e := newTestEnv(t)

	if resp, b := e.do("POST", "/api/ai/next-workout", `{"digest":{}}`, ""); resp.StatusCode != 401 || errOf(b) != "not signed in" {
		t.Fatalf("unauthenticated = %d %v", resp.StatusCode, b)
	}
	if resp, b := e.do("POST", "/api/ai/next-workout", `{"digest":{}}`, "bearer"); resp.StatusCode != 503 ||
		errOf(b) != "AI planning is not configured on this instance (set ZEROROUTER_API_KEY)" {
		t.Fatalf("unconfigured = %d %v", resp.StatusCode, b)
	}
}

func TestAINextWorkoutWithStub(t *testing.T) {
	e := newTestEnv(t)

	var called atomic.Int32
	mode := "" // success, provider error, or an invalid plan
	writeReply := func(w http.ResponseWriter, content string) {
		body, err := json.Marshal(map[string]any{
			"id":         "resp_test",
			"object":     "response",
			"created_at": 1,
			"status":     "completed",
			"model":      "test/model",
			"output": []map[string]any{{
				"id":     "msg_test",
				"type":   "message",
				"status": "completed",
				"role":   "assistant",
				"content": []map[string]any{{
					"type":        "output_text",
					"text":        content,
					"annotations": []any{},
				}},
			}},
		})
		if err != nil {
			t.Errorf("marshal response: %v", err)
			w.WriteHeader(http.StatusInternalServerError)
			return
		}
		_, _ = w.Write(body)
	}
	stub := httptest.NewTestServer(t, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		called.Add(1)
		switch mode {
		case "bad":
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = w.Write([]byte(`{"error":{"message":"rate limited"}}`))
		case "garbage":
			// A well-formed reply whose content has no braces at all.
			writeReply(w, "I cannot help with that.")
		case "invalid":
			writeReply(w, `{"summary":"Invalid plan","entries":[{"id":"squat","sets":99}]}`)
		case "fenced":
			writeReply(w, "```json\n{\"summary\":\"Plan\",\"entries\":[]}\n```")
		case "wrongType":
			writeReply(w, `{"summary":"Invalid plan","entries":[{"id":"squat","weight":"100"}]}`)
		case "unknown":
			writeReply(w, `{"summary":"Invalid plan","entries":[{"id":"squat","junk":true}]}`)
		case "empty":
			writeReply(w, `{"summary":"","entries":[]}`)

		default:
			reply, _ := json.Marshal(map[string]any{
				"summary": "Go easy today.",
				"entries": []map[string]any{
					{"id": "squat", "sets": 3, "reps": 5, "weight": 100},
					{"id": "plank", "sec": 60},
				},
			})
			content := string(reply)
			writeReply(w, content)
		}
	}))
	stubClient := stub.Client()
	e.srv.AI = &ai.Client{APIKey: "k", Model: "m", BaseURL: stub.URL, HTTP: stubClient}
	e.srv.Cfg.ZeroRouterModel = "m"

	// Structured Outputs decode directly into the validated response DTO.
	resp, body := e.do("POST", "/api/ai/next-workout", `{"digest":{"recent":["w1"]}}`, "cookie")
	if resp.StatusCode != 200 {
		t.Fatalf("next-workout = %d %v", resp.StatusCode, body)
	}
	sug := body["suggestion"].(map[string]any)
	if sug["summary"] != "Go easy today." {
		t.Fatalf("summary = %v", sug["summary"])
	}
	entries := sug["entries"].([]any)
	if len(entries) != 2 {
		t.Fatalf("entries = %v", entries)
	}
	first := entries[0].(map[string]any)
	if first["id"] != "squat" || first["weight"] != float64(100) {
		t.Fatalf("entry[0] = %v", first)
	}
	if body["model"] != "m" {
		t.Fatalf("model = %v", body["model"])
	}

	// Provider failure maps to 502 with the provider message; a non-JSON
	// reply maps to the generic 502.
	mode = "bad"
	if resp, b := e.do("POST", "/api/ai/next-workout", `{"digest":{}}`, "bearer"); resp.StatusCode != 502 || errOf(b) != "AI provider error: rate limited" {
		t.Fatalf("provider error = %d %v", resp.StatusCode, b)
	}
	mode = "garbage"
	if resp, b := e.do("POST", "/api/ai/next-workout", `{"digest":{}}`, "bearer"); resp.StatusCode != 502 ||
		errOf(b) != "AI reply was not valid JSON — try again" {
		t.Fatalf("garbage reply = %d %v", resp.StatusCode, b)
	}
	for _, test := range []struct{ mode, message string }{
		{"invalid", "AI reply failed validation — try again"},
		{"wrongType", "AI reply was not valid JSON — try again"},
		{"fenced", "AI reply was not valid JSON — try again"},
		{"unknown", "AI reply was not valid JSON — try again"},
		{"empty", "AI reply was empty — try again"},
	} {
		mode = test.mode
		resp, body := e.do("POST", "/api/ai/next-workout", `{"digest":{}}`, "bearer")
		if resp.StatusCode != 502 || errOf(body) != test.message {
			t.Fatalf("invalid plan %s = %d %v", mode, resp.StatusCode, body)
		}
	}

	mode = ""

	// Oversized digests are refused before any provider call.
	before := called.Load()
	big := strings.Repeat("x", 130000)
	if resp, b := e.do("POST", "/api/ai/next-workout", `{"digest":{"blob":"`+big+`"}}`, "bearer"); resp.StatusCode != 413 || errOf(b) != "digest too large" {
		t.Fatalf("oversized digest = %d %v", resp.StatusCode, b)
	}
	if got := called.Load() - before; got != 0 {
		t.Fatalf("provider was called for oversized digest (%d times)", got)
	}
}

func TestLegacyAdminDenied(t *testing.T) {
	e := newTestEnv(t)
	if _, err := e.st.DB.Exec("UPDATE users SET admin=1 WHERE id='u1'"); err != nil {
		t.Fatal(err)
	}
	for _, subs := range [][]string{nil, {"unrelated"}} {
		e.srv.Cfg.AdminSubs = subs
		if resp, _ := e.do("GET", "/api/admin/users", "", "cookie"); resp.StatusCode != 403 {
			t.Errorf("ADMIN_SUBS=%v: got %d, want 403", subs, resp.StatusCode)
		}
	}
}

func TestInviteRoutesRemoved(t *testing.T) {
	e := newTestEnv(t)
	e.srv.Cfg.AdminSubs = []string{"sub1"}
	for suffix, method := range map[string]string{"": "GET", "/new": "POST", "/revoke": "POST"} {
		if resp, _ := e.do(method, "/api/admin/invites"+suffix, "", "admin"); resp.StatusCode != 404 {
			t.Errorf("%s: got %d, want 404", suffix, resp.StatusCode)
		}
	}
}

// A browser session must never select the account for an Android request.
func TestNativeBearerIdentity(t *testing.T) {
	e := newTestEnv(t)
	if err := e.st.CreateUser(store.User{ID: "u2", Name: "Bob"}); err != nil {
		t.Fatal(err)
	}
	cookie := e.cookieVal("u2")
	router := Router(e.srv)
	request := func(method, path, token string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, strings.NewReader("{}"))
		req.AddCookie(&http.Cookie{Name: "gymsid", Value: cookie})
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		return w
	}
	for _, tc := range []struct{ path, want string }{
		{"/api/me", "u2"},
		{"/api/native/me", "u1"},
	} {
		w := request("GET", tc.path, e.bearer)
		var body userResponse
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &body) != nil || body.User.ID != tc.want {
			t.Errorf("%s: status %d user %q, want %q", tc.path, w.Code, body.User.ID, tc.want)
		}
	}
	for _, tc := range []struct{ method, path string }{
		{"GET", "/api/native/me"}, {"POST", "/api/workout/finalize"},
	} {
		for _, token := range []string{"", "invalid"} {
			w := request(tc.method, tc.path, token)
			if w.Code != 401 || !strings.HasPrefix(w.Header().Get("WWW-Authenticate"), "Bearer") {
				t.Errorf("%s with token present=%t: expected bearer challenge, got %d", tc.path, token != "", w.Code)
			}
		}
	}
	// A valid bearer reaches body validation without writing a workout.
	if w := request("POST", "/api/workout/finalize", e.bearer); w.Code != 400 {
		t.Errorf("expected invalid workout id, got %d", w.Code)
	}
	for _, path := range []string{"/api/convex/token", "/api/garmin/status"} {
		if w := request("GET", path, "invalid"); w.Code != 401 {
			t.Errorf("%s fell back to cookie: %d", path, w.Code)
		}
	}
}

// Even a request with no OAuth server configured must fail closed before
// touching the cookie session or the database.
func TestNativeBearerChallenge(t *testing.T) {
	router := Router(&Server{})
	for _, tc := range []struct{ method, path string }{
		{"GET", "/api/native/me"}, {"POST", "/api/workout/finalize"},
	} {
		for _, header := range []string{"", "Bearer invalid"} {
			req := httptest.NewRequest(tc.method, tc.path, nil)
			req.AddCookie(&http.Cookie{Name: "gymsid", Value: "ignored"})
			if header != "" {
				req.Header.Set("Authorization", header)
			}
			w := httptest.NewRecorder()
			router.ServeHTTP(w, req)
			if w.Code != 401 || !strings.HasPrefix(w.Header().Get("WWW-Authenticate"), "Bearer") {
				t.Errorf("%s: expected bearer challenge, got %d %v", tc.path, w.Code, w.Header())
			}
		}
	}
}
