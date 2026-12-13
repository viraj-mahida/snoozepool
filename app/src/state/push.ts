import { useEffect } from 'react'
import { Platform } from 'react-native'
import { useRouter, type Href } from 'expo-router'
import { useMutation } from 'convex/react'
import Constants from 'expo-constants'
import * as Device from 'expo-device'
import * as Notifications from 'expo-notifications'
import { api } from '../convex-api'
import { adoptLegacyDevice, useDeviceId } from './device'
import { useSession } from './session'

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
})

function projectId() {
  return (
    (process.env.EXPO_PUBLIC_EAS_PROJECT_ID?.trim() || undefined) ??
    Constants.easConfig?.projectId ??
    (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId
  )
}

export function PushHost() {
  const router = useRouter()
  const deviceId = useDeviceId()
  const { session } = useSession()
  const register = useMutation(api.push.register)
  const adoptDevice = useMutation(api.device.adoptDevice)

  useEffect(() => {
    if (!deviceId) return
    adoptLegacyDevice(deviceId, adoptDevice).catch(() => undefined)
  }, [deviceId, adoptDevice])

  useEffect(() => {
    if (Platform.OS !== 'android') return
    Notifications.setNotificationChannelAsync('wakepool-alarm', {
      name: 'SnoozePool alarm',
      importance: Notifications.AndroidImportance.MAX,
      bypassDnd: true,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      vibrationPattern: [0, 500, 400, 500],
      enableVibrate: true,
    }).catch(() => undefined)
    Notifications.setNotificationChannelAsync('wakepool', {
      name: 'SnoozePool',
      importance: Notifications.AndroidImportance.DEFAULT,
    }).catch(() => undefined)
  }, [])

  useEffect(() => {
    if (!deviceId || Platform.OS !== 'android' || !Device.isDevice) return
    const easId = projectId()
    if (!easId) return
    let alive = true
    ;(async () => {
      const existing = await Notifications.getPermissionsAsync()
      let granted = existing.granted
      if (!granted) {
        const asked = await Notifications.requestPermissionsAsync()
        granted = asked.granted
      }
      if (!granted || !alive) return
      const token = await Notifications.getExpoPushTokenAsync({ projectId: easId })
      if (!alive) return
      await register({ deviceId, token: token.data, session: session ?? null })
    })().catch(() => undefined)
    return () => {
      alive = false
    }
  }, [deviceId, register, session])

  useEffect(() => {
    function open(url: unknown) {
      if (typeof url !== 'string' || !url.startsWith('/')) return
      router.push(url as Href)
    }
    const response = Notifications.getLastNotificationResponse()
    if (response) {
      open(response.notification.request.content.data?.url)
      Notifications.clearLastNotificationResponse()
    }
    const sub = Notifications.addNotificationResponseReceivedListener((event) => {
      open(event.notification.request.content.data?.url)
      Notifications.clearLastNotificationResponse()
    })
    return () => sub.remove()
  }, [router])

  return null
}
