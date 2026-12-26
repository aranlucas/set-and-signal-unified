# Verification helpers

Paste this block in the shell where you will run [Launch](SKILL.md#launch). It defines the launch and drive commands without starting a process.

```sh
clean_env() { [ -n "$RUN" ] && env -i PATH="$PATH" HOME="$RUN/home" TMPDIR="${TMPDIR:-/tmp}" LANG=en_US.UTF-8 HUSKY=0 WRANGLER_SEND_METRICS=false GOCACHE="$(go env GOCACHE)" GOMODCACHE="$(go env GOMODCACHE)" PORTLESS_STATE_DIR="$RUN/portless" PORTLESS_HTTPS=0 PORTLESS_SYNC_HOSTS=0 PORTLESS_PORT="$PROXY_PORT" "$@" < /dev/null; }
list_sources() { (cd "${REPO:?}" && comm -23 <(git -c core.quotePath=false ls-files -co --exclude-standard | sort -u) <(git -c core.quotePath=false ls-files -d | sort -u) | grep -vE '(^|/)\.env[^/]*$'); }
sum_sources() { list_sources | (cd "${1:?}" && tr '\n' '\0' | xargs -0 shasum 2> /dev/null); }
sum_build() {
  (cd "${COPY:?}" && clean_env node -e '
    const fs = require("node:fs"), crypto = require("node:crypto");
    for (const root of process.argv.slice(1)) for (const relative of fs.readdirSync(root, {recursive:true}).sort()) {
      const name = root + "/" + relative;
      const info = fs.lstatSync(name);
      if (info.isDirectory()) continue;
      if (!info.isFile()) process.exit(1);
      console.log(JSON.stringify(name), crypto.hash("sha256", fs.readFileSync(name)));
    }' web/dist web/src web/convex web/public cmd internal apps/garmin/src apps/garmin/test/verify packages/training/src)
}
unused_port() { node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})'; }
run_portless() { clean_env "$COPY/node_modules/.bin/portless" "$@"; }
convex_cli() { (cd "$COPY/web" && clean_env CONVEX_SELF_HOSTED_URL="$CONVEX" CONVEX_SELF_HOSTED_ADMIN_KEY="$CONVEX_KEY" node_modules/.bin/convex "$@"); }
fetch_convex() {
  local target=unknown-linux-gnu cpu=x86_64
  [ "$(uname)" = Darwin ] && target=apple-darwin; uname -m | grep -qE 'arm64|aarch64' && cpu=aarch64
  curl -sfL -m 300 -o "$RUN/convex.zip" "https://github.com/convex/convex-backend/releases/download/$CONVEX_BUILD/convex-local-backend-$cpu-$target.zip" && unzip -oq "$RUN/convex.zip" -d "$RUN/convex"
}
build_copy() {
  cd "$COPY" && clean_env pnpm install --frozen-lockfile --filter '!fivefold' && clean_env pnpm --dir web build &&
    clean_env go build -o "$RUN/convex-key" ./cmd/opengym-convex-key && clean_env go test -c -o "$RUN/api.test" ./cmd/opengym-api &&
    clean_env npm install --silent --prefix "$RUN/cli" @playwright/cli@0.1.27 @modelcontextprotocol/inspector@2.20.0 && fetch_convex
}
serve_convex() { cd "$RUN/convex" && clean_env "$RUN/convex/convex-local-backend" --interface 127.0.0.1 --port "${CONVEX##*:}" --site-proxy-port "$1" --instance-name verify --instance-secret "$2" --local-storage "$RUN/convex/files" --disable-beacon "$RUN/convex/data.sqlite3"; }
serve_api() { cd "$COPY" && run_portless run --no-worktree --name $NAME env VERIFY_SERVE=1 PUBLIC_URL="$URL" ORIGIN="$URL" DATA_DIR="$RUN/data" CONVEX_URL="$CONVEX" WEB_DIST="$COPY/web/dist" ADMIN_SUBS=admin SHARED_AUTH_CLIENT_ID=web SHARED_AUTH_CLIENT_SECRET=local GARMIN_AUTH_ISSUER="$ISSUER" GARMIN_MCP_RESOURCE="$GARMIN/mcp" "$RUN/api.test" -test.run TestVerifyServe -test.timeout 0; }
serve_garmin() { cd "$COPY/apps/garmin" && clean_env VERIFY_STATE="$RUN/garmin" CLOUDFLARE_DEV_REGISTRY_PATH="$RUN/registry" ISSUER="$ISSUER" "$COPY/node_modules/.bin/portless" run --no-worktree --name garmin.$NAME vite -c test/verify/vite.config.ts; }
answers() { for i in $(seq 60); do sleep 0.5; curl -sf -m 10 -o /dev/null "$1" && return 0; kill -0 "$2" || return 1; done; return 1; }
launch() {
  local secret pid
  [ -n "$RUN" ] && [ -n "$EVIDENCE" ] && grep -qs '^module .*/set-and-signal-unified$' "$REPO/go.mod" || { echo "STOP: not in the repository root, or no temporary folder"; return 1; }
  mkdir -p "$EVIDENCE" && EVIDENCE=$(cd "$EVIDENCE" && pwd -P) || return 1
  case "$EVIDENCE/" in "$RUN/"*|"$REPO/"*) echo "STOP: keep evidence outside the run and checkout"; return 1;; esac
  echo pending > "$RUN/ports" && printf '%s\n' "$RUN" "$REPO" "$EVIDENCE" > "$RUN/.verify-run" && mkdir -p "$RUN/home" "$RUN/data" "$RUN/convex" "$COPY" || return 1
  SUMS=$(sum_sources "$REPO"); [ -n "$SUMS" ] || return 1; list_sources | tar -C "$REPO" -cf "$RUN/copy.tar" -T - && tar -xf "$RUN/copy.tar" -C "$COPY" || return 1
  (build_copy) > "$EVIDENCE/build.log" 2>&1 || return 1
  BUILD_SUMS=$(sum_build) && [ -n "$BUILD_SUMS" ] || return 1
  secret=$(openssl rand -hex 32) && CONVEX_KEY=$(clean_env "$RUN/convex/convex-local-backend" keygen admin-key --instance-name verify --instance-secret "$secret") || return 1
  CONVEX=http://127.0.0.1:$(unused_port) PROXY_PORT=$(unused_port) ISSUER=http://127.0.0.1:$(unused_port)/api/auth; URL=http://$NAME.localhost:$PROXY_PORT GARMIN=http://garmin.$NAME.localhost:$PROXY_PORT SERVER=$URL
  site_port=$(unused_port) && [ -n "$site_port" ] && [ -n "$PROXY_PORT" ] && [ -n "${CONVEX##*:}" ] || return 1
  printf '%s,%s,%s' "$site_port" "${CONVEX##*:}" "$PROXY_PORT" > "$RUN/ports" || return 1
  serve_convex "$site_port" "$secret" > "$EVIDENCE/convex.log" 2>&1 & pid=$!
  answers "$CONVEX/instance_name" $pid && ps -ww -o command= -p "$(lsof -nP -t -iTCP:"${CONVEX##*:}" -sTCP:LISTEN)" | grep -qF "$RUN/convex/" || return 1
  { convex_cli env set AUTH_ISSUER "$URL" && convex_cli env set AUTH_JWKS "$(clean_env DATA_DIR="$RUN/data" "$RUN/convex-key")" && convex_cli dev --once; } > "$EVIDENCE/convex-push.log" 2>&1 || return 1
  serve_api > "$EVIDENCE/api.log" 2>&1 & pid=$!
  answers "$URL/api/health" $pid && run_portless doctor > "$EVIDENCE/proxy-start.txt" && grep -qF "PID file points to the responding proxy" "$EVIDENCE/proxy-start.txt" || return 1
  serve_garmin > "$EVIDENCE/garmin.log" 2>&1 & pid=$!
  answers "$GARMIN/health" $pid
}
raw_browser() { (cd "${RUN:?}" && clean_env "$RUN/cli/node_modules/.bin/playwright-cli" -s="${RUN##*/}" "$@"); }
raw_mcp() { clean_env "$RUN/cli/node_modules/.bin/mcp-inspector" --cli "$SERVER/mcp" --stored-auth-only --format json -q "$@"; }
add_person() { local id; id=$(printf %s "$1" | shasum | cut -c1-20) && sqlite3 -cmd '.timeout 5000' "$RUN/data/opengym.db" "INSERT OR IGNORE INTO users(id,name,created) VALUES('$id','Vera Example',datetime('now')); INSERT OR IGNORE INTO oidc_identities(provider,subject,user_id,created) VALUES('shared','$1','$id',datetime('now'));"; }
raw_sign_in() {
  local jar="$RUN/$1.jar" state; WHO=$1 SERVER=$URL
  state=$(curl -s -m 10 -c "$jar" -o /dev/null -w '%{redirect_url}' "$URL/api/auth/login" | grep -oE 'state=[0-9a-f]+')
  curl -s -m 10 -b "$jar" -c "$jar" -o /dev/null -w '%{http_code}' "$URL/api/auth/callback?code=$1&$state" > "$RUN/status"
}
raw_call() { raw_mcp --header "Authorization: Bearer $(cat "$RUN/data/$WHO.token")" --method tools/call --tool-name "$1" --tool-args-json "$2" > "$RUN/answer.json" 2> "$RUN/answer.err"; CODE=$?; { echo "$WHO $1 $2 -> exit $CODE"; cat "$RUN/answer.json"; } >> "$EVIDENCE/mcp.log"; return $CODE; }
raw_garmin_user() { WHO=$1 SERVER=$GARMIN; curl -s -m 10 "$ISSUER/garmin-token?sub=$1" | jq -r . > "$RUN/data/$1.token"; }
checked() { [ -n "$CHECKED" ] || { echo "STOP: Doctor has not passed" >&2; return 1; }; }
equal() { checked || return 1; [ "$2" = "$3" ] && echo "ok $1: $2" || { echo "FAILED: $1 is '$2', not '$3'"; return 1; }; }
sign_in() { checked && raw_sign_in "$1"; equal "sign in as $1" "$(cat "$RUN/status" 2> /dev/null)" 303; }
new_person() { local name; name=$1-$(date +%s)-$RANDOM; checked && add_person "$name" && sign_in "$name"; }
new_garmin_user() { checked && raw_garmin_user "$1-$(date +%s)-$RANDOM" && echo "ok Garmin user $WHO"; }
api_status() { checked && curl -s -m 10 -b "$RUN/$WHO.jar" -H "Origin: $URL" -o "$RUN/body" -w '%{http_code}' "$URL$1" "${@:2}"; }
mcp_call() { checked || return 1; raw_call "$@"; [ "$CODE" = 0 ] && echo "ok $1" || { echo "FAILED: $1 gave exit $CODE: $(head -c 300 "$RUN/answer.json" 2> /dev/null)"; return 1; }; }
mcp_refuses() { checked || return 1; raw_call "$1" "$2"; equal "$1 exit code" "$CODE" 5; equal "$1 says" "$(jq -rs '.[0].result.content[0].text' "$RUN/answer.json")" "$3"; }
answer_is() { equal "$1" "$(jq -cs ".[0].result.structuredContent | $2" "$RUN/answer.json" 2> /dev/null)" "$3"; }
act() { local out; checked || return 1; out=$(raw_browser --raw "$@" 2>&1) || { echo "FAILED: $*"; echo "$out" | head -8; return 1; }; }
read_page() { checked && raw_browser --raw eval "$1" | jq -r .; }
visit() { act goto "$URL/#/$1"; }
open_app() { act goto "$URL/api/health" && act localstorage-clear && act cookie-set gymsid "$(awk '/gymsid/{print $7}' "$RUN/$WHO.jar")" --domain="$NAME.localhost" --httpOnly && visit "$1"; }
press_button() { act click "getByRole('button', { name: '$1', exact: true })"; }
shows() { act run-code "async page => { await page.getByText('$1', { exact: true }).filter({ visible: true }).first().waitFor({ timeout: 15000 }); }" && echo "ok page shows: $1"; }
capture() { checked && act screenshot --filename="$1.png" && cp "${RUN:?}/$1.png" "${EVIDENCE:?}/$1.png"; }
SIDEWAYS='() => { const w = document.documentElement.clientWidth; scrollTo(10000, 0); const moved = Math.max(scrollX, document.scrollingElement.scrollLeft); scrollTo(0, 0); const clipped = [...document.body.querySelectorAll("*")].filter(e => { const r = e.getBoundingClientRect(); if (!r.width || !r.height || getComputedStyle(e).visibility === "hidden" || (r.left >= -1 && r.right <= w + 1)) return false; for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) if (getComputedStyle(a).overflowX !== "visible") return false; return true; }).length; return `scrolled ${moved}px, ${clipped} clipped`; }'
picture() {
  act resize "$2" "$3" && capture "$1-$2" &&
    equal "viewport at $2" "$(read_page '() => [innerWidth, innerHeight].join("x")')" "${2}x${3}" &&
    equal "horizontal overflow at $2" "$(read_page '() => document.documentElement.scrollWidth > document.documentElement.clientWidth')" false &&
    equal "sideways scrolling and clipping at $2" "$(read_page "$SIDEWAYS")" "scrolled 0px, 0 clipped"
}
stayed_quiet() {
  local seen pictures=https://cdn.jsdelivr.net/gh/hasaneyldrm/exercises-dataset@; checked || return 1; seen=$(raw_browser --raw requests --static | grep -oE '(https?|wss?)://[^ ]+')
  [ -n "$seen" ] || { echo "FAILED: no requests recorded"; return 1; }
  equal "requests to other hosts" "$(echo "$seen" | grep -vF -e "$URL/" -e "$CONVEX/" -e "${ISSUER%/api/auth}/" -e "ws${CONVEX#http}/" -e "$pictures")" ""; equal "console problems" "$(raw_browser --raw console warning | grep -E '^\[(ERROR|WARNING)\]' | grep -vF "$pictures")" ""
}
```

`new_person` signs in somebody who has no data yet and puts the name in `WHO`; later steps act as that person. `new_garmin_user` does the same for the Garmin Worker's own MCP server. `mcp_call` runs a tool, `answer_is` reads its answer, `mcp_refuses` expects an error with that text. Any `FAILED:` line is a finding.
