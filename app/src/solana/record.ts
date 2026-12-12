/**
 * The owner's public wake record (`["record", owner]`, program v3), decoded
 * without any Solana SDK so it can be unit-tested and reused by the crank.
 * Written only by the program: `confirm_awake` counts an awake morning,
 * `finalize` counts a miss. Nobody, including SnoozePool, can edit it.
 */
export type WakeRecord = {
  owner: Uint8Array
  awake: number
  missed: number
  /** Subset of `missed`: checked in, then never confirmed. */
  dozed: number
  streak: number
  bestStreak: number
  streakStartTs: number
  lastAlarmTs: number
}

/** sha256("account:WakeRecord")[0..8] */
export const WAKE_RECORD_DISC = new Uint8Array([0x54, 0xee, 0xb5, 0x4e, 0xa4, 0x74, 0x55, 0x96])
/** 8 discriminator + owner 32 + bump 1 + five u32 + two i64. */
export const WAKE_RECORD_SIZE = 77

export function decodeWakeRecord(data: Uint8Array | null | undefined): WakeRecord | null {
  if (!data || data.length < WAKE_RECORD_SIZE) return null
  for (let i = 0; i < 8; i++) if (data[i] !== WAKE_RECORD_DISC[i]) return null
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const u32 = (offset: number) => view.getUint32(offset, true)
  const i64 = (offset: number) => Number(view.getBigInt64(offset, true))
  return {
    owner: data.slice(8, 40),
    awake: u32(41),
    missed: u32(45),
    dozed: u32(49),
    streak: u32(53),
    bestStreak: u32(57),
    streakStartTs: i64(61),
    lastAlarmTs: i64(69),
  }
}

/** Share of finished mornings that were awake, 0-100, or null before any. */
export function wakeRate(record: WakeRecord | null): number | null {
  if (!record) return null
  const total = record.awake + record.missed
  return total === 0 ? null : Math.round((record.awake / total) * 100)
}

/** The record in words, for the Challenge tab and for sharing. */
export function recordSummary(record: WakeRecord | null): { headline: string; detail: string } {
  if (!record || record.awake + record.missed === 0) {
    return {
      headline: 'No mornings on-chain yet',
      detail: 'Your first finished challenge starts a public wake record that only the program can write.',
    }
  }
  const days = (n: number) => `${n} ${n === 1 ? 'morning' : 'mornings'}`
  const headline = record.streak > 0 ? `${days(record.streak)} in a row` : 'Streak reset: start a new one tomorrow'
  const parts = [`${record.awake} awake`, `${record.missed} missed`]
  if (record.dozed > 0) parts.push(`${record.dozed} dozed after check-in`)
  parts.push(`best ${record.bestStreak}`)
  return { headline, detail: `${parts.join(' · ')} · ${wakeRate(record)}% awake` }
}
