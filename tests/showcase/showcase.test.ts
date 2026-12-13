/**
 * SnoozePool showcase suite: the 26 tests that show the app's money flow works
 * and that nobody can take or move someone else's stake.
 *
 * Every test runs the compiled on-chain program in LiteSVM (an in-memory
 * Solana validator), so it checks the real program, not a mock.
 *
 * Build first:  npm run program:build
 * Run:          npm run test:showcase
 *
 * The full suite (tests/program.test.ts and the app's unit tests) still runs
 * with `npm test`.
 */
import { before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { Keypair, TransactionInstruction } from "@solana/web3.js";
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
  finalizeIx,
  setDelegateIx,
  vaultTokenAddress,
  wakeRecordAddress,
  withdrawIx,
} from "../../convex/ix.ts";
import { decodeWakeRecord, wakeRate } from "../../app/src/solana/record.ts";
import {
  ALARM,
  BEFORE,
  FOLLOW_UP_WINDOW,
  ONE,
  OPERATOR,
  ROUND,
  ROUND_ID,
  ROUND_START,
  SKR_MINT,
  STAKE,
  WAKE_WINDOW,
  World,
  programBuilt,
} from "./world.ts";

before(() => {
  assert.ok(programBuilt(), "program/target/deploy/wakepool.so is missing. Build it first: npm run program:build");
});

/** A user who has committed their own stake for the default alarm. */
function committed(world: World) {
  const u = world.user();
  world.ok([commitIx(u.publicKey, u.publicKey, SKR_MINT, ALARM, ROUND_ID)], u);
  return u;
}

function wakeUp(world: World, u: Keypair, roundId = ROUND_ID) {
  world.ok([checkInIx(u.publicKey, SKR_MINT, roundId), confirmAwakeIx(u.publicKey, SKR_MINT, roundId)], u);
}

describe("Core on-chain flow", () => {
  test("open a vault, deposit SKR and withdraw what is not staked", () => {
    const world = new World(BEFORE);
    const alice = world.user(); // opens a vault and deposits 50 SKR
    assert.equal(world.vaultBalance(alice.publicKey), 50n * ONE);
    assert.equal(world.locked(alice.publicKey), 0n);
    world.ok([withdrawIx(alice.publicKey, SKR_MINT, 20n * ONE)], alice);
    assert.equal(world.vaultBalance(alice.publicKey), 30n * ONE);
  });

  test("setting an alarm locks a 10 SKR stake in this round", () => {
    const world = new World(BEFORE);
    const alice = committed(world);
    const pos = world.position(alice.publicKey, ROUND_ID)!;
    assert.equal(pos.status, STATUS_COMMITTED);
    assert.equal(world.locked(alice.publicKey), STAKE);
    assert.equal(world.round(ROUND_ID).lockedCount, 1);
  });

  test("waking up is one transaction and one signature: check in and confirm", () => {
    const world = new World(BEFORE);
    const alice = committed(world);
    world.setTime(ALARM + 120);
    world.ok(
      [
        checkInIx(alice.publicKey, SKR_MINT, ROUND_ID, new Uint8Array(32).fill(0xab)),
        confirmAwakeIx(alice.publicKey, SKR_MINT, ROUND_ID, new Uint8Array(32).fill(0xcd)),
      ],
      alice,
    );
    const pos = world.position(alice.publicKey, ROUND_ID)!;
    assert.equal(pos.status, STATUS_AWAKE);
    assert.equal(pos.checkedInAt, ALARM + 120);
    assert.equal(world.locked(alice.publicKey), 0n, "stake is released once awake");
    const round = world.round(ROUND_ID);
    assert.deepEqual([round.awakeCount, round.finalizedCount], [1, 1]);
  });

  test("the owner can cancel an alarm early and gets the stake back", () => {
    const world = new World(BEFORE);
    const alice = committed(world);
    world.ok([cancelIx(alice.publicKey, alice.publicKey, SKR_MINT, ROUND_ID, alice.publicKey)], alice);
    assert.equal(world.locked(alice.publicKey), 0n);
    assert.equal(world.position(alice.publicKey, ROUND_ID), null);
    assert.equal(world.round(ROUND_ID).lockedCount, 0);
  });

  test("with the owner's consent, the app's scheduler sets the alarm for them", () => {
    const world = new World(BEFORE);
    const alice = world.user();
    world.ok([setDelegateIx(alice.publicKey, true)], alice);
    world.ok([commitIx(OPERATOR, alice.publicKey, SKR_MINT, ALARM, ROUND_ID)], OPERATOR);
    assert.equal(world.locked(alice.publicKey), STAKE);
    assert.equal(world.position(alice.publicKey, ROUND_ID)!.status, STATUS_COMMITTED);
  });

  test("a check-in on its own can still be confirmed within 10 minutes", () => {
    const world = new World(BEFORE);
    const alice = committed(world);
    world.setTime(ALARM + 60);
    world.ok([checkInIx(alice.publicKey, SKR_MINT, ROUND_ID)], alice);
    const pos = world.position(alice.publicKey, ROUND_ID)!;
    assert.equal(pos.status, STATUS_CHECKED_IN);
    assert.equal(world.locked(alice.publicKey), STAKE, "a check-in alone does not release the stake");
    world.setTime(pos.followUpAt + FOLLOW_UP_WINDOW);
    world.ok([confirmAwakeIx(alice.publicKey, SKR_MINT, ROUND_ID)], alice);
    assert.equal(world.position(alice.publicKey, ROUND_ID)!.status, STATUS_AWAKE);
  });

  test("after the wake window anyone can mark a no-show as missed", () => {
    const world = new World(BEFORE);
    const carol = committed(world);
    world.setTime(ALARM + WAKE_WINDOW + 1);
    const keeper = world.user(1n);
    world.ok([finalizeIx(keeper.publicKey, carol.publicKey, SKR_MINT, ROUND_ID)], keeper);
    assert.equal(world.position(carol.publicKey, ROUND_ID)!.status, STATUS_MISSED);
    assert.equal(world.round(ROUND_ID).missedCount, 1);
  });

  test("full round: the one who woke up takes the stakes of a no-show and a dozer", () => {
    const world = new World(BEFORE);
    const alice = world.user(); // wakes and confirms
    const bob = world.user(); // checks in but never confirms
    const carol = world.user(); // never wakes
    for (const u of [alice, bob, carol]) world.ok([setDelegateIx(u.publicKey, true)], u);
    for (const u of [alice, bob, carol]) world.ok([commitIx(OPERATOR, u.publicKey, SKR_MINT, ALARM, ROUND_ID)], OPERATOR);

    world.setTime(ALARM + 30);
    wakeUp(world, alice);
    world.ok([checkInIx(bob.publicKey, SKR_MINT, ROUND_ID)], bob);

    world.setTime(ALARM + WAKE_WINDOW + 1);
    world.ok([finalizeIx(OPERATOR, carol.publicKey, SKR_MINT, ROUND_ID)], OPERATOR);
    world.setTime(world.position(bob.publicKey, ROUND_ID)!.followUpAt + FOLLOW_UP_WINDOW + 1);
    world.ok([finalizeIx(OPERATOR, bob.publicKey, SKR_MINT, ROUND_ID)], OPERATOR);

    world.setTime(ROUND_START + ROUND);
    for (const u of [alice, bob, carol]) {
      const payer = world.position(u.publicKey, ROUND_ID)!.payer;
      world.ok([claimIx(OPERATOR, u.publicKey, SKR_MINT, ROUND_ID, payer)], OPERATOR);
      assert.equal(world.position(u.publicKey, ROUND_ID), null, "position closed after claim");
    }
    assert.equal(world.vaultBalance(alice.publicKey), 70n * ONE);
    assert.equal(world.vaultBalance(bob.publicKey), 40n * ONE);
    assert.equal(world.vaultBalance(carol.publicKey), 40n * ONE);
    world.ok([withdrawIx(alice.publicKey, SKR_MINT, 70n * ONE)], alice);
  });

  test("if nobody wakes up, every stake comes back", () => {
    const world = new World(BEFORE);
    const users = [committed(world), committed(world)];
    world.setTime(ALARM + WAKE_WINDOW + 1);
    for (const u of users) world.ok([finalizeIx(OPERATOR, u.publicKey, SKR_MINT, ROUND_ID)], OPERATOR);
    world.setTime(ROUND_START + ROUND);
    for (const u of users) world.ok([claimIx(u.publicKey, u.publicKey, SKR_MINT, ROUND_ID, u.publicKey)], u);
    for (const u of users) assert.equal(world.vaultBalance(u.publicKey), 50n * ONE);
  });

  test("the public wake record counts mornings, streaks and wake rate", () => {
    const world = new World(BEFORE);
    const alice = world.user();
    const record = () => decodeWakeRecord(world.svm.getAccount(wakeRecordAddress(alice.publicKey).toBytes())!.data());
    const morning = (k: number, wake: boolean) => {
      const roundId = ROUND_ID + k;
      const alarm = roundId * ROUND + 3 * 3600;
      world.setTime(alarm - 2 * 3600);
      world.ok([commitIx(alice.publicKey, alice.publicKey, SKR_MINT, alarm, roundId)], alice);
      world.setTime(alarm + 30);
      if (wake) return wakeUp(world, alice, roundId);
      world.setTime(alarm + WAKE_WINDOW + 1);
      world.ok([finalizeIx(OPERATOR, alice.publicKey, SKR_MINT, roundId)], OPERATOR);
    };
    morning(0, true);
    morning(1, true);
    morning(2, true);
    let r = record();
    assert.deepEqual([r.awake, r.missed, r.streak, r.bestStreak], [3, 0, 3, 3]);
    morning(3, false);
    r = record();
    assert.deepEqual([r.awake, r.missed, r.streak, r.bestStreak], [3, 1, 0, 3]);
    assert.equal(wakeRate(r), 75);
  });
});

describe("Safety checks", () => {
  test("the scheduler cannot lock anyone's stake without their consent", () => {
    const world = new World(BEFORE);
    const alice = world.user();
    world.fails("AccountNotInitialized", [commitIx(OPERATOR, alice.publicKey, SKR_MINT, ALARM, ROUND_ID)], OPERATOR);
    world.fails("DelegateRequired", [commitIx(OPERATOR, alice.publicKey, SKR_MINT, ALARM, ROUND_ID, false)], OPERATOR);
    assert.equal(world.locked(alice.publicKey), 0n);
  });

  test("revoking consent stops the scheduler, and the owner can still cancel", () => {
    const world = new World(BEFORE);
    const alice = world.user();
    world.ok([setDelegateIx(alice.publicKey, true)], alice);
    world.ok([commitIx(OPERATOR, alice.publicKey, SKR_MINT, ALARM, ROUND_ID)], OPERATOR);
    world.ok([setDelegateIx(alice.publicKey, false)], alice);
    world.fails("DelegateRequired", [cancelIx(OPERATOR, alice.publicKey, SKR_MINT, ROUND_ID, OPERATOR)], OPERATOR);
    world.ok([cancelIx(alice.publicKey, alice.publicKey, SKR_MINT, ROUND_ID, OPERATOR)], alice);
    assert.equal(world.locked(alice.publicKey), 0n);
  });

  test("a stranger cannot set an alarm with someone else's stake", () => {
    const world = new World(BEFORE);
    const alice = world.user();
    const mallory = world.user();
    world.fails("Unauthorized", [commitIx(mallory.publicKey, alice.publicKey, SKR_MINT, ALARM, ROUND_ID, false)], mallory);
    assert.equal(world.locked(alice.publicKey), 0n);
  });

  test("a stranger cannot check in for someone else", () => {
    const world = new World(BEFORE);
    const alice = committed(world);
    const mallory = world.user();
    world.setTime(ALARM + 60);
    const forged = checkInIx(alice.publicKey, SKR_MINT, ROUND_ID);
    forged.keys[0] = { pubkey: mallory.publicKey, isSigner: true, isWritable: false };
    world.fails("ConstraintSeeds|Unauthorized|ConstraintHasOne", [forged], mallory);
    const unsigned = checkInIx(alice.publicKey, SKR_MINT, ROUND_ID);
    unsigned.keys[0] = { pubkey: alice.publicKey, isSigner: false, isWritable: false };
    world.fails("AccountNotSigner|missing required signature", [unsigned], mallory);
    assert.equal(world.position(alice.publicKey, ROUND_ID)!.status, STATUS_COMMITTED);
  });

  test("a stranger cannot withdraw from someone else's vault", () => {
    const world = new World(BEFORE);
    const alice = world.user();
    const mallory = world.user();
    // Mallory signs as herself, with her own wallet as the destination, but points at Alice's vault.
    const theft = withdrawIx(alice.publicKey, SKR_MINT, 10n * ONE);
    const own = withdrawIx(mallory.publicKey, SKR_MINT, 10n * ONE);
    theft.keys[0] = own.keys[0];
    theft.keys[2] = own.keys[2];
    world.fails("ConstraintSeeds|ConstraintHasOne|ConstraintTokenOwner|ConstraintAssociated", [theft], mallory);
    assert.equal(world.vaultBalance(alice.publicKey), 50n * ONE);
    assert.equal(world.vaultBalance(mallory.publicKey), 50n * ONE);
  });

  test("a staked amount cannot be withdrawn while the alarm is live", () => {
    const world = new World(BEFORE);
    const alice = committed(world);
    world.fails("InsufficientVault", [withdrawIx(alice.publicKey, SKR_MINT, 50n * ONE)], alice);
    world.ok([withdrawIx(alice.publicKey, SKR_MINT, 40n * ONE)], alice);
    assert.equal(world.locked(alice.publicKey), STAKE);
  });

  test("cancelling closes 15 minutes before the alarm", () => {
    const world = new World(BEFORE);
    const alice = committed(world);
    world.setTime(ALARM - 15 * 60);
    world.fails("Locked", [cancelIx(alice.publicKey, alice.publicKey, SKR_MINT, ROUND_ID, alice.publicKey)], alice);
    assert.equal(world.locked(alice.publicKey), STAKE);
  });

  test("an alarm needs at least an hour's notice and must be in its own round", () => {
    const world = new World(BEFORE);
    const alice = world.user();
    world.fails("TooSoon", [commitIx(alice.publicKey, alice.publicKey, SKR_MINT, BEFORE + 3599, ROUND_ID)], alice);
    world.fails("WrongRound", [commitIx(alice.publicKey, alice.publicKey, SKR_MINT, ALARM, ROUND_ID + 1)], alice);
    world.ok([commitIx(alice.publicKey, alice.publicKey, SKR_MINT, ALARM, ROUND_ID)], alice);
    world.fails("already in use", [commitIx(alice.publicKey, alice.publicKey, SKR_MINT, ALARM, ROUND_ID)], alice);
  });

  test("check-in only works inside the 10-minute wake window", () => {
    const world = new World(BEFORE);
    const alice = committed(world);
    world.setTime(ALARM - 1);
    world.fails("OutsideWindow", [checkInIx(alice.publicKey, SKR_MINT, ROUND_ID)], alice);
    world.setTime(ALARM + WAKE_WINDOW + 1);
    world.fails("OutsideWindow", [checkInIx(alice.publicKey, SKR_MINT, ROUND_ID)], alice);
  });

  test("confirming awake needs a check-in first, even inside one transaction", () => {
    const world = new World(BEFORE);
    const alice = committed(world);
    world.setTime(ALARM + 120);
    world.fails("NotCheckedIn", [confirmAwakeIx(alice.publicKey, SKR_MINT, ROUND_ID)], alice);
    world.fails(
      "NotCheckedIn",
      [confirmAwakeIx(alice.publicKey, SKR_MINT, ROUND_ID), checkInIx(alice.publicKey, SKR_MINT, ROUND_ID)],
      alice,
    );
    assert.equal(world.position(alice.publicKey, ROUND_ID)!.status, STATUS_COMMITTED);
  });

  test("a settled morning cannot be checked in, confirmed or finalized again", () => {
    const world = new World(BEFORE);
    const alice = committed(world);
    world.setTime(ALARM + 120);
    wakeUp(world, alice);
    world.fails("NotOpen", [checkInIx(alice.publicKey, SKR_MINT, ROUND_ID)], alice);
    world.fails("NotCheckedIn", [confirmAwakeIx(alice.publicKey, SKR_MINT, ROUND_ID)], alice);
    world.fails("NotOpen", [finalizeIx(OPERATOR, alice.publicKey, SKR_MINT, ROUND_ID)], OPERATOR);
    assert.equal(world.round(ROUND_ID).awakeCount, 1);
  });

  test("nobody can be marked missed early, and a late confirm does not count", () => {
    const world = new World(BEFORE);
    const bob = committed(world);
    world.setTime(ALARM + 60);
    world.ok([checkInIx(bob.publicKey, SKR_MINT, ROUND_ID)], bob);
    const pos = world.position(bob.publicKey, ROUND_ID)!;
    world.setTime(pos.followUpAt + FOLLOW_UP_WINDOW);
    world.fails("WindowOpen", [finalizeIx(OPERATOR, bob.publicKey, SKR_MINT, ROUND_ID)], OPERATOR);
    world.setTime(pos.followUpAt + FOLLOW_UP_WINDOW + 1);
    world.fails("OutsideFollowUp", [confirmAwakeIx(bob.publicKey, SKR_MINT, ROUND_ID)], bob);
    world.ok([finalizeIx(OPERATOR, bob.publicKey, SKR_MINT, ROUND_ID)], OPERATOR);
    assert.equal(world.position(bob.publicKey, ROUND_ID)!.status, STATUS_MISSED);
  });

  test("payouts wait until the round ends and every morning in it is settled", () => {
    const world = new World(BEFORE);
    const alice = committed(world);
    const bob = committed(world);
    world.setTime(ALARM + WAKE_WINDOW + 1);
    world.ok([finalizeIx(OPERATOR, bob.publicKey, SKR_MINT, ROUND_ID)], OPERATOR);
    world.fails("RoundOpen", [claimIx(bob.publicKey, bob.publicKey, SKR_MINT, ROUND_ID, bob.publicKey)], bob);
    world.setTime(ROUND_START + ROUND);
    world.fails("NotFinal", [claimIx(bob.publicKey, bob.publicKey, SKR_MINT, ROUND_ID, bob.publicKey)], bob);
    world.ok([finalizeIx(OPERATOR, alice.publicKey, SKR_MINT, ROUND_ID)], OPERATOR);
    world.ok([claimIx(bob.publicKey, bob.publicKey, SKR_MINT, ROUND_ID, bob.publicKey)], bob);
  });

  test("account rent from a closed position only goes back to whoever paid it", () => {
    const world = new World(BEFORE);
    const alice = committed(world);
    const mallory = world.user();
    world.setTime(ALARM + WAKE_WINDOW + 1);
    world.ok([finalizeIx(OPERATOR, alice.publicKey, SKR_MINT, ROUND_ID)], OPERATOR);
    world.setTime(ROUND_START + ROUND);
    world.fails("ConstraintAddress", [claimIx(OPERATOR, alice.publicKey, SKR_MINT, ROUND_ID, mallory.publicKey)], OPERATOR);
    world.ok([claimIx(OPERATOR, alice.publicKey, SKR_MINT, ROUND_ID, alice.publicKey)], OPERATOR);
  });

  test("money only moves through each owner's own vault, and each morning pays out once", () => {
    const world = new World(BEFORE);
    const user = committed(world);
    const owner = user.publicKey;
    const other = world.user().publicKey;
    world.setTime(ALARM + WAKE_WINDOW + 1);
    const diverted = finalizeIx(OPERATOR, owner, SKR_MINT, ROUND_ID);
    diverted.keys[6].pubkey = vaultTokenAddress(other, SKR_MINT);
    world.fails("ConstraintTokenOwner|ConstraintAssociated", [diverted], OPERATOR);
    world.ok([finalizeIx(OPERATOR, owner, SKR_MINT, ROUND_ID)], OPERATOR);
    world.setTime(ROUND_START + ROUND);
    const refund = () => claimIx(OPERATOR, owner, SKR_MINT, ROUND_ID, owner);
    const wrongVault = refund();
    wrongVault.keys[4].pubkey = vaultTokenAddress(other, SKR_MINT);
    world.fails("ConstraintTokenOwner|ConstraintAssociated", [wrongVault], OPERATOR);
    world.ok([refund()], OPERATOR);
    world.fails("AccountNotInitialized", [refund()], OPERATOR);
    assert.equal(world.vaultBalance(owner), 50n * ONE);
    assert.equal(world.vaultBalance(other), 50n * ONE);
  });

  test("a missed morning cannot be kept off the public wake record", () => {
    const world = new World(BEFORE);
    const alice = committed(world);
    const bob = world.user();
    world.setTime(ALARM + WAKE_WINDOW + 1);
    const full = finalizeIx(OPERATOR, alice.publicKey, SKR_MINT, ROUND_ID);
    const stripped = new TransactionInstruction({ programId: full.programId, data: full.data, keys: full.keys.slice(0, -2) });
    world.fails("NotEnoughAccountKeys|AccountNotEnoughKeys", [stripped], OPERATOR);
    const swapped = new TransactionInstruction({
      programId: full.programId,
      data: full.data,
      keys: full.keys.map((key, i) => (i === full.keys.length - 2 ? { ...key, pubkey: wakeRecordAddress(bob.publicKey) } : key)),
    });
    world.fails("ConstraintSeeds", [swapped], OPERATOR);
    world.ok([full], OPERATOR);
    const r = decodeWakeRecord(world.svm.getAccount(wakeRecordAddress(alice.publicKey).toBytes())!.data());
    assert.deepEqual([r.missed, r.streak], [1, 0]);
  });
});
