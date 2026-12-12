# Privacy policy

SnoozePool is an alarm app that can lock SKR on Solana. This is the policy for the Android app, the Convex backend, and on-chain use.

## What we collect

- A random device id stored on the phone, used for practice alarms and to check for overlapping challenges on the same installation.
- Your wallet address after you sign in with Seed Vault or a Mobile Wallet Adapter wallet.
- An Expo push token so the server can send reminder, wake, missed, and claim alerts.
- Alarm times, labels, and time zone and offset you save.
- On-chain vault, commit, check-in, finalize, and claim activity, which is public on Solana.

- During a staked wake-up, the phone reads the accelerometer (to count steps) and a few device settings (whether an accessibility service that can tap for you is on, whether USB debugging or automatic time is on). These are summarised into a small record on the phone. Only its SHA-256 hash is written to Solana with your check-in. The record itself is not uploaded.
- If you turn on the "Scan a code" or "Photo of a place" mission, the camera is used on those screens only. For a code, only a salted hash is kept. For a place, the photo you register and a small 20×20 colour fingerprint of it are kept in the app's private storage on your phone; photos taken at wake-up are deleted as soon as they're compared. None of this is uploaded; only a match score is part of the hashed wake-up record.

We do not collect your seed phrase, private keys, or Seed Vault secrets. The wallet signs a one-time login message. Convex receives the message signature to verify your address. Signed Solana transactions and their signatures are public.

## How it is used

- Schedule local exact alarms and full-screen wake screens.
- Reserve and settle 10 SKR stakes.
- Send push notifications for upcoming alarms, backup wake-ups, missed windows, and settled claims.
- Warn about conflicting bookings for an installation. The device ID is resettable.

## Permissions

Android may ask for notifications, exact alarms, full-screen intents, ignore-battery-optimizations, overlay, and (on some makers) autostart. Those exist so the alarm can ring with the screen off. They are not used to read other apps. The accessibility check only lists which enabled services can perform gestures. SnoozePool does not run an accessibility service itself.

## Sharing

Push delivery uses Expo’s push service and, on Android, Firebase Cloud Messaging. Notifications may show activity and prices on the lock screen. The Solana RPC provider can see wallet lookups, including Wake buddies. Convex requests market prices from CoinGecko using coin IDs and currencies. Those requests contain no alarm or wallet details. Opening the attribution link takes you to CoinGecko. Builds with Sentry enabled can send crash diagnostics to Sentry. We do not sell personal data.

## Retention

The phone stores a device ID and session token. Convex stores a hash of the session token. Signing in again replaces the previous session for that wallet. Disconnect revokes the session. Saved alarms, device and push registrations, and faucet records may remain on Convex. Deleting an alarm removes its schedule. Disconnecting or uninstalling does not cancel challenges or revoke on-chain delegation. Turn off challenges and revoke automatic locks separately. Public Solana transaction history remains available.

## Contact

SnoozePool — https://wakepool.app
