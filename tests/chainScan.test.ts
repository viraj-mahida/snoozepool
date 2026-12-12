import assert from 'node:assert/strict'
import test from 'node:test'
import { claimableRounds, missedPositions, POSITION_SIZE, readCommittedPosition, readOpenPosition } from '../convex/chainScan.ts'

const WAKE_WINDOW_SECONDS = 10 * 60
const FOLLOW_UP_WINDOW_SECONDS = 10 * 60

function position(alarmTs: number, status: number, followUpAt = 0) {
  const data = new Uint8Array(POSITION_SIZE)
  const view = new DataView(data.buffer)
  view.setBigUint64(8, 42n, true)
  view.setBigInt64(16, BigInt(alarmTs), true)
  data[24] = status
  data[26] = 7
  view.setBigInt64(98, BigInt(followUpAt), true)
  return data
}

test('reads a committed position and ignores final statuses', () => {
  const open = readCommittedPosition(position(1_000, 0))
  assert.equal(open?.roundId, 42)
  assert.equal(open?.alarmTs, 1_000)
  assert.equal(open?.owner[0], 7)
  assert.equal(readCommittedPosition(position(1_000, 1)), null)
  assert.equal(readOpenPosition(position(1_000, 2)), null)
  assert.equal(readOpenPosition(position(1_000, 3, 2_000))?.followUpAt, 2_000)
})

test('rejects v1-sized accounts', () => {
  assert.equal(readOpenPosition(new Uint8Array(90)), null)
})

test('selects only alarms whose wake window has closed', () => {
  const now = 5_000
  const due = missedPositions(
    [position(now - WAKE_WINDOW_SECONDS, 0), position(now - WAKE_WINDOW_SECONDS - 1, 0), position(now, 0)],
    now,
  )
  assert.deepEqual(
    due.map((item) => item.alarmTs),
    [now - WAKE_WINDOW_SECONDS - 1],
  )
})

test('checked-in positions are missed only after the follow-up window closes', () => {
  const now = 50_000
  const alarm = now - 3_000
  const due = missedPositions(
    [
      position(alarm, 3, now - FOLLOW_UP_WINDOW_SECONDS),
      position(alarm, 3, now - FOLLOW_UP_WINDOW_SECONDS - 1),
      position(alarm, 3, now + 100),
    ],
    now,
  )
  assert.deepEqual(
    due.map((item) => item.followUpAt),
    [now - FOLLOW_UP_WINDOW_SECONDS - 1],
  )
})

test('claimableRounds skips open and not-yet-final rounds', () => {
  const R = 12 * 60 * 60
  const now = 100 * R + 5 * 60 // five minutes into round 100
  const tallies = new Map([
    [98, { lockedCount: 3, finalizedCount: 3 }],
    // An alarm at round end - 1 s can keep a position open ~40 min past end.
    [99, { lockedCount: 2, finalizedCount: 1 }],
    [100, { lockedCount: 1, finalizedCount: 1 }],
    [97, null],
  ])
  const ready = claimableRounds([98, 98, 99, 100, 97], tallies, now, R)
  assert.deepEqual([...ready], [98])
  tallies.set(99, { lockedCount: 2, finalizedCount: 2 })
  assert.deepEqual([...claimableRounds([99], tallies, now, R)], [99])
})
