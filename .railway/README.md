# Railway infrastructure

[`railway.go`](railway.go) declares the production Set & Signal project: one
Railpack-built Go service and the persistent SQLite volume mounted at `/data`.
Railway-generated domains remain attached but are not managed by the IaC API.
The live `opengym2` production service deploys from `aranlucas/set-and-signal`
on `main`. This repository holds the declaration for a future cutover.

The service and volume retain their original Railway resource addresses so the
declaration can adopt the existing deployment without recreating or detaching
its data. Those names are infrastructure identifiers, not product branding.

## Prerequisites

- Go from `go.mod`
- A current Railway CLI with Go IaC support (verified with 5.62.1)

Check the declaration with `(cd .railway && go test ./... && go vet ./...)`.
For trial plans before cutover, use a separate Railway project and a
non-production environment.

`ZEROROUTER_API_KEY` uses `railway.Preserve()`: Railway retains the value already stored
in the environment and never writes it to this repository. Before applying the
file to a brand-new Railway project, create that optional variable or remove its
entry if AI suggestions should remain disabled.

The service's `build.watchPatterns` deploy every change except commits that only
touch `.github/workflows/` or the Dependabot config. Those commits, and empty
pushes, do not deploy automatically. Commits that also change app code, lockfiles,
docs or `.railway/` still deploy. To redeploy such a commit, use **Deploy Latest
Commit** in the Railway dashboard.

The generated `opengym2.up.railway.app` hostname is kept as a compatibility
boundary for OIDC callbacks, MCP resource identifiers and bookmarks. Add and verify a
custom domain before changing `domains`, `ORIGIN`, `PUBLIC_URL`, and the registered callback
together.

## GitHub Actions

[The Railway workflow](../.github/workflows/railway-config.yml) checks pull requests
that change `.railway/` or the workflow. Dependabot PRs touching those paths require
manual review.

Leave the `RAILWAY_PRODUCTION_ENABLED` Actions repository variable unset during
migration. At a deliberate production cutover, configure the production-scoped
`RAILWAY_TOKEN` Actions secret and set `RAILWAY_PRODUCTION_ENABLED` to `true`.
Then trigger a fresh PR run and review the authenticated plan before merging, because
merging applies it.
