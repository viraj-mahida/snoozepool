/** Must match the program (WAKE_WINDOW, FOLLOW_UP_WINDOW) and rules.ts. */
const WAKE_WINDOW_SECONDS = 10 * 60
const FOLLOW_UP_WINDOW_SECONDS = 10 * 60

/** 8-byte discriminator + Position::INIT_SPACE (v1 prefix + checked_in_at + follow_up_at + evidence + confirm_evidence). */
export const POSITION_SIZE = 170
export const STATUS_OFFSET = 24
const OWNER_OFFSET = 26
const FOLLOW_UP_AT_OFFSET = 98
export const STATUS_COMMITTED = 0
export const STATUS_CHECKED_IN = 3

export type OpenPosition = {
  roundId: number
  alarmTs: number
  status: number
  followUpAt: number
  owner: Uint8Array
}

/** @deprecated kept for older call sites; same as OpenPosition. */
export type CommittedPosition = OpenPosition

/** Decode a position that can still change (committed or checked in, not yet final). */
export function readOpenPosition(data: Uint8Array): OpenPosition | null {
  if (data.length !== POSITION_SIZE) return null
  const status = data[STATUS_OFFSET]
  if (status !== STATUS_COMMITTED && status !== STATUS_CHECKED_IN) return null
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const roundId = Number(view.getBigUint64(8, true))
  const alarmTs = Number(view.getBigInt64(16, true))
  const followUpAt = Number(view.getBigInt64(FOLLOW_UP_AT_OFFSET, true))
  if (!Number.isSafeInteger(roundId) || !Number.isSafeInteger(alarmTs) || !Number.isSafeInteger(followUpAt)) {
    return null
  }
  return {
    roundId,
    alarmTs,
    status,
    followUpAt,
    owner: data.slice(OWNER_OFFSET, OWNER_OFFSET + 32),
  }
}

/** Only status 0, for callers that want the v1 meaning. */
export function readCommittedPosition(data: Uint8Array): OpenPosition | null {
  const position = readOpenPosition(data)
  return position && position.status === STATUS_COMMITTED ? position : null
}

/** Mirrors `can_finalize_missed` in the program. */
export function isMissable(position: OpenPosition, now: number) {
  if (position.status === STATUS_COMMITTED) return now > position.alarmTs + WAKE_WINDOW_SECONDS
  if (position.status === STATUS_CHECKED_IN) return now > position.followUpAt + FOLLOW_UP_WINDOW_SECONDS
  return false
}

export function missedPositions(accounts: Uint8Array[], now: number): OpenPosition[] {
  const due: OpenPosition[] = []
  for (const data of accounts) {
    const position = readOpenPosition(data)
    if (!position) continue
    if (!isMissable(position, now)) continue
    due.push(position)
  }
  return due
}

export type RoundTally = { lockedCount: number; finalizedCount: number }

/**
 * Rounds whose positions can be claimed now: the round has ended and every
 * locked position is final. An alarm late in a round can keep a position
 * open (check-in, confirm) up to ~20 minutes past round end; claiming
 * before that fails with NotFinal, so the crank must skip such rounds
 * instead of retrying them in a hot loop and starving later rounds.
 */
export function claimableRounds(
  roundIds: number[],
  tallies: Map<number, RoundTally | null>,
  now: number,
  roundSeconds: number,
): Set<number> {
  const out = new Set<number>()
  for (const id of new Set(roundIds)) {
    if (now < (id + 1) * roundSeconds) continue
    const tally = tallies.get(id)
    if (!tally) continue
    if (tally.finalizedCount !== tally.lockedCount) continue
    out.add(id)
  }
  return out
}
