/**
 * End-to-end tests of the compiled SnoozePool program in LiteSVM.
 * Build first: `cargo build-sbf --manifest-path program/Cargo.toml`.
 * Run: `node --test tests/program.test.ts` (Node >= 22.18 for type stripping).
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
// litesvm's native bindings, used directly so tests can stay on @solana/web3.js v1.
const { Account, Clock, FailedTransactionMetadata, LiteSvm } = require("litesvm/dist/internal.js");
import { Keypair, PublicKey, Transaction, TransactionInstruction } from "@solana/web3.js";
import {
  AccountLayout,
  MINT_SIZE,
  MintLayout,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountInstruction,
  createMintToInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  PROGRAM_ID,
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
  decodeRound,
  depositIx,
  finalizeIx,
  faucetTransferIx,
  openVaultIx,
  positionAddress,
  roundAddress,
  setDelegateIx,
  userVaultAddress,
  vaultTokenAddress,
  wakeRecordAddress,
  withdrawIx,
  readU64,
  VAULT_LOCKED_OFFSET,
} from "../convex/ix.ts";
import { decodeWakeRecord, wakeRate } from "../app/src/solana/record.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const SO = path.join(here, "..", "program", "target", "deploy", "wakepool.so");
const SKR_MINT = new PublicKey("9AyFnv4CWopJf33WCis9D28hJvpeKAFwMCMfFXFgGgBd");
const OPERATOR = new PublicKey("H9tTam8RTPcJ6hNHZwiahfZN43wuchLFPLmPnDeBGnqk");
const DECIMALS = 6;
const ONE = 10n ** BigInt(DECIMALS);
const STAKE = 10n * ONE;
const ROUND = 12 * 60 * 60;
const WAKE_WINDOW = 600;
const FOLLOW_UP_WINDOW = 600;

const skip = existsSync(SO) ? false : "program/target/deploy/wakepool.so not built";

// Report high-water marks for successful single-instruction transactions.
// Multi-instruction setup transactions have a separate compute budget.
const peakUnits = new Map<string, bigint>();
after(() => {
  if (process.env.WAKEPOOL_CU !== "1") return;
  for (const [name, units] of peakUnits) console.log(`Peak CU ${name} ${units}`);
});

class World {
  svm: any;
  mintAuthority = Keypair.generate();
  slot = 1000n;
  constructor(now: number) {
    // Signature verification is off so the fixed OPERATOR key can "sign"
    // without its private key. Owner-signature checks are still enforced by
    // the program's Signer constraints (is_signer flag), which is what we test.
    this.svm = new LiteSvm();
    this.svm.setSigverify(false);
    this.svm.addProgramFromFile(PROGRAM_ID.toBytes(), SO);
    const mint = Buffer.alloc(MINT_SIZE);
    MintLayout.encode(
      {
        mintAuthorityOption: 1,
        mintAuthority: this.mintAuthority.publicKey,
        supply: 0n,
        decimals: DECIMALS,
        isInitialized: true,
        freezeAuthorityOption: 0,
        freezeAuthority: PublicKey.default,
      },
      mint,
    );
    this.svm.setAccount(SKR_MINT.toBytes(), new Account(1_000_000_000n, mint, TOKEN_PROGRAM_ID.toBytes(), false, 0n));
    this.svm.airdrop(this.mintAuthority.publicKey.toBytes(), 10_000_000_000n);
    this.svm.airdrop(OPERATOR.toBytes(), 10_000_000_000n);
    this.setTime(now);
  }

  setTime(unix: number) {
    this.slot += 10n;
    this.svm.setClock(new Clock(this.slot, 0n, 0n, 0n, BigInt(unix)));
    this.svm.expireBlockhash();
  }

  send(ixs: TransactionInstruction[], payer: PublicKey, signers: Keypair[] = [], fakeSigners: PublicKey[] = []) {
    const tx = new Transaction();
    tx.recentBlockhash = this.svm.latestBlockhash();
    tx.feePayer = payer;
    tx.add(...ixs);
    const real = signers.filter((k) => !fakeSigners.some((f) => f.equals(k.publicKey)));
    tx.setSigners(payer, ...[...real.map((k) => k.publicKey), ...fakeSigners].filter((k) => !k.equals(payer)));
    if (real.length) tx.partialSign(...real);
    for (const key of [payer, ...fakeSigners]) {
      if (!real.some((k) => k.publicKey.equals(key))) tx.addSignature(key, Buffer.alloc(64, 1));
    }
    const result = this.svm.sendLegacyTransaction(tx.serialize({ requireAllSignatures: false, verifySignatures: false }));
    this.svm.expireBlockhash();
    return result;
  }

  ok(ixs: TransactionInstruction[], payer: Keypair | PublicKey, signers: Keypair[] = []) {
    const payerKey = payer instanceof Keypair ? payer.publicKey : payer;
    const all = payer instanceof Keypair ? [payer, ...signers] : signers;
    const result = this.send(ixs, payerKey, all, payer instanceof Keypair ? [] : [payerKey]);
    if (result instanceof FailedTransactionMetadata) {
      assert.fail(`tx failed: ${JSON.stringify(result.err(), (_k, v) => (typeof v === "bigint" ? String(v) : v))}\n${result.meta().logs().join("\n")}`);
    }
    if (ixs.length === 1 && ixs[0].programId.equals(PROGRAM_ID)) {
      const name = result.logs().join("\n").match(/Program log: Instruction: (\w+)/)?.[1];
      const units = result.computeUnitsConsumed();
      if (name && units > (peakUnits.get(name) ?? 0n)) peakUnits.set(name, units);
    }
    return result;
  }

  fails(code: string, ixs: TransactionInstruction[], payer: Keypair | PublicKey, signers: Keypair[] = []) {
    const payerKey = payer instanceof Keypair ? payer.publicKey : payer;
    const all = payer instanceof Keypair ? [payer, ...signers] : signers;
    const result = this.send(ixs, payerKey, all, payer instanceof Keypair ? [] : [payerKey]);
    assert.ok(result instanceof FailedTransactionMetadata, `expected ${code} but tx succeeded`);
    const logs = result.meta().logs().join("\n");
    assert.match(logs, new RegExp(code), `expected ${code}, got:\n${logs}`);
  }

  user(deposit = 50n, kp = Keypair.generate()) {
    this.svm.airdrop(kp.publicKey.toBytes(), 5_000_000_000n);
    const ata = getAssociatedTokenAddressSync(SKR_MINT, kp.publicKey);
    this.ok(
      [
        createAssociatedTokenAccountInstruction(this.mintAuthority.publicKey, ata, kp.publicKey, SKR_MINT),
        createMintToInstruction(SKR_MINT, ata, this.mintAuthority.publicKey, 100n * ONE),
      ],
      this.mintAuthority,
    );
    this.ok([openVaultIx(kp.publicKey, SKR_MINT), depositIx(kp.publicKey, SKR_MINT, deposit * ONE)], kp);
    return kp;
  }

  vaultBalance(owner: PublicKey) {
    const acc = this.svm.getAccount(vaultTokenAddress(owner, SKR_MINT).toBytes());
    return AccountLayout.decode(Buffer.from(acc!.data())).amount;
  }

  locked(owner: PublicKey) {
    return readU64(this.svm.getAccount(userVaultAddress(owner).toBytes())!.data(), VAULT_LOCKED_OFFSET);
  }

  position(owner: PublicKey, roundId: number) {
    const acc = this.svm.getAccount(positionAddress(owner, roundId).toBytes());
    return acc && acc.lamports() > 0n ? decodePosition(acc.data()) : null;
  }

  round(roundId: number) {
    return decodeRound(this.svm.getAccount(roundAddress(roundId).toBytes())!.data());
  }
}

// Round 40000 starts at 40000 * 12h. Alarm 3h into the round.
const ROUND_ID = 40_000;
const ROUND_START = ROUND_ID * ROUND;
const ALARM = ROUND_START + 3 * 3600;
const BEFORE = ALARM - 2 * 3600;

test("operator needs the owner's delegate consent to lock stake", { skip }, () => {
  const world = new World(BEFORE);
  const alice = world.user();
  // A delegate PDA that was never created is refused...
  world.fails("AccountNotInitialized", [commitIx(OPERATOR, alice.publicKey, SKR_MINT, ALARM, ROUND_ID)], OPERATOR);
  // ...and so is passing no delegate at all.
  world.fails(
    "DelegateRequired",
    [commitIx(OPERATOR, alice.publicKey, SKR_MINT, ALARM, ROUND_ID, false)],
    OPERATOR,
  );
  world.ok([setDelegateIx(alice.publicKey, true)], alice);
  world.ok([commitIx(OPERATOR, alice.publicKey, SKR_MINT, ALARM, ROUND_ID)], OPERATOR);
  assert.equal(world.locked(alice.publicKey), STAKE);
  // Revoke: operator can no longer cancel or commit for her.
  world.ok([setDelegateIx(alice.publicKey, false)], alice);
  world.fails(
    "DelegateRequired",
    [cancelIx(OPERATOR, alice.publicKey, SKR_MINT, ROUND_ID, OPERATOR)],
    OPERATOR,
  );
  // The owner herself can always cancel.
  world.ok([cancelIx(alice.publicKey, alice.publicKey, SKR_MINT, ROUND_ID, OPERATOR)], alice);
  assert.equal(world.locked(alice.publicKey), 0n);
  assert.equal(world.position(alice.publicKey, ROUND_ID), null);
});

test("a stranger cannot commit, check in, or confirm for someone else", { skip }, () => {
  const world = new World(BEFORE);
  const alice = world.user();
  const mallory = world.user();
  world.fails("Unauthorized", [commitIx(mallory.publicKey, alice.publicKey, SKR_MINT, ALARM, ROUND_ID, false)], mallory);
  world.ok([commitIx(alice.publicKey, alice.publicKey, SKR_MINT, ALARM, ROUND_ID)], alice);
  world.setTime(ALARM + 60);
  // Mallory signs as herself but points at Alice's accounts.
  const forged = checkInIx(alice.publicKey, SKR_MINT, ROUND_ID);
  forged.keys[0] = { pubkey: mallory.publicKey, isSigner: true, isWritable: false };
  world.fails("ConstraintSeeds|Unauthorized|ConstraintHasOne", [forged], mallory);
  // Unsigned owner account is rejected.
  const unsigned = checkInIx(alice.publicKey, SKR_MINT, ROUND_ID);
  unsigned.keys[0] = { pubkey: alice.publicKey, isSigner: false, isWritable: false };
  world.fails("AccountNotSigner|missing required signature", [unsigned], mallory);
});

test("one check: check in and confirm awake in one transaction, one signature", { skip }, () => {
  const world = new World(BEFORE);
  const alice = world.user();
  world.ok([commitIx(alice.publicKey, alice.publicKey, SKR_MINT, ALARM, ROUND_ID)], alice);
  assert.equal(world.position(alice.publicKey, ROUND_ID)!.status, STATUS_COMMITTED);

  world.setTime(ALARM - 1);
  world.fails("OutsideWindow", [checkInIx(alice.publicKey, SKR_MINT, ROUND_ID)], alice);

  world.setTime(ALARM + 120);
  // Confirm alone, or before check-in in the same transaction, is refused.
  world.fails("NotCheckedIn", [confirmAwakeIx(alice.publicKey, SKR_MINT, ROUND_ID)], alice);
  world.fails(
    "NotCheckedIn",
    [confirmAwakeIx(alice.publicKey, SKR_MINT, ROUND_ID), checkInIx(alice.publicKey, SKR_MINT, ROUND_ID)],
    alice,
  );
  assert.equal(world.position(alice.publicKey, ROUND_ID)!.status, STATUS_COMMITTED);

  const evidence = new Uint8Array(32).fill(0xab);
  const confirmEvidence = new Uint8Array(32).fill(0xcd);
  world.ok(
    [
      checkInIx(alice.publicKey, SKR_MINT, ROUND_ID, evidence),
      confirmAwakeIx(alice.publicKey, SKR_MINT, ROUND_ID, confirmEvidence),
    ],
    alice,
  );
  const pos = world.position(alice.publicKey, ROUND_ID)!;
  assert.equal(pos.status, STATUS_AWAKE);
  assert.equal(pos.checkedInAt, ALARM + 120);
  // The confirm window opens at check-in: no wait, no second ring.
  assert.equal(pos.followUpAt, ALARM + 120);
  assert.deepEqual(Buffer.from(pos.evidence), Buffer.from(evidence));
  assert.equal(world.locked(alice.publicKey), 0n);
  const round = world.round(ROUND_ID);
  assert.equal(round.awakeCount, 1);
  assert.equal(round.finalizedCount, 1);
  world.fails("NotOpen", [checkInIx(alice.publicKey, SKR_MINT, ROUND_ID)], alice);
  world.fails("NotCheckedIn", [confirmAwakeIx(alice.publicKey, SKR_MINT, ROUND_ID)], alice);
  world.fails("NotOpen", [finalizeIx(OPERATOR, alice.publicKey, SKR_MINT, ROUND_ID)], OPERATOR);
});

test("a check-in sent alone (older app) can still be confirmed for 10 minutes, then it is a miss", { skip }, () => {
  const world = new World(BEFORE);
  const alice = world.user();
  const bob = world.user();
  for (const u of [alice, bob]) world.ok([commitIx(u.publicKey, u.publicKey, SKR_MINT, ALARM, ROUND_ID)], u);
  world.setTime(ALARM + 60);
  for (const u of [alice, bob]) world.ok([checkInIx(u.publicKey, SKR_MINT, ROUND_ID)], u);
  const a = world.position(alice.publicKey, ROUND_ID)!;
  assert.equal(a.status, STATUS_CHECKED_IN);
  assert.equal(a.followUpAt, ALARM + 60);
  // Still locked: a check-in alone does not release the stake.
  assert.equal(world.locked(alice.publicKey), STAKE);
  world.fails("Locked|NotOpen", [cancelIx(alice.publicKey, alice.publicKey, SKR_MINT, ROUND_ID, alice.publicKey)], alice);

  world.setTime(a.followUpAt + FOLLOW_UP_WINDOW);
  world.fails("WindowOpen", [finalizeIx(OPERATOR, bob.publicKey, SKR_MINT, ROUND_ID)], OPERATOR);
  world.ok([confirmAwakeIx(alice.publicKey, SKR_MINT, ROUND_ID)], alice);
  assert.equal(world.position(alice.publicKey, ROUND_ID)!.status, STATUS_AWAKE);

  world.setTime(a.followUpAt + FOLLOW_UP_WINDOW + 1);
  world.fails("OutsideFollowUp", [confirmAwakeIx(bob.publicKey, SKR_MINT, ROUND_ID)], bob);
  world.ok([finalizeIx(OPERATOR, bob.publicKey, SKR_MINT, ROUND_ID)], OPERATOR);
  assert.equal(world.position(bob.publicKey, ROUND_ID)!.status, STATUS_MISSED);
});

test("the confirm window opens at check-in whatever the newest SlotHashes entry is", { skip }, () => {
  const alice = Keypair.generate();
  for (let i = 0; i < 3; i++) {
    const world = new World(BEFORE);
    world.user(50n, alice);
    world.ok([commitIx(alice.publicKey, alice.publicKey, SKR_MINT, ALARM, ROUND_ID)], alice);
    world.setTime(ALARM + 60);
    const hash = new PublicKey(new Uint8Array(32).fill(i + 1)).toBase58();
    world.svm.setSlotHashes([{ slot: world.slot - 1n, hash }]);
    world.ok([checkInIx(alice.publicKey, SKR_MINT, ROUND_ID)], alice);
    assert.equal(world.position(alice.publicKey, ROUND_ID)!.followUpAt, ALARM + 60);
  }
});

test("full round: awake winner takes the stakes of a no-show and a dozer", { skip }, () => {
  const world = new World(BEFORE);
  const alice = world.user(); // wakes and confirms
  const bob = world.user(); // checks in alone (older app) and never confirms
  const carol = world.user(); // never wakes
  for (const u of [alice, bob, carol]) world.ok([setDelegateIx(u.publicKey, true)], u);
  for (const u of [alice, bob, carol]) {
    world.ok([commitIx(OPERATOR, u.publicKey, SKR_MINT, ALARM, ROUND_ID)], OPERATOR);
  }
  assert.equal(world.round(ROUND_ID).lockedCount, 3);
  // Locked stake cannot be withdrawn.
  world.fails("InsufficientVault", [withdrawIx(bob.publicKey, SKR_MINT, 50n * ONE)], bob);
  world.ok([withdrawIx(bob.publicKey, SKR_MINT, 40n * ONE)], bob);
  world.ok([depositIx(bob.publicKey, SKR_MINT, 40n * ONE)], bob);
  // Cancel is closed 15 minutes before the alarm.
  world.setTime(ALARM - 15 * 60);
  world.fails("Locked", [cancelIx(OPERATOR, carol.publicKey, SKR_MINT, ROUND_ID, OPERATOR)], OPERATOR);

  world.setTime(ALARM + 30);
  world.ok([checkInIx(alice.publicKey, SKR_MINT, ROUND_ID), confirmAwakeIx(alice.publicKey, SKR_MINT, ROUND_ID)], alice);
  world.ok([checkInIx(bob.publicKey, SKR_MINT, ROUND_ID)], bob);

  world.setTime(ALARM + WAKE_WINDOW);
  world.fails("WindowOpen", [finalizeIx(OPERATOR, carol.publicKey, SKR_MINT, ROUND_ID)], OPERATOR);
  world.setTime(ALARM + WAKE_WINDOW + 1);
  world.fails("OutsideWindow", [checkInIx(carol.publicKey, SKR_MINT, ROUND_ID)], carol);
  // Anyone can finalize a miss; here a random keeper pays.
  const keeper = world.user(0n + 1n);
  world.ok([finalizeIx(keeper.publicKey, carol.publicKey, SKR_MINT, ROUND_ID)], keeper);
  assert.equal(world.position(alice.publicKey, ROUND_ID)!.status, STATUS_AWAKE);

  const b = world.position(bob.publicKey, ROUND_ID)!;
  world.setTime(b.followUpAt + FOLLOW_UP_WINDOW + 1);
  world.fails("OutsideFollowUp", [confirmAwakeIx(bob.publicKey, SKR_MINT, ROUND_ID)], bob);
  world.ok([finalizeIx(OPERATOR, bob.publicKey, SKR_MINT, ROUND_ID)], OPERATOR);
  assert.equal(world.position(bob.publicKey, ROUND_ID)!.status, STATUS_MISSED);

  const round = world.round(ROUND_ID);
  assert.deepEqual(
    [round.lockedCount, round.awakeCount, round.missedCount, round.finalizedCount],
    [3, 1, 2, 3],
  );
  // Claims wait for the round end.
  world.fails("RoundOpen", [claimIx(OPERATOR, alice.publicKey, SKR_MINT, ROUND_ID, OPERATOR)], OPERATOR);
  world.setTime(ROUND_START + ROUND);
  // Wrong rent receiver is rejected.
  world.fails(
    "ConstraintAddress",
    [claimIx(OPERATOR, alice.publicKey, SKR_MINT, ROUND_ID, keeper.publicKey)],
    OPERATOR,
  );
  for (const u of [alice, bob, carol]) {
    const payer = world.position(u.publicKey, ROUND_ID)!.payer;
    world.ok([claimIx(OPERATOR, u.publicKey, SKR_MINT, ROUND_ID, payer)], OPERATOR);
    assert.equal(world.position(u.publicKey, ROUND_ID), null, "position closed after claim");
  }
  assert.equal(world.vaultBalance(alice.publicKey), 70n * ONE);
  assert.equal(world.vaultBalance(bob.publicKey), 40n * ONE);
  assert.equal(world.vaultBalance(carol.publicKey), 40n * ONE);
  for (const u of [alice, bob, carol]) assert.equal(world.locked(u.publicKey), 0n);
  world.ok([withdrawIx(alice.publicKey, SKR_MINT, 70n * ONE)], alice);
  world.fails("ZeroAmount", [withdrawIx(alice.publicKey, SKR_MINT, 0n)], alice);
});

test("nobody wakes: every stake comes back", { skip }, () => {
  const world = new World(BEFORE);
  const users = [world.user(), world.user()];
  for (const u of users) world.ok([commitIx(u.publicKey, u.publicKey, SKR_MINT, ALARM, ROUND_ID)], u);
  world.setTime(ALARM + WAKE_WINDOW + 1);
  for (const u of users) world.ok([finalizeIx(OPERATOR, u.publicKey, SKR_MINT, ROUND_ID)], OPERATOR);
  world.setTime(ROUND_START + ROUND);
  for (const u of users) world.ok([claimIx(u.publicKey, u.publicKey, SKR_MINT, ROUND_ID, u.publicKey)], u);
  for (const u of users) assert.equal(world.vaultBalance(u.publicKey), 50n * ONE);
});

test("claims wait until every position in the round is final", { skip }, () => {
  const world = new World(BEFORE);
  const alice = world.user();
  const bob = world.user();
  world.ok([commitIx(alice.publicKey, alice.publicKey, SKR_MINT, ALARM, ROUND_ID)], alice);
  world.ok([commitIx(bob.publicKey, bob.publicKey, SKR_MINT, ALARM, ROUND_ID)], bob);
  world.setTime(ALARM + WAKE_WINDOW + 1);
  world.ok([finalizeIx(OPERATOR, bob.publicKey, SKR_MINT, ROUND_ID)], OPERATOR);
  world.setTime(ROUND_START + ROUND);
  world.fails("NotFinal", [claimIx(bob.publicKey, bob.publicKey, SKR_MINT, ROUND_ID, bob.publicKey)], bob);
  world.ok([finalizeIx(OPERATOR, alice.publicKey, SKR_MINT, ROUND_ID)], OPERATOR);
  world.ok([claimIx(bob.publicKey, bob.publicKey, SKR_MINT, ROUND_ID, bob.publicKey)], bob);
});

test("commit rules: one hour lead, the alarm picks the round", { skip }, () => {
  const world = new World(BEFORE);
  const alice = world.user();
  world.fails("TooSoon", [commitIx(alice.publicKey, alice.publicKey, SKR_MINT, BEFORE + 3599, ROUND_ID)], alice);
  world.fails("WrongRound", [commitIx(alice.publicKey, alice.publicKey, SKR_MINT, ALARM, ROUND_ID + 1)], alice);
  // An alarm in the round's last minute is bookable (its window runs past round end).
  const lastSecond = ROUND_START + ROUND - 1;
  world.ok([commitIx(alice.publicKey, alice.publicKey, SKR_MINT, lastSecond, ROUND_ID)], alice);
  // One position per wallet per round.
  world.fails("already in use", [commitIx(alice.publicKey, alice.publicKey, SKR_MINT, ALARM, ROUND_ID)], alice);
});

test("an alarm in a round's last minutes checks in after round end and settles normally", { skip }, () => {
  const world = new World(BEFORE);
  const alice = world.user();
  const bob = world.user();
  const late = ROUND_START + ROUND - 5 * 60;
  world.ok([commitIx(alice.publicKey, alice.publicKey, SKR_MINT, late, ROUND_ID)], alice);
  world.ok([commitIx(bob.publicKey, bob.publicKey, SKR_MINT, late, ROUND_ID)], bob);
  // Check in 8 minutes after the alarm: already past round end.
  world.setTime(late + 8 * 60);
  world.ok([checkInIx(alice.publicKey, SKR_MINT, ROUND_ID), confirmAwakeIx(alice.publicKey, SKR_MINT, ROUND_ID)], alice);
  // Bob is still live, so nobody can claim yet.
  world.fails("NotFinal", [claimIx(alice.publicKey, alice.publicKey, SKR_MINT, ROUND_ID, alice.publicKey)], alice);
  world.setTime(late + WAKE_WINDOW + 1);
  world.ok([finalizeIx(OPERATOR, bob.publicKey, SKR_MINT, ROUND_ID)], OPERATOR);
  world.ok([claimIx(alice.publicKey, alice.publicKey, SKR_MINT, ROUND_ID, alice.publicKey)], alice);
  assert.equal(world.vaultBalance(alice.publicKey), 60n * ONE);
});

test("an unconfirmed check-in past round end blocks claims until it resolves", { skip }, () => {
  const world = new World(BEFORE);
  const alice = world.user();
  const bob = world.user();
  const late = ROUND_START + ROUND - WAKE_WINDOW;
  world.ok([commitIx(alice.publicKey, alice.publicKey, SKR_MINT, late, ROUND_ID)], alice);
  world.ok([commitIx(bob.publicKey, bob.publicKey, SKR_MINT, late, ROUND_ID)], bob);
  world.setTime(late + WAKE_WINDOW);
  world.ok([checkInIx(alice.publicKey, SKR_MINT, ROUND_ID)], alice);
  world.setTime(late + WAKE_WINDOW + 1);
  world.ok([finalizeIx(OPERATOR, bob.publicKey, SKR_MINT, ROUND_ID)], OPERATOR);
  // Round is over, but Alice (checked in alone) has not confirmed yet.
  world.setTime(ROUND_START + ROUND + 1);
  world.fails("NotFinal", [claimIx(bob.publicKey, bob.publicKey, SKR_MINT, ROUND_ID, bob.publicKey)], bob);
  const pos = world.position(alice.publicKey, ROUND_ID)!;
  assert.equal(pos.followUpAt, ROUND_START + ROUND);
  world.setTime(pos.followUpAt + 60);
  world.ok([confirmAwakeIx(alice.publicKey, SKR_MINT, ROUND_ID)], alice);
  world.ok([claimIx(bob.publicKey, bob.publicKey, SKR_MINT, ROUND_ID, bob.publicKey)], bob);
  world.ok([claimIx(alice.publicKey, alice.publicKey, SKR_MINT, ROUND_ID, alice.publicKey)], alice);
  assert.equal(world.vaultBalance(alice.publicKey), 60n * ONE);
  assert.equal(world.vaultBalance(bob.publicKey), 40n * ONE);
});

test("wake record: public streak from awake and dozed mornings, confirm evidence stored, cannot be skipped", { skip }, () => {
  const alice = Keypair.generate();
  const bob = Keypair.generate();
  const world = new World(BEFORE);
  world.user(50n, alice);
  world.user(50n, bob);
  const record = (owner: PublicKey) => {
    const acc = world.svm.getAccount(wakeRecordAddress(owner).toBytes());
    return acc ? decodeWakeRecord(acc.data()) : null;
  };
  const stageTwo = new Uint8Array(32).fill(7);
  const morning = (k: number, wake: boolean) => {
    const roundId = ROUND_ID + k;
    const alarm = roundId * ROUND + 3 * 3600;
    world.setTime(alarm - 2 * 3600);
    world.ok([commitIx(alice.publicKey, alice.publicKey, SKR_MINT, alarm, roundId)], alice);
    world.setTime(alarm + 30);
    if (wake) {
      world.ok(
        [
          checkInIx(alice.publicKey, SKR_MINT, roundId, new Uint8Array(32).fill(1)),
          confirmAwakeIx(alice.publicKey, SKR_MINT, roundId, stageTwo),
        ],
        alice,
      );
      const raw = world.svm.getAccount(positionAddress(alice.publicKey, roundId).toBytes())!.data();
      assert.deepEqual(Uint8Array.from(raw.slice(138, 170)), stageTwo);
    } else {
      world.ok([checkInIx(alice.publicKey, SKR_MINT, roundId, new Uint8Array(32).fill(1))], alice);
      const pos = world.position(alice.publicKey, roundId)!;
      world.setTime(pos.followUpAt + FOLLOW_UP_WINDOW + 1);
      const full = finalizeIx(OPERATOR, alice.publicKey, SKR_MINT, roundId);
      // Leaving the record out (to keep a streak alive) is rejected...
      const stripped = new TransactionInstruction({ programId: full.programId, data: full.data, keys: full.keys.slice(0, -2) });
      world.fails("NotEnoughAccountKeys|AccountNotEnoughKeys", [stripped], OPERATOR);
      // ...and so is passing someone else's record.
      const swapped = new TransactionInstruction({
        programId: full.programId,
        data: full.data,
        keys: full.keys.map((key, i) => (i === full.keys.length - 2 ? { ...key, pubkey: wakeRecordAddress(bob.publicKey) } : key)),
      });
      world.fails("ConstraintSeeds", [swapped], OPERATOR);
      world.ok([full], OPERATOR);
    }
    return alarm;
  };
  assert.equal(record(alice.publicKey), null);
  const first = morning(0, true);
  morning(1, true);
  let r = record(alice.publicKey)!;
  assert.deepEqual([r.awake, r.missed, r.streak, r.bestStreak, r.streakStartTs], [2, 0, 2, 2, first]);
  assert.deepEqual(Uint8Array.from(r.owner), alice.publicKey.toBytes());
  morning(2, false); // checked in alone and never confirmed
  r = record(alice.publicKey)!;
  assert.deepEqual([r.awake, r.missed, r.dozed, r.streak, r.bestStreak], [2, 1, 1, 0, 2]);
  const last = morning(3, true);
  r = record(alice.publicKey)!;
  assert.deepEqual([r.streak, r.bestStreak, r.lastAlarmTs], [1, 2, last]);
  assert.equal(wakeRate(r), 75);
  // Bob never finished a morning: no record.
  assert.equal(record(bob.publicKey), null);
});

test("a pre-created vault ATA is usable, but the vault itself cannot be reset", { skip }, () => {
  const world = new World(BEFORE);
  const owner = world.mintAuthority.publicKey;
  const ata = vaultTokenAddress(owner, SKR_MINT);
  world.ok([
    createAssociatedTokenAccountInstruction(OPERATOR, ata, userVaultAddress(owner), SKR_MINT),
  ], OPERATOR);
  world.ok([createMintToInstruction(SKR_MINT, ata, owner, STAKE)], world.mintAuthority);
  world.ok([openVaultIx(owner, SKR_MINT)], world.mintAuthority);
  world.ok([commitIx(owner, owner, SKR_MINT, ALARM, ROUND_ID)], world.mintAuthority);
  world.fails("already in use", [openVaultIx(owner, SKR_MINT)], world.mintAuthority);
  assert.equal(world.locked(owner), STAKE);
  assert.equal(world.vaultBalance(owner), STAKE);
});

test("a delegate cannot lock beyond the scheduler horizon or redirect a refund", { skip }, () => {
  const world = new World(BEFORE);
  const user = world.user();
  const owner = user.publicKey;
  world.ok([setDelegateIx(owner, true)], user);
  const last = BEFORE + 14 * 86400;
  const id = Math.floor(last / ROUND);
  world.fails("TooFar", [commitIx(OPERATOR, owner, SKR_MINT, last + 1, id)], OPERATOR);
  assert.equal(world.locked(owner), 0n);
  assert.equal(world.position(owner, id), null);
  world.ok([commitIx(OPERATOR, owner, SKR_MINT, last, id)], OPERATOR);
  world.fails("ConstraintAddress", [cancelIx(owner, owner, SKR_MINT, id, owner)], user);
  assert.equal(world.locked(owner), STAKE);
  world.ok([cancelIx(owner, owner, SKR_MINT, id, OPERATOR)], user);
  assert.equal(world.round(id).lockedCount, 0);
});

test("finalization and refunds only use the canonical token accounts and settle once", { skip }, () => {
  const world = new World(BEFORE);
  const user = world.user();
  const owner = user.publicKey;
  const other = world.user().publicKey;
  world.ok([commitIx(owner, owner, SKR_MINT, ALARM, ROUND_ID)], user);
  world.setTime(ALARM + WAKE_WINDOW + 1);
  const diverted = finalizeIx(OPERATOR, owner, SKR_MINT, ROUND_ID);
  diverted.keys[6].pubkey = vaultTokenAddress(other, SKR_MINT);
  world.fails("ConstraintTokenOwner|ConstraintAssociated", [diverted], OPERATOR);
  assert.equal(world.locked(owner), STAKE);
  assert.equal(world.round(ROUND_ID).finalizedCount, 0);
  world.ok([finalizeIx(OPERATOR, owner, SKR_MINT, ROUND_ID)], OPERATOR);
  world.setTime(ROUND_START + ROUND);
  const refund = () => claimIx(OPERATOR, owner, SKR_MINT, ROUND_ID, owner);
  const wrongVault = refund();
  wrongVault.keys[4].pubkey = vaultTokenAddress(other, SKR_MINT);
  world.fails("ConstraintTokenOwner|ConstraintAssociated", [wrongVault], OPERATOR);
  world.ok([refund()], OPERATOR);
  world.fails("AccountNotInitialized", [refund()], OPERATOR);
  assert.equal(world.vaultBalance(owner), 50n * ONE);
  assert.equal(world.round(ROUND_ID).claimedCount, 1);
});

test("mobile instructions: open with consent, receive test SKR and withdraw to a fresh wallet", {
  skip: skip || (!existsSync(path.join(here, "../app/node_modules/@solana/kit")) && "install app dependencies"),
}, async () => {
  const mobile = await import("../app/src/solana/program.ts");
  const world = new World(BEFORE);
  const owner = world.mintAuthority.publicKey;
  const address = owner.toBase58();
  const asLegacy = (ix: Awaited<ReturnType<typeof mobile.openVaultInstruction>>) =>
    new TransactionInstruction({
      programId: new PublicKey(ix.programAddress),
      keys: ix.accounts!.map(({ address, role }) => ({
        pubkey: new PublicKey(address), isSigner: role >= 2, isWritable: (role & 1) !== 0,
      })),
      data: Buffer.from(ix.data!),
    });
  world.ok([
    asLegacy(await mobile.openVaultInstruction(address)),
    asLegacy(await mobile.setDelegateInstruction(address, true)),
    createMintToInstruction(SKR_MINT, vaultTokenAddress(owner, SKR_MINT), owner, STAKE + 1n),
  ], world.mintAuthority);
  world.ok([commitIx(OPERATOR, owner, SKR_MINT, ALARM, ROUND_ID)], OPERATOR);
  assert.equal(mobile.tokenUnits(1n), 0.000001);
  const ensure = asLegacy(await mobile.ensureWalletTokenInstruction(address));
  world.ok([ensure, asLegacy(await mobile.withdrawInstruction(address, 1n))], world.mintAuthority);
  assert.equal(world.vaultBalance(owner), STAKE);
  world.ok([ensure], world.mintAuthority);
  world.setTime(ALARM);
  const rpc = {
    getMultipleAccounts(keys: string[]) {
      assert.equal(keys.length, 2);
      return { send: async () => ({ value: keys.map((key) => {
        const data = world.svm.getAccount(new PublicKey(key).toBytes())?.data();
        return data ? { data: [Buffer.from(data).toString("base64"), "base64"] } : null;
      }) }) };
    },
  };
  const open = await mobile.fetchPositions(rpc, address, [ROUND_ID, ROUND_ID + 1]);
  assert.equal(open.length, 1);
  assert.equal(open[0].status, STATUS_COMMITTED);
  // The app's one wake-up transaction: check in and confirm, one signature.
  const wake = await mobile.wakeUpInstructions(address, ROUND_ID, new Uint8Array(32).fill(9));
  world.ok(wake.map(asLegacy), world.mintAuthority);
  const found = await mobile.fetchPositions(rpc, address, [ROUND_ID, ROUND_ID + 1]);
  assert.equal(found[0].status, STATUS_AWAKE);
  assert.equal(world.locked(owner), 0n);
});

test("faucet spends only the operator's finite inventory and cannot mint", { skip }, () => {
  const world = new World(BEFORE);
  const user = world.user(1n).publicKey;
  const source = getAssociatedTokenAddressSync(SKR_MINT, OPERATOR);
  world.ok([
    createAssociatedTokenAccountInstruction(world.mintAuthority.publicKey, source, OPERATOR, SKR_MINT),
    createMintToInstruction(SKR_MINT, source, world.mintAuthority.publicKey, 100n * ONE),
  ], world.mintAuthority);
  world.ok([faucetTransferIx(OPERATOR, user, SKR_MINT)], OPERATOR);
  world.fails("insufficient funds|custom program error: 0x1", [faucetTransferIx(OPERATOR, user, SKR_MINT)], OPERATOR);
  assert.equal(world.vaultBalance(user), 101n * ONE);
});
