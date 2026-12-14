export const ROUND_SECONDS = 12 * 60 * 60;
export const STAKE = 10;
export const MIN_LEAD_SECONDS = 60 * 60;
export const MAX_LEAD_SECONDS = 14 * 24 * 60 * 60;
export const CANCEL_CUTOFF_SECONDS = 15 * 60;
/**
 * How long a booking attempt or an edit's cancel holds an alarm. A Convex
 * action runs for at most 10 minutes, and a Solana transaction it sent can't
 * land once its blockhash expires (a minute or two later). So once this hold
 * runs out, nothing the holder sent can still land, even if it crashed.
 */
export const CHAIN_HOLD_SECONDS = 13 * 60;
export const WAKE_WINDOW_SECONDS = 10 * 60;
/**
 * Must match FOLLOW_UP_MIN / FOLLOW_UP_MAX / FOLLOW_UP_WINDOW in the program.
 * Both 0: confirm_awake opens at check-in, so the app sends check_in and
 * confirm_awake in one transaction (one signature).
 */
export const FOLLOW_UP_MIN_SECONDS = 0;
export const FOLLOW_UP_MAX_SECONDS = 0;
export const FOLLOW_UP_WINDOW_SECONDS = 10 * 60;
/** Alarm to the last moment a live position can still change. */
export const SETTLE_SPAN_SECONDS =
  WAKE_WINDOW_SECONDS + FOLLOW_UP_MAX_SECONDS + FOLLOW_UP_WINDOW_SECONDS;
export const STARTING_CREDITS = 100;

/**
 * The one activity that stops an alarm, picked when it is saved. Math is the
 * default. Must match activityValidator.ts (tested).
 */
export const WAKE_ACTIVITIES = [
  "math",
  "walk",
  "scan",
  "photo",
  "type",
  "memory",
  "light",
] as const;
export type WakeActivity = (typeof WAKE_ACTIVITIES)[number];
export const DEFAULT_ACTIVITY: WakeActivity = "math";

/** A stored or received activity, or math when it is missing or unknown. */
export function activityOf(raw: unknown): WakeActivity {
  return WAKE_ACTIVITIES.includes(raw as WakeActivity)
    ? (raw as WakeActivity)
    : DEFAULT_ACTIVITY;
}

export type RuleFailure =
  | "Alarm time is invalid"
  | "Alarm must be within 14 days"
  | "Alarm must be at least 1 hour away"
  | "Wake window must end before the round ends"
  | "Alarm is outside this round"
  | "Cancel closes 15 minutes before the alarm"
  | "Check-in is outside the 10 minute window"
  | "This alarm is not open"
  | "Round is still open"
  | "Every alarm in the round must be finalized first"
  | "You already have an alarm this round"
  | "You already played this round"
  | "You already have an alarm at this time"
  | "This alarm already started"
  | "Not enough credits"
  | "Not enough mSKR"
  | "No alarm to cancel";

export function roundId(unixSeconds: number): number {
  return Math.floor(unixSeconds / ROUND_SECONDS);
}

export function roundStart(id: number): number {
  return id * ROUND_SECONDS;
}

export function roundEnd(id: number): number {
  return (id + 1) * ROUND_SECONDS;
}

export function validateCommit(
  now: number,
  alarmTs: number,
): RuleFailure | null {
  if (!Number.isSafeInteger(alarmTs) || alarmTs <= 0) return "Alarm time is invalid";
  if (alarmTs < now + MIN_LEAD_SECONDS)
    return "Alarm must be at least 1 hour away";
  if (alarmTs > now + MAX_LEAD_SECONDS) return "Alarm must be within 14 days";
  // Like the program: the alarm picks the round, its windows may run past
  // round end (claims wait until every position is final).
  return null;
}

export function canCancel(now: number, alarmTs: number): boolean {
  return now < alarmTs - CANCEL_CUTOFF_SECONDS;
}

export const LOCKED_CHALLENGE_MESSAGE =
  "This challenge is locked: it rings in under 15 minutes and your 10 SKR is already on the line. Wake up to keep it, then change it.";

/**
 * A booked challenge can't be edited, turned off or deleted once cancel has
 * closed (15 min before) until its wake window is over: the stake stays
 * locked on-chain either way, and dropping the row would also drop the ring.
 */
export function challengeLocked(
  alarm: { nextTs: number; committedTs?: number },
  now: number,
): boolean {
  return (
    alarm.nextTs > 0 &&
    alarm.committedTs === alarm.nextTs &&
    !canCancel(now, alarm.nextTs) &&
    now <= alarm.nextTs + WAKE_WINDOW_SECONDS
  );
}

/**
 * What the challenge editor should say about the lead time of an existing
 * challenge. A booked challenge inside its lock is "locked" (it can't be
 * changed, see challengeLocked); otherwise a ring less than an hour away is
 * "soon" (too close to book a new one).
 */
export function editorLeadNotice(
  alarm: { nextTs: number; committedTs?: number | null } | null,
  secondsAway: number | null,
  now: number,
): { kind: "locked"; ringsIn: number } | { kind: "soon" } | null {
  if (
    alarm &&
    challengeLocked(
      { nextTs: alarm.nextTs, committedTs: alarm.committedTs ?? undefined },
      now,
    )
  ) {
    return { kind: "locked", ringsIn: Math.max(0, alarm.nextTs - now) };
  }
  if (secondsAway != null && secondsAway < 60 * 60) return { kind: "soon" };
  return null;
}

export function canCheckIn(now: number, alarmTs: number): boolean {
  return now >= alarmTs && now <= alarmTs + WAKE_WINDOW_SECONDS;
}

export function canConfirm(now: number, followUpAt: number): boolean {
  return (
    followUpAt > 0 &&
    now >= followUpAt &&
    now <= followUpAt + FOLLOW_UP_WINDOW_SECONDS
  );
}

export type Outcome = "awake" | "missed";

/** Last awake claimer in a split receives leftover stake units. Mock pool still refunds the stake. */
export function claimAmount(
  status: Outcome,
  stake: number,
  awakeCount: number,
  missedCount: number,
  awakeClaimed: number,
): number {
  if (awakeCount === 0 || missedCount === 0) return stake;
  if (status === "missed") return 0;
  const pool = stake * missedCount;
  const share = Math.floor(pool / awakeCount);
  const dust = awakeClaimed + 1 === awakeCount ? pool % awakeCount : 0;
  return stake + share + dust;
}

/** Live pool: winners keep their 10 in the vault and claim only the loser share. */
export function liveClaimAmount(
  status: Outcome,
  stake: number,
  awakeCount: number,
  missedCount: number,
  awakeClaimed: number,
): number {
  if (awakeCount === 0) return status === "missed" ? stake : 0;
  if (missedCount === 0) return 0;
  if (status === "missed") return 0;
  const pool = stake * missedCount;
  const share = Math.floor(pool / awakeCount);
  const dust = awakeClaimed + 1 === awakeCount ? pool % awakeCount : 0;
  return share + dust;
}

export function alarmAt(
  now: number,
  year: number,
  monthIndex: number,
  day: number,
  hour: number,
  minute: number,
): { alarmTs: number } | { error: RuleFailure } {
  const candidate = new Date(year, monthIndex, day, hour, minute, 0, 0);
  const alarmTs = Math.floor(candidate.getTime() / 1000);
  const error = validateCommit(now, alarmTs);
  if (error) return { error };
  return { alarmTs };
}

export function formatDuration(seconds: number) {
  if (seconds <= 0) return "now";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  if (minutes > 0) return `${minutes}m`;
  return `${seconds}s`;
}

export const DAY_BITS = [0, 1, 2, 3, 4, 5, 6] as const;
export const DAY_NAMES = [
  "Sun",
  "Mon",
  "Tue",
  "Wed",
  "Thu",
  "Fri",
  "Sat",
] as const;
export const EVERY_DAY = 127;
export const WEEKDAYS = 62;
export const WEEKENDS = 65;

export function hasDay(days: number, weekday: number) {
  return (days & (1 << weekday)) !== 0;
}

export function toggleDay(days: number, weekday: number) {
  return days ^ (1 << weekday);
}

export function nextAlarmTs(
  now: number,
  hour: number,
  minute: number,
  days: number,
): number {
  const start = new Date(now * 1000);
  for (let offset = 0; offset < 8; offset += 1) {
    const candidate = new Date(start);
    candidate.setDate(start.getDate() + offset);
    candidate.setHours(hour, minute, 0, 0);
    const ts = Math.floor(candidate.getTime() / 1000);
    if (ts <= now) continue;
    if (days === 0) return ts;
    if (hasDay(days, candidate.getDay())) return ts;
  }
  return 0;
}

/** `tzOffsetMinutes` is Date#getTimezoneOffset (minutes west of UTC). */
export function nextAlarmTsInZone(
  now: number,
  hour: number,
  minute: number,
  days: number,
  tzOffsetMinutes: number,
): number {
  const localNow = now - tzOffsetMinutes * 60;
  const start = new Date(localNow * 1000);
  for (let offset = 0; offset < 8; offset += 1) {
    const localTs = Math.floor(
      Date.UTC(
        start.getUTCFullYear(),
        start.getUTCMonth(),
        start.getUTCDate() + offset,
        hour,
        minute,
        0,
        0,
      ) / 1000,
    );
    const ts = localTs + tzOffsetMinutes * 60;
    if (ts <= now) continue;
    if (days === 0) return ts;
    if (hasDay(days, new Date(localTs * 1000).getUTCDay())) return ts;
  }
  return 0;
}

/** Local wall-clock offset of `timeZone` at `atSec`, in seconds east of UTC; null if the zone is unknown. */
export function zoneOffsetSeconds(
  timeZone: string,
  atSec: number,
): number | null {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).formatToParts(new Date(atSec * 1000));
    const get = (type: string) =>
      Number(parts.find((part) => part.type === type)?.value);
    const local =
      Date.UTC(
        get("year"),
        get("month") - 1,
        get("day"),
        get("hour") % 24,
        get("minute"),
        get("second"),
      ) / 1000;
    return Number.isFinite(local) ? local - Math.floor(atSec) : null;
  } catch {
    return null;
  }
}

/**
 * Next ring in an IANA time zone, so a 06:30 alarm stays at 06:30 local
 * across daylight-saving changes (a fixed offset drifts by an hour).
 * Returns null when the runtime does not know the zone.
 */
export function nextAlarmTsInTimeZone(
  now: number,
  hour: number,
  minute: number,
  days: number,
  timeZone: string,
): number | null {
  const nowOffset = zoneOffsetSeconds(timeZone, now);
  if (nowOffset == null) return null;
  const start = new Date((now + nowOffset) * 1000);
  for (let offset = 0; offset < 8; offset += 1) {
    const localTs =
      Date.UTC(
        start.getUTCFullYear(),
        start.getUTCMonth(),
        start.getUTCDate() + offset,
        hour,
        minute,
        0,
        0,
      ) / 1000;
    // Two passes settle the offset that applies at the ring itself.
    const first =
      localTs - (zoneOffsetSeconds(timeZone, localTs - nowOffset) ?? nowOffset);
    const ts = localTs - (zoneOffsetSeconds(timeZone, first) ?? nowOffset);
    if (ts <= now) continue;
    if (days === 0) return ts;
    if (hasDay(days, new Date(localTs * 1000).getUTCDay())) return ts;
  }
  return 0;
}

export type AlarmZone = { timeZone?: string | null; tzOffset?: number | null };

/** Prefer the IANA zone, then the fixed offset, then the runtime's own zone. */
export function nextAlarmTsForZone(
  now: number,
  hour: number,
  minute: number,
  days: number,
  zone: AlarmZone,
): number {
  if (zone.timeZone) {
    const ts = nextAlarmTsInTimeZone(now, hour, minute, days, zone.timeZone);
    if (ts != null) return ts;
  }
  if (zone.tzOffset != null && Number.isFinite(zone.tzOffset)) {
    return nextAlarmTsInZone(now, hour, minute, days, zone.tzOffset);
  }
  return nextAlarmTs(now, hour, minute, days);
}

/** Repeats of a free alarm the phone keeps armed beyond the next one. */
export const OFFLINE_REPEATS = 3;

/**
 * The next ring of a free alarm plus a few of its repeats, so the phone
 * keeps ringing for days even if it can't reach the server to advance the
 * alarm after a ring. One-off alarms only have `first`.
 */
export function upcomingAlarmTimes(
  first: number,
  alarm: { hour: number; minute: number; days: number } & AlarmZone,
  repeats = OFFLINE_REPEATS,
): number[] {
  const times = [first];
  if (alarm.days === 0) return times;
  let at = first;
  for (let i = 0; i < repeats; i++) {
    const next = nextAlarmTsForZone(
      at,
      alarm.hour,
      alarm.minute,
      alarm.days,
      alarm,
    );
    if (!(next > at)) break;
    times.push(next);
    at = next;
  }
  return times;
}

export const TOO_SOON_MESSAGE =
  "Challenges need at least 1 hour 10 minutes' notice. Pick a later time, or use a free alarm for this one.";

/**
 * Lead a challenge needs when it is saved or turned back on. The crank books
 * every 5 minutes, so a challenge saved just over the program's 1 hour could
 * be under an hour away by the next run and never get booked. The extra
 * 10 minutes leave room for that wait.
 */
export const SAVE_LEAD_SECONDS = MIN_LEAD_SECONDS + 10 * 60;

/**
 * Next challenge ring to schedule when saving: at least SAVE_LEAD_SECONDS
 * away, so the crank still has time to book it before the program's 1 hour
 * minimum. A repeat skips to its next day; a one-off that is too soon
 * returns null so the caller can say so.
 */
export function nextChallengeTs(
  now: number,
  hour: number,
  minute: number,
  days: number,
  zone: AlarmZone,
): number | null {
  const soonest = nextAlarmTsForZone(now, hour, minute, days, zone);
  if (soonest >= now + SAVE_LEAD_SECONDS) return soonest;
  if (days === 0) return null;
  return nextAlarmTsForZone(now + SAVE_LEAD_SECONDS, hour, minute, days, zone);
}

export function formatRepeat(days: number) {
  if (days === 0) return "Once";
  if (days === EVERY_DAY) return "Every day";
  if (days === WEEKDAYS) return "Weekdays";
  if (days === WEEKENDS) return "Weekends";
  return DAY_BITS.filter((day) => hasDay(days, day))
    .map((day) => DAY_NAMES[day])
    .join(" · ");
}

/** iPhone default. iOS 26 still starts here; Android Clock defaults to 10. */
export const SNOOZE_DEFAULT_MINUTES = 9;
/** iOS 26 Clock range. */
export const SNOOZE_MIN_MINUTES = 1;
export const SNOOZE_MAX_MINUTES = 15;
export const SNOOZE_PRESETS = [1, 5, 9, 10, 15];

export function clampSnoozeMinutes(value: number | undefined) {
  if (value == null || !Number.isFinite(value)) return SNOOZE_DEFAULT_MINUTES;
  const rounded = Math.round(value);
  if (rounded < SNOOZE_MIN_MINUTES) return SNOOZE_MIN_MINUTES;
  if (rounded > SNOOZE_MAX_MINUTES) return SNOOZE_MAX_MINUTES;
  return rounded;
}

export function snoozeUntil(now: number, minutes: number) {
  return now + clampSnoozeMinutes(minutes) * 60;
}

export function formatLastDelta(delta: number | null) {
  if (delta == null) return "Last 12h · no result yet";
  if (delta > 0) return `Last 12h · +${delta} SKR`;
  if (delta < 0) return `Last 12h · ${delta} SKR`;
  return "Last 12h · even";
}

export function formatStaked(count: number, endsIn: number) {
  if (count <= 0) return `This round ends in ${formatDuration(endsIn)}`;
  return `${count * STAKE} SKR locked this round · ends in ${formatDuration(endsIn)}`;
}

export function deviceRoundClash(
  alarms: { owner: string; nextTs: number; enabled: boolean }[],
  owner: string,
  nextTs: number,
): boolean {
  if (nextTs <= 0) return false;
  const id = roundId(nextTs);
  return alarms.some(
    (alarm) =>
      alarm.enabled &&
      alarm.owner !== owner &&
      alarm.nextTs > 0 &&
      roundId(alarm.nextTs) === id,
  );
}

export function currentStakeCount(
  positions: { status: string; roundId: number }[],
  now: number,
) {
  const current = roundId(now);
  return positions.filter(
    (position) => position.roundId === current && position.status !== "claimed",
  ).length;
}

/**
 * What the Challenge tab's summary card says. `atRisk` counts positions whose
 * stake is still locked (booked, or checked in but not yet confirmed), in any
 * round. `awaitingPayout` counts positions already confirmed awake (stake
 * unlocked) whose round has not been claimed yet; `payoutIn` is the time to
 * the earliest of those rounds' end. Before this, an awake position in the
 * current round was shown as "10 SKR on the line" although its stake was free.
 */
export function stakeSummary(
  positions: {
    status: string;
    roundId: number;
    alarmTs?: number;
    followUpAt?: number;
  }[],
  now: number,
) {
  // Only the refresh that read the position can infer a loss. An old
  // snapshot ticking past a deadline says nothing about a pending send.
  const open = positions.filter(
    (p) => p.status === "committed" || p.status === "checked",
  );
  const lost = positions.filter(
    (p) => p.status === "missed" && roundEnd(p.roundId) > now,
  ).length;
  const atRisk = open.length;
  const waiting = positions.filter((p) => p.status === "awake");
  const payoutIn = waiting.length
    ? Math.min(...waiting.map((p) => Math.max(0, roundEnd(p.roundId) - now)))
    : null;
  return { atRisk, awaitingPayout: waiting.length, payoutIn, lost };
}

export function roundEndsIn(now: number) {
  return Math.max(0, roundEnd(roundId(now)) - now);
}

export const LIVE_BOOKING_DAYS = 3;

export function liveHorizon(nowSec: number) {
  const date = new Date(nowSec * 1000);
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const end = new Date(start);
  end.setDate(start.getDate() + LIVE_BOOKING_DAYS);
  return {
    start: Math.floor(start.getTime() / 1000),
    end: Math.floor(end.getTime() / 1000),
  };
}

export function roundIdsBetween(first: number, last: number) {
  const ids: number[] = [];
  for (let id = first; id <= last; id += 1) ids.push(id);
  return ids;
}

export function bookableRoundIds(now: number, taken: number[]) {
  const horizon = liveHorizon(now);
  const takenSet = new Set(taken);
  return roundIdsBetween(roundId(now), roundId(horizon.end - 1)).filter(
    (id) =>
      !takenSet.has(id) && slotBookable(now, id, horizon.start, horizon.end),
  );
}

export function scanRoundIds(now: number) {
  const horizon = liveHorizon(now);
  const first = Math.max(0, roundId(now) - 2);
  const last = roundId(Math.max(now, horizon.end - 1));
  return roundIdsBetween(first, last);
}

export function slotBookable(
  now: number,
  id: number,
  horizonStart: number,
  horizonEnd: number,
) {
  const earliest = Math.max(
    roundStart(id),
    now + MIN_LEAD_SECONDS,
    horizonStart,
  );
  // Matches validateCommit: any alarm before round end is bookable, its
  // wake window may run past it.
  const latest = Math.min(roundEnd(id) - 1, horizonEnd - 1);
  return earliest <= latest;
}

export function roundDistance(now: number, id: number) {
  return id - roundId(now);
}

export function ringDetail(now: number, alarmTs: number, locked: boolean) {
  const rings = formatDuration(Math.max(0, alarmTs - now));
  const head = locked ? "Locked · " : "";
  const distance = roundDistance(now, roundId(alarmTs));
  if (distance <= 0) return `${head}Rings in ${rings}`;
  if (distance === 1) return `${head}Next round · rings in ${rings}`;
  return `${head}${distance} rounds ahead · rings in ${rings}`;
}

export function stakeHint(now: number, alarmRoundId: number, word: string) {
  const left = roundEnd(alarmRoundId) - now;
  if (left <= 0) return `10 ${word} staked in that round`;
  const ends = formatDuration(left);
  const distance = roundDistance(now, alarmRoundId);
  if (distance <= 0) return `10 ${word} staked · this round ends in ${ends}`;
  if (distance === 1)
    return `10 ${word} staked in the next round · ends in ${ends}`;
  return `10 ${word} staked ${distance} rounds ahead · ends in ${ends}`;
}

export function currentRoundLine(now: number, alarmRoundId: number) {
  if (alarmRoundId === roundId(now)) return null;
  const left = roundEnd(roundId(now)) - now;
  if (left <= 0) return null;
  return `This round ends in ${formatDuration(left)}`;
}

export function commitNote(now: number, alarmTs: number, word: string) {
  const distance = roundDistance(now, roundId(alarmTs));
  const ends = formatDuration(Math.max(0, roundEnd(roundId(alarmTs)) - now));
  const where =
    distance <= 0
      ? "This round"
      : distance === 1
        ? "Next round"
        : `${distance} rounds ahead`;
  return `${where} · 10 ${word} · ends in ${ends}. Locks 15 minutes before it rings.`;
}

export function slotSummary(now: number, alarmRoundId: number, word: string) {
  const left = roundEnd(alarmRoundId) - now;
  const ends = left <= 0 ? "closed" : `ends in ${formatDuration(left)}`;
  const distance = roundDistance(now, alarmRoundId);
  const name =
    distance <= 0
      ? "This round"
      : distance === 1
        ? "Next round"
        : `${distance} rounds ahead`;
  return `${name} · 10 ${word} · ${ends}`;
}

type Focusable = { status: number; alarmTs: number; roundId: number };

export function pickLiveFocus<T extends Focusable>(
  items: T[],
  now: number,
  committedStatus = 0,
): T | null {
  if (items.length === 0) return null;
  const byAlarm = (a: T, b: T) => a.alarmTs - b.alarmTs;
  const committed = items.filter((item) => item.status === committedStatus);
  const ringing = committed
    .filter((item) => canCheckIn(now, item.alarmTs))
    .sort(byAlarm);
  if (ringing[0]) return ringing[0];
  const overdue = committed
    .filter((item) => now > item.alarmTs + WAKE_WINDOW_SECONDS)
    .sort(byAlarm);
  if (overdue[0]) return overdue[0];
  const claimable = items
    .filter(
      (item) =>
        item.status !== committedStatus && now >= roundEnd(item.roundId),
    )
    .sort(byAlarm);
  if (claimable[0]) return claimable[0];
  const upcoming = committed.filter((item) => item.alarmTs > now).sort(byAlarm);
  if (upcoming[0]) return upcoming[0];
  return items.slice().sort(byAlarm)[0] ?? null;
}

export function nextAlarm(
  now: number,
  hour: number,
  minute: number,
): { alarmTs: number } | { error: RuleFailure } {
  const start = new Date(now * 1000);
  let lastError: RuleFailure = "Alarm must be at least 1 hour away";
  for (let day = 0; day < 4; day++) {
    const candidate = new Date(start);
    candidate.setDate(start.getDate() + day);
    candidate.setHours(hour, minute, 0, 0);
    const alarmTs = Math.floor(candidate.getTime() / 1000);
    if (alarmTs <= now) continue;
    const error = validateCommit(now, alarmTs);
    if (!error) return { alarmTs };
    lastError = error;
  }
  return { error: lastError };
}

/** A failed booking is retried after this long, so failing rows can't hog the crank. */
export const COMMIT_RETRY_SECONDS = 10 * 60;

export function validAlarmTime(hour: number, minute: number, days: number) {
  return Number.isInteger(hour) && hour >= 0 && hour < 24 &&
    Number.isInteger(minute) && minute >= 0 && minute < 60 &&
    Number.isInteger(days) && days >= 0 && days <= EVERY_DAY;
}

export type CommitRow = {
  bookingUntil?: number;
  enabled: boolean;
  nextTs: number;
  committedTs?: number;
  commitTriedAt?: number;
  /** Occurrence whose booking or cancel result is unknown; settled by reading the chain. */
  checkTs?: number;
  /** An edit is cancelling this booking on-chain until then; don't book meanwhile. */
  editUntil?: number;
};

/**
 * Whether the crank still has to book this challenge on-chain. Booked rows
 * (committedTs === nextTs) and rows that failed in the last few minutes are
 * skipped, so they never crowd out alarms that still need a commit.
 */
export function needsCommit(row: CommitRow, now: number): boolean {
  if (!row.enabled || !Number.isSafeInteger(row.nextTs) || row.nextTs <= 0) return false;
  if ((row.bookingUntil ?? 0) > now || row.nextTs > now + MAX_LEAD_SECONDS) return false;
  if ((row.editUntil ?? 0) > now) return false;
  if (row.nextTs < now + MIN_LEAD_SECONDS) return false;
  if (row.committedTs === row.nextTs) return false;
  if (row.checkTs != null && row.checkTs === row.nextTs) return false;
  if (
    row.commitTriedAt != null &&
    row.commitTriedAt > now - COMMIT_RETRY_SECONDS
  )
    return false;
  return true;
}

/**
 * The phone only keeps the next few occurrences of a repeat armed
 * (OFFLINE_REPEATS + 1). The app reports which ones it armed, and the crank
 * books only those, so a phone that stays closed for a week stops locking
 * SKR once its armed alarms run out instead of losing a stake every day.
 */
/**
 * True while a transaction sent with this lastValidBlockHeight could still
 * land: the chain has not passed that height yet. Without a height (older
 * rows, or no blockhash), the time-based delay is all we have.
 */
export function stillInFlight(lastValidBlockHeight: number | undefined | null, height: number): boolean {
  return lastValidBlockHeight != null && height <= lastValidBlockHeight;
}

/**
 * A booking whose send result is unknown and not yet settled. Its lock may
 * still land, so the schedule must not change: a cancel would find nothing
 * to cancel, and the lock would then land for an alarm the phone no longer
 * rings.
 */
export function bookingUnsettled(row: { nextTs: number; checkTs?: number; checkKind?: "commit" | "cancel" }): boolean {
  return row.checkTs != null && row.checkTs === row.nextTs && row.checkKind !== "cancel";
}

export function phoneArmed(row: { nextTs: number; armed?: number[] }): boolean {
  return row.nextTs > 0 && (row.armed ?? []).includes(row.nextTs);
}

/** needsCommit, and the phone has this occurrence armed. */
export function readyToBook(row: CommitRow & { armed?: number[] }, now: number): boolean {
  return needsCommit(row, now) && phoneArmed(row);
}

/**
 * The armed list to store after the phone reports `reported` (seconds):
 * only occurrences of this schedule, so a stale or forged report can't arm
 * a time the server would never book anyway.
 */
export function armedOccurrences(upcoming: number[], reported: number[]): number[] {
  const seen = new Set(reported);
  return upcoming.filter((ts) => seen.has(ts));
}

/**
 * The program allows one position per wallet per round, so a second
 * challenge in the same round could never be booked and would ring with
 * nothing (or the wrong alarm) at stake.
 *
 * A challenge that has already rung still holds its round: its position
 * lives on chain until the round is claimed, even though the alarm row is
 * now disabled (one-shot) or has rolled to a later day. `committedTs` is
 * the alarm time the crank booked, so any row booked into this round
 * blocks it once that time has passed (a future booking of the row being
 * edited is cancelled by the edit itself).
 */
export function ownerRoundClash(
  alarms: { nextTs: number; enabled: boolean; committedTs?: number | null }[],
  nextTs: number,
  now = 0,
  self?: { committedTs?: number | null } | null,
): boolean {
  if (nextTs <= 0) return false;
  const id = roundId(nextTs);
  const rang = (ts: number | null | undefined) =>
    !!ts && ts > 0 && ts <= now && roundId(ts) === id;
  return (
    rang(self?.committedTs) ||
    alarms.some(
      (alarm) =>
        (alarm.enabled && alarm.nextTs > 0 && roundId(alarm.nextTs) === id) ||
        rang(alarm.committedTs),
    )
  );
}

export const ROUND_CLASH_MESSAGE =
  "You already have a challenge in this round (rounds start at 00:00 and 12:00 UTC), including one that has already rung. Pick a time in the next round.";

/** Short, user-facing reason a crank commit failed (shown on the alarm card). */
export function commitFailureMessage(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  if (/InsufficientVault|0x177d\b|Not enough SKR/i.test(text))
    return "Not enough SKR";
  if (/TooSoon|0x1771\b/i.test(text)) return "Too close to the alarm to book";
  if (/DelegateRequired/i.test(text))
    return "Allow scheduled locks in the vault";
  return "Couldn't book this challenge yet; retrying";
}
