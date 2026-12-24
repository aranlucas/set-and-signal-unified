package httpapi

import (
	"context"
	"encoding/json/v2"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/aranlucas/set-and-signal-unified/internal/garmin"
	"github.com/aranlucas/set-and-signal-unified/internal/store"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// recoveryConnector is a Garmin connector that knows each caller only by the
// access token it issued, as the real one does.
type recoveryConnector struct {
	mu     sync.Mutex
	ranges []string // "token start..end" for every recovery read that arrived
	fail   bool
}

func (c *recoveryConnector) reads() []string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return slices.Clone(c.ranges)
}

func newRecoveryEnv(t *testing.T) (*testEnv, *recoveryConnector) {
	t.Helper()
	e := newTestEnv(t)
	if err := e.st.CreateUser(store.User{ID: "u2", Name: "Bob"}); err != nil {
		t.Fatal(err)
	}
	c := &recoveryConnector{}
	server := mcp.NewServer(&mcp.Implementation{Name: "fake Garmin", Version: "1"}, nil)
	server.AddResource(&mcp.Resource{URI: "garmin://account", Name: "account"}, func(context.Context, *mcp.ReadResourceRequest) (*mcp.ReadResourceResult, error) {
		return &mcp.ReadResourceResult{Contents: []*mcp.ResourceContents{{URI: "garmin://account", Text: `{"userId":"garmin-user"}`}}}, nil
	})
	server.AddTool(&mcp.Tool{Name: "get_garmin_recovery", InputSchema: map[string]any{"type": "object"}}, func(_ context.Context, r *mcp.CallToolRequest) (*mcp.CallToolResult, error) {
		var input struct {
			Start string `json:"startDate"`
			End   string `json:"endDate"`
		}
		if err := json.Unmarshal(r.Params.Arguments, &input); err != nil {
			return nil, err
		}
		token := strings.TrimPrefix(r.Extra.Header.Get("Authorization"), "Bearer ")
		c.mu.Lock()
		defer c.mu.Unlock()
		c.ranges = append(c.ranges, token+" "+input.Start+".."+input.End)
		if c.fail {
			return &mcp.CallToolResult{IsError: true}, nil
		}
		return &mcp.CallToolResult{StructuredContent: map[string]any{"data": map[string]any{"owner": token}}}, nil
	})
	handler := mcp.NewStreamableHTTPHandler(func(*http.Request) *mcp.Server { return server }, &mcp.StreamableHTTPOptions{Stateless: true, JSONResponse: true})
	issuer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/oauth2/register":
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusCreated)
			_, _ = w.Write([]byte(`{"client_id":"product-client"}`))
		case "/oauth2/token":
			_ = r.ParseForm()
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"access_token":"token-` + r.Form.Get("code") + `","refresh_token":"refresh","token_type":"Bearer","expires_in":3600}`))
		case "/mcp":
			handler.ServeHTTP(w, r)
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
	return e, c
}

// link connects uid's Garmin account; the connector will know it as "token-<uid>".
func link(t *testing.T, e *testEnv, uid string) {
	t.Helper()
	destination, err := e.srv.Garmin.Begin(t.Context(), store.User{ID: uid}, "browser")
	if err != nil {
		t.Fatal(err)
	}
	u, err := url.Parse(destination)
	if err != nil {
		t.Fatal(err)
	}
	if err := e.srv.Garmin.Finish(t.Context(), u.Query().Get("state"), uid, "browser", ""); err != nil {
		t.Fatal(err)
	}
}

func TestGarminRecoveryIsReadOnlyForTheSignedInAccount(t *testing.T) {
	e, connector := newRecoveryEnv(t)
	const path = "/api/garmin/recovery?start=2026-11-26&end=2026-12-23"
	bob := "raw:gymsid=" + e.cookieVal("u2")
	link(t, e, "u1")

	if resp, _ := e.do(http.MethodGet, path, "", ""); resp.StatusCode != http.StatusUnauthorized {
		t.Errorf("signed out = %d", resp.StatusCode)
	}
	// Naming the other account must not select it.
	if resp, body := e.do(http.MethodGet, path+"&uid=u1&userId=u1", "", bob); resp.StatusCode != http.StatusConflict {
		t.Errorf("unconnected account = %d %v", resp.StatusCode, body)
	}
	if reads := connector.reads(); len(reads) != 0 {
		t.Fatalf("connector was asked for someone without a connection: %v", reads)
	}

	link(t, e, "u2")
	for uid, auth := range map[string]string{"u1": "cookie", "u2": bob} {
		resp, body := e.do(http.MethodGet, path, "", auth)
		if resp.StatusCode != http.StatusOK || body["owner"] != "token-"+uid {
			t.Errorf("%s read %d %v", uid, resp.StatusCode, body)
		}
	}
}

func TestGarminRecoveryRange(t *testing.T) {
	e, connector := newRecoveryEnv(t)
	link(t, e, "u1")
	for name, c := range map[string]struct {
		start, end string
		status     int
	}{
		"one day":                {"2026-12-23", "2026-12-23", 200},
		"31 days":                {"2026-12-01", "2026-12-31", 200},
		"31 days over leap day":  {"2028-02-01", "2028-03-02", 200},
		"a date still to come":   {"2099-01-01", "2099-01-02", 200}, // the user's day can be ahead of the server's
		"32 days":                {"2026-12-01", "2027-01-01", 400},
		"years":                  {"2000-01-01", "2026-12-23", 400},
		"reversed":               {"2026-12-23", "2026-12-22", 400},
		"day that doesn't exist": {"2026-02-29", "2026-03-01", 400},
		"timestamp":              {"2026-12-01T00:00:00Z", "2026-12-02", 400},
		"missing end":            {"2026-12-01", "", 400},
	} {
		before := len(connector.reads())
		resp, body := e.do(http.MethodGet, "/api/garmin/recovery?start="+url.QueryEscape(c.start)+"&end="+url.QueryEscape(c.end), "", "cookie")
		if resp.StatusCode != c.status {
			t.Errorf("%s = %d %v, want %d", name, resp.StatusCode, body, c.status)
		}
		reads := connector.reads()[before:]
		if c.status == 200 && !slices.Equal(reads, []string{"token-u1 " + c.start + ".." + c.end}) {
			t.Errorf("%s asked the connector %v, want the same range once", name, reads)
		}
		if c.status != 200 && len(reads) != 0 {
			t.Errorf("%s reached the connector: %v", name, reads)
		}
	}
}

// The page tells "not connected" from "request failed" by these statuses.
func TestGarminRecoveryFailureIsNotADisconnection(t *testing.T) {
	e, connector := newRecoveryEnv(t)
	const path = "/api/garmin/recovery?start=2026-12-22&end=2026-12-23"
	if resp, _ := e.do(http.MethodGet, path, "", "cookie"); resp.StatusCode != http.StatusConflict {
		t.Errorf("not connected = %d", resp.StatusCode)
	}
	link(t, e, "u1")
	connector.fail = true
	if resp, _ := e.do(http.MethodGet, path, "", "cookie"); resp.StatusCode != http.StatusBadGateway {
		t.Errorf("connector failure = %d", resp.StatusCode)
	}
}
