# Data model and storage

## Ownership

| Data                                                    | Authoritative storage           | Access pattern                                                      |
| ------------------------------------------------------- | ------------------------------- | ------------------------------------------------------------------- |
| Accounts, credentials, OAuth, push subscriptions        | SQLite tables                   | Keyed lookups and transactional changes                             |
| Saved plans, completed workouts, measurements, settings | Convex owner-scoped records     | Reactive browser reads; atomic record mutations; typed Go mutations |
| Active workout                                          | Device-local application state  | Frequent set edits; resume after reload                             |
| Guest data                                              | Browser localStorage            | Local persistence                                                   |
| Android 5×5 log and active session                      | `fivefold.db` on the phone      | Each edit saved before the UI acknowledges it                       |
| Garmin summaries, FIT files, delivery state             | Garmin connector Durable Object | Current permission checks; disconnect and delete purge it           |

The hosted API requires a configured Convex deployment. SQLite holds identity
and integration data only; it does not import or mirror training records.

## Training contracts

The typed Go repository owns training fields while preserving unrelated JSON
fields during mutations. Completed workouts retain performed sets and target
snapshots. CSV imports can omit a target because the external file records
performed sets rather than a prescribed plan. Deleted custom exercises retain
names and muscle metadata in `muscleSnapshot`.

Weekly schedules map weekday keys to ordered arrays of session objects.
Calendar overrides contain either `{ "rest": true }` or an explicit `sessions`
array. An empty array clears the weekly template for that date. Plan exports
use `opengym_plan: 2`. String schedules and version-one plans are rejected;
readers do not convert old formats.

Go validates typed requests with `go-playground/validator`; the frontend uses
Valibot schemas for persisted and server data. Device-local drafts and server
patches may contain a partial current state. Active workouts are excluded from
hosted training records.

When rest ends in the background, the server sends only a generic alert: it knows
the rest duration, never the workout. The browser keeps one note about the next
set in Cache Storage (`set-and-signal-rest`), and `sw.js` adds it to the alert.
The note is cleared when rest stops or the signed-in account changes, and rest
alerts expire after five minutes.

## Writes and conflicts

Convex stores workouts, routines, custom exercises, and profile fields as
independent records. Order records preserve array order. Each record belongs
to its authenticated owner; browser clients cannot select another owner or
replace an entire snapshot.

Browser writes compare changed records with their previous values and commit
atomically. Replaying the same value succeeds; stale competing edits produce a
conflict and retain the local pending queue for review or recovery. Go service
identities use a bounded compare-and-swap retry against a server-owned revision.
The authenticated `GET /api/data` endpoint returns snapshots for exports and
integrations. There is no whole-profile upload endpoint.

Hosted caches, pending edits, and active workouts are isolated by account.
Guest persistence stays local. The application reads the current versioned user
storage key directly and does not move pre-versioned keys. See
[Convex setup and storage](convex.md) for deployment and recovery details.

## Rules shared by web, Android and Garmin

- Sync by source identity `(provider, sourceId)` and operation ID, never by date:
  two sessions on one day are normal. A replayed completion cannot append a
  workout, alternate A/B again, or progress twice.
- Each set keeps whether it was completed, attempted (zero reps counts) or
  skipped, with its recorded reps and load as `{ value, unit }`. Missing values
  stay missing. History keeps original units and precision; rounding happens only
  for display and future prescriptions.
- The Fivefold 5×5 policy keeps its own rules (deload after three fully
  attempted misses, 10% floored to the increment and bar) beside the web
  policies (linear, Greyskull, double, time, off). Deleting history never replays
  progression.
- A Garmin activity is its own record until the user links it. Time and sport
  can suggest a match, but neither a schedule nor a timestamp proves a workout
  was done. Missing wearable data is not zero, and wearable data never changes
  training weights.

## SQLite operation

SQLite schema migrations create and maintain the identity and integration
tables. They remain part of application startup. The database uses WAL and a
busy timeout so readers can proceed during writes. Store tests use SQLite as a
local training repository to exercise atomic mutations without cloud access.

Export current data before changing storage authority; edits made in one
backend are not copied to another.
