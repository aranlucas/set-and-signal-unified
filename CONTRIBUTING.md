# Contributing to Set & Signal

Small, focused pull requests are easiest to review. Keep the existing feature
flows and persisted data contracts intact unless a change explicitly includes a
migration and release note.

## Before opening a pull request

Use the Go version from `go.mod`, Node from `.node-version`, and the pnpm
version in the root `package.json`. From a clean checkout, run the same API,
web, app and Railway declaration checks as CI. Each step is a script in the
root `package.json`.

```bash
pnpm install --frozen-lockfile
pnpm check
```

For the Chromium reliability check, run the command below. It builds the offline
demo, installs the browser, starts its own preview server on port 4173 and then
rebuilds the normal web app. On Linux, install the browser's OS dependencies
once with `pnpm --dir web exec e2e-web install chromium --with-deps`.

```bash
pnpm check:e2e
```

Run the Android reliability check on a disposable API 36 emulator using the
[release APK and offline-session commands](apps/android/README.md#installed-app-tests).

`pnpm lint` (root) and `pnpm --dir web lint:strict` run the same strict checks:
type-aware Oxlint, TypeScript diagnostics, zero warnings, errors for unused lint
suppressions, and the design-system rules.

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
