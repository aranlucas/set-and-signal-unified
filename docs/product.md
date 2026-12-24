# Set & Signal product

## Promise

Set & Signal turns a saved training plan into the next clear action, then keeps
the record honest when the workout is complete.

## Who it is for

People who train consistently enough to have a plan but do not want their
training log to become a second job. The main context is a phone on the gym
floor; the second is a desktop where a plan, history or export is edited.

## Surfaces

- **Web** (`web/`): the full planner and log. Home shows today's routine, the
  week and progress; start or resume a workout, log sets, rest, notes and
  bodyweight; finish and see the next working weights.
- **Android** (`apps/android`): a focused 5×5 recorder (A: squat, bench, row;
  B: squat, overhead press, deadlift 1×5) that works offline with no account.
  Signed in, it also records strength routines planned on the web and syncs
  history. The native recorder handles strength sets only; timed and cardio
  sessions stay on the web.
- **Garmin**: send a reviewed workout to a Garmin calendar, review recorded
  activities and bring their sets into history, and see received sleep, overnight
  HRV and resting heart rate on the same dates as training. The connector in `apps/garmin`
  also serves assistants directly.
- **Assistants**: an OAuth 2.1 + PKCE protected MCP endpoint with typed read and
  write tools and revision-checked program previews.

## Capabilities (web)

- **Plan:** routines, weekly assignments, day overrides, curated starting plans,
  import/export, and [planning for equipment and time](session-planning.md).
- **Workout:** check-in, working sets, warm-ups, notes, progression, resume after
  reload, and a rest timer that names the next set, its load and the plates per side.
- **Record:** history, estimated 1RM, adherence, streaks, recovery, bodyweight,
  measurements.
- **Library:** searchable exercise catalogue, details, custom exercises,
  add-to-plan.
- **Account:** guest mode, passkeys, OIDC providers, sync, Web Push reminders,
  backup, language, units, theme.

## Android principles

- The next workout, current load and set counters come first.
- Corrections are explicit and recoverable: Undo, a rep editor, zero versus
  skipped.
- Workout data survives interruption, restart and app updates.
- Use Expo UI (Jetpack Compose, Material 3) controls; prefer Expo libraries for
  platform features. Behaviour is verified in the installed app, not only in unit
  tests.

## Privacy

Guest and offline Android data stays on the device. Self-hosted accounts live in
the operator's SQLite volume and Convex project. OAuth providers, Web Push, MCP
and Garmin are opt-in. Workout suggestions are opt-in: they send a digest of recent
training to ZeroRouter, which keeps each prompt and reply for about 14 days (see
[SECURITY.md](../SECURITY.md)). The server is fully useful without a ZeroRouter key.

Exercise media is served from a pinned CDN copy rather than bundled, which keeps
the upstream media terms visible in [NOTICE.md](../NOTICE.md).

## Identity

The visual world for the web app is **Working Proof**: warm paper, near-black
ink, vermilion action, registry-blue progress. See [design.md](design.md). The
Android app uses a green seeded Material 3 palette; see
[apps/android/DESIGN.md](../apps/android/DESIGN.md).
