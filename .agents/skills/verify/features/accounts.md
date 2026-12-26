# Accounts

People sign in through a shared sign-in service, which this run fakes. Only people in the user table get in.

## Sub-features

- Sign-in of a known and an unknown person
- MCP access without a token or with a wrong one
- Admin rights
- Broken sign-in links
- Sign-out, here and everywhere

## How to get to it (user POV)

Open the app and press the sign-in button. **Settings** has **Sign out** and **Sign out everywhere**.

## Driving it with curl, mcp-inspector and playwright-cli

Preconditions: Helpers, Launch and Doctor have passed in this shell.

1. Sign in as a known person, who is not an admin. An unknown person gets no session.

   ```sh
   new_person account
   equal "own profile" "$(api_status /api/me) $(jq -c '[.user.name, .user.admin]' "$RUN/body")" '200 ["Vera Example",false]'
   equal "admin page" "$(api_status /api/admin/users) $(cat "$RUN/body")" '403 {"error":"forbidden"}'
   KNOWN=$WHO; checked && raw_sign_in "stranger-$RANDOM"; equal "unknown person" "$(cat "$RUN/status") $(api_status /api/me)" "403 401"; checked && raw_sign_in "$KNOWN"
   ```

2. Without a session or a valid token, nothing answers. A sign-in link that this server did not start is refused.

   ```sh
   equal "no session" "$(checked && curl -s -m 10 -o /dev/null -w '%{http_code}' "$URL/api/me")" 401
   equal "MCP without a token" "$(checked && raw_mcp --method tools/list > /dev/null 2>&1; echo $?)" 3
   equal "MCP with a wrong token" "$(checked && raw_mcp --header 'Authorization: Bearer wrong' --method tools/list > /dev/null 2>&1; echo $?)" 3
   foreign_link() { curl -s -m 10 -c "$RUN/foreign.jar" -o /dev/null "$URL/api/auth/login"; curl -s -m 10 -b "$RUN/foreign.jar" -o /dev/null -w '%{http_code}' "$URL/api/auth/callback?code=$WHO&state=abc"; }
   equal "foreign sign-in link" "$(checked && foreign_link)" 400
   ```

3. Open the app as this person and sign out in this browser.

   ```sh
   open_app home; shows 'Vera Example'; equal "greeting" "$(read_page '() => document.querySelector(".dashboard-heading p").textContent.split(".")[0]')" "Welcome back, Vera"
   picture home 1440 900; picture home 390 844; stayed_quiet
   browser_session() { read_page 'async () => (await fetch("/api/me")).status'; }
   visit settings; equal "session before" "$(browser_session)" 200; press_button 'Sign out'; shows 'Sign out?'; press_button 'Sign out'; shows 'Sign in with Shared Auth'
   equal "session after" "$(browser_session)" 401; act screenshot --filename=sign-out.png
   ```

4. Sign out everywhere. That also ends the session that curl holds for the same person.

   ```sh
   open_app settings; equal "other session before" "$(api_status /api/me)" 200
   act click "getByRole('button', { name: /^Sign out everywhere/ })"; shows 'Sign out everywhere?'; press_button 'Sign out everywhere'; shows 'Sign in with Shared Auth'
   equal "other session after" "$(api_status /api/me)" 401
   ```

5. The person named in `ADMIN_SUBS` sees everybody.

   ```sh
   checked && add_person admin; sign_in admin; equal "admin page for an admin" "$(api_status /api/admin/users) $(jq '.users | length > 1' "$RUN/body")" "200 true"
   ```

## Gotchas

- `add_person` gives everybody the same name.
- **Sign out** only clears the cookie of that browser. Copies of the session go on until **Sign out everywhere**.
