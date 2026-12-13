import assert from 'node:assert/strict'
import test from 'node:test'
import {
  activityBlocker,
  activityOf,
  activitySentence,
  ACTIVITIES,
  DEFAULT_ACTIVITY,
  MATH_PROBLEMS,
  missionPlan,
  PRACTICE_STEPS,
  resolveActivity,
  STAKED_STEPS,
  WAKE_ACTIVITIES,
  type ActivitySupport,
} from '../app/src/wake/missions.ts'
import { acceptKeystroke, makePhrase, normalizePhrase, phraseProgress, PHRASE_WORDS } from '../app/src/wake/phrase.ts'
import { litCell, makeSequence, MEMORY_FLASH_MS, MEMORY_GAP_MS, playbackMs, tapCell } from '../app/src/wake/memory.ts'
import { codeHash, codeMatches, isNewMiss, normalizeCode, registerCode } from '../app/src/wake/scan.ts'

function seq(values: number[]) {
  let i = 0
  return () => values[i++ % values.length] ?? 0
}

const everything: ActivitySupport = {
  motion: true,
  hasCode: true,
  hasPhoto: true,
  light: true,
}
const nothing: ActivitySupport = {
  motion: false,
  hasCode: false,
  hasPhoto: false,
  light: false,
}

test('math is the default activity, and anything unknown becomes math', () => {
  assert.equal(DEFAULT_ACTIVITY, 'math')
  assert.equal(activityOf(undefined), 'math')
  assert.equal(activityOf('teleport'), 'math')
  assert.equal(activityOf('walk'), 'walk')
  assert.equal(resolveActivity(undefined, everything), 'math')
  assert.equal(resolveActivity('teleport', everything), 'math')
})

test('the picker lists every activity the server accepts', () => {
  assert.deepEqual(ACTIVITIES.map((a) => a.id).sort(), [...WAKE_ACTIVITIES].sort())
})

test('an alarm runs exactly one activity, with no walk or sums added on top', () => {
  for (const activity of WAKE_ACTIVITIES) {
    for (const staked of [true, false]) {
      const plan = missionPlan({ staked, activity })
      assert.equal(plan.missions.length, 1)
      assert.equal(plan.missions[0], activity === 'walk' ? 'steps' : activity)
      assert.equal(plan.problems, activity === 'math' ? MATH_PROBLEMS : 0)
      assert.equal(plan.steps > 0, activity === 'walk')
    }
  }
  assert.deepEqual(missionPlan({ staked: true }).missions, ['math'])
})

test('Hard mode, staked or not, walks further and gets harder sums', () => {
  assert.equal(missionPlan({ staked: true, activity: 'walk' }).steps, PRACTICE_STEPS)
  assert.equal(missionPlan({ staked: true, activity: 'walk', practiceLevel: 'hard' }).steps, STAKED_STEPS)
  assert.equal(missionPlan({ staked: false, activity: 'walk' }).steps, PRACTICE_STEPS)
  assert.equal(missionPlan({ staked: false, activity: 'walk', practiceLevel: 'hard' }).steps, STAKED_STEPS)
  assert.equal(missionPlan({ staked: true, activity: 'math' }).level, 'easy')
  assert.equal(missionPlan({ staked: true, activity: 'math', practiceLevel: 'hard' }).level, 'hard')
  assert.equal(missionPlan({ staked: false, activity: 'math' }).level, 'easy')
})

test('an activity this phone cannot run falls back to math', () => {
  assert.equal(resolveActivity('walk', nothing), 'math')
  assert.equal(resolveActivity('scan', nothing), 'math')
  assert.equal(resolveActivity('photo', nothing), 'math')
  assert.equal(resolveActivity('light', nothing), 'math')
  // These need nothing special.
  assert.equal(resolveActivity('type', nothing), 'type')
  assert.equal(resolveActivity('memory', nothing), 'memory')
  for (const activity of WAKE_ACTIVITIES) assert.equal(resolveActivity(activity, everything), activity)
  // A registered photo does not unlock scan, nor the other way round.
  assert.equal(resolveActivity('scan', { ...nothing, hasPhoto: true }), 'math')
  assert.equal(resolveActivity('photo', { ...nothing, hasCode: true }), 'math')
  assert.equal(activityBlocker('scan', nothing), 'Set up a wake-up code first.')
  assert.equal(activityBlocker('math', nothing), null)
})

test('activitySentence names the one activity, and staked alarms sign once', () => {
  assert.equal(activitySentence('math'), 'Solve 3 sums')
  assert.equal(activitySentence('math', true), 'Solve 3 sums, then sign once')
  assert.equal(activitySentence(resolveActivity('photo', nothing), true), 'Solve 3 sums, then sign once')
  assert.equal(activitySentence('memory'), 'Repeat a pattern')
})

test('phrases are four distinct dictionary words', () => {
  for (let i = 0; i < 200; i += 1) {
    const words = makePhrase().split(' ')
    assert.equal(words.length, 4)
    assert.equal(new Set(words).size, 4)
    for (const word of words) assert.ok((PHRASE_WORDS as readonly string[]).includes(word))
  }
  // rng = 0 always picks the first remaining word.
  assert.equal(
    makePhrase(() => 0),
    'amber anchor apple arrow',
  )
  assert.equal(makePhrase(() => 0.9999).split(' ').length, 4)
})

test('phrase progress tracks the matching prefix and flags typos', () => {
  const target = 'river tiger amber spoon'
  assert.deepEqual(phraseProgress(target, ''), {
    correct: 0,
    typo: false,
    done: false,
  })
  assert.deepEqual(phraseProgress(target, 'river '), {
    correct: 6,
    typo: false,
    done: false,
  })
  assert.equal(phraseProgress(target, 'rivet').typo, true)
  assert.equal(phraseProgress(target, 'River  Tiger amber spoon').done, true)
  assert.equal(phraseProgress(target, 'river tiger amber spoon ').done, true)
  assert.equal(phraseProgress(target, 'river tiger amber spoons').done, false)
  assert.equal(normalizePhrase('  A   b '), 'a b')
})

test('the phrase box refuses paste and autofill', () => {
  assert.deepEqual(acceptKeystroke('riv', 'rive'), { accept: true })
  assert.deepEqual(acceptKeystroke('rive', 'riv'), { accept: true })
  assert.deepEqual(acceptKeystroke('', 'river tiger'), {
    accept: false,
    reason: 'paste',
  })
  assert.deepEqual(acceptKeystroke('river', 'river t'), { accept: true })
  assert.deepEqual(acceptKeystroke('river', 'river tig'), {
    accept: false,
    reason: 'paste',
  })
})

test('memory sequences never repeat a cell back to back', () => {
  for (let i = 0; i < 200; i += 1) {
    const sequence = makeSequence()
    assert.equal(sequence.length, 5)
    for (let j = 1; j < sequence.length; j += 1) assert.notEqual(sequence[j], sequence[j - 1])
    for (const cell of sequence) assert.ok(cell >= 0 && cell < 9)
  }
  // A forced repeat is redrawn.
  assert.deepEqual(makeSequence(seq([0, 0, 0.5, 0.5, 0.2]), 3), [0, 4, 1])
})

test('tapping the memory sequence back', () => {
  const sequence = [2, 7, 4]
  assert.equal(tapCell(sequence, [], 2), 'next')
  assert.equal(tapCell(sequence, [2], 7), 'next')
  assert.equal(tapCell(sequence, [2, 7], 4), 'done')
  assert.equal(tapCell(sequence, [2], 4), 'wrong')
  assert.equal(tapCell(sequence, [], 7), 'wrong')
})

test('memory playback lights one cell at a time with gaps', () => {
  const sequence = [3, 8]
  const step = MEMORY_FLASH_MS + MEMORY_GAP_MS
  assert.equal(litCell(sequence, 0), 3)
  assert.equal(litCell(sequence, MEMORY_FLASH_MS - 1), 3)
  assert.equal(litCell(sequence, MEMORY_FLASH_MS + 1), null)
  assert.equal(litCell(sequence, step), 8)
  assert.equal(litCell(sequence, 2 * step), null)
  assert.equal(litCell(sequence, -5), null)
  assert.equal(playbackMs(2), 2 * step)
})

test('wake codes: only a salted hash is kept, and it matches the same code again', () => {
  const code = registerCode('https://example.com/kettle', 'qr', ' Kitchen ', 'salt-1', 1000)
  assert.ok(code)
  assert.equal(code.label, 'Kitchen')
  assert.equal(code.hash.length, 64)
  assert.ok(!JSON.stringify(code).includes('kettle'))
  assert.equal(codeMatches(code, 'https://example.com/kettle', 'qr'), true)
  assert.equal(codeMatches(code, '  https://example.com/kettle\n', 'qr'), true)
  assert.equal(codeMatches(code, 'https://example.com/kettle2', 'qr'), false)
  // Another phone (another salt) gets a different hash for the same code.
  assert.notEqual(codeHash('salt-2', 'https://example.com/kettle'), code.hash)
  assert.equal(registerCode('   ', 'qr', '', 's', 0), null)
  assert.equal(registerCode('x', '', '', 's', 0)?.label, 'My wake-up code')
})

test('UPC-A and EAN-13 reads of the same product match', () => {
  assert.equal(normalizeCode('012345678905', 'upc_a'), '0012345678905')
  assert.equal(normalizeCode('0012345678905', 'ean13'), '0012345678905')
  const code = registerCode('012345678905', 'upc_a', 'Toothpaste', 's', 0)!
  assert.equal(codeMatches(code, '0012345678905', 'ean13'), true)
  // Non-numeric data is left alone.
  assert.equal(normalizeCode('ABC123456789', 'code128'), 'ABC123456789')
})

test('a wrong code counts once, not once per camera frame', () => {
  assert.equal(isNewMiss([], 'abc'), true)
  assert.equal(isNewMiss(['abc'], ' abc '), false)
})
