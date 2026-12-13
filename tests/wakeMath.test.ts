import assert from 'node:assert/strict'
import test from 'node:test'
import {
  answerDigits,
  checkWakeAnswer,
  formatCountdown,
  makeProblem,
  makeWakeProblems,
  problemLabel,
  WAKE_PROBLEM_COUNT,
} from '../app/src/wake/math.ts'

function rngFrom(values: number[]) {
  let i = 0
  return () => {
    const value = values[i % values.length] ?? 0
    i += 1
    return value
  }
}

test('addition and subtraction stay on single digits and never go negative', () => {
  const add = makeProblem(() => 0)
  assert.equal(add.op, '+')
  assert.ok(add.a >= 1 && add.a <= 9)
  assert.ok(add.b >= 1 && add.b <= 9)
  assert.equal(add.answer, add.a + add.b)

  const sub = makeProblem(() => 0.9)
  assert.equal(sub.op, '-')
  assert.ok(sub.a >= 2 && sub.a <= 9)
  assert.ok(sub.b >= 1 && sub.b < sub.a)
  assert.equal(sub.answer, sub.a - sub.b)
  assert.ok(sub.answer >= 1)
})

test('a set has three unique simple problems', () => {
  const problems = makeWakeProblems(WAKE_PROBLEM_COUNT, rngFrom([0.1, 0.2, 0.3, 0.4, 0.7, 0.8, 0.15, 0.55, 0.95]))
  assert.equal(problems.length, 3)
  const keys = new Set(problems.map((problem) => `${problem.a}${problem.op}${problem.b}`))
  assert.equal(keys.size, 3)
  for (const problem of problems) {
    assert.match(problemLabel(problem), /^\d [+-] \d$/)
  }
})

test('countdown is mm:ss for the 10 minute window', () => {
  assert.equal(formatCountdown(10 * 60), '10:00')
  assert.equal(formatCountdown(9 * 60 + 42), '9:42')
  assert.equal(formatCountdown(5), '0:05')
  assert.equal(formatCountdown(-3), '0:00')
})

test('answers auto-check once the expected digits are in', () => {
  const problem = { a: 5, op: '+' as const, b: 3, answer: 8 }
  assert.equal(answerDigits(8), 1)
  assert.equal(checkWakeAnswer(problem, ''), 'incomplete')
  assert.equal(checkWakeAnswer(problem, '3'), 'wrong')
  assert.equal(checkWakeAnswer(problem, '8'), 'correct')

  const two = { a: 9, op: '+' as const, b: 8, answer: 17 }
  assert.equal(answerDigits(17), 2)
  assert.equal(checkWakeAnswer(two, '1'), 'incomplete')
  assert.equal(checkWakeAnswer(two, '17'), 'correct')
  assert.equal(checkWakeAnswer(two, '18'), 'wrong')
})
