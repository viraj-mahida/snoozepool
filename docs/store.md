# Store and release declarations

## Play policy

SnoozePool is an alarm clock. Declare these as core functionality:

- **Exact alarms** (`SCHEDULE_EXACT_ALARM` / `USE_EXACT_ALARM`): the product rings at a user-chosen time. Use `AlarmManager.setAlarmClock`.
- **Full-screen intent** (`USE_FULL_SCREEN_INTENT`): the wake screen must appear over the lock screen.
- **Ignore battery optimizations** (`REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`): Doze would delay or drop the alarm. Allowed use case: alarm apps.
- **Foreground service** (`FOREGROUND_SERVICE_SYSTEM_EXEMPTED` + `MEDIA_PLAYBACK`): a short ringing service with `CATEGORY_ALARM` so sound continues if the activity is killed.
- **Overlay** (`SYSTEM_ALERT_WINDOW`): fallback on makers that suppress full-screen intents (Xiaomi, some Samsung builds).
- **Camera** (`CAMERA`): for optional code and photo missions. The reference photo stays in app-private storage. Frames are decoded on the device for a barcode and never stored or uploaded. Only a salted hash of the code is kept. No `RECORD_AUDIO` (`recordAudioAndroid: false`).

Do not claim SMS, location, or contacts. `blockedPermissions` is unused; do not add leftover Expo permissions if Play flags them.

## Firebase / FCM

1. Create a Firebase Android app for `com.wakepool.app`.
2. Download `google-services.json` into `app/` (gitignored).
3. Set `expo.android.googleServicesFile` to `./google-services.json` in `app.json`, ensuring the client configuration file is also available to the build worker. Configure FCM sending credentials separately in EAS.
4. Create an EAS project (`cd app && npx eas-cli init`) and put the project id in `expo.extra.eas.projectId` and `EXPO_PUBLIC_EAS_PROJECT_ID`.
5. Optional: `npx convex env set EXPO_ACCESS_TOKEN <token>` for authenticated Expo Push API calls.

Without FCM credentials, local exact alarms still work. Server backup-wake and reminder pushes need the Expo project id plus FCM.

## Sentry

Set `EXPO_PUBLIC_SENTRY_DSN` in EAS env for production JS crash reports. Native crash upload needs the Sentry Expo plugin and org/project slugs; add those when the Sentry project exists.

## Convex production

The linked deployment today is **dev** `glorious-gnat-149`. Before a public store build:

1. `npx convex deploy --cmd 'true'` against a production Convex project (needs an explicit yes).
2. Point `EXPO_PUBLIC_CONVEX_URL` at that production URL in the EAS production profile.
3. Set production `CRANK_KEYPAIR`, `SKR_MINT`, and `SOLANA_RPC_URL`.
4. Keep this release on devnet. The crank and faucet check the devnet mint and operator. A mainnet release needs a separate review of the program, client, backend and key custody.

## Solana dApp Store (Seeker)

- Package: `com.wakepool.app`
- Scheme: `wakepool://`
- Privacy policy: [docs/privacy.md](privacy.md)
- Listing kit (icon, banner, screenshots, copy, release checklist): [docs/dapp-store/LISTING.md](dapp-store/LISTING.md)

## Signing

EAS manages the Android upload keystore. Do not commit `.jks` files. Use `eas credentials` for the production keystore.
