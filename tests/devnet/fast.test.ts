/**
 * Fast devnet suite. No clock waits.
 *
 * Covers vault, delegate, deposit, withdraw, commit, and cancel, plus the
 * failure cases that are already true the moment a legal commit lands:
 * TooSoon, TooFar, WrongRound, a second position, missing delegate, a stranger,
 * check-in before the alarm, confirm before check-in, finalize while the
 * wake window is open, claim before the round ends, and withdrawing locked stake.
 *
 * Expected run: about 2–4 minutes.
 *
 *   DEPLOYER=... MINT_KEYPAIR=... MINT_AUTHORITY=... OPERATOR_KEYPAIR=... npm run test:devnet
 *
 * The timed wake flow is `npm run test:devnet:wake` (about 80–100 minutes).
 * A successful claim waits for the 12h round and is `npm run test:devnet:claim`.
 */
import { test } from "node:test";
import { strict as assert } from "node:assert";
import { Keypair, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import {
  PROGRAM_ID,
  STATUS_COMMITTED,
  cancelIx,
  checkInIx,
  claimIx,
  commitIx,
  confirmAwakeIx,
  decodePosition,
  finalizeIx,
  positionAddress,
  setDelegateIx,
  withdrawIx,
} from "../../convex/ix.ts";
import {
  MIN_LEAD,
  ONE,
  SKR_MINT,
  STAKE,
  chainNow,
  connection,
  ensureMint,
  expectError,
  freshStaker,
  keys,
  lockedAmount,
  roundOf,
  sendIx,
  upcomingAlarm,
  vaultAmount,
} from "./common.ts";

test("program account is deployed and executable", async () => {
  const info = await connection.getAccountInfo(PROGRAM_ID);
  assert.ok(info, `program ${PROGRAM_ID.toBase58()} is not on devnet`);
  assert.equal(info.executable, true);
  console.log(`  program ${PROGRAM_ID.toBase58()}`);
});

test("SKR test mint exists and has 6 decimals", async () => {
  await ensureMint();
});

test("open_vault, deposit, and withdraw", async () => {
  const { deployer } = keys();
  const user = await freshStaker(STAKE * 2n);
  assert.equal(await vaultAmount(user.publicKey), STAKE * 2n);
  assert.equal(await lockedAmount(user.publicKey), 0n);
  await expectError([withdrawIx(user.publicKey, SKR_MINT, 0n)], [deployer, user], "ZeroAmount");
  await sendIx([withdrawIx(user.publicKey, SKR_MINT, STAKE)], [deployer, user], "withdraw");
  assert.equal(await vaultAmount(user.publicKey), STAKE);
});

test("commit at least one hour ahead, then cancel", async () => {
  const user = await freshStaker();
  const now = await chainNow();
  const { alarm, roundId } = upcomingAlarm(now);
  assert.ok(alarm >= now + MIN_LEAD);
  await commit(user, alarm, roundId);
  const position = await readPosition(user.publicKey, roundId);
  assert.equal(position.status, STATUS_COMMITTED);
  assert.equal(position.alarmTs, alarm);
  assert.equal(await lockedAmount(user.publicKey), STAKE);
  await cancel(user, roundId);
  assert.equal(await connection.getAccountInfo(positionAddress(user.publicKey, roundId)), null);
  assert.equal(await lockedAmount(user.publicKey), 0n);
  assert.equal(await vaultAmount(user.publicKey), 100n * ONE);
});

test("commit sooner than one hour is TooSoon", async () => {
  const user = await freshStaker();
  const now = await chainNow();
  const alarm = now + MIN_LEAD - 60;
  await expectError(
    [commitIx(user.publicKey, user.publicKey, SKR_MINT, alarm, roundOf(Math.max(alarm, 0)), false)],
    [user],
    "TooSoon",
  );
});

test("upgraded program refuses a 15-day lock with TooFar", async () => {
  // Simulate only. An outdated deployment would accept and lock the stake.
  const user = await freshStaker(STAKE);
  const alarm = (await chainNow()) + 15 * 86400;
  const tx = new Transaction().add(
    commitIx(user.publicKey, user.publicKey, SKR_MINT, alarm, roundOf(alarm), false),
  );
  const { value } = await connection.simulateTransaction(tx, [user]);
  assert.deepEqual(value.err, { InstructionError: [0, { Custom: 6020 }] }, value.logs?.join("\n"));
});

test("commit with the wrong round id is WrongRound", async () => {
  const user = await freshStaker();
  const now = await chainNow();
  const { alarm, roundId } = upcomingAlarm(now);
  await expectError(
    [commitIx(user.publicKey, user.publicKey, SKR_MINT, alarm, roundId + 1, false)],
    [user],
    "WrongRound",
  );
});

test("a second position in the same round is rejected", async () => {
  const user = await freshStaker();
  const booked = await book(user);
  await expectError(
    [commitIx(user.publicKey, user.publicKey, SKR_MINT, booked.alarm, booked.roundId, false)],
    [user],
    "already in use",
  );
  await cancel(user, booked.roundId);
});

test("operator commit without a delegate is DelegateRequired", async () => {
  const { operator } = keys();
  await fundOperator(operator);
  const user = await freshStaker();
  const now = await chainNow();
  const { alarm, roundId } = upcomingAlarm(now);
  await expectError(
    [commitIx(operator.publicKey, user.publicKey, SKR_MINT, alarm, roundId, false)],
    [operator],
    "DelegateRequired",
  );
});

test("operator commit against a missing delegate account is AccountNotInitialized", async () => {
  const { operator } = keys();
  await fundOperator(operator);
  const user = await freshStaker();
  const now = await chainNow();
  const { alarm, roundId } = upcomingAlarm(now);
  await expectError(
    [commitIx(operator.publicKey, user.publicKey, SKR_MINT, alarm, roundId, true)],
    [operator],
    "AccountNotInitialized",
  );
});

test("delegated operator can commit and cancel", async () => {
  const { operator } = keys();
  await fundOperator(operator);
  const user = await freshStaker();
  await sendIx([setDelegateIx(user.publicKey, true)], [user], "set delegate");
  const now = await chainNow();
  const { alarm, roundId } = upcomingAlarm(now);
  await sendIx(
    [commitIx(operator.publicKey, user.publicKey, SKR_MINT, alarm, roundId, true)],
    [operator],
    "operator commit",
  );
  assert.equal((await readPosition(user.publicKey, roundId)).status, STATUS_COMMITTED);
  assert.equal(await lockedAmount(user.publicKey), STAKE);
  await sendIx(
    [cancelIx(operator.publicKey, user.publicKey, SKR_MINT, roundId, operator.publicKey, true)],
    [operator],
    "operator cancel",
  );
  assert.equal(await connection.getAccountInfo(positionAddress(user.publicKey, roundId)), null);
  assert.equal(await lockedAmount(user.publicKey), 0n);
});

test("revoking the delegate blocks the operator", async () => {
  const { operator } = keys();
  await fundOperator(operator);
  const user = await freshStaker();
  await sendIx([setDelegateIx(user.publicKey, true)], [user], "enable delegate");
  await sendIx([setDelegateIx(user.publicKey, false)], [user], "revoke delegate");
  const now = await chainNow();
  const { alarm, roundId } = upcomingAlarm(now);
  await expectError(
    [commitIx(operator.publicKey, user.publicKey, SKR_MINT, alarm, roundId, true)],
    [operator],
    "DelegateRequired",
  );
});

test("a stranger cannot commit for the owner", async () => {
  const { deployer } = keys();
  const user = await freshStaker();
  const stranger = Keypair.generate();
  await sendIx(
    [SystemProgram.transfer({ fromPubkey: deployer.publicKey, toPubkey: stranger.publicKey, lamports: 20_000_000 })],
    [deployer],
    "fund stranger",
  );
  const now = await chainNow();
  const { alarm, roundId } = upcomingAlarm(now);
  await expectError(
    [commitIx(stranger.publicKey, user.publicKey, SKR_MINT, alarm, roundId, false)],
    [stranger],
    "Unauthorized",
  );
});

test("check_in before the alarm is OutsideWindow", async () => {
  const user = await freshStaker();
  const booked = await book(user);
  await expectError([checkInIx(user.publicKey, SKR_MINT, booked.roundId)], [user], "OutsideWindow");
  await cancel(user, booked.roundId);
});

test("confirm_awake before check_in is NotCheckedIn", async () => {
  const user = await freshStaker();
  const booked = await book(user);
  await expectError([confirmAwakeIx(user.publicKey, SKR_MINT, booked.roundId)], [user], "NotCheckedIn");
  await cancel(user, booked.roundId);
});

test("finalize during the wake window is WindowOpen", async () => {
  const { operator } = keys();
  await fundOperator(operator);
  const user = await freshStaker();
  const booked = await book(user);
  await expectError(
    [finalizeIx(operator.publicKey, user.publicKey, SKR_MINT, booked.roundId)],
    [operator],
    "WindowOpen",
  );
  await cancel(user, booked.roundId);
});

test("claim before the round ends is RoundOpen", async () => {
  const { deployer } = keys();
  const user = await freshStaker();
  const booked = await book(user);
  await expectError(
    [claimIx(deployer.publicKey, user.publicKey, SKR_MINT, booked.roundId, user.publicKey)],
    [deployer],
    "RoundOpen",
  );
  await cancel(user, booked.roundId);
});

test("locked stake cannot be withdrawn", async () => {
  const { deployer } = keys();
  const user = await freshStaker(STAKE);
  const booked = await book(user);
  assert.equal(await lockedAmount(user.publicKey), STAKE);
  await expectError([withdrawIx(user.publicKey, SKR_MINT, 1n)], [deployer, user], "InsufficientVault");
  await cancel(user, booked.roundId);
  assert.equal(await lockedAmount(user.publicKey), 0n);
});

async function commit(user: Keypair, alarm: number, roundId: number) {
  await sendIx([commitIx(user.publicKey, user.publicKey, SKR_MINT, alarm, roundId, false)], [user], "commit");
}

async function cancel(user: Keypair, roundId: number) {
  await sendIx(
    [cancelIx(user.publicKey, user.publicKey, SKR_MINT, roundId, user.publicKey, false)],
    [user],
    "cancel",
  );
}

async function book(user: Keypair) {
  const now = await chainNow();
  const slot = upcomingAlarm(now);
  await commit(user, slot.alarm, slot.roundId);
  return slot;
}

async function readPosition(owner: PublicKey, roundId: number) {
  const info = await connection.getAccountInfo(positionAddress(owner, roundId));
  assert.ok(info, "position missing");
  const position = decodePosition(info.data);
  assert.ok(position, "position did not decode");
  return position;
}

async function fundOperator(operator: Keypair) {
  const balance = await connection.getBalance(operator.publicKey);
  if (balance >= 100_000_000) return;
  const { deployer } = keys();
  await sendIx(
    [SystemProgram.transfer({ fromPubkey: deployer.publicKey, toPubkey: operator.publicKey, lamports: 200_000_000 })],
    [deployer],
    "fund operator",
  );
}
