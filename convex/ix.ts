"use node";

/**
 * Instruction builders and account decoders for the SnoozePool program,
 * shared by the Convex crank (chain.ts) and the LiteSVM program tests.
 * Plain @solana/web3.js, no Convex imports, so it runs anywhere.
 */
import {
  PublicKey,
  SystemProgram,
  TransactionInstruction,
} from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
  createTransferCheckedInstruction,
} from "@solana/spl-token";

export const PROGRAM_ID = new PublicKey(
  "6NAXP2vU9yLjdKUXmJrozir7hWqw2xerBRcUSVFrZWgg",
);

const disc = (hex: string) => Buffer.from(hex, "hex");
export const IX = {
  openVault: disc("b5f8e44306af25a7"),
  setDelegate: disc("f21e2e4c6ceb80b5"),
  deposit: disc("f223c68952e1f2b6"),
  withdraw: disc("b712469c946da122"),
  commit: disc("df8c8ea5e5d09c4a"),
  cancel: disc("e8dbdf29dbecdcbe"),
  checkIn: disc("d1fd04d9faf1cf32"),
  confirmAwake: disc("2f9ae1809d9c3d99"),
  finalize: disc("ab3dda387f730cd9"),
  claim: disc("3ec6d6c1d59f6cd2"),
};

export const STATUS_COMMITTED = 0;
export const STATUS_AWAKE = 1;
export const STATUS_MISSED = 2;
export const STATUS_CHECKED_IN = 3;

/** 8-byte discriminator + Position::INIT_SPACE. */
export const POSITION_SIZE = 170;
export const ALARM_TS_OFFSET = 16;
export const STATUS_OFFSET = 24;
export const OWNER_OFFSET = 26;
export const PAYER_OFFSET = 58;
export const CHECKED_IN_AT_OFFSET = 90;
export const FOLLOW_UP_AT_OFFSET = 98;
export const EVIDENCE_OFFSET = 106;
export const VAULT_LOCKED_OFFSET = 41;
export const TOKEN_AMOUNT_OFFSET = 64;

function u64(value: number | bigint) {
  const out = Buffer.alloc(8);
  out.writeBigUInt64LE(BigInt(value));
  return out;
}

function i64(value: number | bigint) {
  const out = Buffer.alloc(8);
  out.writeBigInt64LE(BigInt(value));
  return out;
}

export function roundAddress(roundId: number) {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("round"), u64(roundId)],
    PROGRAM_ID,
  )[0];
}

export function positionAddress(wallet: PublicKey, roundId: number) {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("pos"), u64(roundId), wallet.toBuffer()],
    PROGRAM_ID,
  )[0];
}

/** v3: the owner's public wake record. */
export function wakeRecordAddress(owner: PublicKey) {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("record"), owner.toBuffer()],
    PROGRAM_ID,
  )[0];
}

export function userVaultAddress(owner: PublicKey) {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("vault"), owner.toBuffer()],
    PROGRAM_ID,
  )[0];
}

export function delegateAddress(owner: PublicKey) {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("delegate"), owner.toBuffer()],
    PROGRAM_ID,
  )[0];
}

export function vaultTokenAddress(owner: PublicKey, mint: PublicKey) {
  return getAssociatedTokenAddressSync(mint, userVaultAddress(owner), true);
}

/** Transfer 100 six-decimal test tokens from the operator inventory. */
export function faucetTransferIx(
  payer: PublicKey,
  owner: PublicKey,
  mint: PublicKey,
) {
  return createTransferCheckedInstruction(
    getAssociatedTokenAddressSync(mint, payer),
    mint,
    vaultTokenAddress(owner, mint),
    payer,
    100_000_000n,
    6,
  );
}

export function potAddress(roundId: number, mint: PublicKey) {
  return getAssociatedTokenAddressSync(mint, roundAddress(roundId), true);
}

const w = (pubkey: PublicKey) => ({
  pubkey,
  isSigner: false,
  isWritable: true,
});
const r = (pubkey: PublicKey) => ({
  pubkey,
  isSigner: false,
  isWritable: false,
});
const s = (pubkey: PublicKey, isWritable = true) => ({
  pubkey,
  isSigner: true,
  isWritable,
});

export function openVaultIx(owner: PublicKey, mint: PublicKey) {
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    data: IX.openVault,
    keys: [
      s(owner),
      r(mint),
      w(userVaultAddress(owner)),
      w(vaultTokenAddress(owner, mint)),
      r(TOKEN_PROGRAM_ID),
      r(ASSOCIATED_TOKEN_PROGRAM_ID),
      r(SystemProgram.programId),
    ],
  });
}

export function setDelegateIx(owner: PublicKey, enabled: boolean) {
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    data: Buffer.concat([IX.setDelegate, Buffer.from([enabled ? 1 : 0])]),
    keys: [s(owner), w(delegateAddress(owner)), r(SystemProgram.programId)],
  });
}

function amountIx(
  data: Buffer,
  owner: PublicKey,
  mint: PublicKey,
  amount: bigint,
) {
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    data: Buffer.concat([data, u64(amount)]),
    keys: [
      s(owner, false),
      r(mint),
      w(getAssociatedTokenAddressSync(mint, owner, true)),
      w(userVaultAddress(owner)),
      w(vaultTokenAddress(owner, mint)),
      r(TOKEN_PROGRAM_ID),
    ],
  });
}

export const depositIx = (owner: PublicKey, mint: PublicKey, amount: bigint) =>
  amountIx(IX.deposit, owner, mint, amount);
export const withdrawIx = (owner: PublicKey, mint: PublicKey, amount: bigint) =>
  amountIx(IX.withdraw, owner, mint, amount);

/** `withDelegate` passes the owner's Delegate PDA; otherwise the program id stands for "none". */
export function commitIx(
  payer: PublicKey,
  owner: PublicKey,
  mint: PublicKey,
  alarmTs: number,
  roundId: number,
  withDelegate = !payer.equals(owner),
) {
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    data: Buffer.concat([IX.commit, i64(alarmTs), u64(roundId)]),
    keys: [
      s(payer),
      r(owner),
      r(mint),
      w(userVaultAddress(owner)),
      w(vaultTokenAddress(owner, mint)),
      w(roundAddress(roundId)),
      w(potAddress(roundId, mint)),
      w(positionAddress(owner, roundId)),
      r(TOKEN_PROGRAM_ID),
      r(ASSOCIATED_TOKEN_PROGRAM_ID),
      r(SystemProgram.programId),
      r(withDelegate ? delegateAddress(owner) : PROGRAM_ID),
    ],
  });
}

export function cancelIx(
  payer: PublicKey,
  owner: PublicKey,
  mint: PublicKey,
  roundId: number,
  rentReceiver: PublicKey,
  withDelegate = !payer.equals(owner),
) {
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    data: Buffer.concat([IX.cancel, u64(roundId)]),
    keys: [
      s(payer, false),
      r(owner),
      r(mint),
      w(userVaultAddress(owner)),
      w(roundAddress(roundId)),
      w(positionAddress(owner, roundId)),
      w(rentReceiver),
      r(withDelegate ? delegateAddress(owner) : PROGRAM_ID),
    ],
  });
}

export function checkInIx(
  owner: PublicKey,
  mint: PublicKey,
  roundId: number,
  evidence: Uint8Array = new Uint8Array(32),
) {
  if (evidence.length !== 32) throw new Error("evidence must be 32 bytes");
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    data: Buffer.concat([IX.checkIn, u64(roundId), Buffer.from(evidence)]),
    keys: [
      s(owner, false),
      r(mint),
      w(userVaultAddress(owner)),
      w(roundAddress(roundId)),
      w(positionAddress(owner, roundId)),
    ],
  });
}

export function confirmAwakeIx(
  owner: PublicKey,
  mint: PublicKey,
  roundId: number,
  evidence: Uint8Array = new Uint8Array(32),
) {
  if (evidence.length !== 32) throw new Error("evidence must be 32 bytes");
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    data: Buffer.concat([IX.confirmAwake, u64(roundId), Buffer.from(evidence)]),
    keys: [
      s(owner),
      r(mint),
      w(userVaultAddress(owner)),
      w(roundAddress(roundId)),
      w(positionAddress(owner, roundId)),
      w(wakeRecordAddress(owner)),
      r(SystemProgram.programId),
    ],
  });
}

export function finalizeIx(
  payer: PublicKey,
  wallet: PublicKey,
  mint: PublicKey,
  roundId: number,
) {
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    data: Buffer.concat([IX.finalize, u64(roundId)]),
    keys: [
      s(payer),
      r(wallet),
      r(mint),
      w(userVaultAddress(wallet)),
      w(vaultTokenAddress(wallet, mint)),
      w(roundAddress(roundId)),
      w(potAddress(roundId, mint)),
      w(positionAddress(wallet, roundId)),
      r(TOKEN_PROGRAM_ID),
      w(wakeRecordAddress(wallet)),
      r(SystemProgram.programId),
    ],
  });
}

export function claimIx(
  payer: PublicKey,
  owner: PublicKey,
  mint: PublicKey,
  roundId: number,
  rentReceiver: PublicKey,
) {
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    data: Buffer.concat([IX.claim, u64(roundId)]),
    keys: [
      s(payer, false),
      r(owner),
      r(mint),
      w(userVaultAddress(owner)),
      w(vaultTokenAddress(owner, mint)),
      w(roundAddress(roundId)),
      w(potAddress(roundId, mint)),
      w(positionAddress(owner, roundId)),
      w(rentReceiver),
      r(TOKEN_PROGRAM_ID),
    ],
  });
}

export type DecodedPosition = {
  roundId: number;
  alarmTs: number;
  status: number;
  owner: PublicKey;
  payer: PublicKey;
  checkedInAt: number;
  followUpAt: number;
  evidence: Uint8Array;
};

export function decodePosition(data: Uint8Array): DecodedPosition | null {
  if (data.length !== POSITION_SIZE) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return {
    roundId: Number(view.getBigUint64(8, true)),
    alarmTs: Number(view.getBigInt64(16, true)),
    status: data[STATUS_OFFSET] ?? 0,
    owner: new PublicKey(data.slice(OWNER_OFFSET, OWNER_OFFSET + 32)),
    payer: new PublicKey(data.slice(PAYER_OFFSET, PAYER_OFFSET + 32)),
    checkedInAt: Number(view.getBigInt64(CHECKED_IN_AT_OFFSET, true)),
    followUpAt: Number(view.getBigInt64(FOLLOW_UP_AT_OFFSET, true)),
    evidence: data.slice(EVIDENCE_OFFSET, EVIDENCE_OFFSET + 32),
  };
}

export type DecodedRound = {
  roundId: number;
  lockedCount: number;
  awakeCount: number;
  missedCount: number;
  finalizedCount: number;
  awakeClaimed: number;
  claimedCount: number;
};

export function decodeRound(data: Uint8Array): DecodedRound {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const u32 = (o: number) => view.getUint32(o, true);
  return {
    roundId: Number(view.getBigUint64(10, true)),
    lockedCount: u32(18),
    awakeCount: u32(22),
    missedCount: u32(26),
    finalizedCount: u32(30),
    awakeClaimed: u32(34),
    claimedCount: u32(38),
  };
}

export function readI64(data: Uint8Array, offset: number) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return Number(view.getBigInt64(offset, true));
}

export function readU64(data: Uint8Array, offset: number) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return view.getBigUint64(offset, true);
}
