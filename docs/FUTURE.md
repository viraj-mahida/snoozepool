# Future work

Ideas for later. None of these are built yet.

## Before bed

- A bedtime check that the network, wallet, SOL balance, Do Not Disturb and battery settings will let the alarm and wake-up work.
- Have the backend pay the wake-up fee, or refuse a booking when the wallet has too little SOL.
- Book a challenge as soon as it is saved, show the booking status, and send a push if booking fails.
- Show which round an alarm falls in, and when it ends, in local time.

## At the alarm

- Clear "Confirming on Solana" and "You passed" states, and plain error messages.
- Let the user pick a backup activity in case the first one can't run.
- Give each activity its own idle time before the alarm rings again.

## Free alarms

- Free alarms that save, ring and finish with no network.

## Accounts and devices

- Restore alarms, activities and stats after a reinstall or on a new phone.
- Refresh the login session in the background.
- Clear handling of several wallets on one phone.
- Ask what to do with alarms when the time zone changes.
- Skip one day, or pause challenges for a vacation.

## Settings and stats

- A snooze setting for each free alarm.
- One streak number, from the on-chain record when a wallet is connected.

## Optional stricter checks

- An optional strict mode with a second "still awake?" check.
- Out-of-bed activities as the default for SKR challenges.
