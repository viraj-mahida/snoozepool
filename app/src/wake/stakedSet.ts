/**
 * Staked alarm times per wallet, kept on the phone. The native alarm module
 * holds one staked set, and every sync replaces it. Syncing wallet B used to
 * cancel wallet A's alarms, even though A's SKR was still locked. Keeping a
 * list per wallet and arming the union fixes that.
 */
export type StakedByOwner = Record<string, number[]>

/** Times a little in the past are kept so a ringing alarm still knows its wallet. */
const KEEP_PAST_SECONDS = 60 * 60
const MAX_TIMES_PER_OWNER = 64
const MAX_OWNERS = 8

export function parseStakedMap(raw: string | null): StakedByOwner {
  if (!raw) return {}
  try {
    const value: unknown = JSON.parse(raw)
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
    const out: StakedByOwner = {}
    for (const [owner, times] of Object.entries(value as Record<string, unknown>)) {
      if (!Array.isArray(times)) continue
      out[owner] = times.filter((ts): ts is number => Number.isSafeInteger(ts) && ts > 0)
    }
    return out
  } catch {
    return {}
  }
}

function clean(times: number[]) {
  return [...new Set(times.filter((ts) => Number.isSafeInteger(ts) && ts > 0))].sort((a, b) => a - b)
}

/**
 * Replace one wallet's times and drop old ones everywhere. Returns the new
 * map and the union to arm natively (seconds, sorted).
 */
export function mergeOwnerTimes(map: StakedByOwner, owner: string, times: number[], nowSec: number) {
  const cutoff = nowSec - KEEP_PAST_SECONDS
  const next: StakedByOwner = {}
  const others = Object.entries(map).filter(([other]) => other !== owner)
  for (const [other, list] of others.slice(-(MAX_OWNERS - 1))) {
    const kept = clean(list).filter((ts) => ts > cutoff)
    if (kept.length) next[other] = kept.slice(0, MAX_TIMES_PER_OWNER)
  }
  const mine = clean(times)
    .filter((ts) => ts > cutoff)
    .slice(0, MAX_TIMES_PER_OWNER)
  if (mine.length) next[owner] = mine
  const all = clean(Object.values(next).flat())
  return { map: next, all }
}

/** Which wallet a staked alarm time belongs to, or null if unknown. */
export function ownerOfRing(map: StakedByOwner, ringTs: number): string | null {
  for (const [owner, times] of Object.entries(map)) {
    if (times.includes(ringTs)) return owner
  }
  return null
}
