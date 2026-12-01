# Contributing to Set & Signal

Small, focused pull requests are easiest to review. Keep the existing feature
flows and persisted data contracts intact unless a change explicitly includes a
migration and release note.

## Before opening a pull request

Use the Go version from `go.mod`, Node from `.node-version`, and the pnpm
version in the root `package.json`. From a clean checkout, run the same API,
web, app and Railway declaration checks as CI.

```bash
pnpm install --frozen-lockfile
pnpm check:shared
go test -race ./...
go vet ./...
go fix -diff ./...
pnpm format:check
pnpm --dir web lint:strict
pnpm --dir web test
git diff --exit-code -- packages/exercises/catalog.json
pnpm --dir web build
pnpm check:android
pnpm build:android
pnpm check:garmin
pnpm build:garmin
git diff --exit-code -- apps/garmin/src/garmin-api
(cd .railway && go test ./... && go vet ./...)
git diff --check
```

For the Chromium reliability check, build the offline demo and install the
browser with its OS dependencies. The test starts its own preview server.

```bash
VITE_DEMO=1 pnpm --dir web build
pnpm --dir web exec e2e-web install chromium --with-deps
E2E_TELEMETRY_DISABLED=1 pnpm --dir web exec e2e run
```

Run the Android reliability check on a disposable API 36 emulator using the
[release APK and offline-session commands](apps/android/docs/e2e.md#run).
For the defective-baseline check, use a separate full-history checkout of
the candidate and install the locked workspace dependencies there. Run
`export BASE=52cefb3` in that shell, then execute the block named **Verify regressions
reject defective baseline** from the [reliability workflow](.github/workflows/reliability.yml).
It replaces two source files and requires both expected assertion failures.

`pnpm lint` runs the same strict checks as `pnpm lint:strict`: type-aware Oxlint,
TypeScript diagnostics, zero warnings, errors for unused lint suppressions, and
the design-system rules. Both commands also work from the repository root.

For visual work, check a narrow phone viewport and a desktop viewport, including
keyboard focus and dark mode. Use semantic theme tokens and the existing icon
primitives; do not introduce copied screenshots, local secrets, or bundled
exercise media. Update user-facing copy in every locale when a brand term changes.

## Commit and review notes

Describe the user-visible behavior, the routes or storage contracts touched,
and the verification you ran. If a change depends on a provider, CDN, or
environment variable, document the fallback and the privacy implication.

Infrastructure changes must include the output of `(cd .railway && go test ./... && go vet ./...)` and a
reviewed `railway config plan`. Never commit a pinned Railway plan or decrypted
variable value, and never rename a data-bearing resource without an explicit
migration and rollback procedure.
