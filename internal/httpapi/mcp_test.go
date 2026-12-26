package httpapi

import (
	"bufio"
	"bytes"
	"encoding/json/v2"
	"io"
	"net/http"
	"net/http/httptest"

	"slices"
	"strings"
	"testing"
	"time"

	"github.com/aranlucas/set-and-signal-unified/internal/config"
	"github.com/golang-jwt/jwt/v5"
)

// ---------- task 13: MCP endpoint over streamable HTTP ----------

// rpc performs one JSON-RPC round-trip against /mcp carrying sid, returning
// the decoded response envelope. Handles both application/json replies and
// the SSE frames the SDK emits by default.
func (e *testEnv) rpc(t *testing.T, method, path string, body any, headers map[string]string) (*http.Response, map[string]any) {
	t.Helper()
	var rd io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		rd = bytes.NewReader(b)
	}
	req, err := http.NewRequest(method, e.url+path, rd)
	if err != nil {
		t.Fatal(err)
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Accept", "application/json, text/event-stream")
	}
	resp, err := e.client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }()
	raw, _ := io.ReadAll(resp.Body)

	var payload []byte
	if strings.Contains(resp.Header.Get("Content-Type"), "text/event-stream") {
		sc := bufio.NewScanner(bytes.NewReader(raw))
		sc.Buffer(make([]byte, 1024*1024), 4*1024*1024)
		for sc.Scan() {
			line := sc.Text()
			if after, ok := strings.CutPrefix(line, "data:"); ok {
				payload = []byte(strings.TrimSpace(after))
			}
		}
	} else {
		payload = raw
	}

	var m map[string]any
	if len(payload) > 0 {
		if err := json.Unmarshal(payload, &m); err != nil {
			// Auth middleware may return plain-text 401 bodies.
			if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
				return resp, map[string]any{"error": string(payload)}
			}
			t.Fatalf("non-JSON payload %q (%q): %v", payload, raw[:min(len(raw), 120)], err)
		}
	}
	return resp, m
}

func TestMCPContractToolsAndRoundTrip(t *testing.T) {
	e := newTestEnv(t)

	meta := map[string]any{
		"io.modelcontextprotocol/protocolVersion":    "2026-07-28",
		"io.modelcontextprotocol/clientInfo":         map[string]any{"name": "test-client", "version": "1"},
		"io.modelcontextprotocol/clientCapabilities": map[string]any{},
	}
	hdr := func(method, name string) map[string]string {
		h := map[string]string{
			"Authorization":        "Bearer " + e.bearer,
			"Origin":               testOrigin,
			"MCP-Protocol-Version": "2026-07-28",
			"Mcp-Method":           method,
		}
		if name != "" {
			h["Mcp-Name"] = name
		}
		return h
	}

	// Current MCP requests are standalone and include protocol metadata.
	_, listed := e.rpc(t, "POST", "/mcp", map[string]any{
		"jsonrpc": "2.0", "id": 2, "method": "tools/list",
		"params": map[string]any{"_meta": meta},
	}, hdr("tools/list", ""))
	listResult, _ := listed["result"].(map[string]any)
	if _, ok := listResult["ttlMs"]; !ok {
		t.Errorf("tools/list missing ttlMs cache hint: %v", listResult)
	}
	if _, ok := listResult["cacheScope"]; !ok {
		t.Errorf("tools/list missing cacheScope cache hint: %v", listResult)
	}
	tools, _ := listed["result"].(map[string]any)["tools"].([]any)
	names := map[string]bool{}
	toolByName := map[string]map[string]any{}
	orderedNames := make([]string, 0, len(tools))
	for _, tl := range tools {
		tool := tl.(map[string]any)
		name := tool["name"].(string)
		names[name] = true
		orderedNames = append(orderedNames, name)
		toolByName[name] = tool
		if _, ok := tool["outputSchema"].(map[string]any); !ok {
			t.Errorf("%s missing inferred outputSchema: %v", name, tool["outputSchema"])
		}
		input, ok := tool["inputSchema"].(map[string]any)
		if !ok || input["type"] != "object" {
			t.Errorf("%s inputSchema is not an object: %v", name, tool["inputSchema"])
		}
		if closed, ok := input["additionalProperties"].(bool); !ok || closed {
			t.Errorf("%s input schema is not explicitly closed: %v", name, input)
		}
	}
	if !slices.IsSorted(orderedNames) {
		t.Errorf("tools/list names are not sorted: %v", orderedNames)
	}
	for _, name := range []string{"search_exercises", "get_today", "get_training_digest", "get_routines", "preview_program", "get_bodyweight", "get_history", "get_workouts", "next_workout_suggestion", "get_strength_progress", "get_muscle_balance", "get_next_progression", "get_session_prescription"} {
		annotations, _ := toolByName[name]["annotations"].(map[string]any)
		if annotations["readOnlyHint"] != true {
			t.Errorf("%s annotations = %v, want readOnlyHint=true", name, annotations)
		}
	}
	for _, name := range []string{"set_program", "add_day_session", "remove_day_session", "log_bodyweight", "log_workout", "log_exercise_sets"} {
		annotations, _ := toolByName[name]["annotations"].(map[string]any)
		if annotations["readOnlyHint"] != false {
			t.Errorf("%s annotations = %v, want readOnlyHint=false", name, annotations)
		}
	}
	if toolByName["set_program"]["annotations"].(map[string]any)["destructiveHint"] != true {
		t.Errorf("set_program should advertise destructiveHint=true")
	}
	if toolByName["log_workout"]["annotations"].(map[string]any)["destructiveHint"] != true {
		t.Errorf("log_workout should advertise destructiveHint=true because ids can be replaced")
	}
	if toolByName["log_exercise_sets"]["annotations"].(map[string]any)["destructiveHint"] != true {
		t.Errorf("log_exercise_sets should advertise destructiveHint=true because same-day sessions are replaced")
	}
	if toolByName["next_workout_suggestion"]["annotations"].(map[string]any)["openWorldHint"] != true {
		t.Errorf("next_workout_suggestion should advertise openWorldHint=true")
	}
	setSchema := toolByName["set_program"]["inputSchema"].(map[string]any)
	setProperties := setSchema["properties"].(map[string]any)
	expectedRevision := setProperties["expectedRevision"].(map[string]any)
	if description, _ := expectedRevision["description"].(string); description == "" {
		t.Errorf("set_program expectedRevision is missing its description: %v", expectedRevision)
	}
	workoutSchema := toolByName["log_workout"]["inputSchema"].(map[string]any)
	workoutProperties := workoutSchema["properties"].(map[string]any)
	if description, _ := workoutProperties["workout"].(map[string]any)["description"].(string); description == "" {
		t.Errorf("log_workout input is missing its description: %v", workoutProperties["workout"])
	}
	for _, want := range []string{
		"search_exercises", "get_today", "get_training_digest",
		"get_routines", "set_program", "add_day_session", "remove_day_session",
		"preview_program",
		"get_bodyweight", "log_bodyweight",
		"get_history", "get_workouts", "log_workout", "log_exercise_sets",
		"next_workout_suggestion", "get_strength_progress", "get_muscle_balance", "get_next_progression",
		"get_session_prescription",
	} {
		if !names[want] {
			t.Errorf("tools/list missing %q (got %v)", want, names)
		}
	}
	for _, gone := range []string{
		"get_settings", "update_settings", "upsert_routine", "delete_routine",
		"get_week", "set_week", "get_day_plan", "set_day_plan",
		"delete_workout", "get_profile",
	} {
		if names[gone] {
			t.Errorf("tools/list still has pruned tool %q", gone)
		}
	}

	// search_exercises round-trip
	call := map[string]any{
		"jsonrpc": "2.0", "id": 3, "method": "tools/call",
		"params": map[string]any{
			"name":      "search_exercises",
			"arguments": map[string]any{"q": "bench press barbell", "limit": 5},
			"_meta":     meta,
		},
	}
	resp, called := e.rpc(t, "POST", "/mcp", call, hdr("tools/call", "search_exercises"))
	if resp.StatusCode != 200 {
		t.Fatalf("tools/call = %d %v", resp.StatusCode, called)
	}
	result, _ := called["result"].(map[string]any)
	if result["isError"] == true {
		t.Fatalf("tool errored: %v", result)
	}
	content, _ := result["content"].([]any)
	if len(content) == 0 {
		t.Fatalf("empty content: %v", result)
	}
	text, _ := content[0].(map[string]any)["text"].(string)
	if _, ok := result["structuredContent"]; !ok {
		t.Fatalf("structuredContent missing: %v", result)
	}
	var searchOut struct {
		Exercises []map[string]any `json:"exercises"`
	}
	if err := json.Unmarshal([]byte(text), &searchOut); err != nil {
		t.Fatalf("search payload: %v %q", err, text)
	}
	if !slices.ContainsFunc(searchOut.Exercises, func(exercise map[string]any) bool {
		return exercise["id"] == "0025" && exercise["n"] == "barbell bench press"
	}) {
		t.Fatalf("barbell bench press missing from hits: %v", searchOut.Exercises)
	}

	// Typed SDK validation rejects unknown fields as a recoverable tool error.
	_, invalid := e.rpc(t, "POST", "/mcp", map[string]any{
		"jsonrpc": "2.0", "id": 30, "method": "tools/call",
		"params": map[string]any{"name": "search_exercises", "arguments": map[string]any{"unexpected": true}, "_meta": meta},
	}, hdr("tools/call", "search_exercises"))
	invalidResult, _ := invalid["result"].(map[string]any)
	if invalidResult["isError"] != true {
		t.Fatalf("invalid input should be isError tool result: %v", invalid)
	}

	// log_bodyweight through MCP and confirm state change.
	var tsBefore float64
	if st := getStateRaw(t, e); st != nil {
		tsBefore, _ = st["_ts"].(float64)
	}
	call2 := map[string]any{
		"jsonrpc": "2.0", "id": 4, "method": "tools/call",
		"params": map[string]any{
			"name":      "log_bodyweight",
			"arguments": map[string]any{"w": 80.5, "d": "2026-08-26"},
			"_meta":     meta,
		},
	}
	resp, called = e.rpc(t, "POST", "/mcp", call2, hdr("tools/call", "log_bodyweight"))
	if resp.StatusCode != 200 {
		t.Fatalf("log_bodyweight = %d %v", resp.StatusCode, called)
	}
	state := getStateRaw(t, e)
	if state == nil {
		t.Fatal("nil state")
	}
	bw, _ := state["bodyweight"].([]any)
	if len(bw) == 0 {
		t.Fatalf("bodyweight not logged: %v", state["bodyweight"])
	}
	tsAfter, _ := state["_ts"].(float64)
	if tsAfter == 0 || tsAfter <= tsBefore {
		t.Fatalf("_ts not bumped: before=%v after=%v", tsBefore, tsAfter)
	}
}

func TestMCPModernProtocolDiscoverIsStateless(t *testing.T) {
	e := newTestEnv(t)
	h := map[string]string{
		"Authorization":        "Bearer " + e.bearer,
		"Origin":               testOrigin,
		"MCP-Protocol-Version": "2026-07-28",
		"Mcp-Method":           "server/discover",
	}
	resp, discover := e.rpc(t, "POST", "/mcp", map[string]any{
		"jsonrpc": "2.0", "id": 1, "method": "server/discover",
		"params": map[string]any{"_meta": map[string]any{
			"io.modelcontextprotocol/protocolVersion":    "2026-07-28",
			"io.modelcontextprotocol/clientInfo":         map[string]any{"name": "modern-client", "version": "1"},
			"io.modelcontextprotocol/clientCapabilities": map[string]any{},
		}},
	}, h)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("modern discover = %d %v", resp.StatusCode, discover)
	}
	discoverResult, ok := discover["result"].(map[string]any)
	if !ok {
		t.Fatalf("modern discover result = %v", discover)
	}
	versions, _ := discoverResult["supportedVersions"].([]any)
	foundLatest := false
	for _, version := range versions {
		if version == "2026-07-28" {
			foundLatest = true
		}
	}
	if !foundLatest {
		t.Fatalf("modern discover supportedVersions = %v", versions)
	}
	if discoverResult["instructions"] == nil || !strings.Contains(strings.ToLower(discoverResult["instructions"].(string)), "preview") {
		t.Fatalf("modern discover instructions = %v", discoverResult["instructions"])
	}
	if got := resp.Header.Get("Mcp-Session-Id"); got != "" {
		t.Fatalf("modern stateless response issued session id %q", got)
	}

	// The per-request protocol metadata and HTTP header must agree.
	badHeader := map[string]string{
		"Authorization":        "Bearer " + e.bearer,
		"Origin":               testOrigin,
		"MCP-Protocol-Version": "2025-11-25",
		"Mcp-Method":           "server/discover",
	}
	badResp, _ := e.rpc(t, "POST", "/mcp", map[string]any{
		"jsonrpc": "2.0", "id": 11, "method": "server/discover",
		"params": map[string]any{"_meta": map[string]any{
			"io.modelcontextprotocol/protocolVersion":    "2026-07-28",
			"io.modelcontextprotocol/clientInfo":         map[string]any{"name": "modern-client", "version": "1"},
			"io.modelcontextprotocol/clientCapabilities": map[string]any{},
		}},
	}, badHeader)
	if badResp.StatusCode != http.StatusBadRequest {
		t.Fatalf("mismatched modern protocol header = %d, want 400", badResp.StatusCode)
	}

	// A modern call is standalone: it needs no initialize handshake or session
	// header and still returns the normal structured tool result.
	h["Mcp-Method"] = "tools/call"
	h["Mcp-Name"] = "get_bodyweight"
	resp, called := e.rpc(t, "POST", "/mcp", map[string]any{
		"jsonrpc": "2.0", "id": 2, "method": "tools/call",
		"params": map[string]any{"name": "get_bodyweight", "arguments": map[string]any{}, "_meta": map[string]any{
			"io.modelcontextprotocol/protocolVersion":    "2026-07-28",
			"io.modelcontextprotocol/clientInfo":         map[string]any{"name": "modern-client", "version": "1"},
			"io.modelcontextprotocol/clientCapabilities": map[string]any{},
		}},
	}, h)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("modern standalone call = %d %v", resp.StatusCode, called)
	}
	result, _ := called["result"].(map[string]any)
	if _, ok := result["structuredContent"]; !ok || result["isError"] == true {
		t.Fatalf("modern standalone result = %v", result)
	}
}

func TestMCPProgramPreviewGuardAndAnalytics(t *testing.T) {
	e := newTestEnv(t)
	headers := map[string]string{"Authorization": "Bearer " + e.bearer, "Origin": testOrigin}
	program := map[string]any{"routines": []any{map[string]any{"name": "MCP Preview", "ex": []any{}}}}
	call := func(t *testing.T, id int, name string, args map[string]any) map[string]any {
		t.Helper()
		_, response := e.rpc(t, "POST", "/mcp", map[string]any{"jsonrpc": "2.0", "id": id, "method": "tools/call", "params": map[string]any{"name": name, "arguments": args}}, headers)
		result, ok := response["result"].(map[string]any)
		if !ok {
			t.Fatalf("%s response = %v", name, response)
		}
		return result
	}

	// The fixture starts as a document without a revision. Establish a
	// first guarded-write revision, then preview and race the next write.
	call(t, 0, "set_program", program)
	preview := call(t, 1, "preview_program", program)
	if preview["isError"] == true {
		t.Fatalf("preview errored: %v", preview)
	}
	structured, ok := preview["structuredContent"].(map[string]any)
	if !ok {
		t.Fatalf("preview missing structuredContent: %v", preview)
	}
	revision, ok := structured["currentRevision"].(float64)
	if !ok {
		t.Fatalf("preview currentRevision = %v", structured["currentRevision"])
	}
	call(t, 2, "set_program", program)
	stale := call(t, 3, "set_program", map[string]any{"routines": program["routines"], "expectedRevision": revision})
	if stale["isError"] != true {
		t.Fatalf("stale set_program should be recoverable isError: %v", stale)
	}
	content, _ := stale["content"].([]any)
	if len(content) != 1 {
		t.Fatalf("stale set_program missing conflict details: %v", stale)
	}
	message, _ := content[0].(map[string]any)["text"].(string)
	if !strings.Contains(message, "training data revision conflict") {
		t.Fatalf("stale set_program returned the wrong error: %q", message)
	}

	strength := call(t, 4, "get_strength_progress", map[string]any{"exerciseId": "barbell-bench-press"})
	if strength["isError"] == true || strength["structuredContent"] == nil {
		t.Fatalf("strength structured result = %v", strength)
	}
	balance := call(t, 5, "get_muscle_balance", map[string]any{"days": 30})
	if balance["isError"] == true || balance["structuredContent"] == nil {
		t.Fatalf("muscle balance structured result = %v", balance)
	}
}

// getStateRaw fetches u1's full state blob via bearer-authenticated
// GET /api/data.
func getStateRaw(t *testing.T, e *testEnv) map[string]any {
	t.Helper()
	req, _ := http.NewRequest("GET", e.url+"/api/data", nil)
	req.Header.Set("Authorization", "Bearer "+e.bearer)
	resp, err := e.client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }()
	raw, _ := io.ReadAll(resp.Body)
	var m struct {
		State map[string]any `json:"state"`
	}
	_ = json.Unmarshal(raw, &m)
	return m.State
}

func TestMCPCookiesRejected(t *testing.T) {
	e := newTestEnv(t)

	// A valid session cookie is NOT an MCP credential.
	req, _ := http.NewRequest("POST", e.url+"/mcp", strings.NewReader(
		`{"jsonrpc":"2.0","id":1,"method":"server/discover","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientInfo":{"name":"test-client","version":"1"},"io.modelcontextprotocol/clientCapabilities":{}}}}`))
	req.Header.Set("Cookie", "gymsid="+e.cookieVal("u1"))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("MCP-Protocol-Version", "2026-07-28")
	req.Header.Set("Mcp-Method", "server/discover")
	resp, err := e.client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }()
	raw, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != 401 {
		t.Fatalf("cookie discover = %d %s", resp.StatusCode, raw)
	}
	wa := resp.Header.Get("WWW-Authenticate")
	if !strings.Contains(wa, "resource_metadata=") {
		t.Fatalf("missing WWW-Authenticate resource_metadata: %q", wa)
	}
}

func TestMCPBearerChallenges(t *testing.T) {
	e := newTestEnv(t)
	meta := map[string]any{
		"io.modelcontextprotocol/protocolVersion":    "2026-07-28",
		"io.modelcontextprotocol/clientInfo":         map[string]any{"name": "test-client", "version": "1"},
		"io.modelcontextprotocol/clientCapabilities": map[string]any{},
	}
	listTools := map[string]any{"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": map[string]any{"_meta": meta}}
	sign := func(scope string, expiry *jwt.NumericDate) string {
		t.Helper()
		token, err := jwt.NewWithClaims(jwt.SigningMethodRS256, jwt.MapClaims{
			"sub": "sub1", "iss": "https://auth.aranlucas.workers.dev/api/auth", "aud": testOrigin + "/mcp", "scope": scope, "exp": expiry,
		}).SignedString(e.signer)
		if err != nil {
			t.Fatal(err)
		}
		return token
	}
	for _, tc := range []struct {
		name, authorization, authError string
		status                         int
	}{
		{"missing", "", "", http.StatusUnauthorized},
		{"other scheme", "Basic other", "", http.StatusUnauthorized},
		{"invalid", "bearer not-a-token", "invalid_token", http.StatusUnauthorized},
		{"expired", "Bearer " + sign("workset", jwt.NewNumericDate(time.Now().Add(-time.Hour))), "invalid_token", http.StatusUnauthorized},
		{"missing expiration", "Bearer " + sign("workset", nil), "invalid_token", http.StatusUnauthorized},
		{"insufficient scope", "Bearer " + sign("openid", jwt.NewNumericDate(time.Now().Add(time.Hour))), "insufficient_scope", http.StatusForbidden},
		{"workset only", "Bearer " + sign("workset", jwt.NewNumericDate(time.Now().Add(time.Hour))), "", http.StatusOK},
	} {
		t.Run(tc.name, func(t *testing.T) {
			resp, _ := e.rpc(t, http.MethodPost, "/mcp", listTools,
				map[string]string{"Authorization": tc.authorization, "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "tools/list"})
			if resp.StatusCode != tc.status {
				t.Errorf("status = %d, want %d", resp.StatusCode, tc.status)
			}
			want := "Bearer "
			if tc.authError != "" {
				want += `error="` + tc.authError + `", `
			}
			want += `resource_metadata="` + testOrigin + `/.well-known/oauth-protected-resource", scope="workset"`
			if tc.status == http.StatusOK {
				if got := resp.Header.Get("WWW-Authenticate"); got != "" {
					t.Errorf("authenticated request got a challenge: %q", got)
				}
				return
			}
			if got := resp.Header.Values("WWW-Authenticate"); !slices.Equal(got, []string{want}) {
				t.Errorf("WWW-Authenticate = %q, want %q", got, want)
			}
		})
	}
}

func TestMCPTokenLookupFailureDoesNotChallenge(t *testing.T) {
	e := newTestEnv(t)
	if err := e.st.DB.Close(); err != nil {
		t.Fatal(err)
	}
	req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, e.url+"/mcp", nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Authorization", "Bearer "+e.bearer)
	resp, err := e.client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }()
	if challenge := resp.Header.Get("WWW-Authenticate"); resp.StatusCode != http.StatusInternalServerError || challenge != "" {
		t.Fatalf("status = %d, WWW-Authenticate = %q", resp.StatusCode, challenge)
	}
}

func TestOAuthMetadata(t *testing.T) {
	e := newTestEnv(t)
	for _, path := range []string{"/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"} {
		t.Run(path, func(t *testing.T) {
			resp, err := e.client.Get(e.url + path)
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = resp.Body.Close() }()
			var prm struct {
				Resource string   `json:"resource"`
				Issuers  []string `json:"authorization_servers"`
				Scopes   []string `json:"scopes_supported"`
			}
			if err := json.UnmarshalRead(resp.Body, &prm); err != nil {
				t.Fatal(err)
			}
			if resp.StatusCode != http.StatusOK || prm.Resource != testOrigin+"/mcp" ||
				!slices.Equal(prm.Issuers, []string{"https://auth.aranlucas.workers.dev/api/auth"}) || !slices.Equal(prm.Scopes, []string{"workset"}) {
				t.Fatalf("metadata = %d %+v", resp.StatusCode, prm)
			}
		})
	}

	resp2, err := e.client.Get(e.url + "/.well-known/oauth-authorization-server")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = resp2.Body.Close() }()
	if resp2.StatusCode != 404 {
		t.Fatal("local authorization server still advertised")
	}
}

func TestMCPBrowserCORS(t *testing.T) {
	router := Router(&Server{})
	request := func(method string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, "/mcp", nil)
		req.Header.Set("Origin", "https://assistant.example")
		if method == "OPTIONS" {
			req.Header.Set("Access-Control-Request-Method", "POST")
			req.Header.Set("Access-Control-Request-Headers", "authorization,content-type,mcp-protocol-version,mcp-session-id,last-event-id,mcp-method,mcp-name,mcp-param-id")
		}
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		if w.Header().Get("Access-Control-Allow-Origin") != "*" || w.Header().Get("Access-Control-Allow-Credentials") != "" {
			t.Errorf("%s: expected CORS without credentials", method)
		}
		return w
	}
	preflight := request("OPTIONS")
	if preflight.Code != 204 {
		t.Fatalf("preflight status %d", preflight.Code)
	}
	for _, header := range []string{"Authorization", "Content-Type", "MCP-Protocol-Version", "MCP-Session-Id", "Last-Event-ID", "MCP-Method", "MCP-Name", "Mcp-Param-Id"} {
		if !strings.Contains(preflight.Header().Get("Access-Control-Allow-Headers"), header) {
			t.Errorf("missing allowed header %s", header)
		}
	}
	for _, method := range []string{"GET", "POST", "DELETE"} {
		if !strings.Contains(preflight.Header().Get("Access-Control-Allow-Methods"), method) {
			t.Errorf("missing method %s", method)
		}
		w := request(method)
		if w.Code != 401 || w.Header().Get("WWW-Authenticate") == "" || !strings.Contains(w.Header().Get("Access-Control-Expose-Headers"), "WWW-Authenticate") {
			t.Errorf("%s: expected exposed bearer challenge, got %d %v", method, w.Code, w.Header())
		}
	}
}

func (e *testEnv) mcpToolError(t *testing.T, tool string, arguments map[string]any) string {
	t.Helper()
	_, reply := e.rpc(t, "POST", "/mcp", map[string]any{
		"jsonrpc": "2.0", "id": 1, "method": "tools/call",
		"params": map[string]any{"name": tool, "arguments": arguments},
	}, map[string]string{"Authorization": "Bearer " + e.bearer})
	result, _ := reply["result"].(map[string]any)
	content, _ := result["content"].([]any)
	if result["isError"] != true || len(content) != 1 {
		t.Fatalf("%s accepted invalid input: %v", tool, reply)
	}
	return content[0].(map[string]any)["text"].(string)
}

// An assistant can only correct its call when the message names the field and the rule.
func TestMCPValidationErrorsArePlain(t *testing.T) {
	e := newTestEnv(t)
	routines := func(ex map[string]any) []any {
		return []any{map[string]any{"name": "Push", "ex": []any{ex}}}
	}
	for _, test := range []struct {
		tool      string
		arguments map[string]any
		want      string
	}{
		{"log_bodyweight", map[string]any{"w": -5}, "w must be 20 or greater"},
		{"log_bodyweight", map[string]any{"w": 80, "d": "20-12-2026"}, "d must be a date in YYYY-MM-DD format"},
		{"preview_program", map[string]any{"routines": []any{}}, "routines must contain at least 1 item"},
		{"preview_program", map[string]any{"routines": routines(map[string]any{"id": "0025", "sets": 99})}, "routine 0: ex[0].sets must be 12 or less"},
		{"set_program", map[string]any{"routines": routines(map[string]any{"id": "0025"}), "week": map[string]any{"7": []any{}}}, "week[7] must be one of [0 1 2 3 4 5 6]"},
		{"add_day_session", map[string]any{"iso": "2026-12-20", "routineId": "push", "start": "25:00"}, "start must be a time in HH:MM format"},
	} {
		// Only the test store adds this prefix: hosted servers keep training data in Convex.
		if got := strings.TrimPrefix(e.mcpToolError(t, test.tool, test.arguments), "store: mutate state u1: "); got != test.want {
			t.Errorf("%s %v = %q, want %q", test.tool, test.arguments, got, test.want)
		}
	}
}

// `pnpm dev` serves the API at a *.localhost name, over a loopback connection.
// Any other name on a loopback connection may be a rebound DNS record.
func TestMCPAnswersOnTheDevelopmentName(t *testing.T) {
	for _, test := range []struct {
		publicURL, host string
		want            int
	}{
		{"https://set-and-signal.localhost", "api.set-and-signal.localhost", http.StatusOK},
		{"http://verify.localhost:8123", "verify.localhost:8123", http.StatusOK},
		{"http://verify.localhost:8123", "verify.localhost:9123", http.StatusForbidden},
		{"http://verify.localhost:8123", "other.localhost:8123", http.StatusForbidden},
		{"http://verify.localhost:8123", "verify.localhost.example:8123", http.StatusForbidden},
		{"http://verify.localhost:8123", "attacker.example", http.StatusForbidden},
		{testOrigin, "api.set-and-signal.localhost", http.StatusForbidden},
		{testOrigin, "attacker.example", http.StatusForbidden},
	} {
		e := newTestEnvCfg(t, config.Config{Port: "0", Origin: test.publicURL, SessionDays: 90})
		server := httptest.NewServer(Router(e.srv))
		defer server.Close()
		request, err := http.NewRequest("POST", server.URL+"/mcp", strings.NewReader(`{"jsonrpc":"2.0","id":1,"method":"tools/list"}`))
		if err != nil {
			t.Fatal(err)
		}
		request.Host = test.host
		request.Header = http.Header{"Authorization": {"Bearer " + e.bearer}, "Content-Type": {"application/json"}, "Accept": {"application/json, text/event-stream"}}
		response, err := http.DefaultClient.Do(request)
		if err != nil {
			t.Fatal(err)
		}
		_ = response.Body.Close()
		if response.StatusCode != test.want {
			t.Errorf("Host %s = %d, want %d", test.host, response.StatusCode, test.want)
		}
	}
}
