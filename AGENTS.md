## Scripts: native first

Before adding a script file (`scripts/`, `bin/`, `tools/`, root `*.sh|*.py|*.mjs`) or a package script that runs one, take the first rung that works:

1. A flag or subcommand of a tool the repo already uses (`<tool> --help`).
2. Declarative config for that tool (`go.mod`, `pnpm-workspace.yaml`, `web/vite.config.ts`, `web/i18next.config.mjs`, `oxfmt.config.ts`, `web/oxfmt.config.ts`).
3. A maintained plugin for that tool.
4. A one-line package.json script that calls a native command.
5. A test in the existing runner (go test for the API; Vitest for web), for anything that asserts.
6. A custom script, only for behavior specific to this repo. Its first comment names the native rung it couldn't use and why. It has a test in the existing runner, and the PR that adds it quotes that comment.

## Code: libraries first

Before hand-writing general-purpose code, use a well-maintained library: actively released, widely adopted, typed, and a fit for this stack. Reach for one already in the dependencies first. Write custom code for domain logic and for the glue no library covers. A PR that adds a dependency says why it was picked; a PR that hand-writes something a library covers names the library and why it didn't fit.

- Web server state → TanStack Query (`useQuery`/`useMutation`).
- Web forms and runtime validation → React Hook Form and `valibot` using the existing resolver integration.
- Go HTTP routing → `github.com/go-chi/chi/v5`.
- Passkey authentication → `github.com/go-webauthn/webauthn` and `@simplewebauthn/browser`.

## Tests

Before adding a test, identify the behavior it protects, a credible mistake it
would catch, and an expected result justified independently of the implementation.
Prefer small, fast, reliable tests with failures that identify the broken behavior.
Use integration or end-to-end tests for interactions that isolated tests cannot establish.

Protect observable contracts. Keep implementation details out of assertions and
avoid reproducing implementation logic in assertions or mocks. Treat temporary
development scaffolding as disposable and keep checks that will remain useful
after a refactor. Never delete or weaken a failing test to make the suite pass.

## Verify locally

- `pnpm check` runs what CI runs, except the end-to-end journeys. It takes about 1.5 minutes with warm caches and needs Go, Node, `pnpm` on `PATH` (`corepack enable`) and `pnpm install --frozen-lockfile`. No accounts or secrets.
- `pnpm check:e2e` runs the web journeys in Chromium against the offline demo, in about 10 seconds once Chromium is installed. It needs port 4173. It writes the demo to `web/dist`, which Go embeds, and rebuilds the normal app at the end; if it fails, run `pnpm --dir web build` yourself.
- Run them one after the other: both write `web/dist`.
- Not covered: the Android emulator journey ([apps/android/docs/e2e.md](apps/android/docs/e2e.md)), and real Garmin and Convex services.
