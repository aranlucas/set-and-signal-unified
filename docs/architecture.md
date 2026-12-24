# Architecture

Set & Signal is one pnpm workspace and one Go module. The Go server embeds the
web app; the Android app and the Garmin connector are deployed separately.

## Repository map

```text
.
├── cmd/
│   ├── opengym-api/        # production server entry point
│   └── opengym-convex-key/ # creates the Convex signing key, prints its JWKS
├── internal/
│   ├── httpapi/            # routes, auth guards, static SPA, MCP transport
│   ├── training/           # typed training state, analytics, prescriptions
│   ├── garmin/             # product Garmin grant, PKCE connect, publication journal
│   ├── convex/             # Convex client and service tokens
│   ├── store/              # SQLite access and migrations
│   └── ...                 # auth, oauth, push, presence, ai, config
├── web/
│   ├── catalog/            # authored exercise catalogue and instruction shards
│   ├── convex/             # Convex schema and functions for training records
│   ├── scripts/            # catalogue generation and validation
│   └── src/                # app → features → domain → shared
├── apps/android/           # native Expo app
├── apps/garmin/            # Garmin connector Worker (+ codegen/ for API schemas)
├── packages/training/      # shared TypeScript training rules
├── packages/exercises/     # generated exercise catalogue (Go embed + JSON)
└── .railway/               # Railway infrastructure as code (separate Go module)
```

## Who owns what

| Path                | Responsibility                                                                                                                                 |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/android`      | Offline 5×5 recorder; optional sign-in that caches web strength routines, records them locally and syncs history; Garmin review and publishing |
| `web`               | Planning, logging, history, progress and Garmin settings                                                                                       |
| `packages/training` | Fivefold 5×5 policy, unit conversion, portable completed records, watch workout compiler, FIT review, source reconciliation                    |
| `internal/training` | Typed Go/MCP adapters, policy application, completion receipts                                                                                 |
| `internal/garmin`   | Encrypted, scoped connector grant per account; refresh/revocation; durable publication journal                                                 |
| `apps/garmin`       | Garmin Health/Activity/Training Worker, provider API schemas, FIT decoding, MCP Events                                                         |

## Backend

`cmd/opengym-api` opens the store, builds auth, shared OIDC, MCP verification, push, presence,
AI and Garmin services, and hands them to `internal/httpapi`. `internal/httpapi`
owns protocol concerns: identity, guards, JSON, routes, static delivery and the
MCP Streamable HTTP endpoint. It delegates training state and calculations to
`internal/training`, which may depend on `internal/store` and
`internal/exercises` but never on `internal/httpapi`.

```text
cmd/opengym-api -> internal/httpapi -> internal/training -> internal/store
                                   \-> auth/oauth/push/presence/ai/garmin
```

## Frontend

- `app` composes the application and may import any layer.
- `features` own user flows (Home, Plan, Workout, Settings) and may use `domain`,
  `i18n` and `shared`.
- `domain` holds exercise and training rules without route or sheet ownership.
- `shared` holds UI primitives and genuinely cross-feature helpers.
- `generated` is rebuilt from `web/catalog`; edit the catalogue, not the output.

Use direct imports, not barrel files. Route pages stay lazy-loaded from
`web/src/app/router.ts`.

## Android sign-in and sync

The 5×5 path works without an account. Sign-in uses shared Better Auth with authorization code and PKCE in the system browser. Session material is kept in Expo SecureStore. Cached
records, drafts and queued operations are partitioned by account.

Finishing a workout writes history, the next 5×5 targets and an outbox entry in
one SQLite transaction. Operation IDs are stable across restarts. Convex commits
check expected record values and keep owner-scoped operation receipts, so a
replay cannot recreate a deleted workout or apply progression twice. On a
conflict the app reports it and lets the user export the queued edits; it does
not yet merge them.

`EXPO_PUBLIC_API_URL` overrides the default API. `FITNESS_QA=1` builds a separate
`app.fivefold.lifts.qa` install with its own scheme; normal builds keep
`app.fivefold.lifts` and its signing identity.

## Garmin

The shared Auth service (`auth.aranlucas.workers.dev`) is the Garmin credential
authority. The Go API holds an encrypted, scoped grant to the connector and never
sees Garmin provider tokens. `GARMIN_AUTH_ISSUER` (default
`https://auth.aranlucas.workers.dev/api/auth`) and `GARMIN_MCP_RESOURCE` (default
`https://garmin-mcp.aranlucas.workers.dev/mcp`) must name the matching issuer and
connector.

- Web and Android show connection status, a workout preview, a calendar date,
  explicit publish approval, recorded-activity review and history association.
  The product MCP adds `get_garmin_day`, `get_garmin_activity` and
  `publish_garmin_workout`.
- The web recovery timeline puts logged training and received sleep, overnight HRV
  and resting heart rate on the same dates. `GET /api/garmin/recovery?start=&end=`
  covers at most 31 of the user's local dates, and makes one `get_garmin_recovery`
  call to the connector with that account's own grant. A missing value stays
  `null`; nothing is stored in the product or written to the training log.
- Publishing journals before each provider write and stores the created workout
  ID before scheduling. A repeated operation ID returns the same result. An
  ambiguous provider response stays `needs_review` and is never retried
  automatically. A successful schedule does not mean the watch downloaded it.
- Activity review imports FIT sets only where repetitions and load were
  recorded. Planned targets never become performed sets. The user can import an
  activity as history, attach it to a routine, or link it to a phone log (the
  phone's numbers win). Links can be moved or removed.
- Disconnect revokes this product's grant only; the Auth account's Garmin link
  stays. Deleting an account removes its grants and journals. The product keeps
  no second copy of raw Health or FIT data.

## Build and deploy

Railpack installs the web workspace from the root lockfile, builds the SPA, and
embeds `web/dist` into the Go binary (`railpack.json`). Runtime state lives under
`/data`. Deploy order for a change that spans parts: Convex functions
(`pnpm exec convex deploy` from `web`), then the Go API, then the Garmin Worker,
then an Android build against that API. When the API calls a connector tool that
is new (as the recovery timeline does), deploy the Garmin Worker first; until then
the page reports that Garmin data could not be loaded.

## Compatibility rules

Preserve API payloads, route paths, local-state keys, database filenames, OAuth
scopes and the identifiers listed in the root README unless a change ships a
migration. Go and TypeScript implement the same training rules for different
runtimes; keep their shared fixtures in agreement. Live Garmin and Convex tests
stay opt-in, and tests never create workouts in a real Garmin account.
