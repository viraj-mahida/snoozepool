# Anti-cheat

When the alarm rings, you finish the one activity you picked for it. For an SKR challenge, you also sign once in your wallet within 10 minutes of the alarm.

The sleeper is the attacker, on their own phone. Checks on a phone the user owns can be bypassed, so SnoozePool is not cheat-proof.

## What the app does

| Trick | What stops it |
| --- | --- |
| Shake the phone instead of walking | `MotionMeter` separates steps (a regular rhythm) from shakes. |
| Paste the typed phrase | The phrase box turns off paste and autofill, and refuses edits that add more than two characters at once. |
| Fall asleep on the activity screen | If nothing is touched for 30 seconds, the alarm rings again. |
| Swipe away, press back, turn the volume down | Back and volume keys do nothing on the alarm screen, and a guard keeps the alarm volume at 60% or more. |
| App killed, phone rebooted, Doze | Exact `setAlarmClock` alarms, boot receivers, a periodic resync, and storage that works before the first unlock. |
| Change the phone clock | The program checks every window against the Solana cluster clock. |
| Snooze forever | Staked alarms have no snooze. |
| A friend signs for you | Only the owner's key can sign `check_in` and `confirm_awake`. |
| A script signs for you | With Seed Vault, every signature needs a physical confirmation on the device. |

To get out of bed, pick walk, scan a code, photo or lights on, and set up the code or photo in another room.

## Activities

- **Sums** (default): 3 sums.
- **Walk**: 20 steps in Hard mode, 12 otherwise. Shakes don't count.
- **Scan a code**: scan a barcode or QR registered in another room. Only a salted hash of the code is stored.
- **Photo of a place**: take the same photo as the registered spot. Photos are compared on the phone and never uploaded.
- **Type a phrase**: four random words.
- **Memory pattern**: repeat five lit squares.
- **Lights on**: hold the phone face up in a real light for 3 seconds.

If the picked activity can't run on the phone (no sensor, no camera, nothing registered), the alarm uses sums instead.

## Wake evidence

After the activity, the app builds a small JSON record of what happened and hashes it. Only the SHA-256 hash goes on-chain with the wake-up. The record itself stays on the phone.

## Limits

- One activity is the whole check. Someone who finishes it and goes back to bed keeps their stake, and sums, phrase and memory can be done in bed.
- A rooted phone, a patched APK or a custom wallet can skip the activity. The program checks timing and signatures, not whether someone is awake.
- Auto-clicker apps are recorded in the evidence but not blocked.
- The step detector is a heuristic.
