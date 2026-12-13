# Store and release notes

## Permissions

SnoozePool is an alarm clock. These permissions are needed for it to ring:

- **Exact alarms** (`SCHEDULE_EXACT_ALARM` / `USE_EXACT_ALARM`): ring at the time the user chose.
- **Full-screen intent** (`USE_FULL_SCREEN_INTENT`): show the wake screen over the lock screen.
- **Ignore battery optimizations** (`REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`): stop Doze from delaying the alarm.
- **Foreground service** (`FOREGROUND_SERVICE_SYSTEM_EXEMPTED`, `MEDIA_PLAYBACK`): keep the alarm sound playing.
- **Overlay** (`SYSTEM_ALERT_WINDOW`): fallback on phones that block full-screen alarms.
- **Camera** (`CAMERA`): only for the code and photo activities. Nothing is recorded or uploaded, and only a salted hash of the code is kept.

The app does not use SMS, location or contacts.

## Push notifications

Backup pushes need a Firebase app for `com.wakepool.app`, `google-services.json` in `app/` (gitignored) and an EAS project. Local alarms work without them.

## Crash reports

Set `EXPO_PUBLIC_SENTRY_DSN` to enable Sentry crash reports.

## Solana dApp Store (Seeker)

- Package: `com.wakepool.app`
- Scheme: `wakepool://`
- Privacy policy: [privacy.md](privacy.md)
- Listing kit: [dapp-store/LISTING.md](dapp-store/LISTING.md)

## Signing

EAS manages the Android upload keystore. Never commit `.jks` files.
