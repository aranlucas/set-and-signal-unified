# Programs

A program is a set of routines and a week that says when to do them. An assistant previews a change over MCP, then saves it with the revision from the preview. The plan page shows the result.

## Sub-features

- The list of tools
- Preview, which saves nothing
- Save, and a stale save
- Refused programs
- The plan page

## How to get to it (user POV)

Ask an assistant that is connected to `/mcp` for a program. In the app, press **My program**, or **Plan** on a phone.

## Driving it with mcp-inspector and playwright-cli

Preconditions: Helpers, Launch and Doctor have passed in this shell.

1. List the tools, then preview a program. Nothing is saved yet.

   ```sh
   new_person program
   equal "tools" "$(checked && raw_mcp --header "Authorization: Bearer $(cat "$RUN/data/$WHO.token")" --method tools/list | jq '.result.tools | length')" 22
   PLAN='{"routines":[{"id":"push","name":"Push <b>A</b>","ex":[{"id":"0025","sets":2,"reps":8,"weight":50}]}],"week":{"5":[{"routineId":"push"}]}}'
   mcp_call preview_program "$PLAN"; answer_is "preview" '[.revision, .diff.summary]' '[0,"1 routines added, 0 updated, 0 removed, 1 schedule changes"]'
   mcp_call get_routines '{}'; answer_is "nothing saved" '.routines' '[]'
   ```

2. Save it. The same save again is stale and must be refused.

   ```sh
   SAVE=$(jq -nc --argjson p "$PLAN" '$p + {expectedRevision: 0}')
   mcp_call set_program "$SAVE"; answer_is "saved" '[.ok, .routines[0].name]' '[true,"Push <b>A</b>"]'; REVISION=$(jq .result.structuredContent.revision "$RUN/answer.json")
   mcp_refuses set_program "$SAVE" "training data revision conflict: expected 0, actual $REVISION"
   ```

3. Send broken programs. Each message names the field and the rule, and the saved program stays.

   ```sh
   mcp_refuses preview_program '{"routines":[{"name":"Push","ex":[{"id":"0025","sets":0,"reps":8}]}]}' "routine 0: ex[0].sets must be 1 or greater"
   mcp_refuses set_program '{"expectedRevision":1,"routines":[]}' "routines must contain at least 1 item"
   mcp_call get_routines '{}'; answer_is "still saved" '[.routines[] | [.id, .ex[0].sets, .ex[0].weight]]' '[["push",2,50]]'
   ```

4. Open the plan. Friday has the routine and the tags in its name are plain text. Then replace the program over MCP: the open page follows without a reload.

   ```sh
   open_app plan; shows 'Push <b>A</b>'
   equal "week" "$(read_page '() => document.querySelector("main").innerText.match(/Friday\n.*/)[0].replace("\n", ": ")')" 'Friday: Push <b>A</b>'
   picture plan 1440 900; picture plan 390 844
   mcp_call set_program "$(echo "$SAVE" | jq -c --argjson r "$REVISION" '.routines[0].name = "Push B" | .expectedRevision = $r')"; shows 'Push B'
   stayed_quiet
   ```

5. Somebody else sees none of it.

   ```sh
   new_person other; mcp_call get_routines '{}'; answer_is "other person" '.routines' '[]'
   ```

## Gotchas

- Days run from 0, Sunday, to 6, Saturday. The page starts on Monday.
- `0025` is the barbell bench press.
