# Security notes

Notes on the Anchor 1.2.1 program `6NAXP2vU9yLjdKUXmJrozir7hWqw2xerBRcUSVFrZWgg` on devnet. No external audit is claimed.

## Model

- **UserVault** (`["vault", owner]`) holds the user's SKR in a token account owned by the vault. `locked` is the amount reserved for live positions. Only the owner can withdraw, and only `balance - locked`.
- **Round** (`["round", id]`) lasts 12 hours and starts at 00:00 or 12:00 UTC. It has a pot and counters.
- **Position** (`["pos", round, owner]`) is one alarm per owner per round. Status: committed, then awake or missed.
- **Delegate** (`["delegate", owner]`) is the owner's consent for the scheduler to `commit` and `cancel` for repeating alarms.
- **WakeRecord** (`["record", owner]`) is the public streak. Only `confirm_awake` and `finalize` write it, and `finalize` must include it, so a miss can't be left out.

Settlement: a missed stake moves to the round pot at `finalize`. Winners keep their stake and claim an equal share of the pot. If nobody woke up, each missed position gets its stake back. If everyone woke up, the pot is empty.

## What the program enforces

- The mint is pinned on every token account.
- Only the owner, or the scheduler with the owner's consent, can commit or cancel.
- Only the owner can check in or confirm.
- Stakes are locked until the wake-up is confirmed or the position is finalized.
- Claims wait until the round has ended and every position in it is settled.

## Limits and risks

- **Delegation is broad.** A consented scheduler can book or cancel for any round within the 14-day limit until consent is revoked. The scheduler can never withdraw or check in.
- **Settlement needs someone to act.** Anyone can finalize and claim, but someone has to pay the fees. One unsettled position holds up the round's payouts.
- **The evidence digest is stored, not checked.** The activity runs on the phone, so the program proves one timed signature by the owner, not that the person was awake. See [ANTI_CHEAT.md](ANTI_CHEAT.md).
- **Fixed keys.** The operator and SKR mint are compile-time constants, so changing them needs a program upgrade. The program keypair and upgrade authority are not in the repo.
- **Do Not Disturb on "Total silence"** mutes alarms, and the app can't override it. The reliability checklist warns about it.
- **Backend and app are separate.** Convex writes and Solana transactions can't commit together, so unclear results are checked against the position on-chain.

## Tests

- `npm run test:showcase`: 26 LiteSVM tests of the core flow and safety checks.
- `npm run program:test`: Rust unit tests for time bounds, authority, claim math and pot conservation.
- `npm test` and `npm run test:convex`: app, backend and LiteSVM tests.
