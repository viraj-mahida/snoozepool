import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { addEvent, computeStats, eventId, localDayKey, type WakeEvent, type WakeStats } from '../wake/stats'
import { useNow } from './now'
import { activityOf, type WakeActivity } from '../wake/missions'
import type { WakeCode } from '../wake/scan'
import { isWakePhoto, type WakePhoto } from '../wake/photo'
import type { WakeLevel } from '../wake/math'

const KEY = 'snoozepool.history.v1'
const PREFS_KEY = 'snoozepool.prefs.v1'
/** Left by older builds (the follow-up's stage-one summary). Removed on load. */
const STAGE_ONE_KEY = 'snoozepool.stage1.v1'

export type AppPrefs = {
  /** First-run walkthrough finished. */
  onboarded: boolean
  /** Registered code for the "scan a code" mission (hash only). */
  wakeCode: WakeCode | null
  /** Registered spot for the "photo of a place" mission (20x20 grid + local photo). */
  wakePhoto: WakePhoto | null
  /** Free alarms: 'hard' = 20 steps and two-digit sums, like an SKR challenge. */
  practiceLevel: WakeLevel
  /**
   * The activity of each alarm, by `activityKey`, copied from the server's
   * alarm lists. The ring screen reads it when the server or Solana can't
   * say (offline, or a staked ring read from the chain). Missing: math.
   */
  alarmActivities: Record<string, WakeActivity>
}

const DEFAULT_PREFS: AppPrefs = {
  onboarded: false,
  wakeCode: null,
  wakePhoto: null,
  practiceLevel: 'easy',
  alarmActivities: {},
}

type Pool = 'practice' | 'staked'

/** Local hour and minute: a phone can't have two alarms of one pool at the same time. */
export function activityKey(pool: Pool, hour: number, minute: number) {
  return `${pool}:${hour}:${minute}`
}

type HistoryState = {
  ready: boolean
  events: WakeEvent[]
  stats: WakeStats
  prefs: AppPrefs
  record: (input: Omit<WakeEvent, 'id' | 'at'> & { alarmTs: number; at?: number }) => void
  setPrefs: (patch: Partial<AppPrefs>) => void
}

const HistoryContext = createContext<HistoryState | null>(null)

// The ring screen records outside React (completeWake runs from callbacks),
// so keep a module-level writer that the provider wires up.
let writer: HistoryState['record'] | null = null
let prefsCache: AppPrefs = DEFAULT_PREFS
let prefsWriter: ((patch: Partial<AppPrefs>) => void) | null = null
let loaded = false
const loadWaiters: (() => void)[] = []

/**
 * Keep the phone's copy of one pool's alarm activities in step with the
 * server's list. Only writes when something changed.
 */
export function rememberActivities(pool: Pool, alarms: { hour: number; minute: number; activity?: unknown }[]) {
  if (!loaded) return
  const next: Record<string, WakeActivity> = {}
  for (const [key, value] of Object.entries(prefsCache.alarmActivities)) {
    if (!key.startsWith(`${pool}:`)) next[key] = value
  }
  for (const alarm of alarms) next[activityKey(pool, alarm.hour, alarm.minute)] = activityOf(alarm.activity)
  const before = prefsCache.alarmActivities
  const same =
    Object.keys(next).length === Object.keys(before).length &&
    Object.entries(next).every(([key, value]) => before[key] === value)
  if (!same) prefsWriter?.({ alarmActivities: next })
}

/** Save one alarm's activity right away (before the server list refreshes). */
export function rememberActivity(pool: Pool, hour: number, minute: number, activity: WakeActivity) {
  prefsWriter?.({ alarmActivities: { ...prefsCache.alarmActivities, [activityKey(pool, hour, minute)]: activity } })
}

/** The activity of the alarm ringing at `alarmTs` (unix seconds), from the phone's copy. Math if unknown. */
export function activityForRing(pool: Pool, alarmTs: number): WakeActivity {
  const at = new Date(alarmTs * 1000)
  return activityOf(prefsCache.alarmActivities[activityKey(pool, at.getHours(), at.getMinutes())])
}

/** Resolves once prefs are read from storage. */
export function whenHistoryLoaded(): Promise<void> {
  if (loaded) return Promise.resolve()
  return new Promise((resolve) => loadWaiters.push(resolve))
}

export function recordWake(input: Parameters<HistoryState['record']>[0]) {
  writer?.(input)
}

/** Read without a hook (ring screen helpers). */
export function currentPrefs() {
  return prefsCache
}

export function HistoryProvider({ children }: { children: ReactNode }) {
  const [events, setEvents] = useState<WakeEvent[]>([])
  const [prefs, setPrefsState] = useState<AppPrefs>(DEFAULT_PREFS)
  const [ready, setReady] = useState(false)
  const now = useNow(30_000)

  useEffect(() => {
    let alive = true
    AsyncStorage.removeItem(STAGE_ONE_KEY).catch(() => undefined)
    Promise.all([AsyncStorage.getItem(KEY), AsyncStorage.getItem(PREFS_KEY)])
      .then(([rawEvents, rawPrefs]) => {
        if (!alive) return
        try {
          const parsed = rawEvents ? (JSON.parse(rawEvents) as WakeEvent[]) : []
          if (Array.isArray(parsed)) setEvents(parsed)
        } catch {
          // Corrupt history is not worth crashing the alarm app over.
        }
        try {
          const stored = rawPrefs ? (JSON.parse(rawPrefs) as Partial<AppPrefs> & Record<string, unknown>) : {}
          // Older builds kept a free-alarm follow-up switch and an extra mission here.
          const { practiceFollowUp: _followUp, extraMission: _extra, ...kept } = stored
          const next: AppPrefs = { ...DEFAULT_PREFS, ...kept }
          if (next.wakePhoto && !isWakePhoto(next.wakePhoto)) next.wakePhoto = null
          if (!next.alarmActivities || typeof next.alarmActivities !== 'object') next.alarmActivities = {}
          prefsCache = next
          setPrefsState(next)
        } catch {
          // Keep defaults.
        }
      })
      .catch(() => undefined)
      .finally(() => {
        loaded = true
        loadWaiters.splice(0).forEach((resolve) => resolve())
        if (alive) setReady(true)
      })
    return () => {
      alive = false
    }
  }, [])

  const record = useCallback<HistoryState['record']>((input) => {
    const { alarmTs, at, ...rest } = input
    const event: WakeEvent = { ...rest, id: eventId(rest.pool, rest.stage, alarmTs), at: at ?? Date.now() }
    setEvents((previous) => {
      const next = addEvent(previous, event)
      if (next === previous) return previous
      AsyncStorage.setItem(KEY, JSON.stringify(next)).catch(() => undefined)
      return next
    })
  }, [])

  const setPrefs = useCallback((patch: Partial<AppPrefs>) => {
    // Built from the module copy, so two quick writes (ring screen and a
    // list refresh) both land.
    const next = { ...prefsCache, ...patch }
    prefsCache = next
    AsyncStorage.setItem(PREFS_KEY, JSON.stringify(next)).catch(() => undefined)
    setPrefsState(next)
  }, [])

  useEffect(() => {
    writer = record
    prefsWriter = setPrefs
    return () => {
      if (writer === record) writer = null
      if (prefsWriter === setPrefs) prefsWriter = null
    }
  }, [record, setPrefs])

  // Recompute on the minute so "today" rolls over at local midnight.
  const minute = Math.floor(now / 60)
  const stats = useMemo(() => computeStats(events, minute * 60_000, localDayKey), [events, minute])

  const value = useMemo(
    () => ({ ready, events, stats, prefs, record, setPrefs }),
    [ready, events, stats, prefs, record, setPrefs],
  )
  return <HistoryContext.Provider value={value}>{children}</HistoryContext.Provider>
}

export function useHistory() {
  const value = useContext(HistoryContext)
  if (!value) throw new Error('useHistory outside HistoryProvider')
  return value
}
