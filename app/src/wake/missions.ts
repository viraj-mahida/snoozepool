/**
 * The wake-up activity, as plain data so it can be tested without React.
 *
 * Every alarm, free or staked, asks for ONE activity, picked when the alarm
 * was saved. Math (3 sums) is the default. When the activity is done the
 * alarm stops; a staked alarm then signs one transaction (check_in +
 * confirm_awake) and the user has passed. There is no second ring.
 *
 * If the picked activity can't run on this phone (no step sensor, no code or
 * photo registered, no light sensor), the alarm asks for math instead, so
 * nobody is trapped by a missing sensor. The walk, scan, photo and light
 * activities also offer sums after a while, in case the room or the sensor
 * doesn't cooperate.
 */
import type { MotionSnapshot } from 'wakepool-alarm'
import { activityOf, DEFAULT_ACTIVITY, WAKE_ACTIVITIES, type WakeActivity } from '../../../convex/rules.ts'
import type { WakeLevel } from './math'

export { activityOf, DEFAULT_ACTIVITY, WAKE_ACTIVITIES, type WakeActivity }

export const STAKED_STEPS = 20
export const PRACTICE_STEPS = 12
/** Sums in the math activity. */
export const MATH_PROBLEMS = 3

/** A run of fast peaks means the phone was shaken, not walked with. */
export const MAX_SHAKE_RATIO = 1.5

/** What runs on screen. `steps` is the walk activity. */
export type MissionKind = 'steps' | 'scan' | 'photo' | 'type' | 'memory' | 'light' | 'math'

export const ACTIVITIES: { id: WakeActivity; title: string; detail: string }[] = [
  { id: 'math', title: 'Solve sums', detail: 'Solve 3 sums. The default.' },
  { id: 'walk', title: 'Walk', detail: 'Get up and walk with the phone in your hand.' },
  { id: 'scan', title: 'Scan a code', detail: 'Scan a barcode or QR code you keep in another room.' },
  { id: 'photo', title: 'Photo of a place', detail: 'Take the same photo of a spot in another room, like the sink.' },
  { id: 'type', title: 'Type a phrase', detail: 'Type four random words exactly. Paste is blocked.' },
  { id: 'memory', title: 'Memory pattern', detail: 'Watch five squares light up, then tap them back.' },
  { id: 'light', title: 'Lights on', detail: 'Switch on a real light and hold the phone face up in it for 3 seconds.' },
]

/** What this phone can do right now. */
export type ActivitySupport = {
  motion: boolean
  hasCode: boolean
  hasPhoto: boolean
  light: boolean
}

/** Why an activity can't run on this phone, or null when it can. */
export function activityBlocker(activity: WakeActivity, support: ActivitySupport): string | null {
  if (activity === 'walk' && !support.motion) return 'This phone has no step sensor.'
  if (activity === 'scan' && !support.hasCode) return 'Set up a wake-up code first.'
  if (activity === 'photo' && !support.hasPhoto) return 'Take the wake-up photo first.'
  if (activity === 'light' && !support.light) return 'This phone has no light sensor.'
  return null
}

/**
 * The activity that will really run. Anything unknown (an older or newer
 * app) or anything this phone can't do becomes math, so the alarm never
 * shows a blank step or traps you.
 */
export function resolveActivity(choice: unknown, support: ActivitySupport): WakeActivity {
  const activity = activityOf(choice)
  return activityBlocker(activity, support) ? DEFAULT_ACTIVITY : activity
}

const ACTIVITY_SENTENCE: Record<WakeActivity, string> = {
  math: 'Solve 3 sums',
  walk: 'Walk',
  scan: 'Scan your code',
  photo: 'Photograph your spot',
  type: 'Type a phrase',
  memory: 'Repeat a pattern',
  light: 'Switch a light on',
}

/** One line for what the alarm will ask, matching the activity that will really run. */
export function activitySentence(activity: WakeActivity, staked = false): string {
  const verb = ACTIVITY_SENTENCE[activityOf(activity)]
  return staked ? `${verb}, then sign once` : verb
}

export type MissionPlan = {
  /** One entry: the activity. Sums replace it on screen only if you take the escape. */
  missions: MissionKind[]
  steps: number
  problems: number
  level: WakeLevel
}

export function missionPlan(options: {
  staked: boolean
  /** Already resolved with `resolveActivity`. */
  activity?: WakeActivity
  /** The Hard mode setting, for every alarm: 'hard' = 20 steps and two-digit sums. */
  practiceLevel?: WakeLevel
}): MissionPlan {
  const { activity = DEFAULT_ACTIVITY, practiceLevel = 'easy' } = options
  // Hard mode decides the difficulty for free alarms and SKR challenges alike.
  const hard = practiceLevel === 'hard'
  const kind: MissionKind = activity === 'walk' ? 'steps' : activity
  return {
    missions: [kind],
    steps: kind === 'steps' ? (hard ? STAKED_STEPS : PRACTICE_STEPS) : 0,
    problems: kind === 'math' ? MATH_PROBLEMS : 0,
    level: hard ? 'hard' : 'easy',
  }
}

/**
 * Walking progress that discounts shaking: once shakes clearly dominate,
 * steps stop counting toward the goal until the rhythm looks like walking.
 */
export function walkProgress(motion: MotionSnapshot, goal: number) {
  const shaking = motion.shakes > 6 && motion.shakes > motion.steps * MAX_SHAKE_RATIO
  const counted = Math.min(goal, motion.steps)
  return {
    counted,
    done: goal > 0 && counted >= goal && !shaking,
    shaking,
    fraction: goal > 0 ? counted / goal : 1,
  }
}
