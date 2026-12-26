# Features

| File                               | Covers                                                                                |
| ---------------------------------- | ------------------------------------------------------------------------------------- |
| [accounts.md](accounts.md)         | Sign-in, unknown people, access to MCP, admin rights, sign-out                        |
| [programs.md](programs.md)         | Previewing and saving a program over MCP, stale saves, the plan page                  |
| [bodyweight.md](bodyweight.md)     | Weights over MCP and in the browser, live updates, saving while offline               |
| [workout.md](workout.md)           | A workout in the browser and over MCP, history, refused sets                          |
| [garmin-watch.md](garmin-watch.md) | Connecting Garmin, previewing and sending a watch workout, repeats                    |
| [garmin-mcp.md](garmin-mcp.md)     | The Garmin Worker's MCP server: summaries, activity files, events, refused redirects  |

Before any file: Helpers, Launch and Doctor from [SKILL.md](../SKILL.md) in this shell. Each file starts with `new_person` or `new_garmin_user`, so they run in any order and more than once.

A step passes when it prints only `ok` lines. Read the answer behind any `FAILED:` line in `$EVIDENCE/mcp.log`. Open each picture and look for cut-off text, overlaps and unreadable colours.
