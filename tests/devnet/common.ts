/**
 * Shared helpers for the devnet suites.
 *
 * Keypair paths (JSON arrays, never committed):
 *   DEPLOYER          fee payer and upgrade authority
 *   MINT_KEYPAIR      SKR test mint address
 *   MINT_AUTHORITY    mint authority (not the program id, not the operator)
 *   OPERATOR_KEYPAIR  crank key. Must match OPERATOR in constants.rs
 *
 * Timing constants mirror program/programs/wakepool/src/rules.rs.
 * These suites never bypass those checks.
 */
import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";
import {
  Connection,
  Keypair,
  PublicKey,
  SendTransactionError,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  MINT_SIZE,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createInitializeMint2Instruction,
  createMintToInstruction,
  getAccount,
  getAssociatedTokenAddressSync,
  MintLayout,
} from "@solana/spl-token";
import {
  PROGRAM_ID,
  depositIx,
  openVaultIx,
  readU64,
  userVaultAddress,
  vaultTokenAddress,
  VAULT_LOCKED_OFFSET,
} from "../../convex/ix.ts";

export const SKR_MINT = new PublicKey("9AyFnv4CWopJf33WCis9D28hJvpeKAFwMCMfFXFgGgBd");
export const OPERATOR_PUBKEY = new PublicKey("H9tTam8RTPcJ6hNHZwiahfZN43wuchLFPLmPnDeBGnqk");
export const DEPLOYER_PUBKEY = new PublicKey("2ZmJoqvpPt6mVxjLr8UKavkqRC68kSoPphMnSThizHf2");

export const DECIMALS = 6;
export const ONE = 10n ** BigInt(DECIMALS);
export const STAKE = 10n * ONE;

export const ROUND_SECONDS = 12 * 60 * 60;
export const MIN_LEAD = 60 * 60;
export const CANCEL_CUTOFF = 15 * 60;
export const WAKE_WINDOW = 10 * 60;
/** Confirm opens at check-in (FOLLOW_UP_MIN = FOLLOW_UP_MAX = 0) and stays open 10 minutes. */
export const FOLLOW_UP_WINDOW = 10 * 60;
/** Extra seconds so a commit still has a full hour when it lands. */
export const LEAD_BUFFER = 90;

export const connection = new Connection(process.env.DEVNET_RPC ?? "https://api.devnet.solana.com", "confirmed");

export function loadKeypair(envName: string): Keypair {
  const path = process.env[envName];
  if (!path) throw new Error(`Set ${envName} to a Solana keypair JSON file`);
  const secret = Uint8Array.from(JSON.parse(readFileSync(path, "utf8")));
  return Keypair.fromSecretKey(secret);
}

type PayerKeys = {
  deployer: Keypair;
  mint: Keypair;
  mintAuthority: Keypair;
};

type Keys = PayerKeys & { operator: Keypair };

let cachedPayer: PayerKeys | null = null;
let cached: Keys | null = null;

/** Deployer, mint, and mint authority. Mint setup does not need the operator. */
export function payerKeys(): PayerKeys {
  if (cachedPayer) return cachedPayer;
  const deployer = loadKeypair("DEPLOYER");
  const mint = loadKeypair("MINT_KEYPAIR");
  const mintAuthority = loadKeypair("MINT_AUTHORITY");
  assert.equal(deployer.publicKey.toBase58(), DEPLOYER_PUBKEY.toBase58(), "DEPLOYER is not the devnet fee payer");
  assert.equal(mint.publicKey.toBase58(), SKR_MINT.toBase58(), "MINT_KEYPAIR does not match SKR_MINT");
  assert.equal(PROGRAM_ID.toBase58(), "6NAXP2vU9yLjdKUXmJrozir7hWqw2xerBRcUSVFrZWgg");
  assert.notEqual(deployer.publicKey.toBase58(), PROGRAM_ID.toBase58());
  cachedPayer = { deployer, mint, mintAuthority };
  return cachedPayer;
}

export function keys(): Keys {
  if (cached) return cached;
  const operator = loadKeypair("OPERATOR_KEYPAIR");
  assert.equal(operator.publicKey.toBase58(), OPERATOR_PUBKEY.toBase58(), "OPERATOR_KEYPAIR does not match OPERATOR");
  cached = { ...payerKeys(), operator };
  return cached;
}

export function errorText(err: unknown): string {
  if (err instanceof SendTransactionError) {
    const logs = err.logs?.join("\n") ?? "";
    return `${logs}\n${err.message}`;
  }
  return err instanceof Error ? err.message : String(err);
}

function transient(text: string): boolean {
  return /429|503|timed out|blockhash|Blockhash not found|Node is behind|fetch failed|ECONNRESET/i.test(text);
}

export async function sendIx(ixs: TransactionInstruction[], signers: Keypair[], label = "tx"): Promise<string> {
  let last = "";
  for (let attempt = 0; attempt < 6; attempt++) {
    const tx = new Transaction().add(...ixs);
    tx.feePayer = signers[0].publicKey;
    try {
      const sig = await sendAndConfirmTransaction(connection, tx, signers, {
        commitment: "confirmed",
        maxRetries: 3,
      });
      console.log(`  ${label}: ${sig}`);
      return sig;
    } catch (err) {
      last = errorText(err);
      if (/Error Code:|custom program error|already in use|insufficient lamports/i.test(last) || !transient(last) || attempt === 5) {
        throw err;
      }
      console.log(`  ${label} retry ${attempt + 1}: ${last.split("\n")[0]}`);
      await sleep(1500 * (attempt + 1));
    }
  }
  throw new Error(last);
}

export async function expectError(ixs: TransactionInstruction[], signers: Keypair[], code: string): Promise<void> {
  try {
    await sendIx(ixs, signers, `expect ${code}`);
  } catch (err) {
    const text = errorText(err);
    assert.match(text, new RegExp(code), `expected ${code}, got:\n${text}`);
    console.log(`  rejected with ${code}`);
    return;
  }
  assert.fail(`expected ${code} but the transaction succeeded`);
}

export async function chainNow(): Promise<number> {
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      const slot = await connection.getSlot("confirmed");
      const time = await connection.getBlockTime(slot);
      if (time) return time;
    } catch (err) {
      if (!transient(errorText(err)) || attempt === 7) throw err;
    }
    await sleep(1000 * (attempt + 1));
  }
  throw new Error("devnet did not return a block time");
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Wait until the cluster clock reaches `unix`. Polls every 20s. */
export async function sleepUntil(unix: number, label: string): Promise<number> {
  for (;;) {
    const now = await chainNow();
    const left = unix - now;
    if (left <= 0) {
      console.log(`  ${label}: chain time ${now}`);
      return now;
    }
    const step = Math.min(left, 20);
    console.log(`  ${label}: chain ${now}, ${left}s left`);
    await sleep(step * 1000);
  }
}

export function roundOf(alarmTs: number): number {
  return Math.floor(alarmTs / ROUND_SECONDS);
}

export function roundEnd(roundId: number): number {
  return (roundId + 1) * ROUND_SECONDS;
}

/** Alarm that still satisfies the 1h lead after the transaction lands. */
export function upcomingAlarm(now: number): { alarm: number; roundId: number } {
  const alarm = now + MIN_LEAD + LEAD_BUFFER;
  return { alarm, roundId: roundOf(alarm) };
}

export async function ensureMint(): Promise<void> {
  const { deployer, mint, mintAuthority } = payerKeys();
  const info = await connection.getAccountInfo(SKR_MINT);
  if (info) {
    const decoded = MintLayout.decode(info.data);
    assert.equal(decoded.decimals, DECIMALS, `SKR mint decimals are ${decoded.decimals}, expected ${DECIMALS}`);
    console.log(`  mint ${SKR_MINT.toBase58()} already exists`);
    return;
  }
  const lamports = await connection.getMinimumBalanceForRentExemption(MINT_SIZE);
  await sendIx(
    [
      SystemProgram.createAccount({
        fromPubkey: deployer.publicKey,
        newAccountPubkey: mint.publicKey,
        space: MINT_SIZE,
        lamports,
        programId: TOKEN_PROGRAM_ID,
      }),
      createInitializeMint2Instruction(SKR_MINT, DECIMALS, mintAuthority.publicKey, null),
    ],
    [deployer, mint],
    "create mint",
  );
}

/** Fund a fresh wallet, mint test SKR, open a vault, and deposit. */
export async function freshStaker(deposit = 100n * ONE): Promise<Keypair> {
  await ensureMint();
  const { deployer, mintAuthority } = payerKeys();
  const user = Keypair.generate();
  const ata = getAssociatedTokenAddressSync(SKR_MINT, user.publicKey);
  await sendIx(
    [
      SystemProgram.transfer({ fromPubkey: deployer.publicKey, toPubkey: user.publicKey, lamports: 50_000_000 }),
      createAssociatedTokenAccountIdempotentInstruction(deployer.publicKey, ata, user.publicKey, SKR_MINT),
      createMintToInstruction(SKR_MINT, ata, mintAuthority.publicKey, deposit),
      openVaultIx(user.publicKey, SKR_MINT),
      depositIx(user.publicKey, SKR_MINT, deposit),
    ],
    [deployer, user, mintAuthority],
    `fund ${user.publicKey.toBase58().slice(0, 8)}`,
  );
  return user;
}

export async function vaultAmount(owner: PublicKey): Promise<bigint> {
  const account = await getAccount(connection, vaultTokenAddress(owner, SKR_MINT));
  return account.amount;
}

export async function lockedAmount(owner: PublicKey): Promise<bigint> {
  const info = await connection.getAccountInfo(userVaultAddress(owner));
  assert.ok(info, "vault missing");
  return readU64(info.data, VAULT_LOCKED_OFFSET);
}
