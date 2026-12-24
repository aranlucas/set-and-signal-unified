package config

import (
	"reflect"
	"testing"
)

func TestLoadDefaults(t *testing.T) {
	t.Setenv("PORT", "")
	t.Setenv("DATA_DIR", "")
	t.Setenv("ORIGIN", "")
	t.Setenv("PUBLIC_URL", "")
	t.Setenv("ADMIN_SUBS", "")
	t.Setenv("ZEROROUTER_API_KEY", "")
	t.Setenv("SHARED_AUTH_CLIENT_ID", "")
	t.Setenv("SHARED_AUTH_CLIENT_SECRET", "")

	got := Load()
	want := Config{
		Port:            "3000",
		DataDir:         "/data",
		DBPath:          "/data/opengym.db",
		Origin:          "http://localhost:8080",
		PublicURL:       "http://localhost:8080",
		AdminSubs:       []string{},
		SessionDays:     90,
		ZeroRouterKey:   "",
		ZeroRouterModel: "auto",
		GarminIssuer:    "https://auth.aranlucas.workers.dev/api/auth",
		GarminResource:  "https://garmin-mcp.aranlucas.workers.dev/mcp",
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("Load() = %+v, want %+v", got, want)
	}
}

func TestLoadOverrides(t *testing.T) {
	t.Setenv("PORT", "8081")
	t.Setenv("DATA_DIR", "/tmp/og")
	t.Setenv("ORIGIN", "https://gym.example.com")
	t.Setenv("ZEROROUTER_API_KEY", "sk-test")

	got := Load()
	if got.Port != "8081" || got.DataDir != "/tmp/og" ||
		got.Origin != "https://gym.example.com" || got.PublicURL != "https://gym.example.com" ||
		got.ZeroRouterKey != "sk-test" {
		t.Fatalf("unexpected config: %+v", got)
	}
}

func TestAdminSubs(t *testing.T) {
	t.Setenv("ADMIN_SUBS", " a , b,,c  ,")
	got := Load().AdminSubs
	want := []string{"a", "b", "c"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("AdminSubs = %q, want %q", got, want)
	}
}
