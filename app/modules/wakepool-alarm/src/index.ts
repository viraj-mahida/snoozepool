import { Platform } from 'react-native'
import { requireNativeModule, type EventSubscription } from 'expo-modules-core'

export type PermissionStatus = {
  exactAlarms: boolean
  notifications: boolean
  fullScreen: boolean
  battery: boolean
  overlay: boolean
  needsAutostartHint: boolean
  /** Do Not Disturb is muting alarms right now (Total silence, or Priority without Alarms). */
  dndBlocksAlarms: boolean
}

export type BundledSound = {
  id: string
  name: string
}

export type SoundSettings = {
  soundKind: 'bundled' | 'custom'
  soundId: string
  soundLabel: string
  vibrate: boolean
  gradual: boolean
  rampSeconds: number
  volume: number
  fallback: boolean
}

export const BUNDLED_SOUNDS: BundledSound[] = [
  { id: 'pulse', name: 'Pulse' },
  { id: 'bell', name: 'Classic Bell' },
  { id: 'chime', name: 'Early Light' },
  { id: 'klaxon', name: 'Klaxon' },
]

export const DEFAULT_SOUND_SETTINGS: SoundSettings = {
  soundKind: 'bundled',
  soundId: 'pulse',
  soundLabel: 'Pulse',
  vibrate: true,
  gradual: true,
  rampSeconds: 30,
  volume: 1,
  fallback: false,
}

export type MotionSnapshot = {
  available: boolean
  steps: number
  shakes: number
  medianStepMs: number
  energy: number
  peak: number
  elapsedMs: number
}

export type IntegrityReport = {
  /** Enabled third-party accessibility services that can inject taps. */
  gestureServices: string[]
  adbEnabled: boolean
  developerOptions: boolean
  autoTime: boolean
  autoTimeZone: boolean
  emulator: boolean
  bootWallMs: number
  elapsedMs: number
  sdk: number
  model: string
}

export const EMPTY_MOTION: MotionSnapshot = {
  available: false,
  steps: 0,
  shakes: 0,
  medianStepMs: 0,
  energy: 0,
  peak: 0,
  elapsedMs: 0,
}

type NativeAlarm = {
  addListener(event: 'onMotion', listener: (snapshot: MotionSnapshot) => void): EventSubscription
  scheduleFollowUp(atMs: number, untilMs: number, staked: boolean): void
  cancelFollowUps(staked: boolean): void
  scheduleFollowUpFor?(key: string, atMs: number, untilMs: number): void
  cancelFollowUpFor?(key: string): void
  ringFollowUpKey?(): string
  ringKind(): string
  ringPool(): string
  startMotion(): boolean
  motionAvailable(): boolean
  ringAt(): number
  ringIsTest(): boolean
  followUpUntil(): number
  stopMotion(): Partial<MotionSnapshot>
  getMotion(): Partial<MotionSnapshot>
  lightAvailable?(): boolean
  startLight?(): boolean
  getLight?(): Partial<LightReading>
  stopLight?(): void
  getIntegrity(): Partial<IntegrityReport>
  photoFingerprint?(uri: string, deleteAfter: boolean): Promise<Partial<PhotoGridRaw>>
  keepPhoto?(uri: string): Promise<string>
  discardPhoto?(uri: string | null): void
  schedule(alarmTsMs: number, title: string): Promise<void>
  replace(alarmTsMs: number[], title: string, clock: boolean, snooze: boolean): Promise<void>
  setStakedSkew?(skewMs: number): Promise<void>
  scheduleTest(delayMs: number): Promise<void>
  cancel(): Promise<void>
  dismiss(): void
  silenceForWake(untilMs: number): void
  noteWakeActivity(): void
  resumeRinging(): void
  endWake(): void
  setKeepAwake(on: boolean): void
  canScheduleExactAlarms(): boolean
  getPermissionStatus(): PermissionStatus
  getSoundSettings(): Partial<SoundSettings>
  bundledSounds(): BundledSound[]
  setSoundSettings(options: Partial<SoundSettings>): Promise<Partial<SoundSettings>>
  setBundledSound(id: string): Promise<Partial<SoundSettings>>
  pickCustomSound(): Promise<Partial<SoundSettings>>
  playPreview(): void
  stopPreview(): void
  openExactAlarmSettings(): void
  openFullScreenSettings(): void
  requestIgnoreBatteryOptimizations(): void
  openOverlaySettings(): void
  openNotificationSettings(): void
  openAutostartSettings(): void
  openDndSettings(): void
  openAppSettings(): void
  openAccessibilitySettings(): void
  requestNotifications(): boolean
  getRingLog?(): { log?: string; ackMs?: number }
  ackRingLog?(atMs: number): void
}

function loadNative(): NativeAlarm | null {
  if (Platform.OS !== 'android') return null
  try {
    return requireNativeModule<NativeAlarm>('WakePoolAlarm')
  } catch {
    return null
  }
}

const native = loadNative()

const DENIED: PermissionStatus = {
  exactAlarms: false,
  notifications: false,
  fullScreen: false,
  battery: false,
  overlay: false,
  needsAutostartHint: false,
  dndBlocksAlarms: false,
}

function asSettings(value: Partial<SoundSettings> | null | undefined): SoundSettings {
  const ramp = value?.rampSeconds
  const volume = value?.volume
  return {
    ...DEFAULT_SOUND_SETTINGS,
    ...value,
    soundKind: value?.soundKind === 'custom' ? 'custom' : 'bundled',
    soundLabel: value?.soundLabel || DEFAULT_SOUND_SETTINGS.soundLabel,
    vibrate: value?.vibrate !== false,
    gradual: value?.gradual !== false,
    rampSeconds: ramp === 15 || ramp === 60 ? ramp : 30,
    volume: typeof volume === 'number' && Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1,
    fallback: value?.fallback === true,
  }
}

export function alarmModuleAvailable() {
  return native !== null
}

export async function scheduleAlarm(alarmTsSeconds: number, title: string) {
  if (!native) return
  await native.schedule(alarmTsSeconds * 1000, title)
}

/**
 * Staked alarm times are on-chain alarm_ts values (cluster clock). Pass
 * `skewSec` (phone minus cluster, from chainClockSkew) and the native side
 * rings at alarm_ts + skew by the phone clock; omit it to keep the last
 * known skew. Practice alarms are phone-local and never shifted.
 */
export async function syncScheduledAlarms(
  alarmTsSeconds: number[],
  options?: { clock?: boolean; snooze?: boolean; skewSec?: number | null },
) {
  if (!native) return
  const times = alarmTsSeconds.map((ts) => ts * 1000)
  const clock = options?.clock === true
  const snooze = options?.snooze === true
  if (!clock && options?.skewSec !== undefined && typeof native.setStakedSkew === 'function') {
    // Native clamps implausible values (AlarmScheduler.trigger).
    const skew = options.skewSec
    await native.setStakedSkew(skew != null && Number.isFinite(skew) ? Math.round(skew) * 1000 : 0)
  }
  if (typeof native.replace === 'function') {
    await native.replace(times, 'SnoozePool', clock, snooze)
    return
  }
  if (times.length === 1 && times[0] !== undefined) await native.schedule(times[0], 'SnoozePool')
}

export async function syncPracticeAlarms(schedule: { times: number[]; snooze: boolean }) {
  await syncScheduledAlarms(schedule.times, { clock: true, snooze: schedule.snooze })
}

export async function scheduleTestAlarm(delayMs = 60_000) {
  if (!native) return
  await native.scheduleTest(delayMs)
}

export async function cancelScheduledAlarm() {
  if (!native) return
  await native.cancel()
}

export function dismissRinging() {
  native?.dismiss()
}

export function silenceForWake(untilMs: number) {
  try {
    native?.silenceForWake(untilMs)
  } catch {
    native?.dismiss()
  }
}

export function noteWakeActivity() {
  try {
    native?.noteWakeActivity()
  } catch {
    native?.dismiss()
  }
}

export function resumeRinging() {
  try {
    native?.resumeRinging()
  } catch {
    // Older native binaries only know how to dismiss.
  }
}

export function endWake() {
  try {
    native?.endWake()
  } catch {
    native?.dismiss()
  }
}

export function setKeepAwake(on: boolean) {
  try {
    native?.setKeepAwake(on)
  } catch {
    // Keep-awake is best-effort on older native binaries.
  }
}

export function canScheduleExactAlarms() {
  return native?.canScheduleExactAlarms() ?? Platform.OS !== 'android'
}

export function getPermissionStatus(): PermissionStatus {
  if (!native) {
    return {
      exactAlarms: true,
      notifications: true,
      fullScreen: true,
      battery: true,
      overlay: true,
      needsAutostartHint: false,
      dndBlocksAlarms: false,
    }
  }
  try {
    return { ...DENIED, ...native.getPermissionStatus() }
  } catch {
    return DENIED
  }
}

export function criticalPermissionsReady(status: PermissionStatus) {
  return status.exactAlarms && status.notifications && status.fullScreen && status.battery
}

export function bundledSounds(): BundledSound[] {
  try {
    const sounds = native?.bundledSounds()
    if (sounds?.length) return sounds
  } catch {
    // Use the JS catalog when the native module has not been rebuilt yet.
  }
  return BUNDLED_SOUNDS
}

export function getSoundSettings(): SoundSettings {
  if (!native) return DEFAULT_SOUND_SETTINGS
  try {
    return asSettings(native.getSoundSettings())
  } catch {
    return DEFAULT_SOUND_SETTINGS
  }
}

export async function setSoundSettings(options: Partial<SoundSettings>): Promise<SoundSettings> {
  if (!native) return { ...DEFAULT_SOUND_SETTINGS, ...options, fallback: false }
  return asSettings(await native.setSoundSettings(options))
}

export async function setBundledSound(id: string): Promise<SoundSettings> {
  if (!native) {
    const match = BUNDLED_SOUNDS.find((sound) => sound.id === id)
    return {
      ...DEFAULT_SOUND_SETTINGS,
      soundId: match?.id ?? 'pulse',
      soundLabel: match?.name ?? 'Pulse',
      soundKind: 'bundled',
    }
  }
  return asSettings(await native.setBundledSound(id))
}

export async function pickCustomSound(): Promise<SoundSettings | null> {
  if (!native) return null
  try {
    return asSettings(await native.pickCustomSound())
  } catch (error: unknown) {
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
    if (code === 'CANCELLED') return null
    throw error
  }
}

export function playPreview() {
  native?.playPreview()
}

export function stopPreview() {
  native?.stopPreview()
}

export function openExactAlarmSettings() {
  native?.openExactAlarmSettings()
}

export function openFullScreenSettings() {
  native?.openFullScreenSettings()
}

export function requestIgnoreBatteryOptimizations() {
  native?.requestIgnoreBatteryOptimizations()
}

export function openOverlaySettings() {
  native?.openOverlaySettings()
}

export function openNotificationSettings() {
  native?.openNotificationSettings()
}

export function openAutostartSettings() {
  native?.openAutostartSettings()
}

export function openDndSettings() {
  try {
    native?.openDndSettings()
  } catch {
    native?.openAppSettings()
  }
}

export function openAccessibilitySettings() {
  try {
    native?.openAccessibilitySettings()
  } catch {
    native?.openAppSettings()
  }
}

export function openAppSettings() {
  native?.openAppSettings()
}

export function requestNotifications() {
  return native?.requestNotifications() ?? true
}

function asMotion(value: Partial<MotionSnapshot> | null | undefined): MotionSnapshot {
  return { ...EMPTY_MOTION, ...value }
}

/** Arm the native "still awake?" ring. Survives reboot and app kill. */
export function scheduleFollowUp(atMs: number, untilMs: number, staked: boolean) {
  try {
    native?.scheduleFollowUp(atMs, untilMs, staked)
  } catch {
    // Older native binary: the JS reminder is the only follow-up.
  }
}

/** Cancel pending follow-ups of one kind (staked or practice). */
export function cancelFollowUps(staked: boolean) {
  try {
    native?.cancelFollowUps(staked)
  } catch {
    // Nothing armed on older binaries.
  }
}

/**
 * Arm the staked follow-up of one position (key "owner/round"). It replaces
 * only that position's earlier follow-up. Older native binaries fall back
 * to the unkeyed follow-up.
 */
export function scheduleFollowUpFor(key: string, atMs: number, untilMs: number) {
  try {
    if (typeof native?.scheduleFollowUpFor === 'function') {
      native.scheduleFollowUpFor(key, atMs, untilMs)
      return
    }
  } catch {
    // Fall back below.
  }
  scheduleFollowUp(atMs, untilMs, true)
}

/** Cancel the staked follow-up of one position. Older binaries cancel all staked follow-ups. */
export function cancelFollowUpFor(key: string) {
  try {
    if (typeof native?.cancelFollowUpFor === 'function') {
      native.cancelFollowUpFor(key)
      return
    }
  } catch {
    // Fall back below.
  }
  cancelFollowUps(true)
}

/** Position key of the staked follow-up ringing now, or '' when unknown. */
export function ringFollowUpKey(): string {
  try {
    return native?.ringFollowUpKey?.() ?? ''
  } catch {
    return ''
  }
}

/** Which alarm set rang last: a staked challenge or a practice alarm. */
export function ringPool(): 'staked' | 'practice' {
  try {
    return native?.ringPool() === 'practice' ? 'practice' : 'staked'
  } catch {
    return 'staked'
  }
}

export function ringKind(): 'wake' | 'followup' {
  try {
    return native?.ringKind() === 'followup' ? 'followup' : 'wake'
  } catch {
    return 'wake'
  }
}

export function motionAvailable() {
  try {
    return native?.motionAvailable() ?? false
  } catch {
    return false
  }
}

export type LightReading = {
  /** Ambient light in lux; -1 until the sensor's first reading. */
  lux: number
  samples: number
}

/** True when the phone has an ambient light sensor (and the native build has the meter). */
export function lightAvailable() {
  try {
    return native?.lightAvailable?.() ?? false
  } catch {
    return false
  }
}

/**
 * Start the ambient light meter for the "Lights on" mission. `read()` is a
 * cheap synchronous poll; call `stop()` when the mission ends.
 */
export function startLight(): { ok: boolean; read: () => LightReading; stop: () => void } {
  const none = { lux: -1, samples: 0 }
  if (!native || typeof native.startLight !== 'function') return { ok: false, read: () => none, stop: () => undefined }
  let ok = false
  try {
    ok = native.startLight()
  } catch {
    ok = false
  }
  return {
    ok,
    read: () => {
      try {
        const raw = native.getLight?.() ?? {}
        const lux = typeof raw.lux === 'number' && Number.isFinite(raw.lux) ? raw.lux : -1
        return { lux, samples: typeof raw.samples === 'number' ? raw.samples : 0 }
      } catch {
        return none
      }
    },
    stop: () => {
      try {
        native.stopLight?.()
      } catch {
        // Nothing to clean up if the module is gone.
      }
    },
  }
}

/** Epoch ms when the last fired follow-up's answer window closes (0 = none). */
/** When the wake alarm ringing now fired (ms since epoch), or 0 when none is. */
export function ringAt() {
  try {
    return native?.ringAt() ?? 0
  } catch {
    return 0
  }
}

/** True when the ring now is the reliability test alarm. */
export function ringIsTest() {
  try {
    return native?.ringIsTest() ?? false
  } catch {
    return false
  }
}

export function followUpUntil() {
  try {
    return native?.followUpUntil() ?? 0
  } catch {
    return 0
  }
}

/**
 * Start the accelerometer step meter. Returns false when there is no
 * accelerometer (or no native module), so the caller can fall back.
 */
export function startMotion(onUpdate: (snapshot: MotionSnapshot) => void): { ok: boolean; stop: () => MotionSnapshot } {
  if (!native || typeof native.startMotion !== 'function') {
    return { ok: false, stop: () => EMPTY_MOTION }
  }
  const sub = native.addListener('onMotion', (snapshot) => onUpdate(asMotion(snapshot)))
  let ok = false
  try {
    ok = native.startMotion()
  } catch {
    ok = false
  }
  return {
    ok,
    stop: () => {
      sub.remove()
      try {
        return asMotion(native.stopMotion())
      } catch {
        return EMPTY_MOTION
      }
    },
  }
}

const NO_INTEGRITY: IntegrityReport = {
  gestureServices: [],
  adbEnabled: false,
  developerOptions: false,
  autoTime: true,
  autoTimeZone: true,
  emulator: false,
  bootWallMs: 0,
  elapsedMs: 0,
  sdk: 0,
  model: '',
}

export function getIntegrity(): IntegrityReport {
  if (!native || typeof native.getIntegrity !== 'function') return NO_INTEGRITY
  try {
    const raw = native.getIntegrity()
    return {
      ...NO_INTEGRITY,
      ...raw,
      gestureServices: Array.isArray(raw.gestureServices) ? raw.gestureServices.map(String) : [],
    }
  } catch {
    return NO_INTEGRITY
  }
}

/** 20x20 RGB grid of a photo's centre square (see PhotoPrint.kt). */
export type PhotoGridRaw = { size: number; r: number[]; g: number[]; b: number[] }

export function photoSupported() {
  return !!native && typeof native.photoFingerprint === 'function'
}

/** Fingerprint a camera photo. With `deleteAfter`, the cached photo file is removed afterwards. */
export async function photoFingerprint(uri: string, deleteAfter: boolean): Promise<PhotoGridRaw | null> {
  if (!native || typeof native.photoFingerprint !== 'function') return null
  const raw = await native.photoFingerprint(uri, deleteAfter)
  if (!raw || !Array.isArray(raw.r) || !Array.isArray(raw.g) || !Array.isArray(raw.b)) return null
  return { size: Number(raw.size) || 0, r: raw.r.map(Number), g: raw.g.map(Number), b: raw.b.map(Number) }
}

/** Move the reference photo out of the cache into app storage. Returns its new file:// uri. */
export async function keepPhoto(uri: string): Promise<string> {
  if (!native || typeof native.keepPhoto !== 'function') return uri
  return native.keepPhoto(uri)
}

export function discardPhoto(uri: string | null) {
  if (!native || typeof native.discardPhoto !== 'function') return
  try {
    native.discardPhoto(uri)
  } catch {
    // best effort
  }
}

/** Raw ring timing log (see RingLog.kt); parse with parseRingLog in src/wake/reliability.ts. */
export function getRingLog(): { log: string; ackMs: number } {
  if (!native || typeof native.getRingLog !== 'function') return { log: '', ackMs: 0 }
  try {
    const raw = native.getRingLog()
    return { log: typeof raw?.log === 'string' ? raw.log : '', ackMs: Number(raw?.ackMs) || 0 }
  } catch {
    return { log: '', ackMs: 0 }
  }
}

/** The user acted on a late-ring warning; rings before [atMs] no longer count. */
export function ackRingLog(atMs: number) {
  if (!native || typeof native.ackRingLog !== 'function') return
  try {
    native.ackRingLog(atMs)
  } catch {
    // best effort
  }
}
