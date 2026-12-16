package oauth

import (
	"crypto/rand"
	"crypto/rsa"
	"fmt"
	"github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2"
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
func browserProvider(t *testing.T) *httptest.Server {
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
		if r.URL.Path == "/userinfo" {
			switch r.Header.Get("Authorization") {
			case "Bearer ok":
				fmt.Fprint(w, `{"sub":"subject","name":"Test"}`)
			case "Bearer mismatch":
				fmt.Fprint(w, `{"sub":"another"}`)
			default:
				w.WriteHeader(401)
			}
			return
		}
		client, secret, ok := r.BasicAuth()
		if r.FormValue("client_secret") != "" || !ok || client != "web" || secret != "fixture" {
			w.WriteHeader(401)
			fmt.Fprint(w, `{"error":"invalid_client"}`)
			return
		}
		if r.FormValue("code") == "missing" {
			fmt.Fprint(w, `{"access_token":"ok"}`)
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
		_, _ = fmt.Fprintf(w, `{"access_token":"%s","id_token":"%s"}`, r.FormValue("code"), raw)
	}))
	t.Cleanup(provider.Close)
	return provider
}
func configureBrowserProvider(t *testing.T, s *Server, provider *httptest.Server) {
	s.client.Endpoint.TokenURL = provider.URL + "/token"
	s.provider = (&oidc.ProviderConfig{IssuerURL: Issuer, UserInfoURL: provider.URL + "/userinfo"}).NewProvider(t.Context())
}
func TestBrowserSubject(t *testing.T) {
	provider := browserProvider(t)
	s := NewWithJWKS(config.Config{PublicURL: "https://example.org", SharedClientID: "web", SharedClientSecret: "fixture"}, nil, nil, provider.URL+"/jwks")
	configureBrowserProvider(t, s, provider)
	for _, code := range []string{"ok", "mismatch", "bad", "missing", "issuer", "RS384"} {
		t.Run(code, func(t *testing.T) {
			sub, err := s.browserSubject(t.Context(), code, "verifier")
			if code == "ok" {
				if err != nil || sub != "subject" {
					t.Fatal("expected verified subject")
				}
			} else if err == nil || sub != "" {
				t.Fatal("unexpected identity")
			}
		})
	}
	t.Run("body credentials", func(t *testing.T) {
		client := s.client
		client.Endpoint.AuthStyle = oauth2.AuthStyleInParams
		_, err := client.Exchange(t.Context(), "ok", oauth2.VerifierOption("verifier"))
		if rejection, ok := err.(*oauth2.RetrieveError); !ok || rejection.ErrorCode != "invalid_client" {
			t.Fatal("expected invalid_client")
		}
	})
}

func TestBrowserBinding(t *testing.T) {
	provider := browserProvider(t)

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
	configureBrowserProvider(t, s, provider)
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
		{"wrong subject", "mismatch", 401}, {"missing ID token", "missing", 401}, {"wrong nonce", "bad", 401},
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
