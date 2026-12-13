import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { canonicalJson, evidenceDigest, sha256, toHex, utf8, type WakeEvidence } from '../app/src/wake/evidence.ts'
import { missionPlan, walkProgress } from '../app/src/wake/missions.ts'
import { makeHardProblem, makeWakeProblems } from '../app/src/wake/math.ts'

const nodeSha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

test('sha256 matches node:crypto across padding boundaries', () => {
  for (const length of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000]) {
    const bytes = new Uint8Array(length).map((_, i) => (i * 31 + 7) & 0xff)
    assert.equal(toHex(sha256(bytes)), nodeSha(bytes), `length ${length}`)
  }
  assert.equal(toHex(sha256(utf8('abc'))), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
})

test('canonical json sorts keys so the digest is stable', () => {
  assert.equal(canonicalJson({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: null } }), '{"a":{"c":null,"d":[1,{"y":2,"z":1}]},"b":1}')
  const evidence: WakeEvidence = {
    v: 3,
    stage: 'wake',
    activity: 'walk',
    fellBack: false,
    alarmTs: 1_800_000_000,
    roundId: 41_666,
    wallet: 'So11111111111111111111111111111111111111112',
    startedAtMs: 1,
    solvedAtMs: 2,
    math: { solved: 3, wrong: 1, level: 'hard' },
    motion: { available: true, steps: 22, shakes: 0, medianStepMs: 540, elapsedMs: 15_000 },
    integrity: { gestureServices: 0, adbEnabled: false, developerOptions: false, autoTime: true, emulator: false },
    clockSkewSec: 2,
    missions: ['steps'],
    extra: null,
    nonce: '00',
  }
  const digest = evidenceDigest(evidence)
  assert.equal(digest.length, 32)
  const reordered = JSON.parse(JSON.stringify({ ...evidence, nonce: '00' })) as WakeEvidence
  assert.deepEqual(evidenceDigest(reordered), digest)
  assert.notDeepEqual(evidenceDigest({ ...evidence, nonce: '01' }), digest)
})

test('mission plans: one activity, nothing added on top, no integrity gate', () => {
  assert.deepEqual(missionPlan({ staked: true, activity: 'walk', practiceLevel: 'hard' }), {
    missions: ['steps'],
    steps: 20,
    problems: 0,
    level: 'hard',
  })
  assert.deepEqual(missionPlan({ staked: true }), { missions: ['math'], steps: 0, problems: 3, level: 'easy' })
  // Hard mode sets the walk and sums for free alarms and SKR challenges alike.
  assert.equal(missionPlan({ staked: false, activity: 'walk' }).steps, 12)
  assert.equal(missionPlan({ staked: false, activity: 'walk', practiceLevel: 'hard' }).steps, 20)
  assert.equal(missionPlan({ staked: false, activity: 'math', practiceLevel: 'hard' }).level, 'hard')
  assert.equal(missionPlan({ staked: true, activity: 'math', practiceLevel: 'easy' }).level, 'easy')
  assert.equal(missionPlan({ staked: true, activity: 'math', practiceLevel: 'hard' }).level, 'hard')
  assert.equal(missionPlan({ staked: true, activity: 'walk', practiceLevel: 'easy' }).steps, 12)
})

test('walking progress ignores shaking', () => {
  const base = { available: true, medianStepMs: 500, energy: 1, peak: 3, elapsedMs: 10_000 }
  assert.equal(walkProgress({ ...base, steps: 20, shakes: 0 }, 20).done, true)
  assert.equal(walkProgress({ ...base, steps: 12, shakes: 0 }, 20).done, false)
  const shaken = walkProgress({ ...base, steps: 20, shakes: 80 }, 20)
  assert.equal(shaken.shaking, true)
  assert.equal(shaken.done, false)
})

test('hard problems are two-digit and never negative', () => {
  for (let i = 0; i < 500; i += 1) {
    const problem = makeHardProblem()
    assert.ok(problem.answer >= 10 && problem.answer <= 98, `${problem.a}${problem.op}${problem.b}`)
  }
  assert.equal(new Set(makeWakeProblems(5, Math.random, 'hard').map((p) => `${p.a}${p.op}${p.b}`)).size, 5)
})

test('clock helpers honour the cluster clock skew', async () => {
  const { chainTime, clockSkewSeconds } = await import('../app/src/wake/followup.ts')
  const now = 1_800_000_000
  assert.equal(chainTime(now, 7), now - 7)
  assert.equal(chainTime(now, null), now)
  assert.equal(clockSkewSeconds(now * 1000 + 400, now), 0)
  assert.equal(clockSkewSeconds((now + 13) * 1000, now), 13)
  assert.equal(clockSkewSeconds((now - 30) * 1000 - 600, now), -31)
})

test('staked ring follows the cluster clock, within a sane skew bound', async () => {
  const { stakedRingAtMs, stakedRingSkewMs, MAX_RING_SKEW_SECONDS } = await import('../app/src/wake/followup.ts')
  const alarmTs = 1_761_095_700
  // Unknown skew: ring on the phone clock.
  assert.equal(stakedRingAtMs(alarmTs, null), alarmTs * 1000)
  assert.equal(stakedRingAtMs(alarmTs, undefined), alarmTs * 1000)
  // Phone 90 s ahead of the cluster: alarm_ts arrives 90 s later by the phone.
  assert.equal(stakedRingAtMs(alarmTs, 90), (alarmTs + 90) * 1000)
  // Phone 4 min behind: ring 4 min earlier by the phone (on time for the chain).
  assert.equal(stakedRingAtMs(alarmTs, -240), (alarmTs - 240) * 1000)
  // Implausible readings fall back to the phone clock instead of moving the ring by hours.
  assert.equal(stakedRingSkewMs(MAX_RING_SKEW_SECONDS + 1), 0)
  assert.equal(stakedRingSkewMs(-(MAX_RING_SKEW_SECONDS + 1)), 0)
  assert.equal(stakedRingSkewMs(Number.NaN), 0)
  assert.equal(stakedRingSkewMs(MAX_RING_SKEW_SECONDS), MAX_RING_SKEW_SECONDS * 1000)
  // Fractional skews round to whole seconds (block times are whole seconds).
  assert.equal(stakedRingSkewMs(2.6), 3000)
})

test('staked skew follows a phone clock change made after it was measured', async () => {
  const { carriedSkewMs, MAX_RING_SKEW_SECONDS } = await import('../app/src/wake/followup.ts')
  const base = 1_792_000_000_000
  // Measured +30 min fast; user then sets the clock back 30 min: skew is now 0.
  assert.equal(carriedSkewMs(1_800_000, base, base - 1_800_000, true), 0)
  // Emulator cold-booted 2m39s behind, measured skew from before stays stale
  // until re-measured; a clock set *after* measuring is carried.
  assert.equal(carriedSkewMs(3_000, base, base - 159_000, true), -156_000)
  // Sub-second read jitter is ignored.
  assert.equal(carriedSkewMs(3_000, base, base + 400, true), 3_000)
  // Different boot (elapsedRealtime restarted) or no base stored: keep the measured skew.
  assert.equal(carriedSkewMs(3_000, base, base - 159_000, false), 3_000)
  assert.equal(carriedSkewMs(3_000, null, base - 159_000, true), 3_000)
  // Implausible result falls back to the phone clock.
  assert.equal(carriedSkewMs(0, base, base + (MAX_RING_SKEW_SECONDS + 1) * 1000, true), 0)
})

test('staked skew carry is wired natively and matches the TS mirror', async () => {
  const { readFileSync } = await import('node:fs')
  const { CLOCK_SET_MIN_MS } = await import('../app/src/wake/followup.ts')
  const dir = '../app/modules/wakepool-alarm/android/src/main/java/expo/modules/wakepoolalarm/'
  const kt = readFileSync(new URL(dir + 'AlarmScheduler.kt', import.meta.url), 'utf8')
  const m = kt.match(/CLOCK_SET_MIN_MS = ([\d_]+)L/)
  assert.ok(m)
  assert.equal(Number(m[1].replace(/_/g, '')), CLOCK_SET_MIN_MS)
  // Measured with a wall-clock base + boot count; reschedule (TIME_SET) goes through trigger().
  assert.match(kt, /putLong\(AlarmStore\.KEY_STAKED_SKEW_BASE, wallBaseMs\(\)\)/)
  assert.match(kt, /putInt\(AlarmStore\.KEY_STAKED_SKEW_BOOT, bootCount\(context\)\)/)
  assert.match(kt, /POOL_STAKED\) time \+ stakedSkew\(context\)/)
  const receiver = readFileSync(new URL(dir + 'AlarmReceiver.kt', import.meta.url), 'utf8')
  assert.match(receiver, /ACTION_TIME_CHANGED[\s\S]*?AlarmScheduler\.reschedule\(context\)/)
})

test('MAX_RING_SKEW matches AlarmScheduler.kt', async () => {
  const { readFileSync } = await import('node:fs')
  const { MAX_RING_SKEW_SECONDS } = await import('../app/src/wake/followup.ts')
  const kt = readFileSync(
    new URL('../app/modules/wakepool-alarm/android/src/main/java/expo/modules/wakepoolalarm/AlarmScheduler.kt', import.meta.url),
    'utf8',
  )
  const match = kt.match(/MAX_RING_SKEW_MS = (\d+) \* 60 \* 60_000L/)
  assert.ok(match, 'MAX_RING_SKEW_MS not found')
  assert.equal(Number(match[1]) * 3600, MAX_RING_SKEW_SECONDS)
})

test('a ring the process died in is resumed after reboot / app update, not lost', async () => {
  const { ringToResume, wakeOpenUntilMs, RING_WAKE_WINDOW_SECONDS } = await import('../app/src/wake/followup.ts')
  const ringAt = 1_792_716_183_000
  const until = wakeOpenUntilMs(ringAt)
  assert.equal(until - ringAt, RING_WAKE_WINDOW_SECONDS * 1000)
  assert.equal(ringToResume(0, ringAt, false), 'none')
  // Phone rebooted 3 min into the ring: ring again.
  assert.equal(ringToResume(until, ringAt + 3 * 60_000, false), 'ring')
  assert.equal(ringToResume(until, ringAt + 3 * 60_000, true), 'running')
  // Came back after the window: clean the leftover, don't ring.
  assert.equal(ringToResume(until, until, false), 'cleanup')
  assert.equal(ringToResume(until, until + 1, false), 'cleanup')
})

test('native ring resume is wired: fire() marks the ring open, endWake() closes it, boot/update resume it', async () => {
  const { readFileSync } = await import('node:fs')
  const { RING_WAKE_WINDOW_SECONDS } = await import('../app/src/wake/followup.ts')
  const dir = '../app/modules/wakepool-alarm/android/src/main/java/expo/modules/wakepoolalarm/'
  const read = (name: string) => readFileSync(new URL(dir + name, import.meta.url), 'utf8')
  const scheduler = read('AlarmScheduler.kt')
  const receiver = read('AlarmReceiver.kt')
  const window = scheduler.match(/WAKE_WINDOW_MS = (\d+) \* 60_000L/)
  assert.ok(window, 'WAKE_WINDOW_MS not found')
  assert.equal(Number(window[1]) * 60, RING_WAKE_WINDOW_SECONDS)
  const body = (name: string) => {
    const start = scheduler.indexOf(`fun ${name}(`)
    assert.ok(start >= 0, `${name} not found`)
    const next = scheduler.indexOf('\n  fun ', start + 1)
    return scheduler.slice(start, next < 0 ? undefined : next)
  }
  // Both the wake and the follow-up branch of fire() record the open window.
  assert.equal(body('fire').split('KEY_RING_OPEN_UNTIL').length - 1, 2)
  assert.match(body('endWake'), /remove\(AlarmStore\.KEY_RING_OPEN_UNTIL\)/)
  // Process-restart broadcasts resume; clock changes (process alive) must not re-ring a mission.
  const restart = receiver.slice(receiver.indexOf('ACTION_BOOT_COMPLETED'), receiver.indexOf('ACTION_TIME_CHANGED'))
  assert.match(restart, /ACTION_MY_PACKAGE_REPLACED/)
  assert.match(restart, /resumeOpenRing/)
  const clock = receiver.slice(receiver.indexOf('ACTION_TIME_CHANGED'), receiver.indexOf('ACTION_FIRE'))
  assert.doesNotMatch(clock, /resumeOpenRing/)
})

test('a free alarm that fires during another wake mission is absorbed; a staked one never is', async () => {
  const { freeRingAbsorbed } = await import('../app/src/wake/followup.ts')
  const now = 1_792_716_183_000
  const until = now + 4 * 60_000
  assert.equal(freeRingAbsorbed('practice', true, until, now), true)
  // Staked alarms always ring: they are the ones that cost money.
  assert.equal(freeRingAbsorbed('staked', true, until, now), false)
  // No mission open, or a leftover from an abandoned flow (expired): ring normally.
  assert.equal(freeRingAbsorbed('practice', false, until, now), false)
  assert.equal(freeRingAbsorbed('practice', true, now, now), false)
  assert.equal(freeRingAbsorbed('practice', true, 0, now), false)
})

test('native fire() absorbs a free alarm during an open mission before touching the ring state', async () => {
  const { readFileSync } = await import('node:fs')
  const dir = '../app/modules/wakepool-alarm/android/src/main/java/expo/modules/wakepoolalarm/'
  const scheduler = readFileSync(new URL(dir + 'AlarmScheduler.kt', import.meta.url), 'utf8')
  const start = scheduler.indexOf('fun fire(')
  const fire = scheduler.slice(start, scheduler.indexOf('\n  fun ', start + 1))
  const absorb = fire.indexOf('if (pool == POOL_PRACTICE && missionOpen)')
  assert.ok(absorb > 0, 'absorb branch not found in fire()')
  assert.match(fire, /KEY_CHALLENGE_UNTIL, 0L\) > now/)
  // It must return before the ring state is reset and before the ring service starts.
  const branch = fire.slice(absorb, fire.indexOf('\n    }\n', absorb))
  assert.match(branch, /return/)
  assert.doesNotMatch(branch, /AlarmRingService\.start/)
  assert.ok(absorb < fire.indexOf('cancelIdle(context)'), 'absorb must run before the fresh-wake reset')
  assert.ok(absorb < fire.indexOf('KEY_RING_KIND, KIND_WAKE'))
})

test('reliability checklist: Do Not Disturb "Total silence" is flagged', async () => {
  const { dndBlocksAlarms, dndRow, INTERRUPTION_FILTER: F } = await import('../app/src/wake/reliability.ts')
  assert.equal(dndBlocksAlarms(F.ALL, true, 34), false)
  assert.equal(dndBlocksAlarms(F.ALARMS, false, 34), false)
  assert.equal(dndBlocksAlarms(F.NONE, true, 34), true)
  assert.equal(dndBlocksAlarms(F.PRIORITY, true, 34), false)
  assert.equal(dndBlocksAlarms(F.PRIORITY, false, 34), true)
  // Before Android 9 alarms always passed Priority only.
  assert.equal(dndBlocksAlarms(F.PRIORITY, false, 27), false)
  assert.equal(dndRow(true).ok, false)
  assert.match(dndRow(true).detail, /Total silence/)
  assert.equal(dndRow(false).ok, true)
  assert.equal(dndRow(false).okLabel, 'OK')
  assert.match(dndRow(false).detail, /Bedtime/)
  // The native check mirrors the same rules and is exposed to JS.
  const { readFileSync } = await import('node:fs')
  const dir = '../app/modules/wakepool-alarm/android/src/main/java/expo/modules/wakepoolalarm/'
  const perms = readFileSync(new URL(dir + 'AlarmPermissions.kt', import.meta.url), 'utf8')
  assert.match(perms, /"dndBlocksAlarms" to dndBlocksAlarms\(context\)/)
  assert.match(perms, /INTERRUPTION_FILTER_NONE -> true/)
  assert.match(perms, /PRIORITY_CATEGORY_ALARMS\) == 0/)
  const list = readFileSync(new URL('../app/src/components/PermissionList.tsx', import.meta.url), 'utf8')
  assert.match(list, /dndRow\(status\.dndBlocksAlarms\)/)
})

test('late rings: parsed from the native log, boot rings and acknowledged ones ignored', async () => {
  const { parseRingLog, lateRings, lateRingRow, LATE_RING_MS } = await import('../app/src/wake/reliability.ts')
  const day = 86_400_000
  const now = 1_793_283_000_000
  const raw = [
    `${now - 3 * day}:${now - 3 * day + 4 * 60_000}:wake:0`, // 4 min late
    `${now - 2 * day}:${now - 2 * day + 2_000}:wake:0`, // on time
    `${now - day}:${now - day + 20 * 60_000}:wake:1`, // right after boot: phone was off
    `${now - 20 * day}:${now - 20 * day + 9 * 60_000}:followup:0`, // too old
    `${now - 3600_000}:${now - 3600_000 + LATE_RING_MS}:followup:0`, // exactly at the line
    'junk',
    '12:abc:wake:0',
    `${now}:${now}:snooze:0`,
  ].join(',')
  const log = parseRingLog(raw)
  assert.equal(log.length, 5)
  assert.equal(parseRingLog(42).length, 0)
  assert.equal(parseRingLog('1:2:wake:0,'.repeat(500)).length, 0, 'oversized log is ignored')

  const late = lateRings(log, now)
  assert.deepEqual(late, { count: 2, worstMs: 4 * 60_000, lastDueMs: now - 3600_000 })
  assert.equal(lateRings(log, now, now - 2 * 3600_000)?.count, 1, 'acknowledged rings drop out')
  assert.equal(lateRings(log, now, now), null)
  assert.equal(lateRings([], now), null)

  const row = lateRingRow(late!, false)
  assert.equal(row.ok, false)
  assert.match(row.detail, /2 alarms rang late \(up to 4 minutes\)/)
  assert.equal(row.fixLabel, 'Stop battery saving for SnoozePool')
  assert.equal(lateRingRow({ count: 1, worstMs: 95_000, lastDueMs: now }, true).fixLabel, 'Allow autostart')
  assert.match(lateRingRow({ count: 1, worstMs: 95_000, lastDueMs: now }, true).detail, /An alarm rang late \(up to 2 minutes\)/)
})
