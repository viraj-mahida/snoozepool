import { readRpc } from './tx.ts'
import { clockSkewSeconds } from '../wake/followup.ts'
import { decodeWakeRecord, type WakeRecord } from './record.ts'
import { AccountRole, getAddressEncoder, getProgramDerivedAddress, type Address, type Instruction } from '@solana/kit'
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  PROGRAM_ID,
  SKR_MINT,
  STATUS_AWAKE,
  STATUS_CHECKED_IN,
  STATUS_COMMITTED,
  STATUS_MISSED,
  SYSTEM_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from './config.ts'

export { STATUS_AWAKE, STATUS_CHECKED_IN, STATUS_COMMITTED, STATUS_MISSED }

const encoder = getAddressEncoder()

function hex(value: string) {
  const out = new Uint8Array(value.length / 2)
  for (let i = 0; i < out.length; i += 1) out[i] = Number.parseInt(value.slice(i * 2, i * 2 + 2), 16)
  return out
}

function u64(value: number | bigint) {
  const out = new Uint8Array(8)
  new DataView(out.buffer).setBigUint64(0, BigInt(value), true)
  return out
}

function concat(...parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

const IX = {
  open_vault: hex('b5f8e44306af25a7'),
  deposit: hex('f223c68952e1f2b6'),
  withdraw: hex('b712469c946da122'),
  commit: hex('df8c8ea5e5d09c4a'),
  cancel: hex('e8dbdf29dbecdcbe'),
  check_in: hex('d1fd04d9faf1cf32'),
  finalize: hex('ab3dda387f730cd9'),
  claim: hex('3ec6d6c1d59f6cd2'),
  set_delegate: hex('f21e2e4c6ceb80b5'),
  confirm_awake: hex('2f9ae1809d9c3d99'),
}

const ROUND_DISC = hex('577fa533494e74ae')
const POSITION_DISC = hex('aabc8fe47a40f7d0')
const VAULT_DISC = hex('174c609fd20a0516')
const DELEGATE_DISC = hex('5c91a66f0b2626f7')

function account(accountAddress: Address, role: AccountRole) {
  return { address: accountAddress, role }
}

export async function roundAddress(roundId: number) {
  const [pda] = await getProgramDerivedAddress({
    programAddress: PROGRAM_ID,
    seeds: [new TextEncoder().encode('round'), u64(roundId)],
  })
  return pda
}

export async function positionAddress(wallet: Address, roundId: number) {
  const [pda] = await getProgramDerivedAddress({
    programAddress: PROGRAM_ID,
    seeds: [new TextEncoder().encode('pos'), u64(roundId), encoder.encode(wallet)],
  })
  return pda
}

export async function userVaultAddress(owner: Address) {
  const [pda] = await getProgramDerivedAddress({
    programAddress: PROGRAM_ID,
    seeds: [new TextEncoder().encode('vault'), encoder.encode(owner)],
  })
  return pda
}

/** v3: the owner's public wake record (streak, awake/missed counts). */
export async function wakeRecordAddress(owner: Address) {
  const [pda] = await getProgramDerivedAddress({
    programAddress: PROGRAM_ID,
    seeds: [new TextEncoder().encode('record'), encoder.encode(owner)],
  })
  return pda
}

export async function delegateAddress(owner: Address) {
  const [pda] = await getProgramDerivedAddress({
    programAddress: PROGRAM_ID,
    seeds: [new TextEncoder().encode('delegate'), encoder.encode(owner)],
  })
  return pda
}

export async function tokenAddress(owner: Address, mint: Address = SKR_MINT) {
  const [pda] = await getProgramDerivedAddress({
    programAddress: ASSOCIATED_TOKEN_PROGRAM_ID,
    seeds: [encoder.encode(owner), encoder.encode(TOKEN_PROGRAM_ID), encoder.encode(mint)],
  })
  return pda
}

export async function vaultTokenAddress(owner: Address) {
  return tokenAddress(await userVaultAddress(owner))
}

export async function openVaultInstruction(owner: Address): Promise<Instruction> {
  const vault = await userVaultAddress(owner)
  return {
    programAddress: PROGRAM_ID,
    data: IX.open_vault,
    accounts: [
      account(owner, AccountRole.WRITABLE_SIGNER),
      account(SKR_MINT, AccountRole.READONLY),
      account(vault, AccountRole.WRITABLE),
      account(await tokenAddress(vault), AccountRole.WRITABLE),
      account(TOKEN_PROGRAM_ID, AccountRole.READONLY),
      account(ASSOCIATED_TOKEN_PROGRAM_ID, AccountRole.READONLY),
      account(SYSTEM_PROGRAM_ID, AccountRole.READONLY),
    ],
  }
}

export async function depositInstruction(owner: Address, amount: bigint): Promise<Instruction> {
  const vault = await userVaultAddress(owner)
  return {
    programAddress: PROGRAM_ID,
    data: concat(IX.deposit, u64(amount)),
    accounts: [
      account(owner, AccountRole.WRITABLE_SIGNER),
      account(SKR_MINT, AccountRole.READONLY),
      account(await tokenAddress(owner), AccountRole.WRITABLE),
      account(vault, AccountRole.WRITABLE),
      account(await tokenAddress(vault), AccountRole.WRITABLE),
      account(TOKEN_PROGRAM_ID, AccountRole.READONLY),
    ],
  }
}

// The devnet faucet pays the vault directly. A first withdrawal may be
// the first time this wallet has ever held the test mint.
export async function ensureWalletTokenInstruction(owner: Address): Promise<Instruction> {
  return {
    programAddress: ASSOCIATED_TOKEN_PROGRAM_ID,
    data: new Uint8Array([1]), // CreateIdempotent
    accounts: [
      account(owner, AccountRole.WRITABLE_SIGNER),
      account(await tokenAddress(owner), AccountRole.WRITABLE),
      account(owner, AccountRole.READONLY),
      account(SKR_MINT, AccountRole.READONLY),
      account(SYSTEM_PROGRAM_ID, AccountRole.READONLY),
      account(TOKEN_PROGRAM_ID, AccountRole.READONLY),
    ],
  }
}

export async function withdrawInstruction(owner: Address, amount: bigint): Promise<Instruction> {
  const vault = await userVaultAddress(owner)
  return {
    programAddress: PROGRAM_ID,
    data: concat(IX.withdraw, u64(amount)),
    accounts: [
      account(owner, AccountRole.WRITABLE_SIGNER),
      account(SKR_MINT, AccountRole.READONLY),
      account(await tokenAddress(owner), AccountRole.WRITABLE),
      account(vault, AccountRole.WRITABLE),
      account(await tokenAddress(vault), AccountRole.WRITABLE),
      account(TOKEN_PROGRAM_ID, AccountRole.READONLY),
    ],
  }
}

/**
 * Stage one of the wake proof. `evidence` is a 32-byte SHA-256 commitment to
 * the wake evidence (missions, motion, integrity); it is stored on-chain as
 * an audit trail, not verified by the program.
 */
export async function checkInInstruction(
  owner: Address,
  roundId: number,
  evidence: Uint8Array = new Uint8Array(32),
): Promise<Instruction> {
  if (evidence.length !== 32) throw new Error('evidence must be 32 bytes')
  return {
    programAddress: PROGRAM_ID,
    data: concat(IX.check_in, u64(roundId), evidence),
    accounts: await wakeAccounts(owner, roundId),
  }
}

/**
 * Stage two: counts the position awake and unlocks the stake. Its window
 * opens at check-in, so the app sends it in the same transaction (see
 * wakeUpInstructions). It also writes the owner's public wake record
 * (created on the first awake morning, the owner pays its rent once).
 */
export async function confirmAwakeInstruction(
  owner: Address,
  roundId: number,
  evidence: Uint8Array = new Uint8Array(32),
): Promise<Instruction> {
  if (evidence.length !== 32) throw new Error('evidence must be 32 bytes')
  return {
    programAddress: PROGRAM_ID,
    data: concat(IX.confirm_awake, u64(roundId), evidence),
    accounts: [
      ...(await wakeAccounts(owner, roundId)),
      account(await wakeRecordAddress(owner), AccountRole.WRITABLE),
      account(SYSTEM_PROGRAM_ID, AccountRole.READONLY),
    ],
  }
}

/**
 * The one wake-up transaction: check_in then confirm_awake, signed once.
 * Both commit to the same evidence digest of the one activity.
 */
export async function wakeUpInstructions(owner: Address, roundId: number, evidence: Uint8Array) {
  return [await checkInInstruction(owner, roundId, evidence), await confirmAwakeInstruction(owner, roundId, evidence)]
}

async function wakeAccounts(owner: Address, roundId: number) {
  return [
    account(owner, AccountRole.WRITABLE_SIGNER),
    account(SKR_MINT, AccountRole.READONLY),
    account(await userVaultAddress(owner), AccountRole.WRITABLE),
    account(await roundAddress(roundId), AccountRole.WRITABLE),
    account(await positionAddress(owner, roundId), AccountRole.WRITABLE),
  ]
}

/**
 * Owner-signed consent for the SnoozePool scheduler to lock stake for
 * repeating alarms. Without it the operator cannot commit or cancel.
 */
export async function setDelegateInstruction(owner: Address, enabled: boolean): Promise<Instruction> {
  return {
    programAddress: PROGRAM_ID,
    data: concat(IX.set_delegate, new Uint8Array([enabled ? 1 : 0])),
    accounts: [
      account(owner, AccountRole.WRITABLE_SIGNER),
      account(await delegateAddress(owner), AccountRole.WRITABLE),
      account(SYSTEM_PROGRAM_ID, AccountRole.READONLY),
    ],
  }
}

export type OnChainPosition = {
  roundId: number
  alarmTs: number
  status: number
  /** Unix seconds; 0 until check-in. */
  checkedInAt: number
  /** Unix seconds; start of the 10-minute confirm window (0 until check-in). */
  followUpAt: number
}

export type OnChainRound = {
  roundId: number
  lockedCount: number
  awakeCount: number
  missedCount: number
  finalizedCount: number
  claimedCount: number
}

export type OnChainVault = {
  locked: bigint
  balance: bigint
  free: bigint
}

type AccountRpc = {
  getAccountInfo: (
    account: Address,
    config: { encoding: 'base64'; commitment: 'confirmed' },
  ) => {
    send: (options: { abortSignal: AbortSignal }) => Promise<{ value: { data: readonly [string, string] } | null }>
  }
}

function decodeBase64(value: string) {
  const binary = globalThis.atob(value)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i)
  return out
}

async function accountBytes(rpc: AccountRpc, account: Address) {
  const response = await readRpc(rpc.getAccountInfo(account, { encoding: 'base64', commitment: 'confirmed' }))
  const data = response.value?.data?.[0]
  if (!data) return null
  return decodeBase64(data)
}

export async function fetchPositions(
  rpc: {
    getMultipleAccounts: (
      accounts: Address[],
      config: { encoding: 'base64'; commitment: 'confirmed' },
    ) => {
      send: (options: {
        abortSignal: AbortSignal
      }) => Promise<{ value: readonly ({ data: readonly [string, string] } | null)[] }>
    }
  },
  wallet: Address,
  roundIds: number[],
): Promise<OnChainPosition[]> {
  if (!roundIds.length) return []
  const addresses = await Promise.all(roundIds.map((id) => positionAddress(wallet, id)))
  const { value } = await readRpc(rpc.getMultipleAccounts(addresses, { encoding: 'base64', commitment: 'confirmed' }))
  const found = value.map((item) => (item ? decodePosition(decodeBase64(item.data[0])) : null))
  return found.filter((item): item is OnChainPosition => item !== null)
}

export async function fetchPosition(
  rpc: AccountRpc,
  wallet: Address,
  roundId: number,
): Promise<OnChainPosition | null> {
  return decodePosition(await accountBytes(rpc, await positionAddress(wallet, roundId)))
}

function decodePosition(bytes: Uint8Array | null): OnChainPosition | null {
  if (!bytes || bytes.length < 26) return null
  if (!bytes.slice(0, 8).every((byte, index) => byte === POSITION_DISC[index])) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const extended = bytes.length >= 106
  return {
    roundId: Number(view.getBigUint64(8, true)),
    alarmTs: Number(view.getBigInt64(16, true)),
    status: bytes[24] ?? STATUS_COMMITTED,
    checkedInAt: extended ? Number(view.getBigInt64(90, true)) : 0,
    followUpAt: extended ? Number(view.getBigInt64(98, true)) : 0,
  }
}

export async function fetchRound(rpc: AccountRpc, roundId: number): Promise<OnChainRound | null> {
  const bytes = await accountBytes(rpc, await roundAddress(roundId))
  if (!bytes || bytes.length < 8 + 1 + 1 + 8 + 4 * 6) return null
  if (!bytes.slice(0, 8).every((byte, index) => byte === ROUND_DISC[index])) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = 8 + 1 + 1
  const id = Number(view.getBigUint64(offset, true))
  offset += 8
  const readU32 = () => {
    const value = view.getUint32(offset, true)
    offset += 4
    return value
  }
  return {
    roundId: id,
    lockedCount: readU32(),
    awakeCount: readU32(),
    missedCount: readU32(),
    finalizedCount: readU32(),
    claimedCount: (() => {
      readU32()
      return readU32()
    })(),
  }
}

export async function fetchVault(rpc: AccountRpc, owner: Address): Promise<OnChainVault | null> {
  const vault = await userVaultAddress(owner)
  const bytes = await accountBytes(rpc, vault)
  if (!bytes || bytes.length < 49) return null
  if (!bytes.slice(0, 8).every((byte, index) => byte === VAULT_DISC[index])) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const locked = view.getBigUint64(41, true)
  const token = await accountBytes(rpc, await tokenAddress(vault))
  const balance =
    token && token.length >= 72
      ? new DataView(token.buffer, token.byteOffset, token.byteLength).getBigUint64(64, true)
      : 0n
  const free = balance > locked ? balance - locked : 0n
  return { locked, balance, free }
}

export async function fetchDelegateEnabled(rpc: AccountRpc, owner: Address): Promise<boolean> {
  const bytes = await accountBytes(rpc, await delegateAddress(owner))
  if (!bytes || bytes.length < 41) return false
  if (!bytes.slice(0, 8).every((byte, index) => byte === DELEGATE_DISC[index])) return false
  return bytes[40] === 1
}

/** The owner's on-chain wake record, or null before their first finished morning. */
export async function fetchWakeRecord(rpc: AccountRpc, owner: Address): Promise<WakeRecord | null> {
  return decodeWakeRecord(await accountBytes(rpc, await wakeRecordAddress(owner)))
}

export async function fetchTokenAmount(rpc: AccountRpc, owner: Address): Promise<bigint> {
  const bytes = await accountBytes(rpc, await tokenAddress(owner))
  if (!bytes || bytes.length < 72) return 0n
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getBigUint64(64, true)
}

export function statusLabel(status: number) {
  if (status === STATUS_AWAKE) return 'Awake'
  if (status === STATUS_MISSED) return 'Missed'
  if (status === STATUS_CHECKED_IN) return 'Checked in'
  return 'Committed'
}

export function tokenUnits(amount: bigint) {
  return Number(amount) / 1_000_000
}

type ClockRpc = {
  getSlot: (config?: { commitment: 'confirmed' }) => {
    send: (options: { abortSignal: AbortSignal }) => Promise<bigint | number>
  }
  getBlockTime: (slot: bigint) => { send: (options: { abortSignal: AbortSignal }) => Promise<bigint | number | null> }
}

/**
 * Phone clock minus cluster clock, in seconds. The program only trusts the
 * cluster clock, so a phone set to the wrong time can't cheat a window; this
 * is used to ring a staked alarm at the right real moment and is recorded in
 * the wake evidence.
 *
 * Reads the *confirmed* tip: the RPC default (finalized) trails it by ~32
 * slots (~13 s), which made the app think the phone was 13 s ahead and show
 * windows ending ~13 s after the program closes them.
 */
export async function chainClockSkew(rpc: ClockRpc): Promise<number | null> {
  try {
    const slot = await readRpc(rpc.getSlot({ commitment: 'confirmed' }))
    const phoneMs = Date.now()
    const chain = await readRpc(rpc.getBlockTime(BigInt(slot)))
    if (chain == null) return null
    return clockSkewSeconds(phoneMs, Number(chain))
  } catch {
    return null
  }
}
