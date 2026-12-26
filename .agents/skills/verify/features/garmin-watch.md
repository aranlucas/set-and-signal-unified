# Send a workout to the watch

A signed-in person connects Garmin, previews a routine as a watch workout and sends it. The web app, API, sign-in and Garmin Worker all take part.

## Sub-features

- Connect Garmin
- Preview, with and without a planned weight
- Send once, also when the request is repeated
- Refused repeats and people without a connection

## How to get to it (user POV)

**Settings**, then **Garmin · train on your watch**.

## Driving it with playwright-cli and curl

Preconditions: Helpers, Launch and Doctor have passed in this shell.

1. Give the person a routine: bench press at 50 lb and a barbell squat without a weight. Then connect Garmin.

   ```sh
   new_person watch
   mcp_call set_program '{"expectedRevision":0,"routines":[{"id":"push","name":"Watch Day","ex":[{"id":"0025","sets":1,"reps":8,"weight":50},{"id":"0043","sets":1,"reps":5}]}],"week":{}}'
   open_app settings; shows 'Garmin not connected'; press_button 'Connect Garmin'; shows 'Garmin connected'
   ```

2. Preview it. Only the bench press has a weight.

   ```sh
   press_button 'Preview watch workout'; shows 'barbell bench press · 50 lb · set 1/1 · 8 reps'; shows 'barbell full squat · set 1/1 · 5 reps'
   act run-code "async page => { await page.getByText('Garmin connected', { exact: true }).scrollIntoViewIfNeeded(); }"; picture garmin 1440 900; picture garmin 390 844
   ```

3. Send it. Exactly one workout and one schedule reach Garmin, and the squat has no weight at all.

   ```sh
   garmin_writes() { checked && sed -n 's/^.*GARMIN WRITE //p' "$EVIDENCE/garmin.log" | tail -n +$((${1:-0} + 1)); }
   BEFORE=$(garmin_writes | wc -l | tr -d ' ')
   press_button 'Confirm & send to Garmin'; shows 'Scheduled in Garmin Connect. Sync your watch to download it; watch delivery is not confirmed. (871)'; stayed_quiet
   equal "writes" "$(garmin_writes "$BEFORE" | cut -d' ' -f1 | tr '\n' ' ')" "/workoutportal/workout/v2 /training-api/schedule/ "
   equal "weights" "$(garmin_writes "$BEFORE" | sed -n 's/^.workoutportal.workout.v2 //p' | jq -c '[.segments[].steps[] | select(.intensity == "ACTIVE") | [.description, .weightValue, .weightDisplayUnit]]')" '[["barbell bench press · 50 lb · set 1/1",22.6796185,"POUND"],["barbell full squat · set 1/1",null,null]]'
   ```

4. Repeat the same request: it answers the same and writes nothing. The same id with another date is refused, and so is somebody without a connection.

   ```sh
   SENT=$(checked && raw_browser --raw request-body "$(raw_browser --raw requests | grep 'POST.*garmin/workout' | tail -1 | grep -oE '[0-9]+' | head -1)")
   send_again() { api_status /api/garmin/workout -H 'Content-Type: application/json' -d "$1"; }
   equal "repeated" "$(send_again "$SENT") $(jq -c '[.phase, .workoutId]' "$RUN/body")" '200 ["scheduled",871]'
   equal "other date" "$(send_again "$(echo "$SENT" | jq -c '.date = "2026-12-20"')")" 400
   new_person other; equal "not connected" "$(send_again "$SENT")" 409
   equal "writes in all" "$(garmin_writes "$BEFORE" | wc -l | tr -d ' ')" 2
   ```

## Gotchas

- The page says "scheduled", not "on your watch": the watch syncs later, and nothing here can check that.
