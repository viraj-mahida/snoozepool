# SnoozePool

SnoozePool is an Android alarm clock with something at stake. Pick one activity to stop the alarm: solve a few sums, walk some steps, scan a code in another room, or take a photo. For a challenge, lock 10 test SKR before bed. When the alarm rings, finish your activity and sign once in your wallet within 10 minutes to keep your stake. Everyone who wakes up shares the stakes of those who missed.

**Android · Solana devnet · test tokens only**

[Program on Explorer](https://explorer.solana.com/address/6NAXP2vU9yLjdKUXmJrozir7hWqw2xerBRcUSVFrZWgg?cluster=devnet) · [Tests](#tests) · [Setup](#build-and-run) · [Program specification](#program-specification)

| Alarm | Walk activity |
| --- | --- |
| ![Staked alarm](docs/screens/03-staked-ring.jpg) | ![Twenty-step walk](docs/screens/04-walk-mission.jpg) |

These [screenshots](docs/screens/) are from an earlier emulator build. They predate the current one-signature wake-up and the morning brief, so the screens after check-in no longer exist in the app. Some internal names (the Android package `com.wakepool.app`, the `wakepool-alarm` native module and the `wakepool` program crate) still use the app's earlier name, WakePool.

## Features

- **Reliable alarms.** A native Kotlin module schedules exact alarms that ring over the lock screen, survive reboot, swipe-away and Doze, lock the back and volume keys, keep the alarm volume up, and ring again if the wake flow is left idle for 30 seconds.
- **One wake-up activity per alarm.** Sums (default), walk, scan a code, photo match, typed phrase and memory pattern. If a sensor or the camera is missing, the alarm falls back to sums.
- **Free practice alarms.** Work without a wallet.
- **SKR challenges.** Connect a Mobile Wallet Adapter wallet, set up a vault, and lock 10 test SKR per alarm. Finish the activity and sign one transaction to pass.
- **Rounds and settlement.** Rounds last 12 hours. Missed stakes go to a pot that is split among everyone who woke up. If everyone or nobody wakes up, everyone keeps their stake.
- **Public wake record.** A per-wallet streak stored on-chain.
- **Morning market brief.** CoinGecko prices show what 10 SKR is worth in USD plus the phone's local currency, and how SKR, SOL and BTC moved over 24 hours. Prices never affect settlement.
- **Local-currency prices.** Price cards show USD plus the currency of the phone's region (for example EUR in Germany or JPY in Japan), with no setting to change. USD-only regions, and currencies CoinGecko doesn't quote, see USD only.
- **Alarm reliability checklist.** Settings shows whether notifications, exact alarms, full-screen alerts and battery settings allow the alarm to ring, with a one-minute test alarm.

## Tech stack

| Part | Stack |
| --- | --- |
| App | Expo SDK 55, React Native 0.83, expo-router, Uniwind (Tailwind), Mobile Wallet Adapter via `@wallet-ui/react-native-kit` |
| Native alarm | Kotlin Expo module in `app/modules/wakepool-alarm` |
| Program | Solana, Anchor 1.2.1 (Rust) |
| Backend | Convex: scheduler (crank), push notifications, practice pool, login sessions, CoinGecko price proxy |
| Tests | Node test runner, Vitest with convex-test, LiteSVM end-to-end tests against the compiled program, Rust unit tests |

## Try it on Android

1. Run the alarm reliability checklist in Settings. Allow notifications, exact alarms and full-screen alerts. Try the one-minute test alarm with the phone locked. Free alarms work without a wallet.
2. For a challenge, have an Android Mobile Wallet Adapter wallet with some **devnet SOL** for fees and account rent. Open Challenge, connect and sign the login message. Approve the vault setup transaction. It also gives the scheduler permission to lock 10 test SKR per round and cancel bookings on your behalf.
3. Tap **Test SKR** for 100 test tokens straight into your vault, once per wallet per hour while supplies last. Check the SKR price and how much the next stake represents in USD and your phone's local currency (USD only where the region uses USD or CoinGecko has no quote).
4. For a full wake, book at least 70 minutes ahead to give the five-minute scheduler time to commit. Check that the stake actually locks. A saved alarm alone doesn't prove that you have a position. Keep the wallet available for the one wake-up signature.
5. To stop, cancel eligible challenges first, then use **Stop automatic SKR locks** to revoke access. You can withdraw free funds after revoking. Disconnect signs you out. It leaves alarms, delegation and existing positions in place.

## How CoinGecko API is used

[Data provided by CoinGecko](https://www.coingecko.com/en/api?utm_source=snoozepool&utm_medium=referral). The [Challenge and result views](app/src/components/MarketQuote.tsx) show what 10 SKR would be worth at market prices. **The devnet tokens have no cash value.** The morning brief compares SKR, SOL and BTC over 24 hours. It estimates a winner's share using the actual alarm round, and explains the possible refund on a miss. Backup wake and miss notifications use the same quotes when available. Prices never enter settlement.

[Convex](convex/prices.ts) calls `/simple/price` for `seeker`, `solana` and `bitcoin` in USD and every currency in [`LOCAL_CURRENCIES`](convex/currencies.ts), in one request, and `/coins/markets` for optional seven-day changes. The app reads its currency from the phone's region and subscribes to `prices.latest` with it, which returns USD plus that one currency from the shared cache. The app also requests a refresh. Concurrent refreshes share a 60-second limit. The app drops snapshots at 15 minutes and still lets you wake up if prices fail. The API key stays on the server.

## How Solana Mobile is used

The Expo app started from a Solana Mobile template. [Mobile Wallet Adapter](app/src/components/Vault.tsx) via `@wallet-ui/react-native-kit` connects the wallet, requests a signed login challenge and hands transactions to the wallet. The owner signs one wake-up transaction that holds both `check_in` and `confirm_awake`. A [Kotlin module](app/modules/wakepool-alarm/) schedules exact alarms, rings over the lock screen and counts steps.

Solana checks the signer, time and stake. The phone checks the one activity. A custom client could skip it. Read the [limits](docs/ANTI_CHEAT.md) and [program review](docs/SECURITY.md) before relying on this with real funds.

## How a round works

- Rounds start at 00:00 and 12:00 UTC (05:30 and 17:30 IST). Each wallet gets one position per round.
- New commitments need 1 hour to 14 days of lead time. Cancellation closes exactly 15 minutes before the alarm.
- Finish your activity and sign once within 10 minutes of the alarm. The app sends `check_in` and `confirm_awake` in one transaction.
- If the send fails or the app can't tell whether it landed, it reads the chain and says it is not sure yet. It never calls that a pass or a miss. A check-in that landed alone (from an older app) can still be confirmed for 10 minutes.
- A successful confirmation frees your stake immediately. A missed wake-up moves the stake to the pot on finalization. If everyone wakes or nobody wakes, everyone keeps or recovers their stake. The pot settles after round end and the last finalization, even if a window spills into the next round.
- The transaction payer covers fees. Cancel and claim return position rent to the original payer, often the scheduler. Other accounts, including the vault and wake record, stay open.

## Devnet deployment

**Program ID:** [`6NAXP2vU9yLjdKUXmJrozir7hWqw2xerBRcUSVFrZWgg`](https://explorer.solana.com/address/6NAXP2vU9yLjdKUXmJrozir7hWqw2xerBRcUSVFrZWgg?cluster=devnet)

**Deploy transaction:** [`369uMVXZLSW1BTxWbhQ2UyV5BWNcuEFwsRC8Ld2no9q9VL6mU9Rc2U2YRgZmXmVTR87BEG9Cb2AAqgbqXRqD4AaP`](https://explorer.solana.com/tx/369uMVXZLSW1BTxWbhQ2UyV5BWNcuEFwsRC8Ld2no9q9VL6mU9Rc2U2YRgZmXmVTR87BEG9Cb2AAqgbqXRqD4AaP?cluster=devnet)

The upgrade authority is a separate deployer wallet, `2ZmJoqvpPt6mVxjLr8UKavkqRC68kSoPphMnSThizHf2`. It is not the program id. None of the keypairs are in git.

**SKR test mint:** `9AyFnv4CWopJf33WCis9D28hJvpeKAFwMCMfFXFgGgBd` (6 decimals). **Operator:** `H9tTam8RTPcJ6hNHZwiahfZN43wuchLFPLmPnDeBGnqk`. Both are constants in `program/programs/wakepool/src/constants.rs`. Mainnet SKR is `SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3`.

### Deployment and test evidence

**The current program includes a change made after the FYEO audit, and that change is not audited.** `FOLLOW_UP_MIN` and `FOLLOW_UP_MAX` in `rules.rs` are now 0, so the confirm window opens at check-in and both instructions fit in one transaction. Nothing else in the program changed. See [SECURITY.md](docs/SECURITY.md#one-check-change-after-the-audit-december-2026-not-audited).

The devnet program has been upgraded in place to this revision. The program ID, account layouts (including the 170-byte v3 position), instruction arguments and account lists are unchanged. Existing v3 accounts need no migration. New commits enforce the 14-day limit. Existing positions can still settle.

The previous deployment passed the [18 fast checks](docs/images/devnet-tests-passing.png) and [7 timed wake checks](docs/images/devnet-wake-tests-passing.png). The timed run covered round 41594, including a rejected early claim. A successful end-of-round claim has local LiteSVM coverage. The full devnet claim run is still pending.

Maintainers only, with the existing devnet identities held outside the repo. Review [the deploy script](scripts/deploy-devnet.sh) and its local Solana configuration and key file handling before running it. Deployment uses `DEPLOYER` and `PROGRAM_KEYPAIR`. The [test harness](tests/devnet/common.ts) uses paths in `DEPLOYER`, `MINT_KEYPAIR`, `MINT_AUTHORITY` and `OPERATOR_KEYPAIR`. Keep mint authority separate from the scheduler.

| Command | What to allow for |
| --- | --- |
| `npm run test:devnet` | Vault, consent, booking, cancel and rejection paths, including a simulation for error 6020. No clock wait. |
| `npm run test:devnet:wake` | Four alarms: a one-transaction wake, a lone check-in left to doze, a no-show and the cancel cutoff. Allow about 72 minutes. |
| `npm run test:devnet:claim` | One winner and one miss. Wait through round end, potentially 13 hours. |

Reserve a quiet round for the claim test. Its expected 20/0 split assumes just those two participants. Coordinate timed runs with the crank so it doesn't finalize or claim the test positions first. Keep test traffic separate from public demos.

## Architecture

```
┌────────────── Android app (Expo SDK 55, RN 0.83, expo-router) ───────────────┐
│ Wake flow  WakeChallenge: the one picked activity (math by default)          │
│            ring.tsx: one tx = check_in(evidence) + confirm_awake, one sign   │
│ Wallet     Mobile Wallet Adapter (@wallet-ui/react-native-kit), Seed Vault   │
│ Native     modules/wakepool-alarm (Kotlin)                                   │
│            AlarmScheduler (setAlarmClock, idle re-ring),                     │
│            AlarmRingService (FGS), AlarmPlayer (ramp, volume guard),         │
│            AlarmActivity (lock screen, keys locked), AlarmOverlay,           │
│            MotionMeter (steps vs shakes), Integrity (a11y gestures, ADB,     │
│            auto-time), boot/resync workers                                   │
└───────────────┬──────────────────────────────────────────┬───────────────────┘
                │ transactions (MWA)                       │ practice alarms, push,
                ▼                                          ▼ scheduling
┌──────────── Solana program (Anchor 1.2.1) ─┐   ┌──────── Convex backend ─────────┐
│ open_vault · deposit · withdraw            │◀──│ crank: commit repeats (needs    │
│ set_delegate · commit · cancel             │   │ owner's Delegate), finalize     │
│ check_in(evidence) · confirm_awake         │   │ missed and dozed, push alerts,  │
│ finalize · claim                           │   │ practice pool, login sessions    │
└────────────────────────────────────────────┘   └─────────────────────────────────┘
```

| Path       | What                                                                                                                                                                                                                         |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `program/` | Anchor program: `instructions/` (instruction handlers and account contexts), `state/` (accounts), `rules.rs` (pure rules + unit tests), `errors.rs`, `events.rs`, `constants.rs` |
| `convex/`  | Backend: practice pool, live crank (`chain.ts`, shared builders in `ix.ts`), rules shared with the app                                                                                                                       |
| `app/`     | Expo app, `src/wake/*` (missions, evidence), native alarm module in `app/modules/wakepool-alarm`                                                                                                                             |
| `tests/`   | Node tests, including LiteSVM end-to-end tests against the compiled program                                                                                                                                                  |
| `docs/`    | [screens](docs/screens/), [ANTI_CHEAT](docs/ANTI_CHEAT.md), [SECURITY](docs/SECURITY.md) (program review), [FUTURE](docs/FUTURE.md), [QA](app/QA.md), [store](docs/store.md), [privacy](docs/privacy.md) |

## Program specification

Stake is 10 whole tokens of the pinned mint (`SKR_MINT`). On devnet that mint has 6 decimals, so a stake is 10_000_000 base units. Rounds last 12 hours and start at 00:00 and 12:00 UTC. The cluster clock is the only clock.

### Instructions

| Instruction | Who signs | What it does |
| --- | --- | --- |
| `open_vault` | Owner | Creates the owner's vault PDA and creates or reuses its canonical associated token account. |
| `set_delegate` | Owner | Writes consent for the operator to `commit` and `cancel`. `enabled = false` revokes it. |
| `deposit` | Owner | Moves SKR from the owner's token account into the vault. Amount must be > 0. |
| `withdraw` | Owner | Moves `balance - locked` back to the owner. Cannot touch stake locked in a live position. |
| `commit` | Owner, or the operator when the delegate is enabled | Locks 10 SKR for an alarm. The alarm must be 1 hour to 14 days ahead and the round id must be the round that contains that alarm. One position per owner per round. |
| `cancel` | Owner, or the operator when the delegate is enabled | Unlocks the stake and closes the position. Refused from 15 minutes before the alarm. |
| `check_in` | Owner | Allowed from the alarm through the next 10 minutes, and only while the position is still committed. Stores a 32-byte evidence digest and the confirm time, which is now the check-in time itself. Stake stays locked until the confirm. |
| `confirm_awake` | Owner | Allowed from the check-in time through the next 10 minutes. The app sends it in the same transaction as `check_in`. Marks the position awake, unlocks the stake, and writes the wake record. |
| `finalize` | Anyone | After the open window has closed, marks a committed position missed (no check-in) or a checked-in position missed and dozed (no confirm). Sweeps that stake into the round pot and writes the wake record. |
| `claim` | Anyone | After the round has ended and every position in it is final, pays the claim into the owner's vault and closes the position. Rent goes back to whoever paid to create it. |

### Accounts and PDAs

| Account | Seeds | Role |
| --- | --- | --- |
| `UserVault` | `["vault", owner]` | Owner and the amount of SKR locked in live positions. The vault's associated token account holds the tokens. |
| `Delegate` | `["delegate", owner]` | Whether the operator may commit and cancel for this owner. |
| `Round` | `["round", round_id]` | Counters: locked, awake, missed, finalized, awake-claimed, claimed. Its associated token account is the pot. |
| `Position` | `["pos", round_id, owner]` | One alarm. 170 bytes: round, alarm time, status, owner, rent payer, check-in time, confirm time (`follow_up_at`, now equal to the check-in time), and two 32-byte evidence digests. |
| `WakeRecord` | `["record", owner]` | Public streak. Only `confirm_awake` and `finalize` write it. |

```mermaid
flowchart LR
  owner[Owner wallet]
  operator[Operator]
  vault["UserVault PDA<br/>vault, owner"]
  vata[Vault token account]
  delegate["Delegate PDA<br/>delegate, owner"]
  round["Round PDA<br/>round, round_id"]
  pot[Round pot]
  pos["Position PDA<br/>pos, round_id, owner"]
  record["WakeRecord PDA<br/>record, owner"]

  owner -->|open_vault deposit withdraw| vault
  vault --> vata
  owner -->|set_delegate| delegate
  operator -->|commit cancel if enabled| delegate
  owner -->|commit cancel check_in confirm_awake| pos
  operator -->|commit cancel finalize claim| pos
  pos --> round
  round --> pot
  pos -->|confirm_awake or finalize| record
```

### State

Position status is one byte:

| Value | Name | Meaning |
| --- | --- | --- |
| 0 | `COMMITTED` | Stake locked. Waiting for check-in. |
| 3 | `CHECKED_IN` | Checked in without the confirm (only if the two were sent apart). Stake still locked until confirm or finalize. |
| 1 | `AWAKE` | Woke up and confirmed. Stake unlocked. Counted in `awake_count`. |
| 2 | `MISSED` | Window closed without a finished wake. Stake moved to the pot. |

`WakeRecord` stores `awake`, `missed`, `dozed` (the subset of missed that did check in), `streak`, `best_streak`, `streak_start_ts`, and `last_alarm_ts`.

Claim math, from `rules::claim_amount`:

- If nobody woke, each missed position claims its own stake back from the pot.
- If everyone woke, there is nothing in the pot and each claim pays 0. The stake never left the vault.
- Otherwise only awake positions are paid. They split the pot of missed stakes equally, and the last awake claim takes any remainder. A missed position claims 0.

### Round lifecycle

```mermaid
stateDiagram-v2
  [*] --> Committed: commit at least 1h ahead
  Committed --> [*]: cancel before alarm minus 15 min
  Committed --> CheckedIn: standalone check_in only
  Committed --> Missed: finalize after the wake window
  Committed --> Awake: check_in + confirm_awake in one transaction
  CheckedIn --> Awake: confirm_awake within 10 min of check-in
  CheckedIn --> Missed: finalize after that window
  Awake --> Claimed: claim once the round has ended and every position is final
  Missed --> Claimed: claim once the round has ended and every position is final
```

With `FOLLOW_UP_MIN = FOLLOW_UP_MAX = 0`, the confirm window opens at check-in. Only a standalone check-in needs a separate confirmation.

### Errors

| Code | Name | When |
| --- | --- | --- |
| 6000 | `BadTime` | Alarm is nonpositive or the settlement window would overflow. |
| 6001 | `TooSoon` | Alarm is under 1 hour away. |
| 6002 | `WindowPastRound` | Kept so later codes stay stable. No longer returned. |
| 6003 | `OutsideRound` | Reserved legacy code. |
| 6004 | `Locked` | Cancel in the last 15 minutes. |
| 6005 | `OutsideWindow` | Check-in outside the 10-minute wake window. |
| 6006 | `WindowOpen` | Finalize while a window is still open. |
| 6007 | `NotOpen` | Position is not in the status this instruction accepts. |
| 6008 | `RoundOpen` | Claim before the round ends. |
| 6009 | `NotFinal` | Claim while some position in the round is still open. |
| 6010 | `NotResolved` | Claim on a position that is not awake or missed. |
| 6011 | `WrongRound` | Round id does not match the alarm or the account. |
| 6012 | `BadMint` | Mint scaling or claim math overflow. |
| 6013 | `InsufficientVault` | Withdraw or commit wants more than `balance - locked`. |
| 6014 | `Unauthorized` | Signer is neither the owner nor the operator. |
| 6015 | `ZeroAmount` | Deposit or withdraw of 0. |
| 6016 | `Overflow` | A counter overflowed. |
| 6017 | `DelegateRequired` | Operator acted without an enabled delegate. |
| 6018 | `NotCheckedIn` | Confirm before a check-in. |
| 6019 | `OutsideFollowUp` | Confirm more than 10 minutes after check-in. |
| 6020 | `TooFar` | New alarm is more than 14 days away. |

Anchor numbers custom errors from 6000 in declaration order.

### Events

| Event | Emitted by | Fields |
| --- | --- | --- |
| `DelegateSet` | `set_delegate` | owner, enabled |
| `CheckedIn` | `check_in` | owner, round id, checked-in time, confirm time (same as check-in) |
| `Confirmed` | `confirm_awake` | owner, round id |
| `Missed` | `finalize` | owner, round id, dozed |
| `Claimed` | `claim` | owner, round id, amount |

`commit` and `cancel` do not emit an event. The position account is the record.

## Tests

The showcase suite is the 26 tests that matter most. Ten walk through the money flow and sixteen try to break it. Each test runs the compiled program in LiteSVM, an in-memory Solana validator, so it checks the real program rather than a mock.

```bash
npm ci
npm run program:build
npm run test:showcase
```

| Group | What it shows |
| --- | --- |
| Core on-chain flow (10) | Vault deposit and withdraw, setting an alarm, the one-signature wake-up, cancelling, the scheduler acting with consent, a lone check-in confirmed later, a no-show marked missed, a full round's payout, a refund when nobody wakes, and the public wake record |
| Safety checks (16) | Consent for the scheduler, strangers unable to commit, check in or withdraw for someone else, locked stake, the cancel cutoff, booking rules, the wake and confirm windows, settling only once, payouts waiting for round end, rent and funds going only to the right accounts, and misses that can't be hidden from the wake record |

![Showcase suite passing: 26 tests, 0 failed](docs/images/showcase-tests-passing.png)

The suite lives in [tests/showcase](tests/showcase/showcase.test.ts). The full set of tests, including the program's Rust unit tests, runs with the commands below.

## Build and run

Use Node 22.18+ with npm, Rust, and a Solana toolchain with `cargo build-sbf`. The program uses Anchor 1.2.1. Install both dependency trees because LiteSVM also exercises the mobile instruction builders.

```bash
npm ci
npm ci --prefix app
npm run program:build
npm run program:test
npm run program:fmt
cargo clippy --manifest-path program/Cargo.toml --all-targets -- -D warnings
npm test
npm run test:convex
app/node_modules/.bin/tsc -p convex --noEmit
(cd app && npx tsc --noEmit && npm run lint:check && npm run format:check)
```

Check the Node summary for skipped tests. LiteSVM needs `program/target/deploy/wakepool.so`. Rebuild after any Rust change. To see compute use for individual instructions, run `WAKEPOOL_CU=1 node --test tests/program.test.ts`. Convex tests run in memory with a mocked market API.

### Convex

For a separate development backend, run `npx convex dev` at the repo root and follow the setup prompts. Use its `.convex.cloud` URL for the app. Set deployment variables from [convex/.env.example](convex/.env.example) in the Convex dashboard. Keep operator and price credentials out of all client builds.

- For prices, set `COINGECKO_API_KEY` and `COINGECKO_API_TIER` (`demo`, `pro` or `analyst`). Check `GET https://<deployment>.convex.site/coingecko/prices` for all three coins and a recent `fetchedAt` in milliseconds. Add `?currency=eur` (any code in `convex/currencies.ts`) to get that currency under `prices`; any other code returns 400. A 503 means there is no usable snapshot.
- Live scheduling needs the pinned devnet `SKR_MINT` and `CRANK_KEYPAIR` for the operator above. Fund the operator with devnet SOL for fees and rent. Stock **the operator's associated token account** with test SKR for the faucet, 100 per request. The faucet cannot mint tokens or supply SOL. Only run one scheduler for the public program.
- For backup pushes, configure the Expo project and Android FCM credentials. The device alarm runs independently.

### Android

Use JDK 17 and the Android SDK with a connected phone or emulator. Copy [app/.env.example](app/.env.example) to `app/.env`, set `EXPO_PUBLIC_CONVEX_URL` and keep the devnet defaults. Everything starting with `EXPO_PUBLIC_` is public. The Kotlin alarm module requires a native build.

```bash
cd app
npm run android
```

Each profile in [app/eas.json](app/eas.json) pins a Convex URL. From `app/`, run `npx eas-cli build -p android --profile preview` with the project owner's credentials to build an APK. The production profile produces an app bundle. Test the preview APK on a clean phone without Metro.

See the [device checklist](app/QA.md), [future work](docs/FUTURE.md), [store notes](docs/store.md) and [privacy policy](docs/privacy.md).

## Team

- **Viraj Mahida** ([@viraj-mahida](https://github.com/viraj-mahida)): original idea, product direction and key UX decisions, plus development.
- **Faruk Idris** ([@farooq13](https://github.com/farooq13)): co-developer.
