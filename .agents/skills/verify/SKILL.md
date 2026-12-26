---
name: verify
description: Verify Set & Signal by running the real Go API, the built web app, a local Convex backend and the Garmin Worker together, then driving both MCP servers and the signed-in web app. Use before shipping a change to internal/, cmd/, web/, packages/ or apps/garmin; for apps/android use the tests in its README. Skip for docs, translation text or .railway.
---

# Verify Set & Signal

`pnpm check` and `pnpm check:e2e` in `AGENTS.md` cover the suites. This drives the hosted stack: API, MCP, sign-in, sync, web app and Garmin Worker together. No accounts or secrets are needed.

- `TestVerifyServe` in `cmd/opengym-api/verify_test.go` calls the server's real `run()`. Only the shared sign-in service is faked: anybody in the user table can sign in.
- `apps/garmin/test/verify` runs the real Worker. Garmin's API and the token broker are faked in it; `outside.ts` there stands in for event receivers and Garmin's file download.
- Convex runs locally, with this checkout's functions. Never run the Convex CLI in `web/`: that would replace the deployment in `web/.env.local`.

**Never point this at a real Garmin account or the deployed servers.** Creating, scheduling or deleting a workout there changes somebody's calendar and needs the user's explicit go-ahead.

Run everything from the repository root in one zsh or bash shell. Needs Go, `pnpm`, `jq`, `lsof`, `sqlite3`, `unzip` and Google Chrome.

## Helpers

First paste the block in [helpers.md](helpers.md). Use the same shell for all steps.

## Launch

The run builds a copy of your working tree, without ignored files and `.env*`, in a folder of its own, with an empty home folder and none of your shell's variables. Only your Go build and module caches are shared. The checkout stays untouched and each run uses private ports and portless state. Use one browser run at a time. Only this step uses the network, for packages and the Convex backend.

```sh
REPO=$PWD NAME=verify.set-and-signal-unified URL= GARMIN= ISSUER= SERVER= CONVEX= CONVEX_KEY= CHECKED= PROXY_PORT= SUMS= BUILD_SUMS= WHO= CODE= EVIDENCE=${VERIFY_EVIDENCE:-$(mktemp -d)}
RUN=$(mktemp -d) && RUN=$(cd "$RUN" && pwd -P) || RUN=
COPY=$RUN/app CONVEX_BUILD=precompiled-2026-12-21-26984c6
printf 'RUN=%q REPO=%q EVIDENCE=%q\n' "$RUN" "$REPO" "$EVIDENCE"; launch; echo "launch $?"
```

`launch 0` means that something answers; Doctor proves that it is this app. Otherwise read the logs in `$EVIDENCE`, clean up and stop. After an edit: Clean up, then Helpers, Launch and Doctor again.

## Doctor

```sh
checks() {
  local current route garmin issuer ports
  issuer=${ISSUER##*:} issuer=${issuer%%/*}
  run_portless doctor > "$EVIDENCE/portless.txt" && grep -qF "PID file points to the responding proxy" "$EVIDENCE/portless.txt" && [ "$(lsof -nP -t -iTCP:"$PROXY_PORT" -sTCP:LISTEN | sort -u)" = "$(cat "$RUN/portless/proxy.pid")" ] && echo "proxy is ours" &&
    route=$(run_portless list --json | jq -er --arg h "$NAME.localhost" '.routes[] | select(.hostname == $h) | .port') && ps -ww -o command= -p "$(lsof -nP -t -iTCP:"$route" -sTCP:LISTEN)" | grep -qF "$RUN/api.test" && echo "API is ours" &&
    garmin=$(run_portless list --json | jq -er --arg h "garmin.$NAME.localhost" '.routes[] | select(.hostname == $h) | .port') && ps -ww -o command= -p "$(lsof -nP -t -iTCP:"$garmin" -sTCP:LISTEN)" | grep -qF "$COPY/apps/garmin/" && ps -ww -o command= -p "$(lsof -nP -t -iTCP:"$issuer" -sTCP:LISTEN)" | grep -qF "$RUN/api.test" && echo "Garmin Worker and issuer are ours" &&
    ps -ww -o command= -p "$(lsof -nP -t -iTCP:"${CONVEX##*:}" -sTCP:LISTEN)" | grep -qF "$RUN/convex/" && echo "Convex is ours" &&
    printf '%s,%s,%s,%s,%s,%s' "$route" "$garmin" "$issuer" "$PROXY_PORT" "${CONVEX##*:}" "$site_port" > "$RUN/ports" &&
    ports=$(lsof -nP -iTCP:"$(cat "$RUN/ports")" -sTCP:LISTEN -Fn | grep '^n') && [ -z "$(echo "$ports" | grep -vE '^n(127\.0\.0\.1|\[::1\]):')" ] && echo "servers listen on this machine only" &&
    [ -n "$BUILD_SUMS" ] && current=$(sum_build) && [ "$BUILD_SUMS" = "$current" ] &&
    curl -sf -m 10 -o "$RUN/served.html" "$URL/" && cmp "$RUN/served.html" "$COPY/web/dist/index.html" && echo "API serves this web build" &&
    [ -n "$SUMS" ] && [ "$SUMS" = "$(sum_sources "$REPO")" ] && [ "$SUMS" = "$(sum_sources "$COPY")" ] && echo "build is current" &&
    add_person doctor && raw_sign_in doctor && [ "$(cat "$RUN/status")" = 303 ] && raw_call get_bodyweight '{}' && [ "$(jq -cs '.[0].result.structuredContent.bodyweight' "$RUN/answer.json")" = '[]' ] && echo "sign-in, MCP and Convex work" &&
    raw_garmin_user doctor-garmin && raw_call list_garmin_summaries '{"type":"dailies","startDate":"2026-12-20","endDate":"2026-12-20"}' && [ "$(jq -c .result.structuredContent.data.records "$RUN/answer.json")" = '[]' ] && echo "Garmin MCP works" &&
    printf '{"browser":{"isolated":true,"launchOptions":{"args":["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE *.localhost , EXCLUDE 127.0.0.1"]}}}' > "$RUN/browser.json" &&
    raw_browser open --config="$RUN/browser.json" "$URL/" > /dev/null && [ "$(raw_browser --raw eval '() => location.origin + " " + document.title')" = "\"$URL Set & Signal — your training, in focus\"" ] &&
    raw_browser --raw run-code "async page => { await page.getByText('Sign in with Shared Auth').waitFor({ timeout: 15000 }); }" > /dev/null && echo "browser shows it"
}
doctor() { CHECKED=; [ -n "$RUN" ] && [ -f "$RUN/.verify-run" ] && [ -d "$EVIDENCE" ] && [ -n "$BUILD_SUMS" ] || return 1; checks > "$RUN/checks" 2>&1 && CHECKED=1; tee -a "$EVIDENCE/doctor.txt" < "$RUN/checks"; [ -n "$CHECKED" ] || { echo "STOP: Doctor failed after the last line above"; return 1; }; }
doctor
```

Expect ten lines. The checks stop at the first that fails, and every later step refuses to run until all have passed.

## Drive

[features/README.md](features/README.md) lists each feature. Run the files your change touches, or all six for a change to shared code, dependencies or the build.

## Evidence

Everything goes in `$EVIDENCE`, outside the repository: `mcp.log` has each tool call with its answer, `garmin.log` each write to Garmin. Open every screenshot.

## Fault check

Doctor checks file names and SHA-256 digests in the entire served tree and the copied source directories listed in `sum_build`. It also checks the original source list against both trees. Generated dependencies and runtime data are outside that list. To exercise its failure path after driving, add a file to the disposable build. Expect Doctor to fail before “API serves this web build” and the tool call to stop. Then clean up.

```sh
(checked && cd "${COPY:?}/web/dist" && set -C && echo fault > verify-fault.txt) && doctor
mcp_call get_bodyweight '{}'
```

## Clean up

In a new shell, paste the `RUN=… REPO=… EVIDENCE=…` line that Launch printed first.

```sh
list_ours() {
  local processes folders uid
  uid=$(id -u) && processes=$(ps -axww -o pid=,ppid=,command=) && folders=$(lsof -a -u "$uid" -d cwd -Fpn 2> /dev/null) || return 1
  printf '%s\n' "$processes" "== folders" "$folders" | (cd / && RUN=${RUN:?} ME=$$ LC_ALL=C awk '
    /^== folders$/ { folders = 1; next }
    !folders { pid = $1; parent[pid] = $2; sub(/^ *[0-9]+ +[0-9]+ /, ""); command[pid] = $0; if (index($0, ENVIRON["RUN"] "/")) hit[pid] = 1; next }
    /^p/ { pid = substr($0, 2); folder[pid] = 1 }
    /^n/ && index(substr($0, 2) "/", ENVIRON["RUN"] "/") == 1 { hit[pid] = 1 }
    END { me = ENVIRON["ME"]; if ((me in command) + (me in folder) < 2) exit 1; for (pid in hit) mine[pid] = command[pid] != command[me] || parent[pid] == 1 || ((me in hit) == 0 && command[parent[pid]] == command[me]); for (p = me; p > 1; p = parent[p]) mine[p] = 0; for (pid in mine) if (mine[pid] && pid in command && pid > 1) print pid }')
}
owned_run() {
  [ -n "$RUN" ] && [ -n "$REPO" ] && [ -d "$EVIDENCE" ] && [ "$RUN" = "$(cd "$RUN" && pwd -P)" ] &&
    [ -f "$RUN/.verify-run" ] && [ ! -L "$RUN/.verify-run" ] && printf '%s\n' "$RUN" "$REPO" "$EVIDENCE" | cmp -s - "$RUN/.verify-run"
}
ports_free() {
  local ports listeners
  ports=$(cat "$RUN/ports") || return 1
  [ "$ports" = pending ] && return 0
  listeners=$(lsof -nP -iTCP -sTCP:LISTEN -Fn) || return 1
  printf '%s\n' "$listeners" | awk -v ports="$ports" '
    BEGIN { if (ports !~ /^[0-9]+(,[0-9]+)*$/) exit 1; n=split(ports, p, ","); for (i=1; i<=n; i++) wanted[p[i]]=1 }
    /^n.*:[0-9]+$/ { seen=1; sub(/^.*:/,""); if ($0 in wanted) busy=1 }
    END { if (!seen || busy) exit 1 }'
}
clean_up() {
  local left signal i
  owned_run || { echo "STOP: run marker or evidence does not match"; return 1; }
  CHECKED=
  for signal in TERM KILL; do
    left=$(list_ours) || { echo "STOP: cannot enumerate processes"; return 1; }
    [ -n "$left" ] || break
    printf '%s\n' "$left" | xargs kill -"$signal" 2> /dev/null
    for i in $(seq 20); do
      left=$(list_ours) || { echo "STOP: cannot enumerate processes"; return 1; }
      [ -n "$left" ] && sleep 0.5 || break
    done
  done
  [ -z "$left" ] && ports_free || { echo "STOP: processes or ports still busy, or listener check failed"; return 1; }
  echo "all processes stopped"
  owned_run && rm -rf "${RUN:?}" && echo "run folder removed" || return 1
  ls "$EVIDENCE"; echo "evidence: $EVIDENCE"; git -C "${REPO:?}" --no-pager status --short
}
clean_up
```

`list_ours` finds processes by the run folder's unique name, in their command or as their working folder, so this also works after a crash or Ctrl-C. Cleanup needs both process listings to succeed and include this shell. When ports were recorded, it also needs a successful, nonempty listener listing with none of those ports in use. If a check fails, keep the run and retry. Keep `$EVIDENCE`. The checkout must show only your own changes.

## Report

Give each step you ran, the line that proves it, the screenshot paths and the evidence path. Say that sign-in, Garmin and the token broker were faked and Convex was local. Not covered: a real watch, `next_workout_suggestion` (needs a ZeroRouter key), push notifications, exercise pictures (they come from another host, which the browser may not reach), Android and the deployed sites.
