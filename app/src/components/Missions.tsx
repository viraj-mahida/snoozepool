/**
 * The optional extra wake missions: scan a code, photograph a place, type a
 * phrase, repeat a memory pattern, switch a light on. The rules live in
 * src/wake/{scan,photo,phrase,memory,light}.ts so they
 * are unit-tested; these components are only the screens.
 */
import { useEffect, useRef, useState } from 'react'
import { Image, Keyboard, Pressable, Text, TextInput, Vibration, View } from 'react-native'
import { CameraView, useCameraPermissions, type BarcodeType } from 'expo-camera'
import { colors, type } from '../theme'
import { Dial, PrimaryButton } from './ui'
import { litCell, MEMORY_CELLS, playbackMs, tapCell } from '../wake/memory'
import { acceptKeystroke, phraseProgress } from '../wake/phrase'
import { codeMatches, isNewMiss, type WakeCode } from '../wake/scan'
import { judgePhoto, photoCooldownMs, type PhotoGrid, type WakePhoto } from '../wake/photo'
import { lightView, startLightTrack, stepLight } from '../wake/light'
import { photoFingerprint, startLight } from 'wakepool-alarm'

export const SCAN_TYPES: BarcodeType[] = [
  'qr',
  'ean13',
  'ean8',
  'upc_a',
  'upc_e',
  'code128',
  'code39',
  'code93',
  'itf14',
  'codabar',
  'datamatrix',
  'pdf417',
  'aztec',
]

/** Camera with a barcode reader, plus the permission prompt. Shared by the mission and Settings. */
export function CodeCamera({
  onCode,
  height,
  torch,
}: {
  onCode: (data: string, format: string) => void
  height: number
  torch?: boolean
}) {
  const [permission, requestPermission] = useCameraPermissions()
  if (!permission) return <View style={{ height }} />
  if (!permission.granted) {
    return (
      <View
        style={{
          height,
          alignSelf: 'stretch',
          borderRadius: 24,
          backgroundColor: colors.surfaceLift,
          alignItems: 'center',
          justifyContent: 'center',
          padding: 20,
          gap: 12,
        }}
      >
        <Text style={[type.body, { textAlign: 'center' }]}>
          {permission.canAskAgain
            ? 'SnoozePool needs the camera to read your code. Nothing is recorded or uploaded.'
            : 'Camera access is off for SnoozePool. Turn it on in system settings.'}
        </Text>
        {permission.canAskAgain ? (
          <PrimaryButton label="Allow camera" onPress={() => void requestPermission()} />
        ) : null}
      </View>
    )
  }
  return (
    <View style={{ height, alignSelf: 'stretch', borderRadius: 24, overflow: 'hidden', backgroundColor: '#000' }}>
      <CameraView
        style={{ flex: 1 }}
        facing="back"
        enableTorch={!!torch}
        barcodeScannerSettings={{ barcodeTypes: SCAN_TYPES }}
        onBarcodeScanned={(result) => onCode(result.data, String(result.type ?? ''))}
      />
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          top: '20%',
          left: '15%',
          right: '15%',
          bottom: '20%',
          borderWidth: 3,
          borderColor: 'rgba(255,255,255,0.85)',
          borderRadius: 18,
        }}
      />
    </View>
  )
}

export function ScanMission({
  code,
  height,
  onDone,
  onMiss,
}: {
  code: WakeCode
  height: number
  onDone: () => void
  onMiss: () => void
}) {
  const [torch, setTorch] = useState(false)
  const [missed, setMissed] = useState(false)
  const seen = useRef<string[]>([])
  const done = useRef(false)
  useEffect(() => {
    if (!missed) return
    const id = setTimeout(() => setMissed(false), 2500)
    return () => clearTimeout(id)
  }, [missed])

  function onCode(data: string, format: string) {
    if (done.current) return
    if (codeMatches(code, data, format) || codeMatches(code, data)) {
      done.current = true
      Vibration.vibrate(40)
      onDone()
      return
    }
    if (isNewMiss(seen.current, data)) {
      seen.current.push(data.trim())
      Vibration.vibrate(70)
      setMissed(true)
      onMiss()
    }
  }

  return (
    <View style={{ alignSelf: 'stretch', alignItems: 'center', gap: 12 }}>
      <Text style={[type.body, { textAlign: 'center' }]}>
        Go and scan <Text style={{ fontWeight: '700' }}>{code.label}</Text>
      </Text>
      <CodeCamera onCode={onCode} height={height} torch={torch} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Text style={[type.caption, { color: missed ? colors.miss : colors.muted }]}>
          {missed ? 'That’s a different code.' : 'Hold the code inside the frame.'}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={torch ? 'Torch off' : 'Torch on'}
          onPress={() => setTorch((value) => !value)}
          style={{
            paddingHorizontal: 12,
            paddingVertical: 6,
            borderRadius: 999,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: torch ? colors.dawnSoft : colors.card,
          }}
        >
          <Text style={type.label}>{torch ? 'Torch on' : 'Torch'}</Text>
        </Pressable>
      </View>
    </View>
  )
}

export function TypeMission({
  phrase,
  onDone,
  onTypo,
  onPaste,
  onActivity,
}: {
  phrase: string
  onDone: () => void
  onTypo: () => void
  onPaste: () => void
  onActivity: () => void
}) {
  const [text, setText] = useState('')
  const [refused, setRefused] = useState(false)
  const done = useRef(false)
  const progress = phraseProgress(phrase, text)

  function change(next: string) {
    if (done.current) return
    onActivity()
    if (!acceptKeystroke(text, next).accept) {
      // Let the native view take the value, then put the old one back so the
      // controlled input really resets.
      setRefused(true)
      onPaste()
      setText(next)
      requestAnimationFrame(() => setText(text))
      return
    }
    setRefused(false)
    const result = phraseProgress(phrase, next)
    if (result.typo && !progress.typo) {
      Vibration.vibrate(50)
      onTypo()
    }
    setText(next)
    if (result.done) {
      done.current = true
      Vibration.vibrate(40)
      // The next step is the sums pad: don't leave the keyboard over it.
      Keyboard.dismiss()
      onDone()
    }
  }

  const matched = phrase.slice(0, progress.correct)
  const rest = phrase.slice(progress.correct)
  return (
    <View style={{ alignSelf: 'stretch', gap: 14 }}>
      <Text style={[type.label, { textAlign: 'center' }]}>Type these words</Text>
      <Text
        accessibilityLabel={phrase}
        maxFontSizeMultiplier={1.3}
        style={{ fontSize: 30, fontWeight: '600', textAlign: 'center', lineHeight: 40 }}
      >
        <Text style={{ color: colors.success }}>{matched}</Text>
        <Text style={{ color: colors.paper }}>{rest}</Text>
      </Text>
      <TextInput
        value={text}
        onChangeText={change}
        autoFocus
        autoCorrect={false}
        autoCapitalize="none"
        autoComplete="off"
        spellCheck={false}
        importantForAutofill="no"
        contextMenuHidden
        keyboardType="visible-password"
        accessibilityLabel="Type the words"
        placeholder="Start typing…"
        placeholderTextColor={colors.muted}
        style={{
          minHeight: 60,
          borderRadius: 18,
          borderWidth: 2,
          borderColor: progress.typo || refused ? colors.miss : text ? colors.dawn : colors.border,
          backgroundColor: colors.card,
          paddingHorizontal: 16,
          fontSize: 22,
          color: colors.paper,
        }}
      />
      <Text
        style={[type.caption, { textAlign: 'center', color: progress.typo || refused ? colors.miss : colors.muted }]}
      >
        {refused ? 'Paste is off. Type it out.' : progress.typo ? 'Typo. Delete back to the green part.' : ' '}
      </Text>
    </View>
  )
}

export function MemoryMission({
  sequence,
  size,
  onDone,
  onMistake,
  onActivity,
}: {
  sequence: number[]
  size: number
  onDone: () => void
  onMistake: () => void
  onActivity: () => void
}) {
  const [watchStart, setWatchStart] = useState(() => Date.now() + 600)
  const [elapsed, setElapsed] = useState(-600)
  const [entered, setEntered] = useState<number[]>([])
  const [flash, setFlash] = useState<{ cell: number; ok: boolean } | null>(null)
  const done = useRef(false)
  const total = playbackMs(sequence.length)
  const watching = elapsed < total
  const signature = sequence.join(',')

  // A new sequence (after a mistake) replays from the start.
  useEffect(() => {
    setWatchStart(Date.now() + 600)
    setElapsed(-600)
    setEntered([])
  }, [signature])

  useEffect(() => {
    if (!watching) return
    const id = setInterval(() => setElapsed(Date.now() - watchStart), 50)
    return () => clearInterval(id)
  }, [watching, watchStart])

  useEffect(() => {
    if (!flash) return
    const id = setTimeout(() => setFlash(null), 220)
    return () => clearTimeout(id)
  }, [flash])

  const lit = watching ? litCell(sequence, elapsed) : null

  function tap(cell: number) {
    if (watching || done.current) return
    onActivity()
    const result = tapCell(sequence, entered, cell)
    if (result === 'wrong') {
      Vibration.vibrate(70)
      setFlash({ cell, ok: false })
      onMistake()
      return
    }
    setFlash({ cell, ok: true })
    if (result === 'done') {
      done.current = true
      Vibration.vibrate(40)
      onDone()
      return
    }
    setEntered([...entered, cell])
  }

  const cell = Math.floor((size - 24) / 3)
  return (
    <View style={{ alignItems: 'center', gap: 14 }}>
      <Text style={[type.body, { textAlign: 'center' }]}>
        {watching ? 'Watch the pattern' : `Tap it back · ${entered.length} of ${sequence.length}`}
      </Text>
      <View style={{ width: size, flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
        {Array.from({ length: MEMORY_CELLS }, (_, i) => {
          const on = lit === i || flash?.cell === i
          const bad = flash?.cell === i && !flash.ok
          return (
            <Pressable
              key={i}
              accessibilityRole="button"
              accessibilityLabel={`Square ${i + 1}`}
              disabled={watching}
              onPress={() => tap(i)}
              style={{
                width: cell,
                height: cell,
                borderRadius: 18,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: bad ? colors.miss : on ? colors.dawn : watching ? colors.surfaceLift : colors.card,
              }}
            />
          )
        })}
      </View>
      <Text style={type.caption}>
        {watching ? 'Five squares light up one by one.' : 'A mistake shows a new pattern.'}
      </Text>
    </View>
  )
}

function CameraPermission({ height, children }: { height: number; children: React.ReactNode }) {
  const [permission, requestPermission] = useCameraPermissions()
  if (!permission) return <View style={{ height }} />
  if (!permission.granted) {
    return (
      <View
        style={{
          height,
          alignSelf: 'stretch',
          borderRadius: 24,
          backgroundColor: colors.surfaceLift,
          alignItems: 'center',
          justifyContent: 'center',
          padding: 20,
          gap: 12,
        }}
      >
        <Text style={[type.body, { textAlign: 'center' }]}>
          {permission.canAskAgain
            ? 'SnoozePool needs the camera to compare your photo. It stays on this phone.'
            : 'Camera access is off for SnoozePool. Turn it on in system settings.'}
        </Text>
        {permission.canAskAgain ? (
          <PrimaryButton label="Allow camera" onPress={() => void requestPermission()} />
        ) : null}
      </View>
    )
  }
  return <>{children}</>
}

/**
 * Camera with a shutter. Hands back the photo's uri and its 20x20 grid
 * (PhotoPrint.kt). With `keepFile` false the cached photo is deleted at once.
 */
export function PhotoCamera({
  height,
  torch,
  busyLabel,
  shutterLabel,
  disabled,
  keepFile,
  onShot,
}: {
  height: number
  torch?: boolean
  busyLabel?: string
  shutterLabel: string
  disabled?: boolean
  keepFile: boolean
  onShot: (shot: { uri: string; grid: PhotoGrid } | null) => void
}) {
  const camera = useRef<CameraView>(null)
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)

  async function shoot() {
    if (!camera.current || busy) return
    setBusy(true)
    try {
      const picture = await camera.current.takePictureAsync({ quality: 0.6, shutterSound: false })
      const grid = picture?.uri ? await photoFingerprint(picture.uri, !keepFile) : null
      onShot(grid && picture ? { uri: picture.uri, grid } : null)
    } catch {
      onShot(null)
    } finally {
      setBusy(false)
    }
  }

  return (
    <CameraPermission height={height}>
      <View style={{ alignSelf: 'stretch', gap: 12 }}>
        <View style={{ height, alignSelf: 'stretch', borderRadius: 24, overflow: 'hidden', backgroundColor: '#000' }}>
          <CameraView
            ref={camera}
            style={{ flex: 1 }}
            facing="back"
            mode="picture"
            enableTorch={!!torch}
            onCameraReady={() => setReady(true)}
          />
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              top: '50%',
              left: '50%',
              width: height * 0.7,
              height: height * 0.7,
              marginLeft: -height * 0.35,
              marginTop: -height * 0.35,
              borderWidth: 2,
              borderColor: 'rgba(255,255,255,0.7)',
              borderRadius: 12,
            }}
          />
        </View>
        <PrimaryButton
          label={busy ? (busyLabel ?? 'Checking…') : shutterLabel}
          disabled={!ready || busy || disabled}
          onPress={() => void shoot()}
        />
      </View>
    </CameraPermission>
  )
}

export function PhotoMission({
  photo,
  height,
  onDone,
  onMiss,
  onActivity,
}: {
  photo: WakePhoto
  height: number
  onDone: (score: number) => void
  onMiss: (score: number | null) => void
  onActivity: () => void
}) {
  const [torch, setTorch] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [misses, setMisses] = useState(0)
  const [waitUntil, setWaitUntil] = useState(0)
  const [, setTick] = useState(0)
  const done = useRef(false)
  const wait = Math.max(0, waitUntil - Date.now())
  useEffect(() => {
    if (wait <= 0) return
    const id = setInterval(() => setTick((value) => value + 1), 500)
    return () => clearInterval(id)
  }, [wait])

  function onShot(shot: { uri: string; grid: PhotoGrid } | null) {
    if (done.current) return
    onActivity()
    if (!shot) {
      setMessage('Couldn’t take that photo. Try again.')
      return
    }
    const verdict = judgePhoto(photo, shot.grid)
    if (verdict.match) {
      done.current = true
      Vibration.vibrate(40)
      onDone(Math.round(verdict.score.score * 100) / 100)
      return
    }
    Vibration.vibrate(70)
    const next = misses + 1
    setMisses(next)
    setWaitUntil(Date.now() + photoCooldownMs(next))
    setMessage(verdict.reason)
    onMiss(verdict.score ? Math.round(verdict.score.score * 100) / 100 : null)
  }

  return (
    <View style={{ alignSelf: 'stretch', alignItems: 'center', gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, alignSelf: 'stretch' }}>
        {photo.uri ? (
          <Image
            source={{ uri: photo.uri }}
            accessibilityLabel={`Your photo of ${photo.label}`}
            style={{ width: 64, height: 64, borderRadius: 12, backgroundColor: colors.surfaceLift }}
          />
        ) : null}
        <Text style={[type.body, { flex: 1 }]}>
          Go to <Text style={{ fontWeight: '700' }}>{photo.label}</Text> and take the same photo.
        </Text>
      </View>
      <PhotoCamera
        height={height}
        torch={torch}
        keepFile={false}
        disabled={wait > 0}
        shutterLabel={wait > 0 ? `Try again in ${Math.ceil(wait / 1000)} s` : 'Take photo'}
        onShot={onShot}
      />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Text style={[type.caption, { flex: 1, color: message ? colors.miss : colors.muted }]}>
          {message ?? 'Frame it like your photo. The centre square counts.'}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={torch ? 'Torch off' : 'Torch on'}
          onPress={() => setTorch((value) => !value)}
          style={{
            paddingHorizontal: 12,
            paddingVertical: 6,
            borderRadius: 999,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: torch ? colors.dawnSoft : colors.card,
          }}
        >
          <Text style={type.label}>{torch ? 'Torch on' : 'Torch'}</Text>
        </Pressable>
      </View>
    </View>
  )
}

/**
 * Lights on: polls the ambient light sensor and passes once the room is
 * clearly brighter than when the mission started, held for a few seconds.
 * `onUnavailable` fires if the sensor can't start, so the alarm can move on.
 */
export function LightMission({
  size,
  onDone,
  onUnavailable,
  onActivity,
}: {
  size: number
  onDone: (baselineLux: number, peakLux: number) => void
  onUnavailable: () => void
  onActivity: () => void
}) {
  const [view, setView] = useState(() => lightView(startLightTrack(Date.now()), -1, Date.now()))
  const [lux, setLux] = useState(-1)
  const done = useRef(false)
  const callbacks = useRef({ onDone, onUnavailable, onActivity })
  callbacks.current = { onDone, onUnavailable, onActivity }

  useEffect(() => {
    const meter = startLight()
    if (!meter.ok) {
      callbacks.current.onUnavailable()
      return
    }
    let track = startLightTrack(Date.now())
    let lastPhase = ''
    let lastLux = -1
    const id = setInterval(() => {
      const now = Date.now()
      const reading = meter.read().lux
      track = stepLight(track, reading, now)
      const next = lightView(track, reading, now)
      setView(next)
      setLux(reading)
      // Switching a light on (or carrying the phone to one) counts as activity.
      const moved = lastLux >= 0 && reading >= 0 && Math.abs(reading - lastLux) > Math.max(5, lastLux * 0.25)
      if (next.phase !== lastPhase || moved) callbacks.current.onActivity()
      lastPhase = next.phase
      if (reading >= 0) lastLux = reading
      if (track.done && !done.current) {
        done.current = true
        Vibration.vibrate(40)
        callbacks.current.onDone(Math.round(track.baseline ?? 0), Math.round(track.peak))
      }
    }, 200)
    return () => {
      clearInterval(id)
      meter.stop()
    }
  }, [])

  const tone = view.phase === 'done' ? 'success' : view.phase === 'holding' ? 'set' : 'idle'
  const progress = view.phase === 'holding' || view.phase === 'done' ? view.fraction : view.level
  const hint =
    view.phase === 'reading'
      ? 'Reading the light in the room…'
      : view.phase === 'dark'
        ? `Switch on a real light and hold the phone face up under it. Needs ${view.target} lux.`
        : view.phase === 'holding'
          ? 'That’s it. Keep the phone face up in the light.'
          : 'Lights on.'
  return (
    <View style={{ alignItems: 'center', alignSelf: 'stretch', gap: 14 }}>
      <Dial size={size} progress={progress} tone={tone}>
        <Text
          maxFontSizeMultiplier={1.2}
          style={{ fontSize: 48, fontWeight: '600', color: colors.paper, fontVariant: ['tabular-nums'] }}
        >
          {lux < 0 ? '–' : Math.round(lux)}
        </Text>
        <Text style={type.label}>lux</Text>
      </Dial>
      <Text style={[type.body, { textAlign: 'center' }]}>{hint}</Text>
      <Text style={[type.caption, { textAlign: 'center' }]}>
        A screen or a torch flash won’t do: the light has to stay on.
      </Text>
    </View>
  )
}
