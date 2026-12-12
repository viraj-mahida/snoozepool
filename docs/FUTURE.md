# Future work

Things we know we want after the one-check change. Each item says where the fix would live: **app** (the Android app), **backend** (Convex) or **program** (the Solana program). Nothing here is built yet.

## Before bed

- **Bedtime readiness check.** Before the user sleeps, check the network, the wallet connection, enough SOL for the fee, that Solana is reachable, that Do Not Disturb won't mute the alarm, that battery saver won't delay it, and offer a test alarm. Show one clear list with a fix for each red row. _App_ (with a small _backend_ health endpoint for the Solana check).
- **The backend pays the check-in fee, or refuses to book on low SOL.** Either the operator pays the wake-up transaction fee so an empty wallet can't cost a stake, or booking stops and tells the user when their SOL is too low to wake up. _Backend_, plus _app_ to build a transaction with the operator as fee payer, and a _program_ check if the operator pays.
- **Book right after saving.** Start the booking as soon as a challenge is saved instead of waiting for the next five-minute scheduler run, show a clear booking status ("booking", "booked", "couldn't book: why"), and send a push if booking fails. _Backend_ and _app_.
- **Explain rounds in local time when saving.** Say which 12-hour round the alarm falls in, and when that round ends, in the user's own time zone. _App_.

## At the alarm

- **Clear "confirming" and "passed" states, and calm error wording.** Show "Confirming on Solana" while the transaction is in flight, "You passed" only once it is seen on-chain, and plain, calm words for every error. _App_.
- **A backup activity when a sensor, the camera or the QR fails.** Let the user pick a second activity when saving, used if the first can't run, instead of always falling back to sums. _App_ (and _backend_ to store it).
- **Per-activity idle rules instead of re-ringing after 30 seconds.** A walk, a scan or a photo can need more than 30 seconds without touching the screen. Give each activity its own idle time. _App_ and the native alarm module in the _app_.
- **No backup push after check-in.** Once the wake-up has landed, the backend should not send its "you might miss your alarm" push. _Backend_.

## Free alarms

- **Free alarms fully offline.** Practice alarms should save, ring and finish with no network at all, and sync later. _App_ and _backend_.

## Accounts and devices

- **Restore after a reinstall or a new phone.** Bring back alarms, activities, wake-up code and photo setup, and stats. _App_ and _backend_.
- **Silent sign-in refresh.** Renew the login session in the background before it expires, so the user is never asked to sign in at 6 a.m. _App_ and _backend_.
- **Multi-wallet handling.** Make it clear which wallet each challenge belongs to, and let the user switch without losing or confusing alarms. _App_ and _backend_.
- **Time zone travel.** When the phone's time zone changes, ask whether to keep the alarm at the same local time, and rebook if needed. _App_ and _backend_.
- **Skip tomorrow and vacation mode.** Skip one day of a repeating challenge, or pause all of them for a few days, without deleting anything. _App_ and _backend_.

## Settings and stats

- **Per-alarm snooze.** Let each free alarm have its own snooze setting. _App_ and _backend_.
- **One streak counter.** Today the app keeps a local streak and the program keeps a public one. Show one number, from the program where there is a wallet. _App_.

## Stronger checks, as an option

- **Optional strict mode with a second check.** For users who want it, bring back a second "still awake?" check some minutes after the first. On-chain this means a non-zero `FOLLOW_UP_MIN` and `FOLLOW_UP_MAX` again, chosen per position, so it would need a new field or instruction argument. _Program_ (and a new audit), _app_ and _backend_.
- **Out-of-bed activities as the staked default.** Make walk, scan, photo or lights on the default for SKR challenges, with sums only as a fallback, since sums can be done lying down. _App_ (and _backend_ for the stored default).

## Known wake-up edge cases

- **Bind the wake-up to the exact alarm that rang.** The ring screen signs for the first open position the chain returns, not the one that rang. If two positions are open at once (for example alarms at 11:59 and 12:01, which the backend accepts today), the app can show "You passed" while the second stake stays locked. Also enforce the one-alarm-per-12-hours rule in the backend, not only the app. _App_ and _backend_.
- **Retry with the right wallet.** If the wrong wallet is connected when the alarm rings, dismissing it marks the wake-up as already sent, so reconnecting the right wallet and redoing the activity sends nothing. Keep local dismissal separate from the real staked check-in. _App_.
- **Empty sums after a removed activity setup.** If the user deletes their scan or QR setup and reopens the same alarm, the math fallback shows "Problem 1 of 0" and can't be answered. Rebuild the math problems when falling back. _App_.
