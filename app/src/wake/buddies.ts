/**
 * Wake buddies: wallets you follow so you can compare public wake records.
 * Pure rules (no SDK, no storage) so they can be unit-tested. The list lives
 * only on this phone; the records are read from the chain, so a buddy's
 * streak is exactly what the program wrote, not what they claim.
 */
import { wakeRate, type WakeRecord } from '../solana/record.ts'

export type Buddy = { address: string; label: string; addedAt: number }

export const MAX_BUDDIES = 20
const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

/** Decoded byte length of a base58 string, or null if it isn't base58. */
export function base58Length(text: string): number | null {
  if (!text) return null
  const bytes: number[] = []
  for (const ch of text) {
    let carry = ALPHABET.indexOf(ch)
    if (carry < 0) return null
    for (let i = 0; i < bytes.length; i++) {
      carry += bytes[i] * 58
      bytes[i] = carry & 0xff
      carry >>= 8
    }
    while (carry > 0) {
      bytes.push(carry & 0xff)
      carry >>= 8
    }
  }
  let zeros = 0
  while (zeros < text.length && text[zeros] === '1') zeros++
  return bytes.length + zeros
}

/**
 * Read a wallet address from what a person pastes or what a wallet's
 * "Receive" QR holds: a bare address, a `solana:` pay link
 * (`solana:<address>?amount=...`), or a whole SnoozePool share message
 * (the address is the one word that isn't part of a link).
 */
export function parseWalletInput(raw: string): { address: string } | { error: string } {
  const text = raw.trim()
  if (!/\s/.test(text)) return parseOne(text)
  const found = new Set<string>()
  for (const word of raw.split(/\s+/)) {
    if (word.includes('/') && !/^solana:/i.test(word)) continue // links (the explorer one holds the record PDA)
    const parsed = parseOne(word.replace(/^[("'“]+|[)"'”.,;:!?]+$/g, ''))
    if ('address' in parsed) found.add(parsed.address)
  }
  if (found.size === 1) return { address: [...found][0] }
  if (found.size > 1) return { error: 'That has more than one address. Paste just the one you want.' }
  return { error: 'That isn’t a Solana wallet address.' }
}

function parseOne(input: string): { address: string } | { error: string } {
  let text = input
  if (/^solana:/i.test(text)) text = text.slice(7).replace(/^\/\//, '')
  text = text.split(/[?#&/]/)[0] ?? ''
  if (!text) return { error: 'Paste or scan a Solana wallet address.' }
  if (text.length < 32 || text.length > 44 || base58Length(text) !== 32) {
    return { error: 'That isn’t a Solana wallet address.' }
  }
  return { address: text }
}

export function shortAddress(address: string) {
  return address.length > 10 ? `${address.slice(0, 4)}…${address.slice(-4)}` : address
}

/** Add a buddy, or explain why not. Keeps the list's order (newest last). */
export function addBuddy(
  list: Buddy[],
  input: string,
  label: string,
  me: string | null,
  nowMs: number,
): { list: Buddy[] } | { error: string } {
  const parsed = parseWalletInput(input)
  if ('error' in parsed) return parsed
  if (me && parsed.address === me) return { error: 'That’s your own wallet. You’re already on the board.' }
  if (list.some((buddy) => buddy.address === parsed.address)) return { error: 'Already on your list.' }
  if (list.length >= MAX_BUDDIES) return { error: `Up to ${MAX_BUDDIES} buddies. Remove one first.` }
  const name = label.trim().slice(0, 24) || shortAddress(parsed.address)
  return { list: [...list, { address: parsed.address, label: name, addedAt: nowMs }] }
}

export function removeBuddy(list: Buddy[], address: string) {
  return list.filter((buddy) => buddy.address !== address)
}

/** Stored list from AsyncStorage, dropping anything malformed. */
export function readBuddies(json: string | null): Buddy[] {
  if (!json) return []
  try {
    const value: unknown = JSON.parse(json)
    if (!Array.isArray(value)) return []
    const seen = new Set<string>()
    const out: Buddy[] = []
    for (const item of value) {
      if (!item || typeof item !== 'object') continue
      const { address, label, addedAt } = item as Record<string, unknown>
      if (typeof address !== 'string' || seen.has(address)) continue
      if ('error' in parseWalletInput(address)) continue
      seen.add(address)
      out.push({
        address,
        label: typeof label === 'string' && label.trim() ? label.slice(0, 24) : shortAddress(address),
        addedAt: typeof addedAt === 'number' ? addedAt : 0,
      })
      if (out.length >= MAX_BUDDIES) break
    }
    return out
  } catch {
    return []
  }
}

export type BoardRow = {
  address: string
  label: string
  me: boolean
  /** undefined = still loading, null = no record on-chain yet */
  record: WakeRecord | null | undefined
}

/**
 * Leaderboard order: current streak, then best streak, then wake rate, then
 * more finished mornings. Wallets with no record yet go last, then loading.
 */
export function rankBoard(rows: BoardRow[]): BoardRow[] {
  const tier = (row: BoardRow) => (row.record === undefined ? 2 : row.record === null ? 1 : 0)
  return [...rows].sort((a, b) => {
    if (tier(a) !== tier(b)) return tier(a) - tier(b)
    if (a.record && b.record) {
      const keys = (r: WakeRecord) => [r.streak, r.bestStreak, wakeRate(r) ?? -1, r.awake + r.missed]
      const ka = keys(a.record)
      const kb = keys(b.record)
      for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return kb[i] - ka[i]
    }
    if (a.me !== b.me) return a.me ? -1 : 1
    return a.label.localeCompare(b.label)
  })
}

/** One line for a leaderboard row. */
export function boardLine(record: WakeRecord | null | undefined) {
  if (record === undefined) return 'Reading the chain…'
  if (record === null || record.awake + record.missed === 0) return 'No finished challenges yet'
  const rate = wakeRate(record)
  const dozed = record.dozed > 0 ? ` (${record.dozed} dozed)` : ''
  return `${record.awake} awake · ${record.missed} missed${dozed} · best ${record.bestStreak}${rate === null ? '' : ` · ${rate}%`}`
}

/**
 * What "Share my wallet" sends: the address a buddy pastes into SnoozePool,
 * plus the current streak and an explorer link to the record so they can
 * check it without the app.
 */
export function shareText(address: string, record?: WakeRecord | null, recordUrl?: string) {
  const lines: string[] = []
  if (record && record.awake + record.missed > 0) {
    const days = record.streak === 1 ? 'morning' : 'mornings'
    lines.push(
      record.streak > 0
        ? `I've been up ${record.streak} ${days} in a row on SnoozePool (best ${record.bestStreak}).`
        : `My SnoozePool streak just reset (best ${record.bestStreak}). Watch me build it back.`,
    )
  } else {
    lines.push('Follow my wake-up streak on SnoozePool.')
  }
  lines.push(`Add me as a wake buddy: ${address}`)
  if (recordUrl && record) lines.push(`On-chain record: ${recordUrl}`)
  return lines.join('\n')
}

/** How long after an awake alarm a buddy counts as "up today". */
export const UP_TODAY_SECONDS = 20 * 60 * 60

/**
 * True when the latest alarm on the record was an awake morning in the last
 * 20 hours. A miss resets the streak, so streak > 0 means the latest
 * finished alarm was kept. A miss not finalized yet doesn't show until the
 * crank finalizes it after the round.
 */
export function upToday(record: WakeRecord | null | undefined, nowSec: number) {
  if (!record || record.streak === 0 || record.lastAlarmTs === 0) return false
  const age = nowSec - record.lastAlarmTs
  return age >= 0 && age <= UP_TODAY_SECONDS
}
