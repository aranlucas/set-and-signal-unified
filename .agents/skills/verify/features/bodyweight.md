# Body weight

One weight per day, logged by an assistant or in the app. Both sides see the other's change at once.

## Sub-features

- Log and read over MCP
- Refused weights and dates
- Live update of an open page
- Save in the browser
- Save while offline

## How to get to it (user POV)

On the overview, press the body weight card. The page is `/#/home/bodyweight`.

## Driving it with mcp-inspector and playwright-cli

Preconditions: Helpers, Launch and Doctor have passed in this shell.

1. Log a weight over MCP, then try three that break a rule. Only the first is stored.

   ```sh
   new_person weight; mcp_call log_bodyweight '{"w":180.5,"d":"2026-12-20"}'
   mcp_refuses log_bodyweight '{"w":-5}' "w must be 20 or greater"
   mcp_refuses log_bodyweight '{"w":501}' "w must be 500 or less"
   mcp_refuses log_bodyweight '{"w":80,"d":"20-12-2026"}' "d must be a date in YYYY-MM-DD format"
   mcp_call get_bodyweight '{}'; answer_is "stored" '[.unit, (.bodyweight[] | [.d, .w])]' '["lb",["2026-12-20",180.5]]'
   ```

2. Open the page, then log another weight over MCP. It appears without a reload.

   ```sh
   open_app home/bodyweight; shows '180.5 lb'; mcp_call log_bodyweight '{"w":182,"d":"2026-12-21"}'; shows '182 lb'
   picture weight 1440 900; picture weight 390 844
   ```

3. Save today's weight in the browser. It comes back over MCP.

   ```sh
   press_button '+1'; press_button Save; shows 'Weight saved'; stayed_quiet
   weights_become() { checked || return 1; for i in $(seq 20); do raw_call get_bodyweight '{}'; [ "$(jq -c '[.result.structuredContent.bodyweight[].w]' "$RUN/answer.json")" = "$1" ] && break; sleep 0.5; done; answer_is "weights" '[.bodyweight[].w]' "$1"; }
   weights_become '[180.5,182,181.5]'
   ```

4. Go offline and save again. The page keeps the weight and says so; the server gets it after the connection is back.

   ```sh
   act network-state-set offline; visit home/bodyweight; press_button '+5'; press_button Save; shows 'Offline · changes saved on this device'; act screenshot --filename=offline.png
   weights_become '[180.5,182,181.5]'; act network-state-set online; weights_become '[180.5,182,186.5]'; shows 'Saved'
   ```

## Gotchas

- The buttons change the latest value from the server by 1 or 5. New profiles use pounds.
- `stayed_quiet` fails after step 4: the browser reports the icons it could not load while offline.
