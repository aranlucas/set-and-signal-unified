# Workouts

A workout is a list of sets with a weight and repetitions. It is logged in the app while training, or afterwards by an assistant over MCP.

## Sub-features

- Start a routine, with a weight check-in
- Log sets, reload in the middle, finish
- Reopen the workout from history
- Log sets over MCP
- Refused sets

## How to get to it (user POV)

Press **Start workout**, pick a routine, tick off the sets and press **Finish**. **Workout history** lists the result.

## Driving it with playwright-cli and mcp-inspector

Preconditions: Helpers, Launch and Doctor have passed in this shell.

1. Give the person a routine with two sets of bench press, and start it in the browser.

   ```sh
   new_person workout
   mcp_call set_program '{"expectedRevision":0,"routines":[{"id":"push","name":"Push Day","ex":[{"id":"0025","sets":2,"reps":8,"weight":50}]}],"week":{}}'
   open_app workout; act click "getByRole('button', { name: /Push Day/ })"; press_button 'Save & start workout'; shows 'Saved here · syncs when you finish'
   ```

2. Do the first set and reload. Both numbers and the tick are still there. Then do the second set. The app asks for the next weight after the last set.

   ```sh
   log_set() { act fill "getByRole('textbox', { name: 'barbell bench press, Sets $1, Total weight (lb)' })" "$2" && act fill "getByRole('textbox', { name: 'barbell bench press, Sets $1, Reps' })" "$3" && act click "getByRole('checkbox', { name: 'barbell bench press, Sets $1, Done' })"; }
   sets_shown() { read_page '() => [...document.querySelectorAll("main input[aria-label*=\" Sets \"], main [role=checkbox][aria-label*=\" Sets \"]")].map((e) => e.ariaChecked ?? e.value).join(" ")'; }
   log_set 1 55 7; act reload; shows 'Push Day'; equal "sets after reload" "$(sets_shown)" "55 7 true 50 8 false"
   log_set 2 50 9; press_button 'Just close'; picture workout 1440 900; picture workout 390 844
   ```

3. Finish. The same sets show up in the history and over MCP.

   ```sh
   press_button Finish; shows 'Workout complete!'; act screenshot --filename=complete.png
   visit history; act click "getByRole('button', { name: /Push Day.*2 sets/ })"; shows '55×7 · 50×9'; stayed_quiet
   mcp_call get_history '{}'; answer_is "history" '[.history[] | [.name, .vol, .entries[0].sets]]' '[["Push Day",835,["55×7","50×9"]]]'
   ```

4. Log an earlier day over MCP. A set of a loaded lift without a weight is refused and leaves nothing behind. The earlier day does not count as the latest: the next weight still comes from today, and today stays first in the history.

   ```sh
   mcp_refuses log_exercise_sets '{"exerciseId":"0025","d":"2026-12-19","sets":[{"w":0,"r":8}]}' "working set 1 of 0025 needs a weight greater than 0"
   mcp_call log_exercise_sets '{"exerciseId":"0025","d":"2026-12-20","sets":[{"w":60,"r":8},{"w":60,"r":8}]}'
   answer_is "next weight" '.next.weight' 55
   mcp_call get_history '{}'; answer_is "newest first" '[.history[].entries[0].sets]' '[["55×7","50×9"],["60×8","60×8"]]'
   ```

5. Correct the earlier workout's date by ID. Move it past a third session, then check the saved order, count and original bench sets.

   ```sh
   mcp_call get_workouts '{}'
   CORRECTION=$(checked && jq -c '.result.structuredContent.workouts[1] | .d = "2026-12-18" | {workout: .}' "$RUN/answer.json")
   mcp_call log_workout '{"workout":{"id":"walk","name":"Walk","d":"2026-12-19","start":0,"end":0,"entries":[],"prs":[],"vol":0}}'
   mcp_call log_workout "$CORRECTION"
   mcp_call get_workouts '{}'; answer_is "corrected history" '[.workouts | length, (.[0].entries[0].sets | map([.w,.r])), .[1].id, .[2].d, .[2].entries[0].sets[0].w]' '[3,[[55,7],[50,9]],"walk","2026-12-18",60]'
   ```

## Gotchas

- An unfinished workout stays in the browser. Only **Finish** sends it to the server.
- With sets left to do, **Finish** asks first.
- `×` in the set texts is the multiplication sign, not the letter x.
