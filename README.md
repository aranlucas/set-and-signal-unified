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
production cutover, the live service still deploys from that repository. The full path
from the Go API to a watch and back has not been run against a real Garmin account.

It holds the Go API (`cmd/`, `internal/`), the web app and Convex functions (`web/`),
the [Android app](apps/android/README.md), the
[Garmin connector](apps/garmin/README.md) and shared `packages/`.

## Run locally

Requires Go 1.27+, Node.js 24+ and pnpm 12+. The API needs a Convex deployment and a
shared sign-in client.

1. `pnpm install --frozen-lockfile`
2. From `web`, run `pnpm exec convex dev` to link a deployment. It writes
   `VITE_CONVEX_URL` to ignored `web/.env.local`. Add the same value there as
   `CONVEX_URL`, and set `PUBLIC_URL` there to `https://set-and-signal.localhost`.
3. From the root, create the signing key and print its public JWKS:
   `DATA_DIR="$PWD/data" go run ./cmd/opengym-convex-key`
4. From `web`, use `pnpm exec convex env set` to set `AUTH_ISSUER` (exactly the
   API's `PUBLIC_URL`) and `AUTH_JWKS` (the printed value), then run
   `pnpm exec convex dev --once`.
5. In the [Auth operator](https://auth.aranlucas.workers.dev/account/operator),
   create a confidential web client: `client_secret_basic`, authorization code with
   PKCE, scopes `openid profile email`, callback
   `https://set-and-signal.localhost/api/auth/callback`. Save
   `SHARED_AUTH_CLIENT_ID` and `SHARED_AUTH_CLIENT_SECRET` in the `/set-and-signal`
   folder of Infisical.
6. Run `pnpm dev` and open `https://set-and-signal.localhost`.

API data goes to `./data`. The first run of
[Portless](https://github.com/vercel-labs/portless) may ask for `sudo` to bind port
443 and trust a local certificate. `pnpm dev:api` runs under `varlock`: [.env.schema](.env.schema) loads the API's secrets from the `/set-and-signal` folder of our Infisical and its Convex settings from `web/.env.local`. Without Infisical access, set `NO_INFISICAL=true` and put the values in an ignored root `.env.local`. Keep `web/.env.local`, signing keys and provider
credentials out of Git. `pnpm dev:android` and `pnpm dev:garmin` start the other apps.

Only people linked to a shared Auth account can sign in. On an empty installation, start
the API once, then create a local profile in its SQLite database:

```sql
INSERT INTO users(id,name,created) VALUES(lower(hex(randomblob(16))), 'Display Name', datetime('now')) RETURNING id;
```

Back up SQLite, stop writes, and run [link-user.sql](docs/link-user.sql) once per
verified pair of Auth user ID and local ID. It rolls back until you change its final
statement in a local copy. Never infer a link from email or display name.

Run `pnpm check` before a pull request; see [CONTRIBUTING.md](CONTRIBUTING.md).

## Configuration

`.env.example` lists every variable the Go API reads. In production, `PUBLIC_URL` and
`ORIGIN` must be the reachable HTTPS browser origin, `DATA_DIR` must be persistent, and
`ADMIN_SUBS` lists admins' shared Auth user IDs. `ZEROROUTER_API_KEY` turns on optional
AI planning; ZeroRouter keeps prompts and replies about 14 days. See the
[Railway guide](.railway/README.md) for deployment. Run `pnpm exec convex deploy` from
`web` before deploying an API or frontend change that depends on new functions.

## Licence and privacy

Licensed under the [GNU AGPL v3 or later](LICENSE). Attribution is in
[NOTICE.md](NOTICE.md) and imported source revisions in
[PROVENANCE.json](PROVENANCE.json). Report vulnerabilities as described in
[SECURITY.md](SECURITY.md).

Training records are scoped to each account, but whoever operates a deployment
controls the API, the Convex project and the data volume. Review `SECURITY.md`
before exposing an instance to other users.
