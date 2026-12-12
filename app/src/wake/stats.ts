/** Wake history and the stats shown on the home tabs. Pure, so it's tested. */

import { wakeVerdict } from './followup.ts'

export type WakeEvent = {
  /**
   * `${pool}:${stage}:${alarmTs}`. One entry per alarm and stage. 'followup'
   * is the confirm step: older builds rang for it; now it lands with the
   * check-in and only shows up here from chain history.
   */
  id: string
  pool: 'practice' | 'staked'
  stage: 'wake' | 'followup'
  ok: boolean
  /** Epoch ms when it was recorded. */
  at: number
  /** Ring to solved, ms (wake stage only). */
  solveMs?: number
}

export const HISTORY_LIMIT = 400

export function eventId(pool: WakeEvent['pool'], stage: WakeEvent['stage'], alarmTs: number) {
  return `${pool}:${stage}:${alarmTs}`
}

/** Insert or replace by id, newest first, capped. */
export function addEvent(events: WakeEvent[], next: WakeEvent): WakeEvent[] {
  // A late "window closed" must not overwrite a wake-up that already passed.
  const existing = events.find((event) => event.id === next.id)
  if (existing?.ok && !next.ok) return events
  // Same outcome again (e.g. re-synced from chain): keep the richer local record.
  if (existing && existing.ok === next.ok && (next.solveMs == null || next.solveMs === existing.solveMs)) {
    return events
  }
  return [next, ...events.filter((event) => event.id !== next.id)].slice(0, HISTORY_LIMIT)
}

export type WakeStats = {
  /** Consecutive local days, ending today or yesterday, with a good wake-up and nothing missed. */
  streak: number
  best: number
  wakes: number
  last7: number
  medianSolveSec: number | null
}

/**
 * `dayKey` maps epoch ms to a local calendar day (e.g. "2026-10-22"). Using
 * the phone's calendar rather than 24 h buckets keeps streaks right across
 * DST changes and travel.
 */
export function computeStats(events: WakeEvent[], nowMs: number, dayKey: (ms: number) => string): WakeStats {
  const good = new Set<string>()
  const bad = new Set<string>()
  for (const event of events) {
    const day = dayKey(event.at)
    if (event.ok && event.stage === 'wake') good.add(day)
    if (!event.ok) bad.add(day)
  }
  const ok = (day: string) => good.has(day) && !bad.has(day)

  // Walk back day by day from today; use noon to stay clear of DST edges.
  const noon = new Date(nowMs)
  noon.setHours(12, 0, 0, 0)
  const dayAt = (offset: number) => {
    const d = new Date(noon)
    d.setDate(d.getDate() - offset)
    return dayKey(d.getTime())
  }
  let streak = 0
  let start = ok(dayAt(0)) ? 0 : 1 // today not done yet doesn't break the streak
  if (!ok(dayAt(0)) && bad.has(dayAt(0))) start = Number.POSITIVE_INFINITY
  for (let offset = start; offset < 3650 && ok(dayAt(offset)); offset += 1) streak += 1

  const days = [...new Set(events.map((event) => dayKey(event.at)))].sort()
  let best = 0
  let run = 0
  let previous: string | null = null
  for (const day of days) {
    if (!ok(day)) {
      run = 0
      previous = day
      continue
    }
    run = previous && ok(previous) && isNextDay(previous, day) ? run + 1 : 1
    best = Math.max(best, run)
    previous = day
  }
  best = Math.max(best, streak)

  const wakes = events.filter((event) => event.stage === 'wake' && event.ok)
  const weekAgo = nowMs - 7 * 24 * 3600 * 1000
  const solves = wakes
    .map((event) => event.solveMs)
    .filter((value): value is number => typeof value === 'number' && value > 0)
    .sort((a, b) => a - b)
  return {
    streak,
    best,
    wakes: wakes.length,
    last7: wakes.filter((event) => event.at >= weekAgo).length,
    medianSolveSec: solves.length ? Math.round(solves[Math.floor(solves.length / 2)]! / 1000) : null,
  }
}

function isNextDay(a: string, b: string) {
  const [ya, ma, da] = a.split('-').map(Number)
  const next = new Date(Date.UTC(ya!, ma! - 1, da! + 1))
  return next.toISOString().slice(0, 10) === b
}

export function localDayKey(ms: number) {
  const d = new Date(ms)
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

export type ChainPosition = { status: number; alarmTs: number; followUpAt: number }
export type ChainOutcome = Pick<WakeEvent, 'pool' | 'stage' | 'ok'> & { alarmTs: number; at: number }

/**
 * Outcomes the chain already settled, so history survives a reinstall and a
 * staked alarm slept through (app never opened) still counts against the
 * streak. Positions whose windows are still open yield nothing.
 */
export function chainOutcomes(
  positions: ChainPosition[],
  chainNow: number,
  windows: { wakeSeconds: number; followUpSeconds: number },
): ChainOutcome[] {
  const out: ChainOutcome[] = []
  for (const position of positions) {
    const at = position.alarmTs * 1000
    const base = { pool: 'staked' as const, alarmTs: position.alarmTs, at }
    const verdict = wakeVerdict({ kind: 'position', ...position }, chainNow, windows)
    if (verdict === 'over') {
      out.push({ ...base, stage: 'wake', ok: true }, { ...base, stage: 'followup', ok: true })
    } else if (verdict === 'missed') {
      if (position.followUpAt > 0) {
        out.push({ ...base, stage: 'wake', ok: true }, { ...base, stage: 'followup', ok: false })
      } else {
        out.push({ ...base, stage: 'wake', ok: false })
      }
    }
  }
  return out
}

/** Compact solve time for a stat tile: "–", "48s", "4m 1s", "12m". */
export function formatSolveTime(sec: number | null): string {
  if (sec == null || !Number.isFinite(sec) || sec < 0) return '–'
  const s = Math.round(sec)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  const rest = s % 60
  return m >= 10 || rest === 0 ? `${m}m` : `${m}m ${rest}s`
}

export type DayMark = { day: string; mark: 'woke' | 'dozed' | 'none'; weekday: number }

/**
 * The last `count` local days, oldest first, for the streak strip: woke
 * (a good wake-up and nothing dozed), dozed (anything missed), or none.
 */
export function recentDays(events: WakeEvent[], nowMs: number, dayKey: (ms: number) => string, count = 14): DayMark[] {
  const good = new Set<string>()
  const bad = new Set<string>()
  for (const event of events) {
    const day = dayKey(event.at)
    if (!event.ok) bad.add(day)
    else if (event.stage === 'wake') good.add(day)
  }
  const noon = new Date(nowMs)
  noon.setHours(12, 0, 0, 0)
  const out: DayMark[] = []
  for (let offset = count - 1; offset >= 0; offset -= 1) {
    const d = new Date(noon)
    d.setDate(d.getDate() - offset)
    const day = dayKey(d.getTime())
    out.push({ day, weekday: d.getDay(), mark: bad.has(day) ? 'dozed' : good.has(day) ? 'woke' : 'none' })
  }
  return out
}
