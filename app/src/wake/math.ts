export const WAKE_PROBLEM_COUNT = 3
/** JS-side nag; the native idle re-ring (30 s) is the backstop. */
export const WAKE_IDLE_MS = 30_000

export function formatCountdown(seconds: number) {
  const total = Math.max(0, Math.floor(seconds))
  const minutes = Math.floor(total / 60)
  const rest = total % 60
  return `${minutes}:${rest.toString().padStart(2, '0')}`
}

export type WakeOp = '+' | '-'

export type WakeProblem = {
  a: number
  op: WakeOp
  b: number
  answer: number
}

export function problemLabel(problem: WakeProblem) {
  return `${problem.a} ${problem.op} ${problem.b}`
}

export function answerDigits(answer: number) {
  return String(answer).length
}

function randInt(rng: () => number, min: number, max: number) {
  return min + Math.floor(rng() * (max - min + 1))
}

export function makeProblem(rng: () => number = Math.random): WakeProblem {
  if (rng() < 0.5) {
    const a = randInt(rng, 1, 9)
    const b = randInt(rng, 1, 9)
    return { a, op: '+', b, answer: a + b }
  }
  const a = randInt(rng, 2, 9)
  const b = randInt(rng, 1, a - 1)
  return { a, op: '-', b, answer: a - b }
}

/**
 * Two-digit problems for staked alarms: easy for an awake brain, slow for a
 * half-asleep one, and not something you can answer by mashing the pad.
 */
export function makeHardProblem(rng: () => number = Math.random): WakeProblem {
  if (rng() < 0.5) {
    const a = randInt(rng, 12, 59)
    const b = randInt(rng, 13, 39)
    return { a, op: '+', b, answer: a + b }
  }
  const a = randInt(rng, 41, 95)
  const b = randInt(rng, 12, a - 11)
  return { a, op: '-', b, answer: a - b }
}

export type WakeLevel = 'easy' | 'hard'

function problemKey(problem: WakeProblem) {
  return `${problem.a}${problem.op}${problem.b}`
}

export function makeWakeProblems(
  count = WAKE_PROBLEM_COUNT,
  rng: () => number = Math.random,
  level: WakeLevel = 'easy',
): WakeProblem[] {
  const make = level === 'hard' ? makeHardProblem : makeProblem
  const out: WakeProblem[] = []
  const seen = new Set<string>()
  let guard = 0
  while (out.length < count && guard < 80) {
    guard += 1
    const problem = make(rng)
    const key = problemKey(problem)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(problem)
  }
  return out
}

export function checkWakeAnswer(problem: WakeProblem, input: string): 'incomplete' | 'correct' | 'wrong' {
  if (!input || input.length < answerDigits(problem.answer)) return 'incomplete'
  return Number(input) === problem.answer ? 'correct' : 'wrong'
}
