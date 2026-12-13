import { makeWakeProblems, type WakeLevel, type WakeProblem } from './math'
import { makeSequence } from './memory'
import { makePhrase } from './phrase'

export type WakeSession = {
  key: string
  alarmTs: number
  problems: WakeProblem[]
  index: number
  wrong: number
  /** The activity was swapped for sums with the escape button. */
  fellBack: boolean
  startedAtMs: number
  proven: boolean
  /** Per-activity state (only the activity that runs uses its part). */
  phrase: string
  sequence: number[]
  /** Wrong scans / typos / wrong taps in the activity. */
  extraMistakes: number
  /** Paste or autofill attempts refused by the phrase box. */
  pastes: number
  /** Memory rounds played (a wrong tap starts a new round). */
  memoryRounds: number
  scanMatched: boolean
  /** Photo mission: best match score of the accepted photo (0..1), null until matched. */
  photoScore: number | null
  /** Lights-on mission: baseline and brightest reading (lux), null until it passes. */
  lightLux: [number, number] | null
}

let current: WakeSession | null = null
let checkInFor: string | null = null
let settled = false

export function wakeKey(alarmTs: number) {
  return `wake:${alarmTs}`
}

export function beginWakeScreen() {
  settled = false
}

export function isWakeSettled() {
  return settled
}

export function beginWakeCheckIn(key: string) {
  if (checkInFor === key) return false
  checkInFor = key
  return true
}

export function endWakeCheckIn(key: string, ok: boolean) {
  if (checkInFor !== key) return
  if (!ok) checkInFor = null
}

/** Survives remounts (the alarm screen can relaunch the route mid-mission). */
export function sessionFor(
  key: string,
  alarmTs: number,
  plan: { problems: number; level: WakeLevel } = { problems: 3, level: 'easy' },
): WakeSession {
  if (current?.key === key) return current
  current = {
    key,
    alarmTs,
    problems: makeWakeProblems(plan.problems, Math.random, plan.level),
    index: 0,
    wrong: 0,
    fellBack: false,
    startedAtMs: Date.now(),
    proven: false,
    phrase: makePhrase(),
    sequence: makeSequence(),
    extraMistakes: 0,
    pastes: 0,
    memoryRounds: 1,
    scanMatched: false,
    photoScore: null,
    lightLux: null,
  }
  return current
}

export function updateWakeSession(key: string, patch: Partial<Omit<WakeSession, 'key'>>) {
  if (current?.key !== key) return
  current = { ...current, ...patch }
}

/** Swap in sums when the activity is given up with the escape button. */
export function extendProblems(key: string, extra: WakeProblem[]) {
  if (current?.key !== key) return
  current = { ...current, problems: [...current.problems, ...extra] }
}

export function clearWakeSession(key?: string) {
  if (key != null && current?.key !== key) return
  current = null
  settled = true
}
