# Roadmap

## Now

- Run the whole loop once for real: deploy this repository, connect a real Garmin account from the product, publish a reviewed workout, do it on a watch, and see the recorded sets come back into history. This has never been done.
- Android: resolve a sync conflict on the phone, the way the web app does, instead of only reporting it and exporting a file.

## Before production moves here

The live service still deploys from [aranlucas/set-and-signal](https://github.com/aranlucas/set-and-signal). In order:

1. **Sync again.** Port anything that repository gained after the commit in [the sync record](docs/set-and-signal-sync.md), then stop changing it.
2. **Decide how to go back.** Both versions share one Convex deployment and one SQLite volume. This version can save records the old web app rejects (the `fivefold` progression) or drops when edited (Garmin activity links, recorded units), so switching back is not safe once people train here. Export Convex, back up `/data`, and rehearse restoring both.
3. **Deploy Convex first.** Saves from this version send an operation ID, which the live Convex functions refuse. Check that the old web app still saves against the new functions before moving the API.
4. **Check the settings.** Production needs `ZEROROUTER_API_KEY`, the shared sign-in client and `ADMIN_SUBS`, and every hosted user linked as in [docs/shared-auth.md](docs/shared-auth.md). Garmin defaults to the shared connector.
5. **Move the Railway source.** `.railway/railway.go` still names the old repository. Change it, set `RAILWAY_TOKEN` and `RAILWAY_PRODUCTION_ENABLED`, and review the plan as in [.railway/README.md](.railway/README.md).
6. **Try it on real services.** Never done for this version: the Garmin loop above, a push notification on a real phone, and a suggestion from ZeroRouter.

## Next

- Android: see sleep, HRV and resting heart rate from Garmin as charts next to training history. The web app has this as the Recovery timeline; the numbers have not been checked against a real Garmin account yet.
- Android: record timed and cardio routines from a web plan, not only strength routines.
- Approve an assistant or the Android app once, instead of on every OAuth sign-in.
- Assistants: get a morning recovery summary (sleep, HRV, resting heart rate) when it is ready, clearly labelled as received data, not a readiness score.

## Later

- Assistants: get an update event when Garmin adds detail to an activity already reported.
- Assistants: get a reminder when a scheduled workout is due, and a note when it was not recorded.
- Android: choose a lighter bar from presets.
