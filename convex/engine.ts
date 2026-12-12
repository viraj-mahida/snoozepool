import { ConvexError } from 'convex/values'
import {
  STARTING_CREDITS,
  STAKE,
  canCheckIn,
  claimAmount,
  roundEnd,
  roundId,
  WAKE_WINDOW_SECONDS,
  type Outcome,
  type RuleFailure,
} from './rules.ts'

export type Status = 'committed' | 'awake' | 'missed' | 'claimed'

export type Position = {
  id: string
  deviceId: string
  roundId: number
  alarmTs: number
  status: Status
  payout?: number
}

export type MockState = {
  balances: Record<string, number>
  last: Record<string, { delta: number; roundId: number }>
  positions: Position[]
}

export function emptyState(): MockState {
  return { balances: {}, last: {}, positions: [] }
}

function fail(message: RuleFailure): never {
  throw new ConvexError(message)
}

export function balanceOf(state: MockState, deviceId: string): number {
  return state.balances[deviceId] ?? STARTING_CREDITS
}

export function commitAt(state: MockState, deviceId: string, alarmTs: number, now: number, id: string): MockState {
  if (alarmTs <= 0) fail('Alarm time is invalid')
  if (now > alarmTs + WAKE_WINDOW_SECONDS) fail('This alarm is not open')
  const existing = state.positions.find((position) => position.deviceId === deviceId && position.alarmTs === alarmTs)
  if (existing) return state
  const credits = balanceOf(state, deviceId)
  if (credits < STAKE) fail('Not enough mSKR')
  return {
    ...state,
    balances: { ...state.balances, [deviceId]: credits - STAKE },
    positions: [
      ...state.positions,
      { id, deviceId, roundId: roundId(alarmTs), alarmTs, status: 'committed' },
    ],
  }
}

export function cancelAt(state: MockState, deviceId: string, alarmTs: number, now: number): MockState {
  const position = state.positions.find(
    (item) => item.deviceId === deviceId && item.alarmTs === alarmTs && item.status === 'committed',
  )
  if (!position) fail('No alarm to cancel')
  if (now >= position.alarmTs) fail('This alarm already started')
  return {
    ...state,
    balances: { ...state.balances, [deviceId]: balanceOf(state, deviceId) + STAKE },
    positions: state.positions.filter((item) => item.id !== position.id),
  }
}

export function checkInAt(state: MockState, deviceId: string, now: number): MockState {
  const position = state.positions.find(
    (item) => item.deviceId === deviceId && item.status === 'committed' && canCheckIn(now, item.alarmTs),
  )
  if (!position) fail('This alarm is not open')
  return {
    ...state,
    positions: state.positions.map((item) =>
      item.id === position.id ? { ...item, status: 'awake' } : item,
    ),
  }
}

export function stakeMissed(state: MockState, deviceId: string, alarmTs: number, id: string): MockState {
  if (alarmTs <= 0) fail('Alarm time is invalid')
  const existing = state.positions.find((position) => position.deviceId === deviceId && position.alarmTs === alarmTs)
  if (existing) {
    if (existing.status !== 'committed') return state
    return {
      ...state,
      positions: state.positions.map((item) =>
        item.id === existing.id ? { ...item, status: 'missed' as const } : item,
      ),
    }
  }
  const credits = balanceOf(state, deviceId)
  if (credits < STAKE) fail('Not enough mSKR')
  return {
    ...state,
    balances: { ...state.balances, [deviceId]: credits - STAKE },
    positions: [
      ...state.positions,
      { id, deviceId, roundId: roundId(alarmTs), alarmTs, status: 'missed' },
    ],
  }
}

export function missAt(state: MockState, deviceId: string, alarmTs: number, now: number): MockState {
  const position = state.positions.find(
    (item) => item.deviceId === deviceId && item.alarmTs === alarmTs && item.status === 'committed',
  )
  if (!position) fail('This alarm is not open')
  if (now <= alarmTs + WAKE_WINDOW_SECONDS) fail('This alarm is not open')
  return {
    ...state,
    positions: state.positions.map((item) =>
      item.id === position.id ? { ...item, status: 'missed' } : item,
    ),
  }
}

export function settle(state: MockState, id: number, now: number): MockState {
  if (now < roundEnd(id)) fail('Round is still open')
  const positions = state.positions.map((position) => {
    if (position.roundId !== id || position.status !== 'committed') return position
    if (now > position.alarmTs + WAKE_WINDOW_SECONDS) return { ...position, status: 'missed' as const }
    return position
  })
  if (positions.some((position) => position.roundId === id && position.status === 'committed')) {
    return { ...state, positions }
  }

  const inRound = positions.filter((position) => position.roundId === id && position.status !== 'claimed')
  if (inRound.length === 0) return { ...state, positions }

  const awake = inRound.filter((position) => position.status === 'awake').sort((a, b) => a.id.localeCompare(b.id))
  const missedCount = inRound.filter((position) => position.status === 'missed').length
  let awakeClaimed = 0
  const payouts = new Map<string, number>()
  for (const position of inRound) {
    const status = position.status as Outcome
    const amount = claimAmount(status, STAKE, awake.length, missedCount, awakeClaimed)
    if (status === 'awake' && awake.length > 0 && missedCount > 0) awakeClaimed += 1
    payouts.set(position.id, amount)
  }

  const balances = { ...state.balances }
  const last = { ...state.last }
  const deltas: Record<string, number> = {}
  for (const position of inRound) {
    const amount = payouts.get(position.id) ?? 0
    balances[position.deviceId] = (balances[position.deviceId] ?? STARTING_CREDITS) + amount
    deltas[position.deviceId] = (deltas[position.deviceId] ?? 0) + amount - STAKE
  }
  for (const [deviceId, delta] of Object.entries(deltas)) {
    last[deviceId] = { delta, roundId: id }
  }

  return {
    balances,
    last,
    positions: positions.map((position) =>
      payouts.has(position.id) ? { ...position, status: 'claimed', payout: payouts.get(position.id) } : position,
    ),
  }
}
