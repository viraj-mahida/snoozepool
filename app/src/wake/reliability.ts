/**
 * Pure pieces of the alarm-reliability checklist, kept free of React Native
 * imports so they run under `node --test`.
 */

/** android.app.NotificationManager.INTERRUPTION_FILTER_* values. */
export const INTERRUPTION_FILTER = { ALL: 1, PRIORITY: 2, NONE: 3, ALARMS: 4 } as const

/**
 * Whether Do Not Disturb mutes alarms. Mirrors
 * AlarmPermissions.dndBlocksAlarms() on the native side: "Total silence"
 * (NONE) mutes every alarm stream and no app can override it; "Priority
 * only" does too when its Alarms exception is off (Android 9+). "Alarms
 * only" and off are fine.
 */
export function dndBlocksAlarms(filter: number, alarmsAllowedInPriority: boolean, sdk: number): boolean {
  if (filter === INTERRUPTION_FILTER.NONE) return true
  if (filter === INTERRUPTION_FILTER.PRIORITY) return sdk >= 28 && !alarmsAllowedInPriority
  return false
}

export type DndRow = { title: string; detail: string; ok: boolean; fixLabel: string; okLabel: string }

/**
 * Checklist row. Only the *current* filter is visible to an app, so when it
 * looks fine we still remind the user about night-time schedules
 * (Bedtime mode, DND schedules), which are the usual way alarms get muted.
 */
export function dndRow(blocks: boolean): DndRow {
  return {
    title: 'Do Not Disturb',
    detail: blocks
      ? 'Do Not Disturb is muting alarms right now (Total silence, or alarms not allowed). SnoozePool cannot ring through it: allow alarms or switch it off.'
      : 'Alarms can ring. If Bedtime mode or a DND schedule turns on at night, make sure it allows alarms.',
    ok: !blocks,
    fixLabel: 'Let alarms through Do Not Disturb',
    // "On" next to "Do Not Disturb" read as "DND is on" (fresh-user walkthrough).
    okLabel: 'OK',
  }
}

export type RingLogEntry = { dueMs: number; firedMs: number; kind: 'wake' | 'followup'; afterBoot: boolean }

/** Parses RingLog.kt's "due:fired:kind:afterBoot,..." string; junk entries are dropped. */
export function parseRingLog(raw: unknown): RingLogEntry[] {
  if (typeof raw !== 'string' || raw.length > 4000) return []
  const out: RingLogEntry[] = []
  for (const part of raw.split(',')) {
    const [due, fired, kind, boot] = part.split(':')
    const dueMs = Number(due)
    const firedMs = Number(fired)
    if (!Number.isSafeInteger(dueMs) || !Number.isSafeInteger(firedMs) || dueMs <= 0 || firedMs <= 0) continue
    if (kind !== 'wake' && kind !== 'followup') continue
    out.push({ dueMs, firedMs, kind, afterBoot: boot === '1' })
  }
  return out
}

/** A ring this much after its time was held back by the phone (exact alarms normally fire within seconds). */
export const LATE_RING_MS = 90_000
const LATE_LOOKBACK_MS = 14 * 24 * 60 * 60 * 1000

export type LateRings = { count: number; worstMs: number; lastDueMs: number }

/**
 * Rings in the last two weeks (and after the user last acted on the warning)
 * that fired late. Rings right after a boot are skipped: the phone was off.
 */
export function lateRings(log: RingLogEntry[], nowMs: number, ackMs = 0): LateRings | null {
  const since = Math.max(nowMs - LATE_LOOKBACK_MS, ackMs)
  const late = log.filter((e) => e.dueMs > since && !e.afterBoot && e.firedMs - e.dueMs >= LATE_RING_MS)
  if (late.length === 0) return null
  return {
    count: late.length,
    worstMs: Math.max(...late.map((e) => e.firedMs - e.dueMs)),
    lastDueMs: Math.max(...late.map((e) => e.dueMs)),
  }
}

function minutes(ms: number) {
  const m = Math.round(ms / 60_000)
  return m <= 1 ? 'over a minute' : `${m} minutes`
}

/** Checklist row shown only when a ring was late. */
export function lateRingRow(late: LateRings, needsAutostartHint: boolean) {
  const times = late.count === 1 ? 'An alarm' : `${late.count} alarms`
  return {
    title: 'Alarm timing',
    detail: `${times} rang late (up to ${minutes(late.worstMs)}). The phone held ${late.count === 1 ? 'it' : 'them'} back to save battery. ${
      needsAutostartHint ? 'Allow autostart and' : 'Let SnoozePool'
    } ignore battery optimization, then test with a practice alarm.`,
    ok: false,
    fixLabel: needsAutostartHint ? 'Allow autostart' : 'Stop battery saving for SnoozePool',
  }
}
