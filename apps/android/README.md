<img src="assets/icon.svg" width="64" height="64" alt="App icon">

# Set & Signal for Android

The native Android app of [Set & Signal](../../README.md). Built with Expo SDK 58,
React Native and Jetpack Compose / Material 3 controls through `@expo/ui`.
The package id `app.fivefold.lifts`, the `fivefold` scheme and workspace name,
and the `fivefold.db` database are kept from the app's earlier name, Fivefold, so
existing installs keep upgrading.

## What it does

Without an account it is an offline 5×5 log:

- Alternate **A:** squat, bench press, barbell row and **B:** squat, overhead
  press, deadlift. Work sets are 5×5, deadlift 1×5.
- Tap + to record 5 reps; tap a logged counter to choose 0–5 reps or Clear.
  Undo restores the previous result and timer. Zero is an attempted set; empty
  is skipped.
- Every change is saved before the UI acknowledges it; reopen to resume.
- Finishing saves history, updates planned weights and alternates A/B.
  Completing every rep adds the lift's increment; three fully attempted misses
  deload 10% (floored to the increment and bar). Both can be turned off.
- Rest timer with alarm-clock notifications, plate calculator with an optional
  plate inventory, warm-up suggestions, history, progress charts, a home-screen
  widget, JSON backup/restore and CSV export.

Signed in to a Set & Signal server, it also caches strength routines planned on
the web, records them, syncs completed workouts, shows account history and
progress, and can preview, publish and review Garmin workouts. See
[docs/architecture.md](../../docs/architecture.md#android-sign-in-and-sync).

Design rules are in [DESIGN.md](DESIGN.md); code boundaries and storage rules in
[docs/architecture.md](docs/architecture.md).

## Develop

Use Node 24+, JDK 17 and an Android SDK (compile SDK 37, target SDK 36).

```sh
pnpm install --frozen-lockfile
pnpm run check      # expo install --check, lint, typecheck, format, tests, perf gate
pnpm android        # expo run:android: build, install and start Metro
pnpm start          # Metro only, for later JS changes
```

`pnpm run check` includes a React Compiler gate, render-count snapshots and
`pnpm run perf`, a 10,000-session CPU benchmark (16 ms p95 for a fresh summary,
8 ms per 1,000 cached reads). These are development-machine gates, not device
measurements.

Installed-app tests drive a release APK on an emulator or phone; see
[docs/e2e.md](docs/e2e.md). CI runs `tests/e2e/offline-session.e2e.ts` on every
pull request.

## Release APK

```sh
pnpm run check
pnpm run build:apk   # EAS local build → artifacts/Fivefold.apk
```

`build:apk` runs the pinned EAS CLI (`pnpm eas`) with the `preview` profile in
`eas.json`, which produces a signed APK locally. It needs an Expo account
(`pnpm eas login`), JDK 17 and an Android SDK; set `ANDROID_HOME` if the SDK is
not in `~/Library/Android/sdk`.

Signing uses the git-ignored `credentials.json` at the repository root, in
[Expo's local credentials format](https://docs.expo.dev/app-signing/local-credentials/).
The existing release key is `~/.local/share/fivefold/signing/release.jks` with
alias `fivefold`, its password in the adjacent `password` file. Reuse it and raise
`android.versionCode` so updates install over existing data. Back that directory
up before moving machines. Never commit `credentials.json`, the keystore or its
password.

`pnpm run verify:apk` checks a built APK's signature, package, version, target
SDK and ABIs.
