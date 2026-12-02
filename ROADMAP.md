# Roadmap

## Now

- Run the whole loop once for real: deploy this repository, connect a real Garmin account from the product, publish a reviewed workout, do it on a watch, and see the recorded sets come back into history. This has never been done.
- Android: resolve a sync conflict on the phone, the way the web app does, instead of only reporting it and exporting a file.

## Next

- Web and Android: see sleep, HRV and resting heart rate from Garmin as charts next to training history, not only through the assistant.
- Android: record timed and cardio routines from a web plan, not only strength routines.
- Approve an assistant or the Android app once, instead of on every OAuth sign-in.
- Assistants: get a morning recovery summary (sleep, HRV, resting heart rate) when it is ready, clearly labelled as received data, not a readiness score.

## Later

- Assistants: get an update event when Garmin adds detail to an activity already reported.
- Assistants: get a reminder when a scheduled workout is due, and a note when it was not recorded.
- Android: choose a lighter bar from presets.

## Known bugs

- Writes from the Go API (MCP tools, REST, workout import/finalize) go through Convex `training:replace`, which checks only that the state is an object. A record the web schema rejects then blocks the whole web snapshot, and every web device shows "Changes haven't synced".
- Go validates the stored schedule on every load. One plan session with a non-`HH:MM` start or an over-long label (possible through web plan import) makes every Go operation fail for that user, including `/api/workout/finalize`, so the Android outbox retries forever.
- Security: the Garmin OAuth callback is bound only to the account that started the connection, not to its browser. Someone who starts a connection and gets another person to approve it can link that person's Garmin account to their own and read their Garmin health data.
- Android falls back to an empty hosted profile (unit `lb`) when the profile fails to parse, for example on a routine with fractional `sets`, which Go accepts. A kg account then records loads about 2.2× off without an error, and its routine list goes empty.
