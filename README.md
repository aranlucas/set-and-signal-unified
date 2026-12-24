<p align="center">
  <img src="web/public/icon-512.png" alt="Set & Signal icon" width="112" />
</p>

# Set & Signal

[![CI](https://github.com/aranlucas/set-and-signal-unified/actions/workflows/ci.yml/badge.svg)](https://github.com/aranlucas/set-and-signal-unified/actions/workflows/ci.yml)
[![Android and Garmin](https://github.com/aranlucas/set-and-signal-unified/actions/workflows/consolidated-apps.yml/badge.svg)](https://github.com/aranlucas/set-and-signal-unified/actions/workflows/consolidated-apps.yml)
[![License](https://img.shields.io/github/license/aranlucas/set-and-signal-unified)](LICENSE)

Set & Signal is a self-hostable workout planner and training log. Plan sessions
on the web, record sets on the web or an Android phone, review history, send
workouts to a Garmin watch, and ask an AI assistant about your training over MCP.

This repository is the intended successor to
[aranlucas/set-and-signal](https://github.com/aranlucas/set-and-signal); until the
production cutover, the live service still deploys from that repository.
[What has been ported](docs/set-and-signal-sync.md) records how the two compare.

## What is here

| Path                 | What it is                                                                                    |
| -------------------- | --------------------------------------------------------------------------------------------- |
| `cmd/`, `internal/`  | Go API: accounts, shared OIDC, JWT + MCP, push, reminders, Garmin grants. Embeds the web app. |
| `web/`               | React/Vite web app and the Convex functions that store training records.                      |
| `apps/android`       | Native Android app (Expo). Works offline without an account; can sign in and sync.            |
| `apps/garmin`        | Garmin connector (Cloudflare Worker): Health/Activity data, FIT files, Training API, MCP.     |
| `packages/training`  | Shared TypeScript training rules: units, progression, workout records, Garmin compilation.    |
| `packages/exercises` | Generated exercise catalogue shared by Go, web tooling and Android.                           |

Identity and sessions live in SQLite; training records live in Convex. See
[docs/architecture.md](docs/architecture.md) for how the pieces connect.

**Names.** The product is called Set & Signal on every surface, including the
Android app's label. Two older names survive only as identifiers that existing
installs and data depend on: `fivefold` (the Android package `app.fivefold.lifts`,
its scheme, workspace and database, and the 5×5 progression policy) and `opengym`
(`cmd/opengym-api`, `opengym.db`, `opengym_plan`, `gym_state_v1`, and the OAuth
scope `workset`). Do not rename them without a migration.

**Status.** Each part has automated tests. The full product path (Go API →
Garmin connector → watch → recorded FIT back into history) has not been run
against a real Garmin account, and this repository has not been deployed to
production. See [ROADMAP.md](ROADMAP.md).

## Run locally

Requires Go 1.27+, Node.js 24+, pnpm 12+, a Convex deployment, and a [shared auth client](docs/shared-auth.md). The API refuses to start without `CONVEX_URL`; setup is in
[docs/convex.md](docs/convex.md).

```bash
pnpm install --frozen-lockfile
pnpm dev
```

`pnpm dev` runs `dev:api` and `dev:web` through
[Portless](https://github.com/vercel-labs/portless): the web app at
`https://set-and-signal.localhost`, the API at `https://api.set-and-signal.localhost`.
The API reads `CONVEX_URL` from `web/.env.local` and stores data in `./data`. The
first run may ask for `sudo` to bind port 443 and trust a local certificate. Vite
proxies `/api`, `/.well-known` and `/mcp` to the API, so OAuth callbacks,
cookies and MCP all use the web origin.

For a fresh Convex deployment, run `pnpm exec convex dev` from `web` and follow
[docs/convex.md](docs/convex.md) to set `AUTH_ISSUER` and `AUTH_JWKS`. Keep
`web/.env.local`, signing keys and provider credentials out of Git.

The other apps start separately:

```bash
pnpm dev:android   # Metro for apps/android (see apps/android/README.md)
pnpm dev:garmin    # local Garmin Worker (see apps/garmin/README.md)
```

## Check

CI runs these; [CONTRIBUTING.md](CONTRIBUTING.md) has the full list.

```bash
go test -race ./...
go vet ./...
pnpm check:shared
pnpm check:android
pnpm check:garmin
pnpm --dir web lint
pnpm --dir web test
pnpm --dir web build
```

`pnpm build:android` exports the Android JavaScript bundle, not a signed APK.

## Configuration

`.env.example` lists every variable the Go API reads. The ones most people need:

| Variable                                              | Why it matters                                                                                                    |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `CONVEX_URL`                                          | Required hosted training deployment.                                                                              |
| `DATA_DIR` / `DB_PATH`                                | Persistent SQLite, session, push and signing-key storage.                                                         |
| `PUBLIC_URL` / `ORIGIN`                               | Browser origin for callbacks and MCP; use a reachable HTTPS URL in production.                                    |
| `SHARED_AUTH_CLIENT_ID` / `SHARED_AUTH_CLIENT_SECRET` | Required confidential web client.                                                                                 |
| `ADMIN_SUBS`                                          | Comma-separated shared auth user IDs.                                                                             |
| `ZEROROUTER_API_KEY` / `ZEROROUTER_MODEL`             | Optional AI workout planning. ZeroRouter keeps prompts and replies about 14 days; see [SECURITY.md](SECURITY.md). |

## Documentation

- [Architecture](docs/architecture.md) — how the apps, API and storage fit together.
- [Data model](docs/data-model.md) — who owns which data and how writes sync.
- [Convex](docs/convex.md) — setting up the training backend.
- [Product](docs/product.md) and [web design](docs/design.md) — what the product does and how the web app looks.
- [Planning with equipment and time](docs/session-planning.md), [i18n](docs/i18n.md), [lint policy](docs/lint-policy.md).
- [Railway deployment](.railway/README.md), [Android](apps/android/README.md), [Garmin connector](apps/garmin/README.md).
- [Roadmap](ROADMAP.md).

## Licence and privacy

Licensed under the [GNU AGPL v3 or later](LICENSE). Attribution is in
[NOTICE.md](NOTICE.md) and imported source revisions in
[PROVENANCE.json](PROVENANCE.json). Report vulnerabilities as described in
[SECURITY.md](SECURITY.md).

Training records are scoped to each account, but whoever operates a deployment
controls the API, the Convex project and the data volume. Review `SECURITY.md`
before exposing an instance to other users.
