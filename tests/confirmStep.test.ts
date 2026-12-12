// The confirm step after the one-check change: check_in and confirm_awake go
// in one transaction, so there is no follow-up ring to schedule. What is left
// is reading a lone check-in (from an older app) and the chain verdicts.
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  FOLLOW_UP_LAST_CLOSE_SECONDS,
  FOLLOW_UP_MIN_SECONDS,
  FOLLOW_UP_WINDOW_SECONDS,
  isLiveCheckIn,
  pickLiveCheckIn,
  wakeVerdict,
} from '../app/src/wake/followup.ts'
import { mergeOwnerTimes, ownerOfRing, parseStakedMap } from '../app/src/wake/stakedSet.ts'
import * as rules from '../convex/rules.ts'

const A = 'H9tTam8RTPcJ6hNHZwiahfZN43wuchLFPLmPnDeBGnqk'
const B = '6NAXP2vU9yLjdKUXmJrozir7hWqw2xerBRcUSVFrZWgg'
const COMMITTED = 0
const AWAKE = 1
const MISSED = 2
const CHECKED_IN = 3

test('confirm constants match the backend rules', () => {
  assert.equal(FOLLOW_UP_MIN_SECONDS, rules.FOLLOW_UP_MIN_SECONDS)
  assert.equal(FOLLOW_UP_MIN_SECONDS, 0, 'confirm opens at check-in, so both fit in one transaction')
  assert.equal(FOLLOW_UP_WINDOW_SECONDS, rules.FOLLOW_UP_WINDOW_SECONDS)
  assert.equal(FOLLOW_UP_LAST_CLOSE_SECONDS, rules.SETTLE_SPAN_SECONDS)
})

test('a lone check-in can be confirmed from its check-in time to 10 minutes after', () => {
  const now = 1_800_000_000
  const lone = {
    status: CHECKED_IN,
    followUpAt: now,
    roundId: 2,
    alarmTs: now - 200,
  }
  assert.equal(isLiveCheckIn(lone, now), true)
  assert.equal(isLiveCheckIn(lone, now + FOLLOW_UP_WINDOW_SECONDS), true)
  assert.equal(isLiveCheckIn(lone, now + FOLLOW_UP_WINDOW_SECONDS + 1), false)
  // A check-in from before the change (confirm opened later) is not offered early.
  assert.equal(isLiveCheckIn({ ...lone, followUpAt: now + 300 }, now), false)
  assert.equal(isLiveCheckIn({ ...lone, status: AWAKE }, now), false)
  assert.equal(isLiveCheckIn({ ...lone, followUpAt: 0 }, now), false)
  const older = { ...lone, roundId: 1, followUpAt: now - 60 }
  assert.equal(pickLiveCheckIn([lone, older], now), older)
  assert.equal(pickLiveCheckIn([{ ...lone, status: MISSED }], now), null)
})

test('wake verdicts from the chain', () => {
  const ALARM = 1_800_000_000
  const at = (status: number, followUpAt = 0) => ({
    kind: 'position' as const,
    status,
    alarmTs: ALARM,
    followUpAt,
  })
  assert.equal(wakeVerdict({ kind: 'unknown' }, ALARM), 'pending')
  assert.equal(wakeVerdict({ kind: 'none' }, ALARM), 'pending')
  assert.equal(wakeVerdict(at(COMMITTED), ALARM + 600), 'pending')
  assert.equal(wakeVerdict(at(COMMITTED), ALARM + 721), 'missed')
  assert.equal(wakeVerdict(at(CHECKED_IN, ALARM + 100), ALARM + 700), 'checked-in')
  // Just past the window: not a miss until the landing margin has passed.
  assert.equal(wakeVerdict(at(CHECKED_IN, ALARM + 100), ALARM + 701), 'pending')
  assert.equal(wakeVerdict(at(CHECKED_IN, ALARM + 100), ALARM + 821), 'missed')
  assert.equal(wakeVerdict(at(AWAKE), ALARM), 'over')
  assert.equal(wakeVerdict(at(MISSED), ALARM), 'missed')
})

test("syncing one wallet keeps the other wallet's alarms", () => {
  const now = 1_800_000_000
  let state = mergeOwnerTimes({}, A, [now + 100, now + 86_500], now)
  assert.deepEqual(state.all, [now + 100, now + 86_500])
  state = mergeOwnerTimes(state.map, B, [now + 300], now)
  assert.deepEqual(state.all, [now + 100, now + 300, now + 86_500])
  state = mergeOwnerTimes(state.map, A, [now + 200], now)
  assert.deepEqual(state.all, [now + 200, now + 300])
  assert.equal(ownerOfRing(state.map, now + 300), B)
  assert.equal(ownerOfRing(state.map, now + 999), null)
  const later = mergeOwnerTimes(state.map, A, [], now + 10 * 86_400)
  assert.deepEqual(later.map, {})
  assert.deepEqual(parseStakedMap(JSON.stringify(state.map)), state.map)
  assert.deepEqual(parseStakedMap('not json'), {})
  assert.deepEqual(parseStakedMap('{"x":[1.5,-1,"a",7]}'), { x: [7] })
})

test('an unsure send is in flight until its block height passes', () => {
  const { bookingUnsettled, stillInFlight } = rules
  assert.equal(stillInFlight(500, 499), true)
  assert.equal(stillInFlight(500, 500), true)
  assert.equal(stillInFlight(500, 501), false)
  assert.equal(stillInFlight(undefined, 1), false, 'no height: fall back to the time delay')
  assert.equal(bookingUnsettled({ nextTs: 5, checkTs: 5 }), true)
  assert.equal(bookingUnsettled({ nextTs: 5, checkTs: 5, checkKind: 'commit' }), true)
  assert.equal(
    bookingUnsettled({ nextTs: 5, checkTs: 5, checkKind: 'cancel' }),
    false,
    'an unsure cancel can be retried',
  )
  assert.equal(bookingUnsettled({ nextTs: 6, checkTs: 5 }), false)
})

test('activities: the server list, the default and the fallback agree', async () => {
  assert.equal(rules.DEFAULT_ACTIVITY, 'math')
  assert.equal(rules.activityOf('photo'), 'photo')
  assert.equal(rules.activityOf(null), 'math')
  assert.equal(rules.activityOf('Math'), 'math')
  const { readFileSync } = await import('node:fs')
  const validator = readFileSync(new URL('../convex/activityValidator.ts', import.meta.url), 'utf8')
  const listed = [...validator.matchAll(/v\.literal\(["'](\w+)["']\)/g)].map((m) => m[1])
  assert.deepEqual(listed.sort(), [...rules.WAKE_ACTIVITIES].sort())
})
