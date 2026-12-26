# Garmin data over MCP

Garmin pushes daily summaries, activities and file links to the Worker. An MCP client reads them there and can subscribe to events. Nobody else's data may show up.

## Sub-features

- Access, tools and refused dates
- Daily summaries, also when delivered twice
- Recorded activity files
- Event subscriptions and signed deliveries
- Redirects, which are never followed

## How to get to it (user POV)

Connect an assistant to the Worker's `/mcp`, sync a Garmin device, then ask about a day or a workout, or ask to be told when a run finishes.

## Driving it with mcp-inspector and curl

Preconditions: Helpers, Launch and Doctor have passed in this shell.

1. List the tools and push a day twice, plus one for somebody else. There must be one record. A wrong push credential is refused.

   ```sh
   new_garmin_user garmin
   equal "tools" "$(checked && raw_mcp --header "Authorization: Bearer $(cat "$RUN/data/$WHO.token")" --method tools/list | jq '.result.tools | length')" 15
   equal "no token" "$(checked && raw_mcp --method tools/list > /dev/null 2>&1; echo $?)" 3
   push_data() { checked && curl -s -m 20 -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d "$1" "$GARMIN/webhook/garmin/${2:-verify-only-push-credential-0123456789}"; }
   one_day() { push_data "{\"dailies\":[{\"userId\":\"$1\",\"summaryId\":\"d-$1\",\"calendarDate\":\"2026-12-20\",\"steps\":$2}]}" "$3"; }
   equal "pushes" "$(one_day "$WHO" 4321) $(one_day "$WHO" 4321) $(one_day "$WHO-other" 9999) $(one_day "$WHO" 1 wrong)" "200 200 200 404"
   mcp_call list_garmin_summaries '{"type":"dailies","startDate":"2026-12-20","endDate":"2026-12-20"}'; answer_is "steps" '[.data.records[].summary.steps]' '[4321]'
   mcp_refuses get_garmin_day '{"date":"nope"}' "Input validation error: Invalid arguments for tool get_garmin_day: date: Invalid ISO date"
   ```

2. Push two activities with a file link each. The second link redirects. The first is decoded; the second fails, and nobody follows it.

   ```sh
   arrived() { checked && curl -s -m 10 "$GARMIN/outside/requests"; }
   one_activity() { push_data "{\"activities\":[{\"userId\":\"$WHO\",\"summaryId\":\"$1\",\"activityId\":$1,\"activityName\":\"Verify $1\",\"activityType\":\"$2\",\"calendarDate\":\"2026-12-21\",\"durationInSeconds\":1800}]}"; }
   one_file() { push_data "{\"activityFiles\":[{\"userId\":\"$WHO\",\"activityId\":$1,\"summaryId\":\"f$1\",\"fileType\":\"FIT\",\"startTimeInSeconds\":1792807200,\"callbackURL\":\"https://apis.garmin.com/wellness-api/rest/activityFile?id=$1&token=$2\"}]}"; }
   MOVED=$(arrived | jq '[.[] | select(.path == "/moved")] | length')
   equal "pushes" "$(one_activity 501 RUNNING) $(one_file 501 ok) $(one_activity 502 RUNNING) $(one_file 502 redirect)" "200 200 200 200"
   mcp_call get_garmin_activity '{"activityId":"501"}'; answer_is "recorded file" '[.data.summary.activityName, .data.fit.availability, .data.fit.fileSummaryId]' '["Verify 501","available","f501"]'
   checked && raw_call get_garmin_activity '{"activityId":"502"}'; mcp_call get_garmin_activity '{"activityId":"502"}'; answer_is "redirected file" '[.data.summary.activityName, .data.fit.availability]' '["Verify 502","download_failed"]'
   equal "redirects followed" "$(arrived | jq --argjson n "$MOVED" '[.[] | select(.path == "/moved")] | length - $n')" 0
   ```

3. Subscribe three receivers to finished runs. The one that redirects is refused.

   ```sh
   SECRET=whsec_$(openssl rand -base64 32) EVENT=garmin.activity.completed
   garmin_events() { checked && curl -s -m 20 "$GARMIN/mcp" -H "Authorization: Bearer $(cat "$RUN/data/$WHO.token")" -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' -H 'MCP-Protocol-Version: 2026-07-28' -H "Mcp-Method: events/$1" -H "Mcp-Name: $EVENT" -d "$(jq -nc --arg m "events/$1" --arg e $EVENT --arg u "https://receiver.example.com/$2" --arg s "$SECRET" '{jsonrpc: "2.0", id: 1, method: $m, params: {_meta: {"io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": {name: "verify", version: "1"}, "io.modelcontextprotocol/clientCapabilities": {}}, name: $e, arguments: {activityTypes: ["RUNNING"]}, delivery: {mode: "webhook", url: $u, secret: $s}}}')" | jq -c "$3"; }
   equal "ok" "$(garmin_events subscribe ok '.result.id | type')" '"string"'
   equal "moves later" "$(garmin_events subscribe moves-later '.result.id | type')" '"string"'
   equal "redirects" "$(garmin_events subscribe redirect .error.code)" -32015
   ```

4. Push a run twice and a ride. Each receiver gets one signed event, for the run only. After unsubscribing the first receiver, only the second gets the next run.

   ```sh
   deliveries() { arrived | jq -c --arg id "$1" '[.[] | select(.body.data.summaryId == $id) | [.path, .signed]] | sort'; }
   RUN_ID=$((RANDOM + 100000)) RIDE_ID=$((RANDOM + 200000)) LATER_ID=$((RANDOM + 300000))
   equal "pushes" "$(one_activity $RUN_ID RUNNING) $(one_activity $RUN_ID RUNNING) $(one_activity $RIDE_ID CYCLING)" "200 200 200"
   checked && for i in $(seq 20); do [ "$(deliveries $RUN_ID | jq length)" = 2 ] && break; sleep 0.5; done
   equal "run" "$(deliveries $RUN_ID)" '[["/receiver/moves-later",true],["/receiver/ok",true]]'; equal "ride" "$(deliveries $RIDE_ID)" '[]'
   equal "redirects followed" "$(arrived | jq --argjson n "$MOVED" '[.[] | select(.path == "/moved")] | length - $n')" 0
   garmin_events unsubscribe ok . > /dev/null; one_activity $LATER_ID RUNNING > /dev/null
   checked && for i in $(seq 20); do [ "$(deliveries $LATER_ID | jq length)" = 1 ] && break; sleep 0.5; done; equal "after unsubscribing" "$(deliveries $LATER_ID)" '[["/receiver/moves-later",true]]'
   ```

## Gotchas

- A 200 from the push route does not mean that a record was valid. Always read it back.
- The first read of a redirected file may still say `unavailable`, if it did the download itself. That is why step 2 reads it twice.
- A file link works once. Reading the activity again uses the stored result.
- Subscriptions are checked at most 10 times a minute for each account.
