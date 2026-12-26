package main

import (
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json/v2"
	"maps"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/go-jose/go-jose/v4"
	"github.com/golang-jwt/jwt/v5"

	"github.com/aranlucas/set-and-signal-unified/internal/config"
	"github.com/aranlucas/set-and-signal-unified/internal/oauth"
)

// localAuth answers for the shared Auth service. Web sign-in uses a fixed
// address, so RoundTrip redirects it here; the Garmin connection and the Garmin
// Worker use GARMIN_AUTH_ISSUER, where the same handler listens. Each web sign-in
// also saves an MCP token for that person as DATA_DIR/<subject>.token, and
// /garmin-token?sub= answers with a token for the Garmin Worker.
type localAuth struct {
	key  *rsa.PrivateKey
	cfg  config.Config
	next http.RoundTripper
}

func (a localAuth) sign(issuer, audience, subject string, extra jwt.MapClaims) (string, error) {
	now := time.Now()
	claims := jwt.MapClaims{"iss": issuer, "aud": audience, "sub": subject, "iat": now.Unix(), "exp": now.Add(time.Hour).Unix()}
	maps.Copy(claims, extra)
	token := jwt.NewWithClaims(jwt.SigningMethodRS256, claims)
	token.Header["kid"] = "verify"
	return token.SignedString(a.key)
}

func (a localAuth) garminToken(subject string) (string, error) {
	return a.sign(a.cfg.GarminIssuer, a.cfg.GarminResource, subject, jwt.MapClaims{"scope": "garmin:access"})
}

// tokens exchanges a sign-in code. The code is the subject to sign in as.
func (a localAuth) tokens(r *http.Request) (map[string]string, error) {
	subject := r.FormValue("code")
	if r.FormValue("resource") != "" {
		access, err := a.garminToken(subject)
		return map[string]string{"access_token": access, "refresh_token": "local", "token_type": "Bearer"}, err
	}
	sum := sha256.Sum256([]byte("nonce:" + r.FormValue("code_verifier")))
	token, err := a.sign(oauth.Issuer, a.cfg.PublicURL+"/mcp", subject, jwt.MapClaims{"scope": oauth.ScopeRead})
	if err != nil {
		return nil, err
	}
	if err := os.WriteFile(filepath.Join(a.cfg.DataDir, filepath.Base(subject)+".token"), []byte(token), 0o600); err != nil {
		return nil, err
	}
	id, err := a.sign(oauth.Issuer, a.cfg.SharedClientID, subject, jwt.MapClaims{"nonce": hex.EncodeToString(sum[:])})
	return map[string]string{"access_token": subject, "id_token": id}, err
}

func (a localAuth) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	var body any = struct{}{}
	switch strings.TrimPrefix(r.URL.Path, "/api/auth") {
	case "/jwks":
		body = jose.JSONWebKeySet{Keys: []jose.JSONWebKey{{Key: &a.key.PublicKey, KeyID: "verify", Algorithm: "RS256", Use: "sig"}}}
	case "/oauth2/register":
		body = map[string]string{"client_id": "local"}
	case "/oauth2/authorize":
		query := url.Values{"code": {"garmin-watch"}, "state": {r.FormValue("state")}}
		http.Redirect(w, r, r.FormValue("redirect_uri")+"?"+query.Encode(), http.StatusFound)
		return
	case "/oauth2/token":
		tokens, err := a.tokens(r)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		body = tokens
	case "/garmin-token":
		token, err := a.garminToken(r.FormValue("sub"))
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		body = token
	case "/oauth2/userinfo":
		body = map[string]string{"sub": strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")}
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.MarshalWrite(w, body)
}

func (a localAuth) RoundTrip(r *http.Request) (*http.Response, error) {
	if !strings.HasPrefix(r.URL.String(), oauth.Issuer) {
		return a.next.RoundTrip(r)
	}
	w := httptest.NewRecorder()
	a.ServeHTTP(w, r)
	return w.Result(), nil
}

// TestVerifyServe runs the real server until SIGTERM for the verify skill
// (.agents/skills/verify). It is skipped unless VERIFY_SERVE is set.
func TestVerifyServe(t *testing.T) {
	if os.Getenv("VERIFY_SERVE") == "" {
		t.Skip("VERIFY_SERVE not set")
	}
	cfg := config.Load()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	auth := localAuth{key: key, cfg: cfg, next: http.DefaultTransport}
	http.DefaultTransport = auth

	issuer, err := url.Parse(cfg.GarminIssuer)
	if err != nil {
		t.Fatal(err)
	}
	listener, err := net.Listen("tcp", issuer.Host)
	if err != nil {
		t.Fatal(err)
	}
	server := &http.Server{Handler: auth, ReadHeaderTimeout: time.Second}
	go func() { _ = server.Serve(listener) }()
	defer func() { _ = server.Close() }()

	listenHost = "127.0.0.1"
	if err := run(); err != nil {
		t.Fatal(err)
	}
}
