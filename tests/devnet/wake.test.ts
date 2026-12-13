/**
 * Timed devnet wake suite (one-check flow).
 *
 * `commit` rejects anything under a 1 hour lead and check-in is a 10 minute
 * window. confirm_awake opens at check-in, so the app sends check_in and
 * confirm_awake in one transaction. This file commits four alarms 90
 * seconds past the lead, then waits on the cluster clock. It does not
 * shorten any program check.
 *
 *   1. book an awake user, a no-show, a lone check-in, and a cancel-cutoff user
 *   2. cancel is refused from 15 minutes before the alarm
 *   3. check_in + confirm_awake in one transaction at the alarm
 *   4. a check-in sent alone (older app) is CHECKED_IN, confirm stays open 10 minutes
 *   5. finalize the no-show and the lone check-in after the windows
 *   6. claim is refused until the round ends (or claimed, if it already has)
 *
 * Expected run: about 72 minutes (~61 minutes of lead, then 10 minutes of
 * windows). It used to take 80–100 minutes with the random follow-up.
 *
 * A successful claim that waits out the rest of the 12 hour round is
 * `npm run test:devnet:claim`.
 */
import { describe, test } from "node:test";
import { strict as assert } from "node:assert";
import { Keypair, PublicKey } from "@solana/web3.js";
import {
  STATUS_AWAKE,
  STATUS_CHECKED_IN,
  STATUS_COMMITTED,
  STATUS_MISSED,
  cancelIx,
  checkInIx,
  claimIx,
  commitIx,
  confirmAwakeIx,
  decodePosition,
  finalizeIx,
  positionAddress,
  wakeRecordAddress,
} from "../../convex/ix.ts";
import { decodeWakeRecord } from "../../app/src/solana/record.ts";
import {
  CANCEL_CUTOFF,
  FOLLOW_UP_WINDOW,
  SKR_MINT,
  STAKE,
  WAKE_WINDOW,
  chainNow,
  connection,
  ensureMint,
  expectError,
  freshStaker,
  keys,
  lockedAmount,
  roundEnd,
  sendIx,
  sleepUntil,
  upcomingAlarm,
  vaultAmount,
} from "./common.ts";

type Booked = {
  alarm: number;
  roundId: number;
  awake: Keypair;
  noShow: Keypair;
  dozer: Keypair;
  cutoff: Keypair;
  dozerCheckIn: number;
};

let booked: Booked | null = null;

describe("timed wake flow", { concurrency: 1 }, () => {
test("books four alarms at least one hour ahead", async () => {
  await ensureMint();
  const { deployer } = keys();
  const balance = await connection.getBalance(deployer.publicKey);
  assert.ok(balance > 300_000_000, `deployer needs more than 0.3 SOL to fund the wake suite, has ${balance} lamports`);

  const now = await chainNow();
  const { alarm, roundId } = upcomingAlarm(now);
  console.log(`  alarm ${alarm} (${alarm - now}s ahead), round ${roundId}, round ends ${roundEnd(roundId)}`);

  const awake = await freshStaker();
  const noShow = await freshStaker();
  const dozer = await freshStaker();
  const cutoff = await freshStaker();
  for (const user of [awake, noShow, dozer, cutoff]) {
    await sendIx([commitIx(user.publicKey, user.publicKey, SKR_MINT, alarm, roundId, false)], [user], "commit");
    const position = await readPosition(user.publicKey, roundId);
    assert.equal(position.status, STATUS_COMMITTED);
    assert.equal(position.alarmTs, alarm);
  }
  booked = { alarm, roundId, awake, noShow, dozer, cutoff, dozerCheckIn: 0 };
});

test("cancel is refused from 15 minutes before the alarm", async () => {
  const state = needBooked();
  await sleepUntil(state.alarm - CANCEL_CUTOFF, "cancel cutoff");
  await expectError(
    [cancelIx(state.cutoff.publicKey, state.cutoff.publicKey, SKR_MINT, state.roundId, state.cutoff.publicKey, false)],
    [state.cutoff],
    "Locked",
  );
  assert.equal((await readPosition(state.cutoff.publicKey, state.roundId)).status, STATUS_COMMITTED);
});

test("check_in + confirm_awake land in one transaction at the alarm", async () => {
  const state = needBooked();
  const evidence = new Uint8Array(32).fill(0xab);
  await sleepUntil(state.alarm, "alarm");
  await expectError(
    [confirmAwakeIx(state.awake.publicKey, SKR_MINT, state.roundId)],
    [state.awake],
    "NotCheckedIn",
  );
  await sendIx(
    [
      checkInIx(state.awake.publicKey, SKR_MINT, state.roundId, evidence),
      confirmAwakeIx(state.awake.publicKey, SKR_MINT, state.roundId, evidence),
    ],
    [state.awake],
    "check_in + confirm_awake",
  );
  const position = await readPosition(state.awake.publicKey, state.roundId);
  assert.equal(position.status, STATUS_AWAKE);
  assert.ok(position.checkedInAt >= state.alarm);
  assert.equal(position.followUpAt, position.checkedInAt);
  assert.deepEqual(Buffer.from(position.evidence), Buffer.from(evidence));
  assert.equal(await lockedAmount(state.awake.publicKey), 0n);
  const record = await readRecord(state.awake.publicKey);
  assert.equal(record.awake, 1);
  assert.equal(record.missed, 0);
  assert.equal((await readPosition(state.noShow.publicKey, state.roundId)).status, STATUS_COMMITTED);
});

test("a check-in sent alone stays CHECKED_IN with its stake locked", async () => {
  const state = needBooked();
  await sendIx([checkInIx(state.dozer.publicKey, SKR_MINT, state.roundId)], [state.dozer], "check_in alone");
  const position = await readPosition(state.dozer.publicKey, state.roundId);
  assert.equal(position.status, STATUS_CHECKED_IN);
  assert.equal(position.followUpAt, position.checkedInAt);
  assert.equal(await lockedAmount(state.dozer.publicKey), STAKE);
  state.dozerCheckIn = position.checkedInAt;
});

test("a no-show is finalized after the wake window", async () => {
  const state = needBooked();
  const { deployer } = keys();
  await sleepUntil(state.alarm + WAKE_WINDOW + 5, "wake window closed");
  await expectError(
    [checkInIx(state.noShow.publicKey, SKR_MINT, state.roundId)],
    [state.noShow],
    "OutsideWindow",
  );
  for (const user of [state.noShow, state.cutoff]) {
    await sendIx([finalizeIx(deployer.publicKey, user.publicKey, SKR_MINT, state.roundId)], [deployer], "finalize miss");
    assert.equal((await readPosition(user.publicKey, state.roundId)).status, STATUS_MISSED);
    const record = await readRecord(user.publicKey);
    assert.equal(record.missed, 1);
    assert.equal(record.dozed, 0);
  }
});

test("a lone check-in that is never confirmed is finalized 10 minutes later", async () => {
  const state = needBooked();
  const { deployer } = keys();
  assert.ok(state.dozerCheckIn > 0, "the lone check-in did not land");
  await sleepUntil(state.dozerCheckIn + FOLLOW_UP_WINDOW + 5, "confirm window closed");
  await expectError(
    [confirmAwakeIx(state.dozer.publicKey, SKR_MINT, state.roundId)],
    [state.dozer],
    "OutsideFollowUp",
  );
  await sendIx(
    [finalizeIx(deployer.publicKey, state.dozer.publicKey, SKR_MINT, state.roundId)],
    [deployer],
    "finalize lone check-in",
  );
  assert.equal((await readPosition(state.dozer.publicKey, state.roundId)).status, STATUS_MISSED);
  const record = await readRecord(state.dozer.publicKey);
  assert.equal(record.dozed, 1);
  assert.equal(record.missed, 1);
});

test("claim waits until the round ends", async () => {
  const state = needBooked();
  const { deployer } = keys();
  const now = await chainNow();
  const end = roundEnd(state.roundId);
  if (now < end) {
    await expectError(
      [claimIx(deployer.publicKey, state.awake.publicKey, SKR_MINT, state.roundId, state.awake.publicKey)],
      [deployer],
      "RoundOpen",
    );
    console.log(`  round ${state.roundId} ends at ${end} (${end - now}s). Run npm run test:devnet:claim for a successful claim.`);
    return;
  }
  await claimAll(state);
  console.log(`  claimed round ${state.roundId}; awake vault ${await vaultAmount(state.awake.publicKey)}`);
});
});

function needBooked(): Booked {
  assert.ok(booked, "the booking test did not finish");
  return booked;
}

async function readPosition(owner: PublicKey, roundId: number) {
  const info = await connection.getAccountInfo(positionAddress(owner, roundId));
  assert.ok(info, "position missing");
  const position = decodePosition(info.data);
  assert.ok(position);
  return position;
}

async function readRecord(owner: PublicKey) {
  const info = await connection.getAccountInfo(wakeRecordAddress(owner));
  assert.ok(info, "wake record missing");
  const record = decodeWakeRecord(info.data);
  assert.ok(record);
  return record;
}

async function claimAll(state: Booked) {
  const { deployer } = keys();
  for (const user of [state.awake, state.noShow, state.dozer, state.cutoff]) {
    await sendIx(
      [claimIx(deployer.publicKey, user.publicKey, SKR_MINT, state.roundId, user.publicKey)],
      [deployer],
      "claim",
    );
    assert.equal(await connection.getAccountInfo(positionAddress(user.publicKey, state.roundId)), null);
  }
}
