# SnoozePool

SnoozePool is an Android alarm clock built for Solana Mobile. You pick one activity to turn off the alarm, such as solving a few sums (the default), walking some steps, scanning a code or taking a photo. For a challenge, you lock 10 test SKR before bed. When the alarm rings, you finish your activity and sign once in your wallet within 10 minutes to keep your stake. Everyone who wakes up shares the stakes of those who missed.

**Android · Solana devnet · test tokens only**

Program ID (devnet): [`6NAXP2vU9yLjdKUXmJrozir7hWqw2xerBRcUSVFrZWgg`](https://explorer.solana.com/address/6NAXP2vU9yLjdKUXmJrozir7hWqw2xerBRcUSVFrZWgg?cluster=devnet)

## Demo video

[![Watch the SnoozePool demo on X](docs/images/demo-thumbnail.jpg)](https://x.com/SnoozePool/status/2132760431932637190)

## Download the APK

[Download SnoozePool.apk](https://github.com/viraj-mahida/snoozepool/releases/download/Beta/SnoozePool.apk) (Android, devnet)

All builds and release notes: [Releases](https://github.com/viraj-mahida/snoozepool/releases)

## Screenshots

More screens: [docs/screens](docs/screens/)

| Alarm | Math activity | Challenge tab |
| --- | --- | --- |
| ![Staked alarm](docs/screens/03-staked-ring.jpg) | ![Math activity](docs/screens/05-math-mission.jpg) | ![Challenge tab](docs/screens/09-challenge-tab.jpg) |

## Features

- **Reliable alarms.** A native Kotlin module schedules exact alarms that ring over the lock screen and keep ringing after a reboot, a swipe-away or Doze. Back and volume keys don't stop the alarm, and it rings again if the wake flow is left idle for 30 seconds.
- **One activity per alarm.** Sums (default), walk, scan a code, photo match, typed phrase and memory pattern. If a sensor or the camera is missing, the alarm uses sums instead.
- **Free practice alarms** that work without a wallet.
- **SKR challenges.** Connect a Mobile Wallet Adapter wallet, set up a vault and lock 10 test SKR per alarm. Finish the activity and sign one transaction to pass.
- **Rounds.** Rounds last 12 hours. Missed stakes go to a pot that is split among everyone who woke up. If everyone or nobody wakes up, everyone keeps their stake.
- **Public wake record.** A streak for each wallet, stored on-chain.
- **Morning market brief.** CoinGecko prices show what 10 SKR is worth in USD and the phone's local currency, and how SKR, SOL and BTC moved over 24 hours. Prices never affect settlement.
- **Alarm reliability checklist.** Settings shows whether notifications, exact alarms, full-screen alerts and battery settings let the alarm ring, and has a one-minute test alarm.

## How a round works

1. Rounds start at 00:00 and 12:00 UTC. Each wallet gets one position per round.
2. An alarm can be booked 1 hour to 14 days ahead. It can be cancelled until 15 minutes before it rings.
3. When the alarm rings, finish your activity and sign once within 10 minutes. The app sends `check_in` and `confirm_awake` in one transaction.
4. A confirmed wake-up unlocks your stake right away. A missed wake-up moves the stake to the pot.
5. After the round ends and every position is settled, anyone can call `claim` to pay out.

## How CoinGecko API is used

[Data provided by CoinGecko](https://www.coingecko.com/en/api?utm_source=snoozepool&utm_medium=referral)

CoinGecko prices power the morning market brief and the price cards on the Challenge and result screens. They show what the 10 SKR stake is worth in USD and in the currency of the phone's region (for example EUR in Germany or INR in India). Regions that use USD, and currencies CoinGecko doesn't quote, see USD only. The brief also compares SKR, SOL and BTC over 24 hours. Backup wake and miss notifications include the same prices when they are available.

The Convex backend calls CoinGecko `/simple/price` for `seeker`, `solana` and `bitcoin` in USD and every supported local currency, caches the result, and serves it to the app. The CoinGecko API key stays on the backend and is not in the app or the repo. If prices fail to load, the alarm and wake-up still work.

## How Solana Mobile is used

- The app is a native Android app (Expo and React Native with a Kotlin alarm module).
- [Mobile Wallet Adapter](app/src/components/Vault.tsx) connects the wallet, signs a login message and signs every transaction, including the one-signature wake-up. On a Seeker this uses Seed Vault.
- The on-chain program holds the vaults, stakes, rounds, payouts and wake records on Solana devnet.

## Architecture

```mermaid
flowchart LR
  subgraph App["Android app (Expo, React Native, Kotlin)"]
    wake[Wake flow: one activity]
    wallet[Mobile Wallet Adapter]
  end
  program["Solana program (Anchor)<br/>vault · commit · check_in · confirm_awake · finalize · claim"]
  convex["Convex backend<br/>scheduler · push notifications · CoinGecko proxy"]
  cg[CoinGecko API]

  wake --> wallet
  wallet -->|signed transactions| program
  App <-->|alarms, push, prices| convex
  convex -->|commit, finalize, claim| program
  convex --> cg
```

| Path | What |
| --- | --- |
| `program/` | Anchor program (Rust) |
| `convex/` | Backend: scheduler, push notifications, price proxy |
| `app/` | Expo app and the native alarm module in `app/modules/wakepool-alarm` |
| `tests/` | Node and LiteSVM tests against the compiled program |
| `docs/` | Screenshots, security notes, future work, privacy policy |

## Program

Stake is 10 SKR of the devnet test mint `9AyFnv4CWopJf33WCis9D28hJvpeKAFwMCMfFXFgGgBd`. The Solana cluster clock decides every time window.

### Instructions

| Instruction | Who signs | What it does |
| --- | --- | --- |
| `open_vault` | Owner | Creates the owner's vault. |
| `deposit` / `withdraw` | Owner | Moves SKR into or out of the vault. Locked stake can't be withdrawn. |
| `set_delegate` | Owner | Allows or revokes the scheduler committing and cancelling for the owner. |
| `commit` | Owner, or the scheduler with consent | Locks 10 SKR for an alarm. |
| `cancel` | Owner, or the scheduler with consent | Unlocks the stake before the 15-minute cutoff. |
| `check_in` | Owner | Records the wake-up within 10 minutes of the alarm. |
| `confirm_awake` | Owner | Marks the position awake. Sent together with `check_in`. |
| `finalize` | Anyone | Marks a position missed after its window and moves the stake to the pot. |
| `claim` | Anyone | Pays out after the round ends and every position is settled. |

### Accounts

| Account | Seeds |
| --- | --- |
| `UserVault` | `["vault", owner]` |
| `Delegate` | `["delegate", owner]` |
| `Round` | `["round", round_id]` |
| `Position` | `["pos", round_id, owner]` |
| `WakeRecord` | `["record", owner]` |

```mermaid
stateDiagram-v2
  [*] --> Committed: commit
  Committed --> [*]: cancel
  Committed --> Awake: check_in + confirm_awake (one transaction)
  Committed --> Missed: finalize after the wake window
  Awake --> Claimed: claim after round end
  Missed --> Claimed: claim after round end
```

Payouts:

- If nobody woke up, each missed position gets its own stake back.
- If everyone woke up, the pot is empty and everyone keeps their stake.
- Otherwise, awake positions split the pot of missed stakes equally.

More detail is in [docs/SECURITY.md](docs/SECURITY.md).

## Tests

The showcase suite has 26 tests. Each one runs the compiled program in LiteSVM, an in-memory Solana validator.

```bash
npm ci
npm run program:build
npm run test:showcase
```

![Showcase suite passing: 26 tests, 0 failed](docs/images/showcase-tests-passing.png)

The suite is in [tests/showcase](tests/showcase/showcase.test.ts). The full test set runs with the commands below.

## Build and run

You need Node 22.18+, Rust, the Solana toolchain with `cargo build-sbf`, Anchor 1.2.1, JDK 17 and the Android SDK.

**Tests**

```bash
npm ci
npm ci --prefix app
npm run program:build
npm run program:test
npm test
npm run test:convex
```

**Backend**

```bash
npx convex dev
```

Set the variables from [convex/.env.example](convex/.env.example) on the Convex deployment. `COINGECKO_API_KEY` belongs only on Convex.

**Android app**

```bash
cp app/.env.example app/.env   # set EXPO_PUBLIC_CONVEX_URL
cd app
npm run android
```

To build an APK, run `npx eas-cli build -p android --profile preview` from `app/`.

## Team

- **Viraj Mahida** ([@viraj-mahida](https://github.com/viraj-mahida))
- **Faruk Idris** ([@farooq13](https://github.com/farooq13))
