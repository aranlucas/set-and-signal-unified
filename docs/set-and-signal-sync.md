# Sync with aranlucas/set-and-signal

The live service still deploys from
[aranlucas/set-and-signal](https://github.com/aranlucas/set-and-signal), so that
repository can still gain changes this one needs.

**Level with:** `ced150aeec7d65fc8aad7a22960809146052904b` (#137, 2026-12-23).
**Imported at:** `18bf58097836fd27f7ff855e2dcafbd764fa9607`.

All 56 commits between the two are listed below. Numbers in the first column are
pull requests there; "here" numbers are pull requests in this repository.

## Next sync

1. In a clone of the old repository, list what is new:
   `git log --oneline ced150a..origin/main`.
2. Port what is needed by intent, with its tests. Paths differ: shared components
   stay in `web/src/shared/components`, and training rules are in
   `packages/training`. Where the two differ on purpose, this repository wins.
3. Add the rows below, then update **Level with** here and `syncedThrough` in
   [PROVENANCE.json](../PROVENANCE.json).

## Ported

| Old        | What people get                                                                                                               | Here     |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------- | -------- |
| #123       | The next set, its load and plates when rest ends, in the timer and the notification                                           | #53      |
| #130       | A browser test of a workout draft through offline logging. `pnpm verify` was skipped: `pnpm check` and `check:e2e` cover it   | #53      |
| #113, #114 | CSV import keeps warm-ups, converted weights and same-day workouts correct, and a retry adds nothing twice                    | #54      |
| #95        | Assistant and API writes always load in the web app. Part was already here (#45)                                              | #45, #54 |
| #94        | A restored mobile backup is saved before it is reported as done. The sign-in and timer fixes were already here (#4)           | #4, #54  |
| #93        | Editing an imported plan no longer changes the original. Its file moves were skipped, see below                               | #54      |
| #109       | Exercise instructions load offline. Its component splits were already here (#21); `p-map` was not needed                      | #21, #54 |
| #122       | Saving a set no longer downloads the whole history, and reminders reread only what changed. Repeated saves still apply once   | #55      |
| #136, #137 | Workout suggestions through ZeroRouter, which records full traces ([SECURITY.md](../SECURITY.md))                             | #57      |
| #127, #128 | Railway skips deploys for commits that only touch workflows or the Dependabot config                                          | #57      |
| #131       | A message when a button's action fails. The `oxlint-tsgolint` 7.1.2000 update waits for the Garmin panel, which it also flags | #58      |

## Already here

| Old        | What                                                            | Here         |
| ---------- | --------------------------------------------------------------- | ------------ |
| #98        | Clearer bearer token errors for MCP clients                     | #7           |
| #106       | Navigation reachable on short screens                           | #14          |
| #107       | Go embed folder survives a web build                            | in the tree  |
| #115, #118 | Consent before OAuth codes, then shared sign-in for web and MCP | #5, #37      |
| #119       | MCP works from browser clients                                  | in `mcpCORS` |
| #126       | Lighter Chromium download in CI, and `pnpm check`               | #45, #49     |
| #135       | The verify skill                                                | #52          |

## Different on purpose

| Old              | Why it was not ported                                                                                                                     |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| #93 (file moves) | Components shared by several features stay in `web/src/shared/components` (#3). `StartWorkoutSheet.tsx` is there, unchanged               |
| #95 (strictness) | A record that was already invalid does not block other writes here (#45). The old rule refuses them                                       |
| #87              | The same catalogue checks run before every web test through `web/scripts/validate-exercise-catalog.mjs`. Moving them changes no behaviour |
| #125             | Removes unused code only. Most of it is still here, for example `getConfig` and `cloneDayPlan`; safe to delete in a cleanup               |

## Nothing to port

- **Dependencies:** #86, #88, #89, #92, #96, #97, #99, #101, #102, #103, #104, #111,
  #112, #116, #117, #121, #124, #129, #133, #134, and two direct commits that moved
  Node to 26 (`37c3faa`, `a62dc14`). Every package both manifests list has the same
  version range, except `oxlint-tsgolint` above. Go modules and Node match too.
- **CI:** #100, #108, #110, #120, #132. This repository has its own workflows.
- **Docs and test pruning:** #84, #85, #90, #91, #105.
