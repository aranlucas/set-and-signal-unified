## Verify

- `pnpm check` runs what CI runs, except the end-to-end journeys: about 1.5 minutes with warm caches. It needs Go, Node, `pnpm` on `PATH` and `pnpm install --frozen-lockfile`, but no accounts or secrets.
- `pnpm check:e2e` runs the web journeys in Chromium on port 4173. If it fails, run `pnpm --dir web build` yourself: it leaves the demo in `web/dist`, which Go embeds.
- Run them one after the other: both write `web/dist`.
- Not covered: the [Android emulator journey](apps/android/README.md#installed-app-tests), and real Garmin and Convex services.

## Conventions

- **Scripts:** before adding a script file or a package script that runs one, try a flag of an existing tool, its config, a maintained plugin, a one-line package script, then a test in the existing runner. A custom script is only for repo-specific behavior: its first comment says which native option failed and why, it has a test, and the PR quotes that comment.
- **Libraries:** before hand-writing general-purpose code, use a maintained, typed library, preferring existing dependencies. A PR that adds a dependency says why; a PR that hand-writes covered functionality names the library and why it didn't fit. Use TanStack Query for web server state, React Hook Form with `valibot` for forms, and `chi` for Go routes.
- **Tests:** first state the behavior protected, a credible mistake it would catch, and an independently justified expected result. Test contracts, not internals; don't repeat implementation logic in assertions or mocks. Never delete or weaken a failing test to make the suite pass.

## Data compatibility

- Old names are identifiers that installs and data depend on: `fivefold` (Android package `app.fivefold.lifts`, its scheme, workspace and database, and the 5×5 progression policy) and `opengym` (`cmd/opengym-api`, `opengym.db`, `opengym_plan`, `gym_state_v1`), plus the OAuth scope `workset`. Don't rename them without a migration.
- Every training write must move `profiles.revision`, or devices keep their cached copy.
- When porting from `aranlucas/set-and-signal`, port by intent with its tests, then update `syncedThrough` in `PROVENANCE.json`. Where the two differ on purpose, this repository wins.
