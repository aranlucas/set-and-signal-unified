package oauth

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/aranlucas/set-and-signal-unified/internal/auth"
	"github.com/aranlucas/set-and-signal-unified/internal/config"
	"github.com/aranlucas/set-and-signal-unified/internal/store"
)

func TestPasskeyResumeCompletesBoundPKCEFlowOnceAfterConsent(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.DB.Close() })
	user := store.User{ID: "native-user"}
	if err := st.CreateUser(user); err != nil {
		t.Fatal(err)
	}
	sessions := &auth.Sessions{Secret: []byte("fixture-secret"), Days: 1}
	s := New(config.Config{PublicURL: "https://product.example"}, st, sessions)
	redirect := "fivefold://oauth"
	if err := st.SaveOAuthClient(store.OAuthClient{ClientID: "android", RedirectURIs: []string{redirect}, GrantTypes: []string{"authorization_code", "refresh_token"}, TokenEndpointAuthMethod: "none"}); err != nil {
		t.Fatal(err)
	}
	challenge := pkceS256(strings.Repeat("v", 43))
	q := url.Values{"client_id": {"android"}, "redirect_uri": {redirect}, "response_type": {"code"}, "code_challenge_method": {"S256"}, "code_challenge": {challenge}, "state": {"native-state"}}
	w := httptest.NewRecorder()
	s.authorize(w, httptest.NewRequest("GET", "https://product.example/oauth/authorize?"+q.Encode(), nil))
	destination, _ := url.Parse(w.Header().Get("Location"))
	pendingState := destination.Query().Get("state")
	if w.Code != 302 || pendingState == "" {
		t.Fatalf("no pending authorization: %d %s", w.Code, w.Body.String())
	}
	// The authorize response binds the pending login to this browser.
	binding := w.Result().Cookies()
	if len(binding) != 1 || binding[0].Name != loginCookieName(pendingState) {
		t.Fatalf("pending login not bound to the browser: %v", binding)
	}
	login := httptest.NewRecorder()
	s.loginPage(login, httptest.NewRequest("GET", "https://product.example/oauth/login?state="+pendingState, nil))
	if login.Code != 200 || !strings.Contains(login.Body.String(), "Continue with a passkey") {
		t.Fatal("passkey-only installation cannot sign in")
	}
	attempt := func(authenticated, sameBrowser bool) *httptest.ResponseRecorder {
		r := httptest.NewRequest("GET", "https://product.example/oauth/resume?state="+pendingState, nil)
		if authenticated {
			cookie, _ := sessions.Make(user.ID, user.SV)
			r.AddCookie(&http.Cookie{Name: "gymsid", Value: cookie})
		}
		if sameBrowser {
			r.AddCookie(binding[0])
		}
		w := httptest.NewRecorder()
		s.resumeSession(w, r)
		return w
	}
	if got := attempt(false, true); got.Code != 401 {
		t.Fatalf("anonymous resume: %d", got.Code)
	}
	// A signed-in browser that did not start the authorization cannot resume it.
	if got := attempt(true, false); got.Code != 400 || strings.Contains(got.Header().Get("Location"), "consent") {
		t.Fatalf("foreign browser resumed the authorization: %d %s", got.Code, got.Header().Get("Location"))
	}
	resumed := attempt(true, true)
	if resumed.Code != 302 || strings.Contains(resumed.Header().Get("Location"), "code=") {
		t.Fatalf("resume issued a code without approval: %d %s", resumed.Code, resumed.Header().Get("Location"))
	}
	signedIn := func(r *http.Request) *http.Request {
		cookie, _ := sessions.Make(user.ID, user.SV)
		r.AddCookie(&http.Cookie{Name: "gymsid", Value: cookie})
		return r
	}
	page := httptest.NewRecorder()
	s.consentPage(page, signedIn(httptest.NewRequest("GET", "https://product.example"+resumed.Header().Get("Location"), nil)))
	consent, _ := url.Parse(resumed.Header().Get("Location"))
	token := consentToken.FindStringSubmatch(page.Body.String())
	if page.Code != 200 || token == nil {
		t.Fatalf("consent page after resume: %d %s", page.Code, page.Body.String())
	}
	form := url.Values{"state": {consent.Query().Get("state")}, "token": {token[1]}, "decision": {"allow"}}
	approval := httptest.NewRequest("POST", "https://product.example/oauth/consent", strings.NewReader(form.Encode()))
	approval.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	completed := httptest.NewRecorder()
	s.consentDecision(completed, signedIn(approval))
	u, _ := url.Parse(completed.Header().Get("Location"))
	if completed.Code != 302 || u.Scheme != "fivefold" || u.Query().Get("state") != "native-state" || u.Query().Get("code") == "" {
		t.Fatalf("incorrect native redirect: %d %s", completed.Code, completed.Header().Get("Location"))
	}
	code, err := st.TakeOAuthCode(hashSecret(u.Query().Get("code")))
	if err != nil || code == nil || code.CodeChallenge != challenge || code.UserID != user.ID || code.Exp < time.Now().Unix() {
		t.Fatalf("unbound PKCE code: %+v %v", code, err)
	}
	if got := attempt(true, true); got.Code != 400 {
		t.Fatalf("replayed pending authorization: %d", got.Code)
	}
}
