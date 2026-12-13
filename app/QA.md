# Device checklist

Check on a real, locked phone with the app swiped away.

## Alarms

- [ ] Rings in Doze, after swipe-away, and after a reboot (also before first unlock).
- [ ] Stays at the same local time after a time zone change.
- [ ] Back and volume keys don't stop the ring screen. Volume pulled down comes back within 2 seconds.
- [ ] Leaving the wake flow idle for 30 seconds makes it ring again.
- [ ] Snooze rings again after the chosen minutes.
- [ ] A removed permission shows a banner on the home screen and in Settings.

## Activities

- [ ] The default activity is 3 sums, and it stops the alarm.
- [ ] Walk: 12 steps pass, shaking the phone in bed does not.
- [ ] Scan, photo, phrase, memory and lights on each run on their own.
- [ ] A missing sensor or setup falls back to sums.

## SKR challenges (devnet)

- [ ] Connect a wallet, open a vault, get test SKR, and allow automatic locks.
- [ ] A challenge at least 1 hour ahead is booked on-chain and locks 10 SKR.
- [ ] Finish the activity and sign once. The app shows "You passed" and nothing rings later.
- [ ] Rejecting the signature keeps the alarm ringing, and "Try again" signs again.
- [ ] Losing the network after signing doesn't show a false result. "Check again" finds the wake-up.
- [ ] A challenge with no wake-up shows "You missed it" after it is finalized.
- [ ] Cancelling more than 15 minutes before unlocks the stake. Editing or deleting inside 15 minutes is refused.
- [ ] After the round ends, the claim matches the round summary.

## Accessibility

- [ ] TalkBack reads alarm times, switches and tabs correctly.
- [ ] Large font sizes keep the layout readable.
