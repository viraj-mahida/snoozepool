import { useEffect, useState } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'

const KEY = 'wakepool.deviceId'
/** A weak id from an old build, waiting to have its alarms moved to the new id. */
const LEGACY_KEY = 'wakepool.legacyDeviceId'
/** Must match DEVICE_ID_PATTERN in convex/device.ts. */
const STRONG = /^device-[0-9a-f]{48}$/

// All mounts (including push registration) must use the same installation.
// A weak id from an old build (time + small random number) is guessable, and
// the server no longer accepts it, so it is replaced once; PushHost then
// moves its practice alarms over (adoptLegacyDevice).
let pending: Promise<string> | undefined
async function loadDeviceId() {
  const existing = await AsyncStorage.getItem(KEY)
  if (existing && STRONG.test(existing)) return existing
  const bytes = crypto.getRandomValues(new Uint8Array(24))
  const created = 'device-' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  if (existing) await AsyncStorage.setItem(LEGACY_KEY, existing)
  await AsyncStorage.setItem(KEY, created)
  return created
}

/** Move an old weak id's server rows to this id, once. */
export async function adoptLegacyDevice(
  deviceId: string,
  adopt: (args: { from: string; to: string }) => Promise<unknown>,
) {
  const legacy = await AsyncStorage.getItem(LEGACY_KEY)
  if (!legacy) return
  try {
    await adopt({ from: legacy, to: deviceId })
  } catch (error) {
    // Offline: try again next launch. A server answer (nothing to move): done.
    const data = (error as { data?: unknown } | null)?.data
    const text = `${error instanceof Error ? error.message : ''} ${typeof data === 'string' ? data : ''}`
    if (!/Nothing to move|Update the app/.test(text)) throw error
  }
  await AsyncStorage.removeItem(LEGACY_KEY)
}

export function useDeviceId() {
  const [deviceId, setDeviceId] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    pending ??= loadDeviceId()
    pending
      .then((id) => {
        if (alive) setDeviceId(id)
      })
      .catch(() => {
        pending = undefined
      })
    return () => {
      alive = false
    }
  }, [])

  return deviceId
}
