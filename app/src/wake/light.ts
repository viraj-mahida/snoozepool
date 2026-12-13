/**
 * "Lights on" mission: switch on a real light and keep the phone face up in
 * it. Bright light is the quickest way out of sleep inertia, and a phone
 * left face down under the duvet reads close to 0 lux, so this cannot be
 * done from bed in the dark.
 *
 * Rules (pure, so they are unit-tested):
 * - The first ~1.5 s set a baseline. The baseline is the brightest reading
 *   in that window, so covering the sensor at the start does not help. With
 *   no reading in the window (on-change sensor, steady room) it is 0.
 * - Target = clamp(baseline × 4, 50 lux, 300 lux). A dark bedroom (≈0–10 lux)
 *   needs a lamp or ceiling light (≈50–500 lux); a room that is already lit
 *   by daylight (≥ 300 lux) only needs the phone held face up.
 * - The reading must stay at or above the target for 3 s in a row. Dropping
 *   below resets the hold, so a quick flash of a screen or torch does not
 *   count.
 */

export const LIGHT_BASELINE_MS = 1500
export const LIGHT_MIN_LUX = 50
export const LIGHT_MAX_TARGET_LUX = 300
export const LIGHT_RISE = 4
export const LIGHT_HOLD_MS = 3000
/** After this long without success, offer "No light I can switch on". */
export const LIGHT_ESCAPE_MS = 60_000
/** Sums added when the light mission is skipped. */
export const LIGHT_SKIP_PROBLEMS = 2

export type LightTrack = {
  startedAtMs: number
  /** Brightest reading during the baseline window; null until one arrives. */
  baseline: number | null
  /** True once the baseline window has closed. */
  baselineDone: boolean
  /** When the current run at or above target began, or null. */
  holdSinceMs: number | null
  peak: number
  done: boolean
}

export function startLightTrack(nowMs: number): LightTrack {
  return { startedAtMs: nowMs, baseline: null, baselineDone: false, holdSinceMs: null, peak: 0, done: false }
}

export function lightTarget(baseline: number) {
  const safe = Number.isFinite(baseline) && baseline > 0 ? baseline : 0
  return Math.min(LIGHT_MAX_TARGET_LUX, Math.max(LIGHT_MIN_LUX, safe * LIGHT_RISE))
}

/** Fold one poll of the sensor into the track. `lux < 0` means no reading yet. */
export function stepLight(track: LightTrack, lux: number, nowMs: number): LightTrack {
  if (track.done) return track
  const reading = Number.isFinite(lux) && lux >= 0 ? lux : null
  const inWindow = nowMs - track.startedAtMs < LIGHT_BASELINE_MS
  const next: LightTrack = { ...track, peak: Math.max(track.peak, reading ?? 0) }
  if (!next.baselineDone) {
    if (inWindow) {
      if (reading != null) next.baseline = Math.max(next.baseline ?? 0, reading)
      return next
    }
    // The light sensor only reports changes, and some phones (and the
    // emulator) send nothing while the room stays the same. No reading in
    // the window means a steady room we can't measure: assume dark, so the
    // first reading after it (often the lamp coming on) is judged, not
    // taken as the baseline.
    next.baselineDone = true
    next.baseline = next.baseline ?? 0
  }
  if (reading == null) return next
  const target = lightTarget(next.baseline ?? 0)
  if (reading < target) {
    next.holdSinceMs = null
    return next
  }
  next.holdSinceMs = next.holdSinceMs ?? nowMs
  if (nowMs - next.holdSinceMs >= LIGHT_HOLD_MS) next.done = true
  return next
}

export type LightView = {
  phase: 'reading' | 'dark' | 'holding' | 'done'
  target: number
  /** 0..1 progress of the hold. */
  fraction: number
  /** Current reading as a share of target, 0..1, for a meter. */
  level: number
}

export function lightView(track: LightTrack, lux: number, nowMs: number): LightView {
  const target = lightTarget(track.baseline ?? 0)
  const level = lux > 0 ? Math.min(1, lux / target) : 0
  if (track.done) return { phase: 'done', target, fraction: 1, level: 1 }
  if (!track.baselineDone) return { phase: 'reading', target, fraction: 0, level }
  if (track.holdSinceMs == null) return { phase: 'dark', target, fraction: 0, level }
  return { phase: 'holding', target, fraction: Math.min(1, (nowMs - track.holdSinceMs) / LIGHT_HOLD_MS), level }
}
