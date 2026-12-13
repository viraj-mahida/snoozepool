import AsyncStorage from '@react-native-async-storage/async-storage'
import { useEffect } from 'react'
import { alarmModuleAvailable, cancelFollowUps } from 'wakepool-alarm'

/** Where older builds kept staked wakes waiting for their second ring. */
const OLD_OPEN_WAKES_KEY = 'wakepool.openWakes'

/**
 * There is no second ring any more. Cancel every follow-up and backup ring
 * the native module still holds (free and staked, armed by an older build or
 * before an update), and drop the old open-wakes list.
 */
export function cancelAllFollowUps() {
  if (!alarmModuleAvailable()) return
  cancelFollowUps(true)
  cancelFollowUps(false)
}

/** Once on app start. */
export function useClearFollowUps() {
  useEffect(() => {
    cancelAllFollowUps()
    AsyncStorage.removeItem(OLD_OPEN_WAKES_KEY).catch(() => undefined)
  }, [])
}
