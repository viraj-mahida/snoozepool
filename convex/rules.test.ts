import assert from 'node:assert/strict'
import test from 'node:test'
import { cancelAt, checkInAt, commitAt, emptyState, settle } from './engine.ts'
import {
  CANCEL_CUTOFF_SECONDS,
  MIN_LEAD_SECONDS,
  ROUND_SECONDS,
  WAKE_WINDOW_SECONDS,
  alarmAt,
  bookableRoundIds,
  canCancel,
  canCheckIn,
  claimAmount,
  liveClaimAmount,
  currentRoundLine,
  liveHorizon,
  pickLiveFocus,
  ringDetail,
  roundEnd,
  roundId,
  stakeSummary,
  scanRoundIds,
  slotBookable,
  stakeHint,
  validateCommit,
} from './rules.ts'

const round = 10
const start = round * ROUND_SECONDS
const alarm = start + 4 * 60 * 60

test('alarmAt keeps the chosen date', () => {
  const chosen = new Date(2026, 9, 14, 9, 30, 0, 0)
  const now = Math.floor(new Date(2026, 9, 13, 8, 0, 0, 0).getTime() / 1000)
  const result = alarmAt(now, 2026, 9, 14, 9, 30)
  assert.equal('alarmTs' in result ? result.alarmTs : 0, Math.floor(chosen.getTime() / 1000))

  const tooSoon = alarmAt(Math.floor(chosen.getTime() / 1000) - 30 * 60, 2026, 9, 14, 9, 30)
  assert.equal('error' in tooSoon ? tooSoon.error : null, 'Alarm must be at least 1 hour away')
})

test('commit requires one hour; an alarm in the last minutes of a round is fine', () => {
  assert.equal(validateCommit(alarm - MIN_LEAD_SECONDS + 1, alarm), 'Alarm must be at least 1 hour away')
  assert.equal(validateCommit(alarm - MIN_LEAD_SECONDS, alarm), null)
  // e.g. 05:25 IST, five minutes before the 00:00 UTC round boundary.
  const late = roundEnd(round) - 5 * 60
  assert.equal(validateCommit(late - MIN_LEAD_SECONDS - 10, late), null)
  assert.ok(late + WAKE_WINDOW_SECONDS > roundEnd(round))
})

test('cancel closes at 15 minutes and check-in includes both ends', () => {
  assert.equal(canCancel(alarm - CANCEL_CUTOFF_SECONDS - 1, alarm), true)
  assert.equal(canCancel(alarm - CANCEL_CUTOFF_SECONDS, alarm), false)
  assert.equal(canCheckIn(alarm - 1, alarm), false)
  assert.equal(canCheckIn(alarm, alarm), true)
  assert.equal(canCheckIn(alarm + WAKE_WINDOW_SECONDS, alarm), true)
  assert.equal(canCheckIn(alarm + WAKE_WINDOW_SECONDS + 1, alarm), false)
})

test('payout refunds a clean round and splits a mixed round', () => {
  assert.equal(claimAmount('awake', 10, 3, 0, 0), 10)
  assert.equal(claimAmount('missed', 10, 0, 2, 0), 10)
  assert.equal(claimAmount('awake', 10, 3, 1, 0), 13)
  assert.equal(claimAmount('awake', 10, 3, 1, 1), 13)
  assert.equal(claimAmount('awake', 10, 3, 1, 2), 14)
  assert.equal(claimAmount('missed', 10, 3, 1, 0), 0)
})

test('live payout keeps the winner stake in the vault', () => {
  assert.equal(liveClaimAmount('awake', 10, 3, 0, 0), 0)
  assert.equal(liveClaimAmount('missed', 10, 0, 2, 0), 10)
  assert.equal(liveClaimAmount('awake', 10, 3, 1, 0), 3)
  assert.equal(liveClaimAmount('awake', 10, 3, 1, 1), 3)
  assert.equal(liveClaimAmount('awake', 10, 3, 1, 2), 4)
  assert.equal(liveClaimAmount('missed', 10, 3, 1, 0), 0)
})

test('a player can keep several alarms and cancel one before it rings', () => {
  const now = alarm - 30 * 60
  let state = commitAt(emptyState(), 'phone', alarm, now, 'a')
  state = commitAt(state, 'phone', alarm + 3600, now, 'b')
  assert.equal(state.balances.phone, 80)
  assert.equal(state.positions.length, 2)
  const again = commitAt(state, 'phone', alarm, now, 'c')
  assert.equal(again.positions.length, 2)
  state = cancelAt(state, 'phone', alarm, now)
  assert.equal(state.balances.phone, 90)
  assert.throws(() => cancelAt(state, 'phone', alarm + 3600, alarm + 3600 + 1), /already started/)
})

const horizonRound = 4_000
const horizonStart = horizonRound * ROUND_SECONDS
const horizonNow = horizonStart + 4 * 60 * 60 + 41 * 60
const horizonAlarm = horizonNow + 12 * 60 * 60 + 32 * 60

test('an alarm past this round is staked in the next one', () => {
  assert.equal(roundEnd(horizonRound) - horizonNow, 7 * 3600 + 19 * 60)
  assert.equal(roundId(horizonAlarm), horizonRound + 1)
  assert.equal(ringDetail(horizonNow, horizonAlarm, false), 'Next round · rings in 12h 32m')
  assert.equal(stakeHint(horizonNow, roundId(horizonAlarm), 'SKR'), '10 SKR staked in the next round · ends in 19h 19m')
  assert.equal(currentRoundLine(horizonNow, roundId(horizonAlarm)), 'This round ends in 7h 19m')
  assert.equal(stakeHint(horizonNow, horizonRound, 'credits'), '10 credits staked · this round ends in 7h 19m')
  assert.equal(currentRoundLine(horizonNow, horizonRound), null)
})

test('a live slot stays open while an alarm still fits before round end', () => {
  const windowStart = horizonStart
  const windowEnd = horizonStart + 3 * 24 * 60 * 60
  assert.equal(slotBookable(horizonNow, horizonRound, windowStart, windowEnd), true)
  assert.equal(slotBookable(horizonNow, horizonRound + 1, windowStart, windowEnd), true)
  assert.equal(slotBookable(roundEnd(horizonRound) - 20 * 60, horizonRound, windowStart, windowEnd), false)
  // An hour and five minutes before round end, the last 5 minutes are still bookable.
  assert.equal(slotBookable(roundEnd(horizonRound) - 65 * 60, horizonRound, windowStart, windowEnd), true)
})

test('live booking is one open slot per round through the day after tomorrow', () => {
  const horizon = liveHorizon(horizonNow)
  const startDay = new Date(horizon.start * 1000)
  const endDay = new Date(horizon.end * 1000)
  endDay.setDate(endDay.getDate() - 3)
  assert.equal(endDay.getFullYear(), startDay.getFullYear())
  assert.equal(endDay.getMonth(), startDay.getMonth())
  assert.equal(endDay.getDate(), startDay.getDate())
  const open = bookableRoundIds(horizonNow, [horizonRound + 1])
  assert.equal(open.includes(horizonRound + 1), false)
  assert.equal(open.includes(horizonRound), true)
  const scanned = scanRoundIds(horizonNow)
  assert.equal(scanned[0], horizonRound - 2)
  assert.equal(scanned[scanned.length - 1], roundId(horizon.end - 1))
})

test('the live home focuses the alarm that needs a person first', () => {
  const upcoming = { status: 0, alarmTs: horizonAlarm, roundId: horizonRound + 1 }
  const ringing = { status: 0, alarmTs: horizonNow, roundId: horizonRound }
  const missed = { status: 0, alarmTs: horizonNow - 20 * 60, roundId: horizonRound }
  assert.equal(pickLiveFocus([upcoming, ringing], horizonNow)?.alarmTs, horizonNow)
  assert.equal(pickLiveFocus([upcoming, missed], horizonNow)?.alarmTs, missed.alarmTs)
  assert.equal(pickLiveFocus([upcoming], horizonNow)?.alarmTs, horizonAlarm)
})

test('settlement pays winners from sleepers', () => {
  const now = alarm - MIN_LEAD_SECONDS
  let state = emptyState()
  state = commitAt(state, 'awake', alarm, now, 'awake')
  state = commitAt(state, 'asleep', alarm, now, 'asleep')
  state = checkInAt(state, 'awake', alarm + 30)
  state = settle(state, round, roundEnd(round))
  assert.equal(state.balances.awake, 110)
  assert.equal(state.balances.asleep, 90)
  assert.equal(state.last.awake.delta, 10)
  assert.equal(state.last.asleep.delta, -10)
  assert.equal(state.positions.every((position) => position.status === 'claimed'), true)
})

test('a booked challenge is locked from 15 minutes before until its window ends', async () => {
  const { challengeLocked, CANCEL_CUTOFF_SECONDS: cutoff, WAKE_WINDOW_SECONDS: wake } = await import('./rules.ts')
  const at = 1_800_000_000
  const booked = { nextTs: at, committedTs: at }
  assert.equal(challengeLocked(booked, at - cutoff - 1), false) // still cancellable
  assert.equal(challengeLocked(booked, at - cutoff), true)
  assert.equal(challengeLocked(booked, at + wake), true)
  assert.equal(challengeLocked(booked, at + wake + 1), false)
  // Not booked on-chain (or booked for an older time): nothing to protect.
  assert.equal(challengeLocked({ nextTs: at }, at - 60), false)
  assert.equal(challengeLocked({ nextTs: at, committedTs: at - 86_400 }, at - 60), false)
  assert.equal(challengeLocked({ nextTs: 0, committedTs: 0 }, at), false)
})

test('editor lead notice: a booked challenge inside its lock says locked, not "less than an hour away"', async () => {
  const { editorLeadNotice, CANCEL_CUTOFF_SECONDS: cutoff, WAKE_WINDOW_SECONDS: wake } = await import('./rules.ts')
  const nextTs = 1_792_631_700
  const booked = { nextTs, committedTs: nextTs }
  assert.deepEqual(editorLeadNotice(booked, 540, nextTs - 540), { kind: 'locked', ringsIn: 540 })
  assert.deepEqual(editorLeadNotice(booked, null, nextTs + 60), { kind: 'locked', ringsIn: 0 })
  // Before the cutoff it can still be changed: the usual "soon" hint.
  assert.deepEqual(editorLeadNotice(booked, cutoff + 60, nextTs - cutoff - 60), { kind: 'soon' })
  // Not booked yet (or booked for an older ring): never "locked".
  assert.deepEqual(editorLeadNotice({ nextTs, committedTs: null }, 540, nextTs - 540), { kind: 'soon' })
  assert.equal(editorLeadNotice(booked, null, nextTs + wake + 1), null)
  assert.equal(editorLeadNotice(null, 2 * 60 * 60, nextTs), null)
})

test('stakeSummary: an awake position is waiting for payout, not on the line', () => {
  const r = roundId(1_792_000_000)
  const now = roundEnd(r) - 3600
  const awakeToday = { status: 'awake', roundId: r }
  const bookedTomorrow = { status: 'committed', roundId: r + 2 }
  assert.deepEqual(stakeSummary([awakeToday, bookedTomorrow], now), { atRisk: 1, awaitingPayout: 1, payoutIn: 3600, lost: 0 })
  assert.deepEqual(stakeSummary([awakeToday], now), { atRisk: 0, awaitingPayout: 1, payoutIn: 3600, lost: 0 })
  assert.deepEqual(stakeSummary([{ status: 'checked', roundId: r }, { status: 'missed', roundId: r }], now), {
    atRisk: 1,
    awaitingPayout: 0,
    payoutIn: null,
    lost: 1,
  })
  assert.deepEqual(stakeSummary([], now), { atRisk: 0, awaitingPayout: 0, payoutIn: null, lost: 0 })
})

test('stakeSummary: ticking past either deadline cannot turn a stale read into a loss', () => {
  const r = roundId(1_792_000_000)
  const now = roundEnd(r) - 3600
  const noShow = { status: 'committed', roundId: r, alarmTs: now - 601 }
  const ringingNow = { status: 'committed', roundId: r, alarmTs: now - 60 }
  const dozer = { status: 'checked', roundId: r, alarmTs: now - 1800, followUpAt: now - 601 }
  const waitingFollowUp = { status: 'checked', roundId: r, alarmTs: now - 300, followUpAt: now + 300 }
  assert.deepEqual(stakeSummary([noShow, dozer], now + 300), { atRisk: 2, awaitingPayout: 0, payoutIn: null, lost: 0 })
  assert.deepEqual(stakeSummary([ringingNow, waitingFollowUp, { ...noShow, status: 'missed' }], now), {
    atRisk: 2,
    awaitingPayout: 0,
    payoutIn: null,
    lost: 1,
  })
})
