<img src="assets/icon.svg" width="64" height="64" alt="App icon">

# Set & Signal for Android

The native Android app of [Set & Signal](../../README.md), built with Expo and Jetpack
Compose controls through `@expo/ui`. Without an account it is an offline 5×5 log.
Signed in to a Set & Signal server, it also records and syncs planned routines and can
publish Garmin workouts. Design rules are in [DESIGN.md](DESIGN.md).

## Develop

Use Node 24+, JDK 17 and an Android SDK (compile SDK 37, target SDK 36).

```sh
pnpm install --frozen-lockfile
pnpm run check      # lint, types, format, tests, perf gate
pnpm android        # build, install and start Metro
pnpm start          # Metro only, for later JS changes
```

Sign-in needs `EXPO_PUBLIC_API_URL` (the server's browser origin) and
`EXPO_PUBLIC_SHARED_AUTH_CLIENT_ID` in the build environment. The client is a public
native Auth client with PKCE, redirect `fivefold://auth/oauth` and scopes
`workset offline_access`.

## Installed-app tests

These drive a release build and **clear the app's data**: use a disposable API 36
emulator. From the repository root, with `ANDROID_SERIAL` set:

```sh
pnpm install --frozen-lockfile
cd apps/android
pnpm exec expo prebuild --platform android --no-install
abi="$(adb -s "$ANDROID_SERIAL" shell getprop ro.product.cpu.abi | tr -d '\r')"
(cd android && ./gradlew :app:assembleRelease "-PreactNativeArchitectures=$abi" --build-cache)
adb -s "$ANDROID_SERIAL" install -r android/app/build/outputs/apk/release/app-release.apk
E2E_DEVICE="$ANDROID_SERIAL" E2E_TELEMETRY_DISABLED=1 pnpm exec e2e run tests/e2e/offline-session.e2e.ts --target android
```

## Release APK

`pnpm run build:apk` writes a signed `artifacts/Fivefold.apk`; `pnpm run verify:apk`
checks it. The build needs an Expo account (`pnpm eas login`), and `ANDROID_HOME` if the
SDK is not in `~/Library/Android/sdk`.

Signing uses the git-ignored `credentials.json` at the repository root, in
[Expo's local credentials format](https://docs.expo.dev/app-signing/local-credentials/).
The existing release key is `~/.local/share/fivefold/signing/release.jks` with alias
`fivefold`, its password in the adjacent `password` file. Reuse it and raise
`android.versionCode` so updates install over existing data. Back that directory up
before moving machines. Never commit `credentials.json`, the keystore or its password.
