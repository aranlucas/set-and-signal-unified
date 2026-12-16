package oauth

import (
	"crypto/rand"
	"crypto/rsa"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/aranlucas/set-and-signal-unified/internal/auth"
	"github.com/aranlucas/set-and-signal-unified/internal/config"
	"github.com/aranlucas/set-and-signal-unified/internal/store"
	"github.com/go-jose/go-jose/v4"
	"github.com/golang-jwt/jwt/v5"
)

func TestShared(t *testing.T) {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	other, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	keys, err := (&jose.JSONWebKey{Key: &key.PublicKey, KeyID: "test", Use: "sig"}).MarshalJSON()
	if err != nil {
		t.Fatal(err)
	}
	jwks := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write(append(append([]byte(`{"keys":[`), keys...), ']', '}'))
	}))
	defer jwks.Close()
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = st.DB.Close() }()
	if err := st.CreateUser(store.User{ID: "local", Name: "test"}); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec("INSERT INTO oidc_identities(provider,subject,user_id,created) VALUES ('shared','subject','local','')"); err != nil {
		t.Fatal(err)
	}
	s := NewWithJWKS(config.Config{PublicURL: "https://example.org", SharedClientID: "web"}, st, nil, jwks.URL)
	for _, tc := range []struct {
		name, field string
		value       any
	}{
		{"valid", "scope", "openid workset"},
		{"wrong audience", "aud", "other"},
		{"issuer", "iss", "https://auth.aranlucas.workers.dev/api/auth/"},
		{"RS384", "", nil},
		{"expired", "exp", 1},
		{"missing expiry", "exp", nil},
		{"scope", "scope", "workset2"},
		{"unmapped", "sub", "local"},
		{"signature", "", nil},
		{"disabled", "", nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			claims := jwt.MapClaims{"iss": "https://auth.aranlucas.workers.dev/api/auth", "aud": "https://example.org/mcp", "exp": time.Now().Add(time.Minute).Unix(), "scope": "workset", "sub": "subject"}
			if tc.field != "" {
				claims[tc.field] = tc.value
			}
			if tc.name == "disabled" {
				if _, err := st.DB.Exec("UPDATE users SET disabled=1"); err != nil {
					t.Fatal(err)
				}
			}
			signer := key
			if tc.name == "signature" {
				signer = other
			}
			method := jwt.SigningMethodRS256
			if tc.name == "RS384" {
				method = jwt.SigningMethodRS384
			}
			tok := jwt.NewWithClaims(method, claims)
			tok.Header["kid"] = "test"
			raw, err := tok.SignedString(signer)
			if err != nil {
				t.Fatal(err)
			}
			info, err := s.VerifyBearer(t.Context(), raw)
			if tc.name == "valid" {
				if err != nil || info.UserID != "local" {
					t.Fatal(info, err)
				}
			} else if err == nil {
				t.Fatal("unexpected access")
			}
		})
	}
}
func TestBrowserBinding(t *testing.T) {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	keys, err := (&jose.JSONWebKey{Key: &key.PublicKey, KeyID: "test", Use: "sig"}).MarshalJSON()
	if err != nil {
		t.Fatal(err)
	}
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path == "/jwks" {
			_, _ = fmt.Fprintf(w, `{"keys":[%s]}`, keys)
			return
		}
		nonce := binding("nonce", r.FormValue("code_verifier"))
		if r.FormValue("code") == "bad" {
			nonce = "other"
		}
		method := jwt.SigningMethodRS256
		issuer := "https://auth.aranlucas.workers.dev/api/auth"
		switch r.FormValue("code") {
		case "issuer":
			issuer += "/"
		case "RS384":
			method = jwt.SigningMethodRS384
		}
		tok := jwt.NewWithClaims(method, jwt.MapClaims{"iss": issuer, "aud": "web", "sub": "subject", "exp": time.Now().Add(time.Minute).Unix(), "nonce": nonce})
		raw, err := tok.SignedString(key)
		if err != nil {
			t.Error(err)
			return
		}
		_, _ = fmt.Fprintf(w, `{"access_token":"unused","id_token":"%s"}`, raw)
	}))
	defer provider.Close()
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = st.DB.Close() }()
	if err := st.CreateUser(store.User{ID: "local", Name: "test"}); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec("INSERT INTO oidc_identities(provider,subject,user_id,created) VALUES ('shared','subject','local','')"); err != nil {
		t.Fatal(err)
	}
	sess, err := auth.NewSessions(t.TempDir(), 1)
	if err != nil {
		t.Fatal(err)
	}
	s := NewWithJWKS(config.Config{PublicURL: "https://example.org", SharedClientID: "web", SharedClientSecret: "fixture"}, st, sess, provider.URL+"/jwks")
	s.client.Endpoint.TokenURL = provider.URL + "/token"
	start := httptest.NewRecorder()
	s.login(start, httptest.NewRequest("GET", "/api/auth/login", nil))
	location, err := start.Result().Location()
	if err != nil {
		t.Fatal(err)
	}
	q := location.Query()
	if q.Get("code_challenge_method") != "S256" || q.Get("nonce") == "" || q.Get("scope") != "openid profile email" {
		t.Fatal("expected PKCE and OIDC")
	}
	for _, tc := range []struct {
		name, code string
		want       int
	}{{"foreign browser", "ok", 400},
		{"wrong nonce", "bad", 401},
		{"wrong issuer", "issuer", 401},
		{"wrong algorithm", "RS384", 401},
		{"valid", "ok", 303}} {
		t.Run(tc.name, func(t *testing.T) {
			r := httptest.NewRequest("GET", callback+"?state="+q.Get("state")+"&code="+tc.code, nil)
			if tc.want != 400 {
				r.AddCookie(start.Result().Cookies()[0])
			}
			w := httptest.NewRecorder()
			s.finish(w, r)
			if w.Code != tc.want {
				t.Fatalf("got %d want %d", w.Code, tc.want)
			}
			issued := false
			for _, c := range w.Result().Cookies() {
				if c.Name == "gymsid" && c.HttpOnly && c.Secure {
					issued = true
				}
			}
			if issued != (tc.want == 303) {
				t.Fatal("unexpected session outcome")
			}
		})
	}
}
