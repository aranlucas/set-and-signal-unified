---
name: verify
description: Verify Set & Signal by running the real Go API, the built web app, a local Convex backend and the Garmin Worker together, then driving both MCP servers and the signed-in web app. Use after changes to internal/, cmd/, web/, packages/ or apps/garmin. For apps/android use its e2e skill. Skip for docs, translation text only, or .railway.
---

# Verify Set & Signal

Needs Go, `pnpm install --frozen-lockfile`, `jq` and `sqlite3`. `pnpm check` is the check command. This skill runs the hosted stack, with no accounts:

- Convex runs locally, from a copy of `web/convex` in a temp folder. Never run it in `web/`: that would replace the deployment in `web/.env.local`.
- `TestVerifyServe` in `cmd/opengym-api/verify_test.go` calls the server's real `run()`. Only the shared sign-in service is faked (port 8796).
- `apps/garmin/test/verify` runs the real Worker. Only Garmin's API and the token broker are faked.

**Never point this at a real Garmin account, or at the deployed servers.** Creating, scheduling or deleting a workout there changes someone's calendar and needs the user's explicit go-ahead.

Ports 3210, 3211 and 8795 to 8797 must be free. Use one shell, from the repo root. The first command downloads the Convex backend (about 170 MB).

For `apps/android`, follow "Installed-app tests" in `apps/android/README.md`. It needs an emulator and a release build.

## Launch

```sh
D=$(mktemp -d); B=http://127.0.0.1:8795
mkdir -p $D/data $D/web; cp -R web/convex web/convex.json web/package.json $D/web/
ln -s "$PWD/web/node_modules" "$PWD/web/src" $D/web/
cvx() { (cd $D/web && env -u CONVEX_DEPLOYMENT HOME=$D CONVEX_AGENT_MODE=anonymous npx convex "$@"); }
cvx dev --once > $D/convex-setup.log 2>&1
cvx env set AUTH_ISSUER $B
cvx env set AUTH_JWKS "$(DATA_DIR=$D/data go run ./cmd/opengym-convex-key)"
(cd $D/web && exec env -u CONVEX_DEPLOYMENT HOME=$D CONVEX_AGENT_MODE=anonymous node node_modules/convex/bin/main.js dev > $D/convex.log 2>&1) & CONVEX=$!
until grep -q 'functions ready' $D/convex.log; do sleep 1; done
pnpm --dir web build
```

`$D/convex-setup.log` ends with a missing `AUTH_ISSUER` error. That is expected: the next lines set it. Then start the API and the Worker, and add two users:

```sh
G=http://127.0.0.1:8797
go test -c -o $D/api.test ./cmd/opengym-api
env -i PATH="$PATH" HOME=$D VERIFY_SERVE=1 PORT=8795 PUBLIC_URL=$B ORIGIN=$B DATA_DIR=$D/data CONVEX_URL=http://127.0.0.1:3210 \
  WEB_DIST=$PWD/web/dist ADMIN_SUBS=alice SHARED_AUTH_CLIENT_ID=web SHARED_AUTH_CLIENT_SECRET=local \
  GARMIN_AUTH_ISSUER=http://127.0.0.1:8796/api/auth GARMIN_MCP_RESOURCE=$G/mcp \
  $D/api.test -test.run TestVerifyServe -test.timeout 0 > $D/api.log 2>&1 & API=$!
(cd apps/garmin && rm -rf .wrangler/verify && exec node node_modules/vite/bin/vite.js -c test/verify/vite.config.ts > $D/garmin.log 2>&1) & GARMIN=$!
curl -s --retry 20 --retry-delay 1 --retry-all-errors --fail $B/api/health; curl -s --retry 40 --retry-delay 1 --retry-all-errors --fail $G/health
for u in alice bob; do sqlite3 $D/data/opengym.db "INSERT INTO users(id,name,created) VALUES('$u-id','$u',datetime('now')); INSERT INTO oidc_identities(provider,subject,user_id,created) VALUES('shared','$u','$u-id',datetime('now'));"; done
inspect() { npx -y @modelcontextprotocol/inspector@2.20.0 --cli --stored-auth-only --format json -q "$@"; }
as() { local t u=$B; [ $1 = garmin ] && u=$G; t=$(<$D/data/$1.token); shift; inspect $u/mcp --header "Authorization: Bearer $t" "$@"; }
call() { local u=$1 n=$2; as $u --method tools/call --tool-name $n --tool-args-json "$3"; echo "exit $?"; }
login() { rm -f $D/jar; S=$(curl -s -c $D/jar -o /dev/null -w '%{redirect_url}' $B/api/auth/login | grep -oE 'state=[0-9a-f]+'); curl -s -b $D/jar -c $D/jar -o /dev/null -w '%{http_code}\n' "$B/api/auth/callback?code=$1&$S"; }
pw() { (cd $D && npx -y @playwright/cli@latest -s=signal "$@"); }
```

Ready when it prints `{"ok":true,"users":0}` and the Worker's health. Read `$D/api.log` or `$D/garmin.log` if it does not.

## Drive the tools

```sh
inspect $B/mcp --method tools/list; echo "exit $?"
as alice --method tools/list --strict 2>/dev/null | jq '.result.tools | length'
call alice log_bodyweight '{"w":80.5,"d":"2026-12-20"}'
call alice get_bodyweight '{}'
call bob get_bodyweight '{}'
call alice log_bodyweight '{"w":-5}'
P='{"routines":[{"id":"push","name":"Push <b>A</b>","ex":[{"id":"0025","sets":3,"reps":8}]}],"week":{"0":[{"routineId":"push"}]}}'
REV=$(as alice --method tools/call --tool-name preview_program --tool-args-json "$P" | jq .result.structuredContent.revision)
SET=$(jq -c --argjson r $REV '.expectedRevision=$r' <<<"$P")
call alice set_program "$SET"
call alice set_program "$SET"
call alice log_exercise_sets '{"exerciseId":"0025","d":"2026-12-20","sets":[{"w":0,"r":8,"done":true}]}'
```

Expect exit **3** without a token, 22 tools, then 0 with the weight for alice and an empty list for bob. The negative weight exits 5. The first `set_program` exits 0. The second exits 5 with `revision conflict`: a stale write must never win. Zero weight on a loaded lift exits 5.

```sh
inspect $G/mcp --method tools/list; echo "exit $?"
as garmin --method tools/list --strict 2>/dev/null | jq '.result.tools | length'
curl -s -w '%{http_code}\n' -H 'content-type: application/json' -d '{"dailies":[{"userId":"garmin-alice","summaryId":"d1","calendarDate":"2026-12-20","steps":4321}]}' $G/webhook/garmin/verify-only-push-credential-0123456789
call garmin list_garmin_summaries '{"type":"dailies","startDate":"2026-12-20","endDate":"2026-12-20"}'
call garmin get_garmin_day '{"date":"nope"}'
```

Expect exit 3, 15 tools, 200 for the push, `4321` steps back, and exit 5 for the bad date.

## Drive the web app

```sh
login carol; login alice
pw open about:blank
pw cookie-set gymsid "$(awk '/gymsid/{print $7}' $D/jar)" --domain=127.0.0.1 --httpOnly
pw goto "$B/#/plan"; pw find 'Push <b>A</b>'
pw goto "$B/#/home/bodyweight"
pw click "getByRole('button', { name: '+1', exact: true })"
pw click "getByRole('button', { name: 'Save', exact: true })"
pw screenshot --filename=weight.png; pw console
sleep 2; call alice get_bodyweight '{}'
curl -s -b $D/jar -o /dev/null -w '%{http_code}\n' $B/api/admin/users
login bob; curl -s -b $D/jar -w ' %{http_code}\n' $B/api/admin/users
```

Expect 403 for carol (no linked account) and 303 for alice. The plan shows the MCP program with the tags as plain text. The weight saved in the browser comes back over MCP as `81.5`. Alice is an admin (200); bob gets `forbidden` 403. Look at the screenshot, and take one at 390x844 for a UI change (`pw resize 390 844`).

Then send a workout to Garmin. This crosses the web app, API, sign-in and Worker:

```sh
login alice; pw cookie-set gymsid "$(awk '/gymsid/{print $7}' $D/jar)" --domain=127.0.0.1 --httpOnly
pw goto "$B/#/settings"; pw reload
pw click "getByRole('button', { name: 'Connect Garmin' })"; sleep 3
pw click "getByRole('button', { name: 'Preview watch workout' })"
pw click "getByRole('button', { name: 'Confirm & send to Garmin' })"; sleep 2
pw find 'Scheduled in Garmin Connect'; pw screenshot --filename=garmin.png
pw request-body $(pw requests | grep garmin/workout | cut -d. -f1) > $D/sent.json
send() { curl -s -b $D/jar -H 'content-type: application/json' -H "Origin: $B" -d "$1" -w ' %{http_code}\n' $B/api/garmin/workout; }
send "$(<$D/sent.json)"
send "$(jq -c '.date="2026-12-20"' $D/sent.json)"
login bob; send "$(<$D/sent.json)"
grep 'GARMIN WRITE' $D/garmin.log
```

Expect the page to say it is scheduled (871). Sending the same id again returns the same result (200), the same id with another date is 400, and bob, who has no connection, gets 409. The log must hold exactly two writes, one workout and one schedule: more means a workout was sent twice.

## Clean up

```sh
pw close; kill $API $CONVEX $GARMIN; pkill -f "${D:?}/.cache/convex"; sleep 2; lsof -nP -iTCP:3210 -iTCP:8795-8797 -sTCP:LISTEN; rm -rf "$D" apps/garmin/.wrangler/verify
```

`kill $CONVEX` stops only the CLI; `pkill` stops the backend it started. `lsof` must print nothing.

## Report

Give each command with its exit code or page text, what you broke, and any error in the logs. Say that sign-in, Garmin's API and the token broker were faked and Convex was local. Report as not checked: a real watch sync, `next_workout_suggestion` (needs an ZeroRouter key), push notifications, and Android unless you ran its e2e suite.
