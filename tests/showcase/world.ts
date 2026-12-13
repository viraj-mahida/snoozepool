/**
 * Shared LiteSVM harness for the showcase suite: one in-memory Solana
 * validator per test, loaded with the compiled SnoozePool program.
 * Same harness as tests/program.test.ts.
 */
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
  VAULT_LOCKED_OFFSET,
  decodePosition,
  decodeRound,
  depositIx,
  openVaultIx,
  positionAddress,
  readU64,
  roundAddress,
  userVaultAddress,
  vaultTokenAddress,
} from "../../convex/ix.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
export const SO = path.join(here, "..", "..", "program", "target", "deploy", "wakepool.so");
export const SKR_MINT = new PublicKey("9AyFnv4CWopJf33WCis9D28hJvpeKAFwMCMfFXFgGgBd");
export const OPERATOR = new PublicKey("H9tTam8RTPcJ6hNHZwiahfZN43wuchLFPLmPnDeBGnqk");
const DECIMALS = 6;
export const ONE = 10n ** BigInt(DECIMALS);
export const STAKE = 10n * ONE;
export const ROUND = 12 * 60 * 60;
export const WAKE_WINDOW = 600;
export const FOLLOW_UP_WINDOW = 600;


export class World {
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

// Round 40000 starts at 40000 * 12h. Alarms sit 3h into the round.
export const ROUND_ID = 40_000;
export const ROUND_START = ROUND_ID * ROUND;
export const ALARM = ROUND_START + 3 * 3600;
export const BEFORE = ALARM - 2 * 3600;

export const programBuilt = () => existsSync(SO);
