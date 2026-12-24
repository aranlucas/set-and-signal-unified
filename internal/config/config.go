// Package config parses environment variables into a Config, mirroring the
// upstream server.js environment block (PORT, DATA_DIR, ORIGIN, ...).
package config

import (
	"os"
	"path/filepath"
	"strings"
)

const (
	// sessionDays is the session cookie lifetime.
	sessionDays = 90
	// zeroRouterModel lets ZeroRouter pick the model.
	zeroRouterModel = "auto"
)

// Config carries every runtime setting the server needs. Field names map 1:1
// to upstream server.js variables (lines 13–33).
type Config struct {
	Port, DataDir, Origin string
	// PublicURL is the externally reachable base URL of this API (no trailing
	// slash). Used as the MCP resource origin. Defaults to Origin.
	PublicURL                      string
	AdminSubs                      []string
	SessionDays                    int
	ZeroRouterKey, ZeroRouterModel string
	DBPath                         string
	ConvexURL                      string
	GarminIssuer, GarminResource   string

	SharedClientID, SharedClientSecret string
}

func env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

// Load reads configuration from the process environment with upstream defaults.
func Load() Config {
	dataDir := env("DATA_DIR", "/data")

	adminSubs := []string{}
	for s := range strings.SplitSeq(os.Getenv("ADMIN_SUBS"), ",") {
		if s = strings.TrimSpace(s); s != "" {
			adminSubs = append(adminSubs, s)
		}
	}

	origin := env("ORIGIN", "http://localhost:8080")
	return Config{
		ConvexURL:      os.Getenv("CONVEX_URL"),
		GarminIssuer:   env("GARMIN_AUTH_ISSUER", "https://auth.aranlucas.workers.dev/api/auth"),
		GarminResource: env("GARMIN_MCP_RESOURCE", "https://garmin-mcp.aranlucas.workers.dev/mcp"),
		Port:           env("PORT", "3000"),
		DataDir:        dataDir,
		DBPath:         env("DB_PATH", filepath.Join(dataDir, "opengym.db")),

		Origin:          origin,
		PublicURL:       strings.TrimRight(env("PUBLIC_URL", origin), "/"),
		AdminSubs:       adminSubs,
		SessionDays:     sessionDays,
		ZeroRouterKey:   os.Getenv("ZEROROUTER_API_KEY"),
		ZeroRouterModel: zeroRouterModel,

		SharedClientID: os.Getenv("SHARED_AUTH_CLIENT_ID"), SharedClientSecret: os.Getenv("SHARED_AUTH_CLIENT_SECRET"),
	}
}
