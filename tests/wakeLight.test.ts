import assert from 'node:assert/strict'
import test from 'node:test'
import {
  LIGHT_BASELINE_MS,
  LIGHT_HOLD_MS,
  LIGHT_MAX_TARGET_LUX,
  LIGHT_MIN_LUX,
  lightTarget,
  lightView,
  startLightTrack,
  stepLight,
  type LightTrack,
} from '../app/src/wake/light.ts'
import { activitySentence, missionPlan, resolveActivity } from '../app/src/wake/missions.ts'

/** Feed [atMs, lux] readings, starting the track at 0. */
function run(readings: [number, number][]): LightTrack {
  let track = startLightTrack(0)
  for (const [at, lux] of readings) track = stepLight(track, lux, at)
  return track
}

/** A reading every 200 ms from `from` to `to` at a fixed lux. */
function span(from: number, to: number, lux: number): [number, number][] {
  const out: [number, number][] = []
  for (let at = from; at <= to; at += 200) out.push([at, lux])
  return out
}

test('target is 4x the baseline, clamped to 50..300 lux', () => {
  assert.equal(lightTarget(0), LIGHT_MIN_LUX)
  assert.equal(lightTarget(5), LIGHT_MIN_LUX)
  assert.equal(lightTarget(40), 160)
  assert.equal(lightTarget(200), LIGHT_MAX_TARGET_LUX)
  assert.equal(lightTarget(Number.NaN), LIGHT_MIN_LUX)
  assert.equal(lightTarget(-3), LIGHT_MIN_LUX)
})

test('dark bedroom then a lamp held for 3 s passes', () => {
  const track = run([...span(0, 2000, 2), ...span(2200, 6000, 120)])
  assert.equal(track.done, true)
  assert.equal(track.baseline, 2)
  assert.equal(track.peak, 120)
})

test('staying in the dark never passes', () => {
  const track = run(span(0, 120_000, 3))
  assert.equal(track.done, false)
  assert.equal(lightView(track, 3, 120_000).phase, 'dark')
})

test('a flash shorter than the hold resets and does not count', () => {
  const track = run([
    ...span(0, 2000, 1),
    ...span(2200, 2200 + LIGHT_HOLD_MS - 400, 400),
    ...span(2200 + LIGHT_HOLD_MS, 9000, 1),
  ])
  assert.equal(track.done, false)
  assert.equal(track.holdSinceMs, null)
})

test('covering the sensor at the start does not lower the bar below the brightest baseline reading', () => {
  // Dim lamp already on (30 lux), sensor covered for part of the baseline window.
  const track = run([[0, 0], [400, 0], [800, 30], [1200, 0], ...span(1600, 8000, 60)])
  assert.equal(track.baseline, 30)
  assert.equal(lightTarget(30), 120)
  assert.equal(track.done, false, '60 lux is not 4x a 30 lux room')
})

test('an already bright room only needs the phone held face up', () => {
  const track = run(span(0, LIGHT_BASELINE_MS + LIGHT_HOLD_MS + 400, 900))
  assert.equal(track.done, true)
})

test('no readings yet keeps the mission in the reading phase until the window closes', () => {
  let track = run([
    [0, -1],
    [1000, -1],
  ])
  assert.equal(track.baselineDone, false)
  assert.equal(lightView(track, -1, 1000).phase, 'reading')
  track = stepLight(track, -1, 5000)
  assert.equal(track.baselineDone, true)
  assert.equal(lightView(track, -1, 5000).phase, 'dark')
})

test('a silent sensor then a lamp: the lamp is judged, not taken as the baseline', () => {
  // On-change sensors may say nothing while the room is steady.
  const track = run([[0, -1], [800, -1], [1600, -1], ...span(4000, 8000, 120)])
  assert.equal(track.baseline, 0)
  assert.equal(track.done, true)
})

test('view reports hold progress', () => {
  let track = run([...span(0, 1600, 0), [2000, 100]])
  const view = lightView(track, 100, 2000 + LIGHT_HOLD_MS / 2)
  assert.equal(view.phase, 'holding')
  assert.equal(view.fraction, 0.5)
  track = stepLight(track, 100, 2000 + LIGHT_HOLD_MS)
  assert.equal(lightView(track, 100, 2000 + LIGHT_HOLD_MS).phase, 'done')
})

test('lights on only runs when the phone has a light sensor', () => {
  const support = { motion: true, hasCode: true, hasPhoto: true, light: true }
  assert.equal(resolveActivity('light', support), 'light')
  assert.equal(resolveActivity('light', { ...support, light: false }), 'math')
  assert.equal(activitySentence('light', true), 'Switch a light on, then sign once')
  assert.deepEqual(missionPlan({ staked: true, activity: 'light' }).missions, ['light'])
})
