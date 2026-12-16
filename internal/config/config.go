// Package config parses environment variables into a Config, mirroring the
// upstream server.js environment block (PORT, DATA_DIR, ORIGIN, ...).
package config

import (
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
)

// Config carries every runtime setting the server needs. Field names map 1:1
// to upstream server.js variables (lines 13–33).
type Config struct {
	Port, DataDir, Origin, RPName string
	// PublicURL is the externally reachable base URL of this API (no trailing
	// slash). Used as the MCP resource origin. Defaults to Origin.
	PublicURL                      string
	AdminSubs                      []string
	InviteOnly                     bool
	SessionDays                    int
	OpenRouterKey, OpenRouterModel string
	DBPath                         string
	ConvexURL                      string
	GarminIssuer, GarminResource   string

	SharedClientID, SharedClientSecret string
}

var inviteTruthy = regexp.MustCompile(`(?i)^(1|true|yes|on)$`)

func env(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

// Load reads configuration from the process environment with upstream defaults.
func Load() Config {
	dataDir := env("DATA_DIR", "/data")

	sessionDays := 90
	if n, err := strconv.Atoi(env("SESSION_DAYS", "")); err == nil && n >= 1 {
		sessionDays = n
	} else if err == nil {
		sessionDays = 1 // clamp ≥ 1, matching Math.max(1, ...) upstream
	}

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
		RPName:          env("RP_NAME", "Set & Signal"),
		AdminSubs:       adminSubs,
		InviteOnly:      inviteTruthy.MatchString(os.Getenv("INVITE_ONLY")),
		SessionDays:     sessionDays,
		OpenRouterKey:   os.Getenv("OPENROUTER_API_KEY"),
		OpenRouterModel: env("OPENROUTER_MODEL", "openrouter/free"),

		SharedClientID: os.Getenv("SHARED_AUTH_CLIENT_ID"), SharedClientSecret: os.Getenv("SHARED_AUTH_CLIENT_SECRET"),
	}
}
