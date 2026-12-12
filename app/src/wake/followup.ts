/**
 * Pure helpers for the confirm step and the chain clock, shared by the ring
 * screen and the Challenge tab. Times are unix seconds on the *cluster* clock
 * unless noted; `skewSec` is phone clock minus cluster clock.
 *
 * The app sends check_in and confirm_awake in one transaction, so there is
 * no second ring. The confirm window still exists on-chain: a check-in that
 * landed alone (an older app) can be confirmed with one more signature
 * within 10 minutes.
 */
/** Must equal FOLLOW_UP_WINDOW in the program and convex/rules.ts (tested). */
export const FOLLOW_UP_WINDOW_SECONDS = 10 * 60
/** Must equal FOLLOW_UP_MIN_SECONDS in convex/rules.ts (tested): confirm opens at check-in. */
export const FOLLOW_UP_MIN_SECONDS = 0
/** Must equal SETTLE_SPAN_SECONDS in convex/rules.ts: wake window + its confirm window (tested). */
export const FOLLOW_UP_LAST_CLOSE_SECONDS = 20 * 60

/** Must match the program (and app/src/solana/config.ts). */
const STATUS_COMMITTED = 0
const STATUS_AWAKE = 1
const STATUS_MISSED = 2
const STATUS_CHECKED_IN = 3
/** A late RPC can lag the cluster; wait this long before trusting "never landed". */
export const LANDING_MARGIN_SECONDS = 2 * 60

export type FollowUpPosition = { status: number; followUpAt: number; roundId: number; alarmTs: number }

/** A check-in that landed without its confirm and can still be confirmed. */
export function isLiveCheckIn(position: FollowUpPosition, chainNow: number) {
  return (
    position.status === STATUS_CHECKED_IN &&
    position.followUpAt > 0 &&
    chainNow >= position.followUpAt &&
    chainNow <= position.followUpAt + FOLLOW_UP_WINDOW_SECONDS
  )
}

/** The lone check-in to confirm: the one whose window closes first. */
export function pickLiveCheckIn<T extends FollowUpPosition>(positions: T[], chainNow: number): T | null {
  const live = positions.filter((position) => isLiveCheckIn(position, chainNow))
  live.sort((a, b) => a.followUpAt - b.followUpAt)
  return live[0] ?? null
}

/** What a read of the chain said about one position. */
export type WakeReading =
  /** No wallet, another wallet, or the read failed: nothing is known. */
  | { kind: 'unknown' }
  /** The read worked and there is no position account. */
  | { kind: 'none' }
  | { kind: 'position'; status: number; alarmTs: number; followUpAt: number }

/**
 * How a staked wake ended, from a fresh read. 'checked-in' means a lone
 * check-in that can still be confirmed. Only infer a miss beyond the landing
 * margin, never from a timer alone.
 */
export type WakeVerdict = 'checked-in' | 'pending' | 'missed' | 'over'

export function wakeVerdict(
  reading: WakeReading,
  chainNow: number,
  windows = { wakeSeconds: RING_WAKE_WINDOW_SECONDS, followUpSeconds: FOLLOW_UP_WINDOW_SECONDS },
): WakeVerdict {
  if (reading.kind !== 'position') return 'pending'
  if (reading.status === STATUS_AWAKE) return 'over'
  if (reading.status === STATUS_MISSED) return 'missed'
  if (reading.status === STATUS_CHECKED_IN && reading.followUpAt > 0) {
    const end = reading.followUpAt + windows.followUpSeconds
    if (chainNow <= end) return 'checked-in'
    if (chainNow > end + LANDING_MARGIN_SECONDS) return 'missed'
  }
  if (reading.status === STATUS_COMMITTED && chainNow > reading.alarmTs + windows.wakeSeconds + LANDING_MARGIN_SECONDS)
    return 'missed'
  return 'pending'
}

/** Phone time → cluster time. */
export function chainTime(phoneNowSec: number, skewSec: number | null) {
  return phoneNowSec - (skewSec ?? 0)
}

/**
 * Phone clock minus cluster clock from one reading: the phone time taken as
 * soon as the tip slot came back, and that slot's block time. Block times are
 * whole seconds, so this rounds.
 */
export function clockSkewSeconds(phoneMsAtSlot: number, blockTimeSec: number) {
  return Math.round(phoneMsAtSlot / 1000 - blockTimeSec)
}

/**
 * Largest phone-vs-cluster clock difference the staked ring corrects for.
 * Beyond this the reading is more likely a bad RPC answer than a real phone
 * clock, so the ring falls back to the phone clock (and Integrity flags an
 * auto-time-off phone anyway). Must match MAX_RING_SKEW_MS in
 * AlarmScheduler.kt.
 */
export const MAX_RING_SKEW_SECONDS = 2 * 60 * 60

/**
 * The skew the native staked ring applies, in ms: phone minus cluster,
 * clamped to 0 when unknown, non-finite or implausibly large.
 */
export function stakedRingSkewMs(skewSec: number | null | undefined) {
  if (skewSec == null || !Number.isFinite(skewSec) || Math.abs(skewSec) > MAX_RING_SKEW_SECONDS) return 0
  return Math.round(skewSec) * 1000
}

/** A phone clock move smaller than this is jitter, not the clock being set. Must match AlarmScheduler.kt. */
export const CLOCK_SET_MIN_MS = 1_000

/**
 * The staked-ring skew after the phone clock was changed since it was
 * measured. `baseAtMeasureMs` / `baseNowMs` are wall clock minus
 * elapsedRealtime; they differ only when the clock was set (same boot only).
 * A phone 30 min fast, booked, then corrected, would otherwise keep ringing
 * 30 min late, past the 10 min check-in window. Mirrors
 * AlarmScheduler.stakedSkew() on Android; result clamped like stakedRingSkewMs.
 */
export function carriedSkewMs(skewMs: number, baseAtMeasureMs: number | null, baseNowMs: number, sameBoot: boolean) {
  const moved = baseAtMeasureMs != null && sameBoot ? baseNowMs - baseAtMeasureMs : 0
  const carried = Math.abs(moved) >= CLOCK_SET_MIN_MS ? skewMs + moved : skewMs
  return Math.abs(carried) > MAX_RING_SKEW_SECONDS * 1000 ? 0 : carried
}

/**
 * When the phone rings for a staked alarm, in phone epoch ms: the on-chain
 * alarm_ts happens on the cluster clock, so a phone that runs `skew` seconds
 * ahead rings `skew` seconds later by its own clock. Mirrors
 * AlarmScheduler.trigger() on Android.
 */
export function stakedRingAtMs(alarmTsSec: number, skewSec: number | null | undefined) {
  return alarmTsSec * 1000 + stakedRingSkewMs(skewSec)
}

/** Must equal WAKE_WINDOW in the program (and WAKE_WINDOW_MS in AlarmScheduler.kt, tested). */
export const RING_WAKE_WINDOW_SECONDS = 10 * 60

/** When a wake ring that started at `ringStartMs` (phone ms) stops being answerable. */
export function wakeOpenUntilMs(ringStartMs: number) {
  return ringStartMs + RING_WAKE_WINDOW_SECONDS * 1000
}

export type ResumeDecision = 'none' | 'cleanup' | 'running' | 'ring'

/**
 * After the process restarts (reboot, low-battery shutdown, app update),
 * what happens to the ring that was open when it died. Mirrors
 * AlarmScheduler.resumeOpenRing(): nothing open -> none; window over ->
 * clean up the leftover state; still ringing (service survived) -> leave it;
 * otherwise ring again so a power cycle can't silence the alarm.
 */
export function ringToResume(openUntilMs: number, nowMs: number, serviceRunning: boolean): ResumeDecision {
  if (!(openUntilMs > 0)) return 'none'
  if (openUntilMs <= nowMs) return 'cleanup'
  return serviceRunning ? 'running' : 'ring'
}

/**
 * A free (practice) alarm that fires while another wake mission is open is
 * absorbed instead of taking over the ring screen: the user is already up
 * and mid-mission, and a second ring would only restart their flow. A
 * staked alarm is never absorbed. An expired mission (leftover from an
 * abandoned flow) doesn't count. Mirrors AlarmScheduler.fire().
 */
export function freeRingAbsorbed(
  pool: 'practice' | 'staked',
  missionFlag: boolean,
  missionUntilMs: number,
  nowMs: number,
): boolean {
  return pool === 'practice' && missionFlag && missionUntilMs > nowMs
}
