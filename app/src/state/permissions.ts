import { useCallback, useEffect, useState } from 'react'
import { AppState, PermissionsAndroid, Platform } from 'react-native'
import {
  alarmModuleAvailable,
  criticalPermissionsReady,
  getPermissionStatus,
  type PermissionStatus,
} from 'wakepool-alarm'

const OPEN: PermissionStatus = {
  exactAlarms: true,
  notifications: true,
  fullScreen: true,
  battery: true,
  overlay: true,
  needsAutostartHint: false,
  dndBlocksAlarms: false,
}

export function readPermissionStatus(): PermissionStatus {
  if (Platform.OS !== 'android' || !alarmModuleAvailable()) return OPEN
  return getPermissionStatus()
}

export function useAlarmPermissions() {
  const [status, setStatus] = useState<PermissionStatus>(readPermissionStatus)

  const refresh = useCallback(() => {
    setStatus(readPermissionStatus())
  }, [])

  useEffect(() => {
    refresh()
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh()
    })
    return () => sub.remove()
  }, [refresh])

  return {
    status,
    refresh,
    ready: criticalPermissionsReady(status),
    android: Platform.OS === 'android' && alarmModuleAvailable(),
  }
}

export async function requestNotificationPermission() {
  if (Platform.OS !== 'android') return true
  const granted = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS)
  return granted === PermissionsAndroid.RESULTS.GRANTED
}
