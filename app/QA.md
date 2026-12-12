# Alarm reliability and anti-cheat QA

Physical matrix. Check each cell on a locked phone with the app swiped away.

| Case                                                                    | Pixel | Samsung | Xiaomi | Seeker |
| ----------------------------------------------------------------------- | ----- | ------- | ------ | ------ |
| Fires in Doze                                                           |       |         |        |        |
| Fires after swipe-away                                                  |       |         |        |        |
| Survives reboot (also before first unlock)                              |       |         |        |        |
| Correct after timezone change                                           |       |         |        |        |
| Rings with Do Not Disturb on                                            |       |         |        |        |
| Volume keys and back do nothing on the ring screen                      |       |         |        |        |
| Volume pulled down in quick settings comes back within 2 s              |       |         |        |        |
| Leaving the wake flow idle 30 s re-rings                                |       |         |        |        |
| Walking 20 steps passes; shaking in bed does not                        |       |         |        |        |
| TalkBack compatibility                                                  |       |         |        |        |
| Staked wake: one activity, one signature → "You passed", no second ring |       |         |        |        |
| Each picked activity runs alone; missing sensor or setup falls to sums  |       |         |        |        |
| Older build's follow-up ring is cancelled after updating                |       |         |        |        |
| Revoked permission shows the home/settings banner                       |       |         |        |        |
| Overlay fallback if full-screen is denied                               |       |         |        |        |
| Test alarm in 1 minute from Alarm reliability                           |       |         |        |        |
| Backup push opens `/ring` if the local alarm was killed                 |       |         |        |        |

Setup: the Alarm reliability screen must show notifications, exact alarms, full-screen, and battery as On before locking SKR. Overlay and autostart are optional except on aggressive OEMs.

Automated coverage: `npm test` at the repo root (rules, crank scans, wake evidence and missions, LiteSVM end-to-end against the compiled program), `npm run program:test`, and `cd app && npx tsc --noEmit && npm run lint:check`.

## Step-by-step pass

Run on a real phone before each beta build (ideally a Seeker, plus one Xiaomi or Samsung). Times are local. ✅ = expected result.

### First run

- [ ] Fresh install opens the intro. Skip goes to Alarms; Settings → "How SnoozePool works" replays it.
- [ ] The permissions step shows live status. Each "Turn on …" opens the right Settings page, and coming back updates the row.

### Free alarms

- [ ] Set an alarm 2 min ahead with the screen off and the app swiped away. ✅ Rings over the lock screen at the set local time.
- [ ] Back, home, and volume keys don't stop it. Muting the alarm volume in Settings is pinned back.
- [ ] Default activity: solve 3 sums. ✅ Stops. Streak card appears. No second ring.
- [ ] Pick Walk for an alarm. Walk 12 steps (shaking doesn't count). ✅ Stops after the walk, with no sums added.
- [ ] Leave the mission idle for 30 s. ✅ Rings again.
- [ ] Settings → Wake-up spot: photograph the bathroom sink, label it, "Test it" from the doorway in normal light and with only a night light. ✅ Matches (note the % shown). Photograph the bedroom wall instead. ✅ "That doesn’t look like your spot." Thumb over the lens. ✅ "Too dark…".
- [ ] Pick "Photo of a place" for an alarm. At ring, take the photo at the sink. ✅ Passes in one or two shots; a miss locks the shutter for 3 s, then 6 s. After 2 min "It won't match" swaps it for 4 sums.
- [ ] Wait 30 minutes after stopping an alarm. ✅ Nothing rings again.
- [ ] Reboot with an alarm set, don't unlock. ✅ Still rings (direct-boot storage).
- [ ] Change the phone's time zone, open the app. ✅ Alarms stay at the same local time.
- [ ] Snooze. ✅ Rings again after the chosen minutes.

### Staked (devnet only)

- [ ] Connect a wallet, open a vault, deposit test SKR, consent to automatic locks.
- [ ] Add a challenge ≥ 1 h ahead. ✅ The free alarm list is untouched (and the other way round).
- [ ] At ring: do the picked activity, sign once. ✅ "You passed", the alarm stops, nothing rings later. The position reads AWAKE.
- [ ] Turn airplane mode on right after signing. ✅ No false "failed"; after reconnecting, "Check again" finds the wake-up.
- [ ] Reject the signature. ✅ The alarm keeps going and "Try again" signs again.
- [ ] Let a challenge pass with no wake-up. ✅ "You missed it" after finalize.
- [ ] Enable an auto-clicker accessibility service. ✅ Staked wake is blocked, with a warning on the Challenge tab.
- [ ] Uninstall the wallet app and try to sign. ✅ "No Solana wallet app found…" message, and the alarm keeps ringing.
- [ ] Cancel a challenge > 15 min before. ✅ Stake unlocked, rent refunded.
- [ ] Try to edit, turn off or delete it inside 15 min. ✅ "This challenge is locked…" and it still rings.
- [ ] After the round, claim. ✅ Payout matches the round summary.

## Session results (13 Oct 2026)

The October logs below cover older builds. They include the retired two-check flow.

- Native debug APK built and installed on emulator `sdk_gphone64_arm64` (API 36, Pixel-like).
- The home banner opens **Alarm reliability**. Exact alarms and full-screen showed On. Notifications and battery showed Fix, as expected on a fresh emulator. Overlay showed Optional. Autostart showed On (AOSP has no OEM autostart page).
- **Test alarm in 1 minute** scheduled (`setAlarmClock`) and showed the lock-phone alert.
- Samsung, Xiaomi, and Seeker were not connected. Reboot, Doze, DND, timezone, and force-stop still need a physical pass on those devices.

## Session results (22 Oct 2026, overnight build)

- Release APK compiled on the build box (arm64-v8a). No device or emulator was attached, so the new rows above (follow-up, walking, integrity gate, volume guard) are untested on hardware.

## Session results (22 Oct 2026, emulator pass)

Release build (x86_64) on an API 30 x86_64 emulator, zone Asia/Kolkata, no KVM, against a local Convex backend. Walking was simulated with the emulator's accelerometer. Screenshots are kept with the build artifacts.

- ✅ Onboarding: intro, two-stage, stake and permission steps. Permission rows refresh to On after each Fix and the battery dialog.
- ✅ Free alarm at 07:00 local is stored and shown as 07:00 IST (it was 12:30 IST before the zone fix).
- ✅ Ring over the lock screen with the screen off, on time. "I'm awake" opens the walk mission (12 steps), then 3 sums. Stopping updates the streak card.
- ✅ Follow-up rang 5 to 20 minutes later as a fresh lock-screen ring. One sum closed it, and the stats show 1/1 still awake.
- ✅ Test alarm from Alarm reliability rings and can now be stopped through the missions. Before, it opened "No alarm is ringing" and kept re-ringing.
- ✅ Backend cut off (`adb reverse --remove`) mid-ring: the missions still stop the ring within 5 s. Test rings no longer count toward the streak or stats.
- ✅ Challenge tab with no wallet app: "No Solana wallet app found…" message.
- ⏳ Not covered in that pass: staked flow, reboot with a pending alarm, Doze, OEM phones, Seeker.

## Session results (22 Oct 2026, localnet staked pass)

Same emulator, with the MWA fake wallet, a local `solana-test-validator` running this program and a test SKR mint, and local Convex as the crank (`EXPO_PUBLIC_SOLANA_CLUSTER=localnet`).

- ✅ Open vault with delegate consent signed through MWA (screens 23–24); test SKR in the vault (100).
- ✅ New challenge at 06:45 IST: the crank committed it on-chain (position `COMMITTED`, payer = operator with consent), the vault shows 90 free and 10 on the line, and the native alarm is armed for 06:45:00. A second challenge in the same round is refused with a clear message.
- ✅ Found and fixed here: alarms in a round's last 10 minutes were unbookable (#18); the claim crank could hot-loop on a not-yet-final round (#19); clock skew was read at the finalized slot (~13 s off, #20); a booked challenge could be deleted inside its lock (#21); prod-redacted error messages (#22).
- ✅ After reloading the local backend with the ConvexError change, a new challenge (tomorrow 06:13) was saved and booked on-chain by the crank within seconds.
- ✅ At 06:33 (12 min before the 06:45 challenge) Delete is refused with "This challenge is locked…" (screen 27); the row, the on-chain position and the 06:45 native alarm are all still there.
- ✅ 06:45 staked ring fired on time (screen 28). "I'm awake" opened the walk mission (29–30); the emulator's injected accelerometer only registered 5 of 20 steps in a minute on this no-KVM box, so the "I can't walk right now" fallback (6 sums) was used (31). `check_in` signed through MWA (32–33) and landed at 06:54:35 IST, position `CHECKED_IN`; Stay Up screen and Challenge banner (34–35).
- ✅ Follow-up rang at 07:03 (on-chain `follow_up_at` 07:03:08, phone ring skew-corrected +2 s) (36), one sum (37), `confirm_awake` signed (38–39). The first two sends failed with "-4/transactions not submitted": the fake wallet's RPC returned "Blockhash not found" because the slow emulator took over 60 s from blockhash to send (40–41). The third, approved quickly, landed: position `AWAKE`, "You made it" (42), vault 90 free / 10 on the line, Times woke up 1 (43).
- ✅ Found and fixed here: duplicate follow-up rings after skew re-estimates (#23), the raw -4 error text (#24), the "less than an hour away" message on a locked challenge (#25).
- ✅ Root cause of "first tap on I'm awake did nothing" found in code (#26): the overlay window was stacked above the ring activity and its button relaunched the activity. Fixed; recheck on a real phone with "Display over other apps" on (Seeker + Xiaomi/Samsung).
- [ ] Real phone: set the clock 3 min fast with auto-time off, open the Challenge tab, confirm the staked ring fires at the chain's `alarm_ts` (3 min later by the phone) (#27).
- ⏳ Finalize and claim after the round closes (17:30 IST) via the crank; the dozed path on a second challenge. Both covered by the LiteSVM tests.
- ✅ 22 Oct 08:03–08:12 test alarm replay: the flow that looked like it "returned to Alarm reliability after two sums" was still on the mission (logcat: no activity start or finish after the ring deep link; idle re-rings at 08:05/08:06/08:08 from slow emulator taps). Solving sums 2 and 3 ended on the Alarms tab as designed. Not a bug (screens 52a, 52).
- ✅ 22 Oct 08:35 emulator, app update mid-ring (#30): test alarm rang 08:35:22 (screen 53); `adb install -r` force-stopped the app at 08:35:57; `MY_PACKAGE_REPLACED` at 08:36:53 rang it again at 08:36:57 with the native screen (54). One tap opened the walk mission still labelled "Test alarm", with the original window (7:37 left = 08:35:20 + 10 min) (55). The 23 Oct 06:13:03 staked alarm stayed armed.
- ✅ 22 Oct 08:20 the emulator itself crashed (qemu SIGSEGV) and was cold-booted: `BOOT_COMPLETED` re-armed the 23 Oct 06:13:03 staked alarm (dumpsys alarm).
- [ ] Real phone: `adb reboot` while a ring is open: the ring returns after unlock (#30), and the alarm volume is back to the user's level once it's answered.
- [ ] Real phone: Do Not Disturb set to "Total silence" (and Priority only with Alarms off): Settings → Alarm reliability shows "Do Not Disturb" as Fix, and the button opens DND settings. With alarms allowed it shows On.
- [ ] Real phone (Xiaomi/Samsung with battery saving on): if an alarm rings 90 s or more late, Settings → Alarm reliability shows "Alarm timing" as Fix at the top; its button opens autostart (or battery optimization) and the row clears.
- [x] Emulator (22 Oct 09:15 IST, screens 58–60; real phone still open): start a test alarm's mission, then let a free alarm fire mid-mission: no new ring screen, no sound, the mission continues; logcat shows "absorbed by the open wake mission". A staked alarm in the same spot still rings.

- [ ] Offline: turn on airplane mode, save a free alarm -> after ~4 s "Can’t reach SnoozePool… Nothing was saved", no duplicate after reconnecting and saving again.
- [ ] TalkBack: alarm card reads "Edit alarm, <time>, <repeat>"; switch reads "Turn off the <time> alarm"; tab bar reads Alarms/Challenge/Settings as tabs.
- [x] Emulator font scale 1.3 and 2.0 (screens 67–69): tab labels stay on one line after f239f9d (2.0 wrapped before).

## Final pass (22 Oct 2026, 09:45–10:10 IST)

- ✅ Emulator clock 2m39s behind the chain after a cold boot: the 23 Oct 06:13 staked alarm was armed at 06:13:03 by the emulator clock (stale skew from before the boot), i.e. 06:15:42 on the chain: late, but still inside the 10 min window. Opening the Challenge tab re-measured the skew and re-armed it at 06:10:25 emulator time (06:13:04 chain).
- ✅ #35: with the new build installed and the skew measured, the emulator clock was set to the correct time (`adb shell date`, `TIME_SET`). Without opening the app, the native side moved the staked ring with the clock: 06:13:02.8, single entry (dumpsys alarm). Re-opening the Challenge tab re-measured it to 06:13:02.
- ✅ Navigation bar matches the app background in light mode (screens 71b, 72); `expo-system-ui` keeps the app light when the system is dark.
- [ ] Fresh user: Challenge tab shows "Get set up" first; empty Alarms tab shows "Try a test alarm", which rings in about a minute. (Emulator second-user run was too slow to screenshot this pass.)
- [ ] Real phone: set the clock 10 min fast with auto time off, open the Challenge tab, then turn auto time back on: the staked ring stays at the chain's `alarm_ts` (dumpsys alarm / ring time).

## Session results (29 Oct 2026, round 2, emulator only)

**No real phone was used this round.** Everything below ran on the API 30 x86_64 emulator (no KVM, very slow) against a local `solana-test-validator` running program v3, a test SKR mint, the MWA fake wallet and a local Convex crank. Screens `r2-01`…`r2-17` are kept with the build artifacts.

- ✅ Scan mission (r2-02, r2-03): a QR on the emulator's virtual-scene wall registered as "Kitchen shelf"; test alarm → walk → "Go and scan Kitchen shelf" → matched → 3 sums → done.
- ✅ Lights on (r2-16, r2-17): test alarm → walk → light sensor raised from 3 to 320 lux with the emulator's sensor controls → sums → done.
- ✅ Record card empty state (r2-04) and after a miss (r2-10). Wake buddies (r2-11): added the localnet test "dozer" wallet; the leaderboard read both on-chain records. Found and fixed there: the keyboard covered "Add" (Enter now submits), and an unnamed buddy's label was shown twice.
- ✅ v3 miss paths on localnet (`scripts/localnet-miss.ts`): a no-show ended with `missed=1`, a dozer (checked in, never confirmed) with `missed=1, dozed=1` in their `WakeRecord`s, finalized permissionlessly.
- ✅ A staked ring fired on time (19:42:23 by the AlarmManager log, r2-05); I reached it after the window closed, so it showed "window closed" (r2-06) and the miss (r2-07). This found that a closed window still read "on the line" (fixed, 465e2f0).
- ✅ An unbooked challenge used to strand the user: the ring said "keep your stake" but "I'm awake" answered "No SKR alarm is ringing" while it kept ringing (r2-12, r2-13). Fixed (ae1c25b), then re-run on the new build: walk → scan → 3 sums → done (r2-14).
- ⚠️ A re-ring of a challenge that was already settled (the 19:42 miss) said it had "never been booked". Fixed in b3f31ed (it now says the challenge is settled and nothing changes the stake); checked by typecheck and lint only, not re-run on the emulator.
- ✅ Time wheel: swipes and taps did nothing on the emulator before b2cf779; tapping a neighbour now selects it (r2-15).
- ✅ Wake buddies after the v3 miss rerun (r2-18): added the localnet no-show and dozer wallets; the leaderboard read `1 missed` for the no-show and `1 missed (1 dozed)` for the dozer (the dozed count was only on your own record card before d72b1d1).
- ⚠️ Emulator clock, not an app bug: this emulator has no KVM, so its uptime clock runs slow and Android steps the wall clock forward every few minutes (+9 min, +5 min, +2.5 min in the logcat). The app reads each step as the user changing the phone clock and carries it into the stored clock skew, so the 05:31 staked ring had drifted to 05:54 in AlarmManager, past the 10 minute check-in window. Opening the Challenge tab measured the skew again and re-armed it correctly. A real phone's uptime clock doesn't run slow, so this should not happen there, but it is worth watching in the real-phone pass.
- ❌ Photo of a place: **not verified anywhere.** The emulator's virtual-scene camera returns an all-black still, which the quality gate correctly rejects ("Too dark"). Setup UI only (r2-08).
- ❌ Staked happy path on v3, 30 Oct 05:31 IST emulator run (r2-21…r2-27): **check-in passed, the follow-up confirm did not.** The staked ring fired at 05:31:00 on time (r2-21). The injected accelerometer only counted 3 of 20 steps on this no-KVM emulator, so the "I can't walk right now" fallback was used (r2-22); Lights on (3 → 400 lux) and 6 sums passed and `check_in` was signed in the fake wallet, landing 05:39:28 (position `CHECKED_IN`, Stay Up screen, r2-23). The follow-up rang at 05:49:39 as scheduled (r2-24, 10 min after check-in). Its walk reached 9 of 10 steps (r2-25), the fallback then gave the memory pattern, and I could not read the 5-square pattern back on this emulator (it plays in 4.5 s and screenshots take several seconds here; one square entered correctly, then a wrong tap reset it, r2-26). The window closed at 05:59:38 and the app said "The follow-up window closed. This one counts as dozed." (r2-27). `confirm_awake` was never sent, so `WakeRecord.awake = 1` is **not verified**; the position stays `CHECKED_IN` until it is finalized as dozed. This is a test-harness limit (no scriptable way to answer the memory mission on a slow emulator), not an app bug found, but the confirm path still needs a run on a real phone.
- [ ] Real phone, still open: everything in the step-by-step pass above, plus scan with a real barcode, photo mission at dawn light and with the torch, lights on with a real lamp, type-a-phrase with the phone's keyboard (paste and suggestion inserts refused), memory pattern, buddies QR scan of a real wallet's Receive code, and the late-ring warning on a Xiaomi or Samsung with battery saving on.

## Submission APK on a clean phone

Record the device, Android version, build, RPC and transaction links. Leave untested items unchecked.

- [ ] Install the signed APK without Metro. Deny and restore each alarm permission. Check font scaling, TalkBack labels and whether the gesture-service gate blocks the installed reader.
- [ ] Start with a new MWA wallet. Cancel login and a transaction, retry each once, then switch wallets. Check that the previous wallet's balances and bookings disappear.
- [ ] Try setup without SOL, then with devnet SOL. Open the vault and request 100 test SKR. Repeat for the cooldown. Test withdrawal to a wallet with no token account, including after revoking locks.
- [ ] Compare a booking, the Challenge tab and a confirmed result with the site quote. Check timestamps, USD plus the local currency (set the phone region to Germany for EUR, India for INR, Japan for JPY, United States for USD only), attribution link and the test-token warning. Simulate lost network and an expired quote. A price failure must leave signing usable.
- [ ] Confirm the scheduled position in Explorer. Try cancellation while offline and while the scheduler is booking. After a failure check the schedule and chain before retrying. Disconnect and reconnect with an active position.
- [ ] Reject the wake-up signature and verify that retry is manual. Interrupt RPC after signing and recover the result from Solana. Verify that a late wake-up fails after 10 minutes.
- [ ] Check a recurring alarm after a reboot and a timezone change. Test swipe-away separately from Android Settings force-stop, which cancels alarms until the app is relaunched.
- [ ] On a push-enabled physical phone, tap a backup notification from cold start. Check the pool and alarm time. Check that a missed participant never gets a winner notification.
