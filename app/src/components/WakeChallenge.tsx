import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Animated, AppState, Keyboard, Pressable, Text, useWindowDimensions, Vibration, View } from 'react-native'
import { colors, type } from '../theme'
import { Dial, PrimaryButton, Screen, SecondaryButton } from './ui'
import { LightMission, MemoryMission, PhotoMission, ScanMission, TypeMission } from './Missions'
import { checkWakeAnswer, formatCountdown, makeWakeProblems, WAKE_IDLE_MS } from '../wake/math'
import { makeSequence } from '../wake/memory'
import {
  MATH_PROBLEMS,
  missionPlan,
  resolveActivity,
  walkProgress,
  type MissionKind,
  type WakeActivity,
} from '../wake/missions'
import { SCAN_ESCAPE_MS, SCAN_SKIP_PROBLEMS } from '../wake/scan'
import { PHOTO_ESCAPE_MS, PHOTO_SKIP_PROBLEMS } from '../wake/photo'
import { LIGHT_ESCAPE_MS, LIGHT_SKIP_PROBLEMS } from '../wake/light'
import { currentPrefs, useHistory } from '../state/history'
import {
  beginWakeCheckIn,
  beginWakeScreen,
  clearWakeSession,
  endWakeCheckIn,
  extendProblems,
  isWakeSettled,
  sessionFor,
  updateWakeSession,
  wakeKey,
} from '../wake/session'
import {
  EMPTY_MOTION,
  endWake,
  getIntegrity,
  lightAvailable,
  motionAvailable,
  noteWakeActivity,
  photoSupported,
  resumeRinging,
  setKeepAwake,
  silenceForWake,
  startMotion,
  type IntegrityReport,
  type MotionSnapshot,
} from 'wakepool-alarm'
import { useNow } from '../state/now'

/** What the activity observed; turned into on-chain evidence by the caller. */
export type WakeProof = {
  /** The activity that ran (after `resolveActivity`). */
  activity: WakeActivity
  /** The activity was swapped for sums with the escape button. */
  fellBack: boolean
  startedAtMs: number
  solvedAtMs: number
  math: { solved: number; wrong: number; level: 'easy' | 'hard' }
  motion: MotionSnapshot & { skipped: boolean }
  /** Recorded only. Nothing here blocks the wake-up. */
  integrity: IntegrityReport
  /** What ran on screen: the activity, plus "math" after an escape. */
  missions: MissionKind[]
  /** Details of a scan, photo, phrase, memory or lights-on activity. */
  extra: {
    kind: 'scan' | 'photo' | 'type' | 'memory' | 'light'
    skipped: boolean
    mistakes: number
    matched?: boolean
    score?: number
    pastes?: number
    rounds?: number
    lux?: [number, number]
  } | null
}

type ChallengeProps = {
  alarmTs: number
  staked?: boolean
  /** The activity saved with the alarm. Unknown, missing or not possible on this phone: math. */
  activity?: unknown
  /** Unix seconds when proving stops counting. */
  windowEndsAt: number
  kicker: string
  snoozeLabel?: string
  onSnooze?: () => void
  onSolved: (proof: WakeProof) => Promise<void>
  onClosed?: () => void
  submitting?: boolean
  submitError?: string | null
  /** The button that sends again after `submitError`. */
  retryLabel?: string
  solvedLabel?: string
  /** Replaces "Signing…" while submitting (e.g. the wallet / confirmation step). */
  submittingLabel?: string
  /** Shown under the dial once proven, e.g. the transaction status and explorer link. */
  status?: ReactNode
}

/** After this long walking, offer sums instead. */
const WALK_ESCAPE_MS = 90_000

function PadKey({ label, onPress, height }: { label: string; onPress: () => void; height: number }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label === '⌫' ? 'Delete' : label}
      onPress={onPress}
      style={({ pressed }) => ({
        flex: 1,
        height,
        margin: 4,
        borderRadius: 18,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: pressed ? colors.dawnSoft : colors.card,
      })}
    >
      <Text style={{ color: colors.paper, fontSize: 28, fontWeight: '500' }}>{label}</Text>
    </Pressable>
  )
}

/**
 * Waits for stored prefs (wake code, photo, free-alarm level) before building
 * the plan, so a cold start straight into a ring picks the right activity.
 * The read takes milliseconds.
 */
export function WakeChallenge(props: ChallengeProps) {
  const { ready } = useHistory()
  if (!ready) return <Screen>{null}</Screen>
  return <Challenge {...props} />
}

function Challenge({
  alarmTs,
  staked = false,
  activity: chosen,
  windowEndsAt,
  kicker,
  snoozeLabel,
  onSnooze,
  onSolved,
  onClosed,
  submitting,
  submitError,
  retryLabel = 'Try again',
  solvedLabel,
  submittingLabel,
  status,
}: ChallengeProps) {
  const now = useNow()
  const { height } = useWindowDimensions()
  const compact = height < 740
  const keyHeight = compact ? 52 : 64
  const remaining = windowEndsAt - now
  const key = wakeKey(alarmTs)
  const motionCapable = useMemo(() => motionAvailable(), [])
  // Read once per ring: changing Settings mid-alarm must not swap the activity.
  const [wakeCode] = useState(() => currentPrefs().wakeCode)
  const [wakePhoto] = useState(() => (photoSupported() ? currentPrefs().wakePhoto : null))
  const activity = useMemo(
    () =>
      resolveActivity(chosen, {
        motion: motionCapable,
        hasCode: !!wakeCode,
        hasPhoto: !!wakePhoto,
        light: lightAvailable(),
      }),
    [chosen, motionCapable, wakeCode, wakePhoto],
  )
  const plan = useMemo(
    () =>
      missionPlan({
        staked,
        activity,
        practiceLevel: currentPrefs().practiceLevel === 'hard' ? 'hard' : 'easy',
      }),
    [staked, activity],
  )
  const session = sessionFor(key, alarmTs, plan)
  const [fellBack, setFellBack] = useState(session.fellBack)
  const [index, setIndex] = useState(session.index)
  const [proven, setProven] = useState(session.proven)
  const [input, setInput] = useState('')
  const [wrong, setWrong] = useState(false)
  const [nagging, setNagging] = useState(false)
  const [motion, setMotion] = useState<MotionSnapshot>(EMPTY_MOTION)
  const [walkSince, setWalkSince] = useState<number | null>(null)
  const [scanSince, setScanSince] = useState<number | null>(null)
  const [sequence, setSequence] = useState(session.sequence)
  const shake = useRef(new Animated.Value(0)).current
  const [activityNonce, setActivityNonce] = useState(0)
  const finished = useRef(false)
  const finalMotion = useRef<MotionSnapshot & { skipped: boolean }>({ ...EMPTY_MOTION, skipped: false })
  const lastSteps = useRef(0)
  const kind: MissionKind = fellBack ? 'math' : (plan.missions[0] ?? 'math')
  const problem = session.problems[index]

  const urgent = remaining < 60
  const closed = remaining < 0 && !submitting

  const touch = useCallback(() => {
    setActivityNonce((value) => value + 1)
    setNagging(false)
    noteWakeActivity()
  }, [])

  const finish = useCallback(
    (clear = true) => {
      finished.current = true
      setKeepAwake(false)
      endWake()
      if (clear) clearWakeSession(key)
    },
    [key],
  )

  /** The one activity is done. */
  const advance = useCallback(() => {
    setProven(true)
    updateWakeSession(key, { proven: true })
  }, [key])

  /** Swap the activity for sums (lost code, no light, can't walk). Never a trap. */
  const fallBack = useCallback(
    (problems: number) => {
      touch()
      if (sessionFor(key, alarmTs, plan).fellBack) return
      extendProblems(key, makeWakeProblems(Math.max(MATH_PROBLEMS, problems), Math.random, 'hard'))
      updateWakeSession(key, { fellBack: true })
      setFellBack(true)
    },
    [alarmTs, key, plan, touch],
  )

  useEffect(() => {
    beginWakeScreen()
    setKeepAwake(true)
    silenceForWake(windowEndsAt * 1000)
    return () => {
      setKeepAwake(false)
      if (!finished.current && !isWakeSettled()) resumeRinging()
    }
  }, [windowEndsAt])

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') touch()
    })
    return () => sub.remove()
  }, [touch])

  // Walking: live accelerometer step meter.
  useEffect(() => {
    if (kind !== 'steps' || proven || closed) return
    setWalkSince(Date.now())
    lastSteps.current = 0
    const meter = startMotion((snapshot) => {
      setMotion(snapshot)
      if (snapshot.steps !== lastSteps.current) {
        lastSteps.current = snapshot.steps
        setActivityNonce((value) => value + 1)
        setNagging(false)
        noteWakeActivity()
      }
    })
    if (!meter.ok) {
      // The sensor vanished between planning and now: sums instead.
      finalMotion.current = { ...EMPTY_MOTION, skipped: true }
      fallBack(MATH_PROBLEMS)
      return
    }
    return () => {
      finalMotion.current = { ...meter.stop(), skipped: false }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, proven, closed])

  // Scanning / photo / light: you are walking to another room, not tapping.
  // Steps (or, with no sensor, the timer) count as activity so the alarm
  // doesn't re-ring halfway down the hall.
  useEffect(() => {
    if ((kind !== 'scan' && kind !== 'photo' && kind !== 'light') || proven || closed) return
    setScanSince(Date.now())
    let last = 0
    const meter = startMotion((snapshot) => {
      if (snapshot.steps !== last) {
        last = snapshot.steps
        setActivityNonce((value) => value + 1)
        setNagging(false)
        noteWakeActivity()
      }
    })
    if (meter.ok) return () => void meter.stop()
    const id = setInterval(() => noteWakeActivity(), 20_000)
    return () => clearInterval(id)
  }, [kind, proven, closed])

  const walk = walkProgress(motion, plan.steps)
  useEffect(() => {
    if (kind === 'steps' && walk.done) {
      Vibration.vibrate(40)
      advance()
    }
  }, [kind, walk.done, advance])

  useEffect(() => {
    if (closed) {
      Keyboard.dismiss()
      finish()
      return
    }
    if (proven && !submitError) return
    const id = setTimeout(() => {
      resumeRinging()
      setNagging(true)
    }, WAKE_IDLE_MS)
    return () => clearTimeout(id)
  }, [activityNonce, closed, finish, proven, submitError])

  useEffect(() => {
    if (!proven || closed || submitError) return
    noteWakeActivity()
    const id = setInterval(() => noteWakeActivity(), 20_000)
    return () => clearInterval(id)
  }, [proven, closed, submitError])

  const submit = useCallback(() => {
    if (!beginWakeCheckIn(key)) return
    const current = sessionFor(key, alarmTs, plan)
    const first = plan.missions[0] ?? 'math'
    const extraKind =
      first === 'scan' || first === 'photo' || first === 'type' || first === 'memory' || first === 'light'
        ? first
        : null
    const ran: MissionKind[] = current.fellBack && first !== 'math' ? [first, 'math'] : [first]
    const motionProof = {
      ...finalMotion.current,
      skipped: (first === 'steps' && current.fellBack) || finalMotion.current.skipped,
    }
    const proof: WakeProof = {
      activity,
      fellBack: current.fellBack,
      startedAtMs: current.startedAtMs,
      solvedAtMs: Date.now(),
      math: { solved: current.problems.length, wrong: current.wrong, level: current.fellBack ? 'hard' : plan.level },
      motion: motionProof,
      integrity: getIntegrity(),
      missions: ran,
      extra: extraKind
        ? {
            kind: extraKind,
            skipped: current.fellBack,
            mistakes: current.extraMistakes,
            ...(extraKind === 'scan' ? { matched: current.scanMatched } : {}),
            ...(extraKind === 'photo' && current.photoScore != null ? { score: current.photoScore } : {}),
            ...(extraKind === 'type' ? { pastes: current.pastes } : {}),
            ...(extraKind === 'memory' ? { rounds: current.memoryRounds } : {}),
            ...(extraKind === 'light' && current.lightLux ? { lux: current.lightLux } : {}),
          }
        : null,
    }
    onSolved(proof)
      .then(() => endWakeCheckIn(key, true))
      .catch(() => endWakeCheckIn(key, false))
  }, [activity, alarmTs, key, onSolved, plan])

  useEffect(() => {
    if (!proven || closed || submitError || submitting) return
    touch()
    submit()
  }, [proven, closed, submit, touch, submitError, submitting])

  function flashWrong() {
    setWrong(true)
    Vibration.vibrate(70)
    shake.setValue(0)
    Animated.sequence([
      Animated.timing(shake, { toValue: 1, duration: 45, useNativeDriver: true }),
      Animated.timing(shake, { toValue: -1, duration: 45, useNativeDriver: true }),
      Animated.timing(shake, { toValue: 1, duration: 45, useNativeDriver: true }),
      Animated.timing(shake, { toValue: 0, duration: 45, useNativeDriver: true }),
    ]).start()
  }

  function typeDigit(digit: string) {
    if (proven || closed || submitting || !problem || kind !== 'math') return
    touch()
    const next = (input + digit).slice(0, 2)
    setInput(next)
    const result = checkWakeAnswer(problem, next)
    if (result === 'incomplete') {
      setWrong(false)
      return
    }
    if (result === 'wrong') {
      flashWrong()
      setInput('')
      updateWakeSession(key, { wrong: session.wrong + 1 })
      return
    }
    setWrong(false)
    setInput('')
    const nextIndex = index + 1
    const done = nextIndex >= session.problems.length
    if (done) {
      advance()
      return
    }
    setIndex(nextIndex)
    updateWakeSession(key, { index: nextIndex })
  }

  function del() {
    if (proven || closed || submitting) return
    touch()
    setWrong(false)
    setInput((value) => value.slice(0, -1))
  }

  function skipWalk() {
    fallBack(MATH_PROBLEMS)
  }

  function skipScan() {
    fallBack(kind === 'photo' ? PHOTO_SKIP_PROBLEMS : kind === 'light' ? LIGHT_SKIP_PROBLEMS : SCAN_SKIP_PROBLEMS)
  }

  function extraDone(patch: { scanMatched?: boolean; photoScore?: number; lightLux?: [number, number] } = {}) {
    touch()
    updateWakeSession(key, patch)
    advance()
  }

  function extraMistake() {
    touch()
    const current = sessionFor(key, alarmTs, plan)
    updateWakeSession(key, { extraMistakes: current.extraMistakes + 1 })
  }

  function memoryMistake() {
    extraMistake()
    const current = sessionFor(key, alarmTs, plan)
    const next = makeSequence()
    updateWakeSession(key, { sequence: next, memoryRounds: current.memoryRounds + 1 })
    setSequence(next)
  }

  const translateX = shake.interpolate({ inputRange: [-1, 1], outputRange: [-12, 12] })
  const total = session.problems.length
  const canEscapeWalk = walkSince != null && Date.now() - walkSince > WALK_ESCAPE_MS
  const canEscapeScan =
    scanSince != null &&
    Date.now() - scanSince > (kind === 'photo' ? PHOTO_ESCAPE_MS : kind === 'light' ? LIGHT_ESCAPE_MS : SCAN_ESCAPE_MS)

  const title = closed ? 'Window closed' : nagging ? 'Still there?' : kicker

  return (
    <Screen>
      <View style={{ paddingHorizontal: 20, paddingTop: 12, flexDirection: 'row', alignItems: 'center' }}>
        <View style={{ flex: 1 }}>
          <Text style={type.headline} numberOfLines={1}>
            {title}
          </Text>
          {!closed && !proven && fellBack ? <Text style={[type.caption, { marginTop: 2 }]}>Sums instead</Text> : null}
        </View>
        <View
          style={{
            paddingHorizontal: 14,
            paddingVertical: 6,
            borderRadius: 999,
            backgroundColor: urgent ? colors.miss : colors.paper,
          }}
        >
          <Text style={{ fontSize: 20, fontWeight: '600', color: colors.card, fontVariant: ['tabular-nums'] }}>
            {formatCountdown(Math.max(0, remaining))}
          </Text>
        </View>
      </View>

      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 }}>
        {closed ? (
          <View style={{ alignItems: 'center' }}>
            <Dial size={compact ? 180 : 220} progress={1} tone="missed">
              <Text style={{ fontSize: 28, fontWeight: '600', color: colors.miss }}>Time’s up</Text>
            </Dial>
            <Text style={[type.detail, { marginTop: 16, textAlign: 'center' }]}>
              {staked ? 'The 10 minutes are up. Check-in is closed.' : 'The 10 minutes are up.'}
            </Text>
          </View>
        ) : proven ? (
          <View style={{ alignItems: 'center', alignSelf: 'stretch', paddingHorizontal: 12 }}>
            <Dial size={compact ? 180 : 220} progress={1} tone="success">
              <Text style={{ fontSize: 44, color: colors.success }}>✓</Text>
              <Text style={[type.detail, { marginTop: 6 }]}>
                {submitting
                  ? (submittingLabel ?? 'Signing…')
                  : submitError
                    ? 'Check status'
                    : (solvedLabel ?? 'You are awake.')}
              </Text>
            </Dial>
            {submitError ? (
              <Text style={[type.detail, { marginTop: 16, color: colors.miss, textAlign: 'center' }]}>
                {submitError}
              </Text>
            ) : null}
            {status ? <View style={{ marginTop: 14 }}>{status}</View> : null}
          </View>
        ) : kind === 'steps' ? (
          <View style={{ alignItems: 'center', alignSelf: 'stretch', gap: 14 }}>
            <Dial size={compact ? 200 : 240} progress={walk.fraction} tone={walk.shaking ? 'missed' : 'set'}>
              <Text
                maxFontSizeMultiplier={1.2}
                style={{ fontSize: 56, fontWeight: '600', color: colors.paper, fontVariant: ['tabular-nums'] }}
              >
                {walk.counted}
              </Text>
              <Text style={type.label}>of {plan.steps} steps</Text>
            </Dial>
            <Text style={[type.body, { textAlign: 'center', color: walk.shaking ? colors.miss : colors.paper }]}>
              {walk.shaking ? 'That looks like shaking. Walk with the phone in your hand.' : 'Get up and walk.'}
            </Text>
            <Text style={[type.caption, { textAlign: 'center' }]}>Steps count at a normal walking pace.</Text>
          </View>
        ) : kind === 'scan' && wakeCode ? (
          <ScanMission
            code={wakeCode}
            height={compact ? 260 : 340}
            onDone={() => extraDone({ scanMatched: true })}
            onMiss={extraMistake}
          />
        ) : kind === 'photo' && wakePhoto ? (
          <PhotoMission
            photo={wakePhoto}
            height={compact ? 220 : 300}
            onDone={(score) => extraDone({ photoScore: score })}
            onMiss={extraMistake}
            onActivity={touch}
          />
        ) : kind === 'type' ? (
          <TypeMission
            phrase={session.phrase}
            onDone={() => extraDone()}
            onTypo={extraMistake}
            onPaste={() => {
              touch()
              const current = sessionFor(key, alarmTs, plan)
              updateWakeSession(key, { pastes: current.pastes + 1 })
            }}
            onActivity={touch}
          />
        ) : kind === 'light' ? (
          <LightMission
            size={compact ? 200 : 240}
            onDone={(baseline, peak) => extraDone({ lightLux: [baseline, peak] })}
            onUnavailable={() => {
              // The sensor vanished between planning and now: no trap, just the sums.
              fallBack(MATH_PROBLEMS)
            }}
            onActivity={touch}
          />
        ) : kind === 'memory' ? (
          <MemoryMission
            sequence={sequence}
            size={compact ? 240 : 290}
            onDone={() => extraDone()}
            onMistake={memoryMistake}
            onActivity={touch}
          />
        ) : (
          <Animated.View style={{ alignItems: 'center', alignSelf: 'stretch', transform: [{ translateX }] }}>
            <View style={{ flexDirection: 'row', gap: 6, marginBottom: 14 }}>
              {Array.from({ length: total }, (_, i) => (
                <View
                  key={i}
                  style={{
                    width: i === index ? 24 : 10,
                    height: 10,
                    borderRadius: 5,
                    backgroundColor: i < index ? colors.success : i === index ? colors.dawn : colors.faint,
                  }}
                />
              ))}
            </View>
            <Text style={[type.label, { marginBottom: 4, color: wrong ? colors.miss : colors.paperDim }]}>
              {wrong ? 'Not quite. Try again' : `Problem ${index + 1} of ${total}`}
            </Text>
            <Text
              maxFontSizeMultiplier={1.2}
              style={[
                type.hour,
                {
                  fontSize: compact ? 44 : 56,
                  lineHeight: compact ? 52 : 64,
                  letterSpacing: -1.5,
                  color: wrong ? colors.miss : colors.paper,
                },
              ]}
            >
              {problem ? `${problem.a} ${problem.op} ${problem.b} =` : ''}
            </Text>
            <View
              style={{
                marginTop: compact ? 8 : 12,
                minWidth: 140,
                minHeight: compact ? 60 : 72,
                borderRadius: 20,
                alignItems: 'center',
                justifyContent: 'center',
                borderWidth: 2,
                borderColor: wrong ? colors.miss : input ? colors.dawn : colors.border,
                backgroundColor: colors.card,
              }}
            >
              <Text
                maxFontSizeMultiplier={1.2}
                style={{
                  fontSize: 40,
                  fontWeight: '600',
                  color: input ? colors.paper : colors.muted,
                  fontVariant: ['tabular-nums'],
                }}
              >
                {input || '?'}
              </Text>
            </View>
          </Animated.View>
        )}
      </View>

      <View style={{ paddingHorizontal: 16, paddingBottom: 12 }}>
        {closed ? (
          <PrimaryButton
            label="Done"
            onPress={() => {
              finish()
              onClosed?.()
            }}
          />
        ) : proven ? (
          submitError ? (
            <PrimaryButton
              label={retryLabel}
              onPress={() => {
                touch()
                submit()
              }}
            />
          ) : (
            <View style={{ height: 56 }} />
          )
        ) : kind === 'steps' ? (
          canEscapeWalk ? (
            <View style={{ flexDirection: 'row' }}>
              <SecondaryButton label={`I can't walk right now (${MATH_PROBLEMS} sums instead)`} onPress={skipWalk} />
            </View>
          ) : (
            <View style={{ height: 56 }} />
          )
        ) : kind === 'scan' || kind === 'photo' || kind === 'light' ? (
          canEscapeScan ? (
            <View style={{ flexDirection: 'row' }}>
              <SecondaryButton
                label={
                  kind === 'photo'
                    ? `It won't match (${Math.max(MATH_PROBLEMS, PHOTO_SKIP_PROBLEMS)} sums instead)`
                    : kind === 'light'
                      ? `No light I can switch on (${Math.max(MATH_PROBLEMS, LIGHT_SKIP_PROBLEMS)} sums instead)`
                      : `Can't find it (${Math.max(MATH_PROBLEMS, SCAN_SKIP_PROBLEMS)} sums instead)`
                }
                onPress={skipScan}
              />
            </View>
          ) : (
            <View style={{ height: 56 }} />
          )
        ) : kind === 'type' || kind === 'memory' ? (
          <View style={{ height: 8 }} />
        ) : (
          <>
            {[
              ['1', '2', '3'],
              ['4', '5', '6'],
              ['7', '8', '9'],
            ].map((row) => (
              <View key={row.join('')} style={{ flexDirection: 'row' }}>
                {row.map((digit) => (
                  <PadKey key={digit} label={digit} height={keyHeight} onPress={() => typeDigit(digit)} />
                ))}
              </View>
            ))}
            <View style={{ flexDirection: 'row' }}>
              <View style={{ flex: 1, margin: 4 }} />
              <PadKey label="0" height={keyHeight} onPress={() => typeDigit('0')} />
              <PadKey label="⌫" height={keyHeight} onPress={del} />
            </View>
          </>
        )}
        {snoozeLabel && onSnooze && !proven && !closed ? (
          <View style={{ flexDirection: 'row', marginTop: 6, marginHorizontal: 5 }}>
            <SecondaryButton
              label={snoozeLabel}
              onPress={() => {
                finish()
                onSnooze()
              }}
            />
          </View>
        ) : (
          <View style={{ height: 8 }} />
        )}
      </View>
    </Screen>
  )
}

export function completeWake(alarmTs: number) {
  setKeepAwake(false)
  endWake()
  clearWakeSession(wakeKey(alarmTs))
}
