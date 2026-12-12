import { router } from 'expo-router'
import { criticalPermissionsReady } from 'wakepool-alarm'
import { useAlarmPermissions } from '../state/permissions'
import { Banner } from './ui'

export function PermissionsBanner() {
  const { status, android } = useAlarmPermissions()
  if (!android || criticalPermissionsReady(status)) return null
  return (
    <Banner
      tone="warn"
      title="Alarms may not ring"
      detail="Notifications, exact alarms, full-screen alerts or battery access are off."
      action={{ label: 'Fix permissions', onPress: () => router.push('/setup') }}
    />
  )
}
