# Anti-cheat: proving you are awake

SnoozePool puts 10 SKR on "I will be out of bed at 06:30". This file says what stops someone beating the alarm while still asleep, and what doesn't. Read the limits before you pitch this as cheat-proof. It isn't. Nothing that runs on a phone you own can be.

## The short version: anti-cheat is now just one activity

When the alarm rings, do the activity you chose. For an SKR challenge, sign once in your wallet within 10 minutes of the alarm.

Earlier versions required a walk, sums and a later check. Now you can put the phone down as soon as you pass. To get out of bed, choose a walk or scan a code in another room.

**The program change behind this came after the FYEO audit and is not audited.** It sets `FOLLOW_UP_MIN` and `FOLLOW_UP_MAX` to 0 in `rules.rs` so `confirm_awake` can land in the same transaction as `check_in`. See [SECURITY.md](SECURITY.md#one-check-change-after-the-audit-december-2026-not-audited).

## Threat model

The attacker is the sleeper, on their own phone. They're motivated (they lose 10 SKR) but groggy, and they won't spend an evening reverse-engineering the APK to save 10 SKR. A determined attacker with a rooted phone and a custom wallet is out of scope for client checks. The on-chain rules apply per wallet. A person can control several wallets.

| Trick                                                  | Countermeasure now                                                                                                                                                                                                               |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Go back to sleep after passing | You keep your stake. Choose an activity that gets you out of bed. |
| Do the activity lying down                             | Depends on the activity. Math, typing a phrase and the memory pattern can all be done in bed. Walk, scan, photo and lights on need you up. Math is the default because it works on every phone, not because it is the strongest. |
| Shake the phone instead of walking                     | `MotionMeter` splits _steps_ (peaks 0.28 to 2 s apart, with a regular rhythm) from _shakes_ (peaks under 280 ms apart). Once shakes clearly outnumber steps, the walk stops counting.                                            |
| Walk 20 steps around the bed                           | Pick "Scan a code" or "Photo of a place" instead, set up in another room.                                                                                                                                                        |
| Paste or autofill the typed phrase                     | The phrase box turns off autocorrect, suggestions and autofill, and refuses any edit that adds more than two characters at once (`acceptKeystroke`). Refused pastes are counted in the evidence.                                 |
| Leave the activity open and fall asleep on it          | Idle re-ring: no touches or steps for 30 s and the alarm sound comes back, natively, even if JS is dead.                                                                              |
| Swipe the notification, back out, turn the volume down | Ongoing foreground notification. Back and volume keys do nothing on the alarm screen. A volume guard re-pins the alarm stream every 2 s, at no less than 60 % of max.                                                            |
| App killed, phone rebooted, Doze                       | `setAlarmClock` exact alarms, boot and package-replaced receivers, WorkManager resync every 6 h, device-protected storage so alarms fire before first unlock.                                                                    |
| Change the phone clock to stretch the window           | Doesn't help. The program checks every window against the Solana cluster clock (`Clock::get()`). The app measures phone-vs-cluster skew, rings at the real (cluster) time, and records the skew in the evidence.                 |
| Snooze forever                                         | Staked alarms have no snooze.                                                                                                                                                                                                    |
| Auto-clicker app solves the activity                   | **No longer blocked.** The integrity gate (accessibility services that can perform gestures) used to stop a staked wake-up. It is now only recorded in the evidence.                                                             |
| Let a script sign the check-in                         | With **Seed Vault** every signature needs a physical confirmation (double-press plus biometric) on the device. The program accepts any valid owner signature.                                                                    |
| Sign for a friend                                      | Only the owner key can sign `check_in` and `confirm_awake` (`has_one = owner` and the position PDA seeds). A delegate can lock stake, but it can never check in.                                                                 |

## The one-check protocol

```
          alarm_ts                       +10 min
  ──────────┼──────────────────────────────┼──────────▶ cluster time
            │◀── one transaction ─────────▶│
            │ check_in(evidence)           │
            │ + confirm_awake(evidence)    │
```

- `check_in(round_id, evidence[32])` sets `status = CHECKED_IN`, records `checked_in_at`, stores the evidence digest and sets `follow_up_at`. With `FOLLOW_UP_MIN = FOLLOW_UP_MAX = 0` the draw spans one second, so `follow_up_at` is always the check-in time.
- `confirm_awake(round_id, evidence[32])` is valid when `follow_up_at ≤ now ≤ follow_up_at + 600`. In the same transaction `now` equals `follow_up_at`, so it passes. It sets `status = AWAKE`, unlocks the stake, stores its digest and adds an awake morning to the public wake record.
- Inside one transaction the second instruction sees the first one's writes and the same clock, so nothing else is needed. Both land or neither does.
- A check-in that lands alone (an older app, or a wallet that split them) can still be confirmed for 10 minutes. If it never is, `finalize` marks it missed and dozed, exactly as before.
- `finalize` (permissionless) marks a position missed once its last window has closed. It also writes the miss to the wake record, which it must be given.

Not losing a stake to the app itself:

- After the wake-up send, the app reads the position back. If it says AWAKE, you have passed, even when the wallet or network reported an error.
- If the send fails or the read can't tell, the app says it is not sure yet and offers "Check again". It never shows "passed" or "missed" without seeing it on-chain. Retrying is safe: the program refuses a second check-in.
- Every window and countdown uses the measured cluster clock.
- On start, and after a pass, the app cancels any follow-up or backup ring that an older build had armed. A leftover follow-up that still fires is stopped without asking for anything.

Free alarms need one activity and no wallet.

## The activities

Picked per alarm in the alarm editor. Math is the default. Unknown values (from a newer or older app) become math.

- **Solve sums.** 3 sums; two-digit for SKR challenges and hard mode.
- **Walk.** 20 steps for a challenge or hard mode, 12 otherwise. After 90 s on the walk, "I can't walk right now" swaps it for 3 sums.
- **Scan a code.** Set up once under Settings → Wake-up code: point the camera at a barcode or QR in another room and give it a label. The phone stores `sha256("snoozepool-code:v1:" ‖ salt ‖ normalized value)` with a random per-registration salt, never the raw value. UPC-A and EAN-13 forms of the same product match. After 2 minutes, "Can't find it" swaps it for 4 sums.
- **Photo of a place.** Set up once under Settings → Wake-up spot. At ring time you take the same photo. A miss shows why and the shutter waits 3 s per miss, up to 30 s. After 2 minutes, "It won't match" swaps it for 4 sums.
- **Type a phrase.** Four distinct random words from a 60-word list. Paste and autofill are refused and counted.
- **Memory pattern.** Five of nine squares light up in order; tap them back.
- **Lights on.** Switch on a real light and hold the phone face up in it for 3 seconds. After 1 minute, an escape swaps it for 3 sums.

If the picked activity can't run on this phone (no step sensor, no code or photo registered, no light sensor), the alarm runs sums instead, so nobody is trapped. The editor says so when you save. Each escape is recorded in the evidence (`fellBack: true`).

What scan and photo don't fix: a code kept by the bed, or a photo of the code or the spot shown on a second screen. They make the honest path (get up and go to the kitchen) the easy one, nothing more.

## Photo match

Nothing leaves the phone. The native module (`PhotoPrint.kt`) decodes the camera JPEG with EXIF rotation, crops the centre square (the frame drawn on the camera), scales it to 160 px and averages 8×8 blocks into a 20×20 RGB grid. The setup screen keeps that grid (as luma) plus the average colour, and a copy of the photo in app-private storage so the ring screen can show you what to aim at. The ring's own shots are deleted as soon as they are fingerprinted.

The matcher (`app/src/wake/photo.ts`, pure TypeScript, unit-tested):

1. **Quality gate.** Mean luma ≥ 22 and spread (std) ≥ 9, so a black frame (thumb over the lens) or a blank wall can't pass, and you get a useful "too dark" message instead of a silent miss.
2. **Shape score.** The reference's centre 16×16 window is compared against the new grid at x/y shifts of −2…2 cells and spans of 14, 16 and 18 cells (about ±12% zoom), with bilinear sampling. Each placement scores (luma correlation + gradient-magnitude correlation) / 2, both mean-normalised, so the score ignores overall brightness and contrast (a lamp instead of daylight). The best placement counts.
3. **Pass** if the best score ≥ 0.64 **and** the average chromaticity (r/(r+g+b), g/(r+g+b)) is within 0.09 of the reference. The colour check stops a dark, contrasty bedroom shot that happens to correlate from passing.

Calibration (29 Oct, simulated, not on a phone): 61 real photos (picsum) run through a Python copy of the native pipeline, with re-framings standing in for a second visit: shifts up to 6%, zoom 0.9–1.12, ±4° tilt, brightness/contrast changes, colour cast and sensor noise; "hard" re-framings double those. Wrong scenes were the other 60 photos and crops of the same photo far from the reference.

| Grid / threshold | Same spot, normal re-frame | Same spot, hard re-frame | Wrong scene accepted |
| ---------------- | -------------------------- | ------------------------ | -------------------- |
| 20×20 @ 0.64     | 98.4%                      | 75.4%                    | 0.6%                 |
| 32×32 @ 0.58     | 98.4%                      | 60.7%                    | 0.6%                 |

20×20 was kept (more tolerant of a sloppy re-frame at the same false-accept rate). A 0.6% false accept per shot is why the miss cooldown exists: at 3 s growing to 30 s per miss, a hundred random shots take over 45 minutes, far past the 10-minute window. A subset of the calibration (10 scenes, 10 positive and 10 negative pairs) is checked into `tests/fixtures-photo.json` and runs in `npm test`.

**Not yet verified on a real phone.** The thresholds come from simulated re-framings. Real lenses, auto-exposure, night lighting, and a half-asleep user standing a metre to the left all need a real-phone pass (QA rows below) before the numbers are trusted. Rotation beyond a few degrees isn't searched for on purpose (expo-camera writes upright photos; searching rotations would raise false accepts). The "Test it" button on the setup screen exists so a user finds a bad reference photo in the evening, not at 6 a.m.

## Wake evidence

After the activity, the app builds a JSON record and hashes it:

```json
{ "v": 3, "stage": "wake", "activity": "walk", "fellBack": false,
  "alarmTs": …, "roundId": …, "wallet": "…", "startedAtMs": …, "solvedAtMs": …,
  "math": { "solved": 0, "wrong": 0, "level": "hard" },
  "motion": { "available": true, "steps": 22, "shakes": 3, "medianStepMs": 540, "elapsedMs": 18000 },
  "integrity": { "gestureServices": 0, "adbEnabled": false, "developerOptions": false, "autoTime": true, "emulator": false },
  "clockSkewSec": 1, "missions": ["steps"], "extra": null, "nonce": "…" }
```

The same digest goes to `check_in` and `confirm_awake` in the one transaction. The program stores those bytes in the position until claim. It cannot tell whether the phone reported the truth. The app does not upload the underlying record. A digest alone cannot tell us whether someone walked.

## Limits (read this)

- **One activity is the whole check.** Anyone who does it and goes back to bed keeps their stake. Math, phrase and memory can be done lying down.
- **Client checks are bypassable.** A rooted phone, a patched APK, or a custom MWA wallet that auto-signs can skip the activity and send a valid wake-up transaction at the alarm. The program enforces _timing and signatures_, not _wakefulness_.
- **No integrity gate.** Auto-clicker apps are recorded in the evidence but not blocked.
- **Seed Vault is the strongest anti-automation piece**, because it needs a physical confirmation. Other MWA wallets may sign quickly or, if malicious, without asking.
- **The step detector is a heuristic.** Swinging the phone at a walking rhythm while sitting up can pass it.
- **The program change is unaudited.** See SECURITY.md.

## Where it lives

| Piece                                              | Where                                                                                                              |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Wake rules, confirm window, finalize               | `program/programs/wakepool/src/{rules.rs,instructions/wake.rs}`                                                    |
| Activity list, fallback, plan, walk and shake rule | `app/src/wake/missions.ts`, `convex/rules.ts` (`WAKE_ACTIVITIES`)                                                  |
| Activity stored per alarm                          | `convex/pool.ts`, `convex/live.ts`, `convex/activityValidator.ts`; phone copy in `app/src/state/history.tsx`       |
| Activity picker                                    | `app/src/app/edit.tsx`                                                                                             |
| Evidence JSON, canonicalisation, SHA-256           | `app/src/wake/evidence.ts`                                                                                         |
| Ring screen, one transaction, unsure state         | `app/src/app/ring.tsx`, `app/src/components/WakeChallenge.tsx`                                                     |
| Scan, photo, phrase, memory, light                 | `app/src/wake/{scan,photo,phrase,memory,light}.ts`, `app/src/app/{code,photo}.tsx`, `PhotoPrint.kt`                |
| Step meter                                         | `app/modules/wakepool-alarm/android/.../MotionMeter.kt`                                                            |
| Idle re-ring, volume guard, key lock               | `AlarmScheduler.kt`, `AlarmPlayer.kt`, `AlarmActivity.kt`                                                          |
| Tests                                              | `tests/program.test.ts` (LiteSVM), `tests/wakeMissions.test.ts`, `tests/confirmStep.test.ts`, `program` unit tests |
