/**
 * Localnet end-to-end check of the v3 miss paths (not part of npm test):
 * two throwaway wallets stake on one alarm. "dozer" checks in and never
 * confirms; "noshow" never checks in. Waits for the windows to close, then
 * finalizes (or lets the crank do it) and prints both WakeRecords.
 *
 *   node scripts/localnet-miss.ts            # full run, ~1 h 40 min
 * Env: RPC (default http://127.0.0.1:8899), MINT_AUTH (keypair json), DIR.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  Transaction,
  sendAndConfirmTransaction,
} from '@solana/web3.js'
import { getOrCreateAssociatedTokenAccount, mintTo } from '@solana/spl-token'
import {
  STATUS_AWAKE,
  STATUS_CHECKED_IN,
  STATUS_MISSED,
  checkInIx,
  commitIx,
  decodePosition,
  depositIx,
  finalizeIx,
  openVaultIx,
  positionAddress,
  wakeRecordAddress,
} from '../convex/ix.ts'

const RPC = process.env.RPC ?? 'http://127.0.0.1:8899'
const DIR = process.env.DIR ?? '/tmp/localnet'
const MINT = new PublicKey('9AyFnv4CWopJf33WCis9D28hJvpeKAFwMCMfFXFgGgBd')
const conn = new Connection(RPC, 'confirmed')
const log = (...a: unknown[]) => console.log(new Date().toISOString(), ...a)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function key(name: string) {
  const path = `${DIR}/e2e-${name}.json`
  if (!existsSync(path)) writeFileSync(path, JSON.stringify([...Keypair.generate().secretKey]))
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path, 'utf8'))))
}

async function chainNow() {
  const slot = await conn.getSlot('confirmed')
  return (await conn.getBlockTime(slot)) ?? Math.floor(Date.now() / 1000)
}

async function send(payer: Keypair, ...ixs: Parameters<Transaction['add']>) {
  return sendAndConfirmTransaction(conn, new Transaction().add(...ixs), [payer], { commitment: 'confirmed' })
}

export function decodeRecord(d: Buffer) {
  return {
    owner: new PublicKey(d.subarray(8, 40)).toBase58(),
    awake: d.readUInt32LE(41),
    missed: d.readUInt32LE(45),
    dozed: d.readUInt32LE(49),
    streak: d.readUInt32LE(53),
    best: d.readUInt32LE(57),
    streakStart: Number(d.readBigInt64LE(61)),
    lastAlarm: Number(d.readBigInt64LE(69)),
  }
}

async function position(owner: PublicKey, roundId: number) {
  const info = await conn.getAccountInfo(positionAddress(owner, roundId))
  return info ? decodePosition(info.data) : null
}

async function main() {
  const auth = Keypair.fromSecretKey(
    Uint8Array.from(JSON.parse(readFileSync(process.env.MINT_AUTH ?? `${DIR}/mintauth.json`, 'utf8'))),
  )
  const wallets = { dozer: key('dozer'), noshow: key('noshow') }
  const alarmTs = (await chainNow()) + 3600 + 120
  const roundId = Math.floor(alarmTs / 43200)
  log('alarm', alarmTs, new Date(alarmTs * 1000).toISOString(), 'round', roundId)

  for (const [name, kp] of Object.entries(wallets)) {
    const sig = await conn.requestAirdrop(kp.publicKey, 2 * LAMPORTS_PER_SOL)
    await conn.confirmTransaction(sig, 'confirmed')
    const ata = await getOrCreateAssociatedTokenAccount(conn, kp, MINT, kp.publicKey)
    await mintTo(conn, kp, MINT, ata.address, auth, 20_000_000)
    await send(kp, openVaultIx(kp.publicKey, MINT), depositIx(kp.publicKey, MINT, 10_000_000n))
    await send(kp, commitIx(kp.publicKey, kp.publicKey, MINT, alarmTs, roundId, false))
    log(name, kp.publicKey.toBase58(), 'committed', (await position(kp.publicKey, roundId))?.status)
  }

  while ((await chainNow()) < alarmTs + 5) await sleep(15_000)
  await send(wallets.dozer, checkInIx(wallets.dozer.publicKey, MINT, roundId, new Uint8Array(32).fill(7)))
  const p = await position(wallets.dozer.publicKey, roundId)
  log(
    'dozer checked in; follow-up at',
    p?.followUpAt,
    'status',
    p?.status === STATUS_CHECKED_IN ? 'CHECKED_IN' : p?.status,
  )

  // No-show: missed once the 10 min check-in window closes. Dozer: after follow_up_at + 10 min.
  const targets: [string, Keypair, number][] = [
    ['noshow', wallets.noshow, alarmTs + 600],
    ['dozer', wallets.dozer, Number(p?.followUpAt ?? alarmTs + 1800) + 600],
  ]
  for (const [name, kp, after] of targets) {
    while ((await chainNow()) <= after + 5) await sleep(15_000)
    // Give the crank a minute to finalize first; then do it ourselves (finalize is permissionless).
    await sleep(60_000)
    let pos = await position(kp.publicKey, roundId)
    if (pos && pos.status !== STATUS_MISSED && pos.status !== STATUS_AWAKE) {
      log(name, 'not finalized by the crank yet, finalizing as', wallets.noshow.publicKey.toBase58())
      await send(wallets.noshow, finalizeIx(wallets.noshow.publicKey, kp.publicKey, MINT, roundId))
      pos = await position(kp.publicKey, roundId)
    } else log(name, 'finalized by the crank')
    const rec = await conn.getAccountInfo(wakeRecordAddress(kp.publicKey))
    log(name, 'status', pos?.status, 'record', rec ? JSON.stringify(decodeRecord(rec.data)) : 'none')
  }
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
