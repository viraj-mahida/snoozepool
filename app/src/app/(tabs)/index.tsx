import { useCallback, useEffect } from 'react'
import { Alert, Text } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { useConvex, useMutation, useQuery } from 'convex/react'
import { api } from '../../convex-api'
import { convexConfigured } from '../_layout'
import { syncPracticeAlarms } from 'wakepool-alarm'
import { AlarmHome, type AlarmRow } from '../../components/AlarmHome'
import { PermissionsBanner } from '../../components/PermissionsBanner'
import { Card, Screen, TabHeader } from '../../components/ui'
import { useDeviceId } from '../../state/device'
import { deviceZone } from '../../state/zone'
import { useNow } from '../../state/now'
import { rememberActivities, useHistory } from '../../state/history'
import { usePool } from '../../state/pool'
import { explainChainError } from '../../solana/errors'
import { OFFLINE_MESSAGE, waitForServer } from '../../state/online'
import { type } from '../../theme'

function MockHome() {
  const deviceId = useDeviceId()
  const now = useNow()
  const mine = useQuery(api.pool.mine, deviceId ? { deviceId } : 'skip') as { alarms: AlarmRow[] } | undefined
  const syncDevice = useMutation(api.pool.syncDevice)
  const setAlarmEnabled = useMutation(api.pool.setAlarmEnabled)
  const convex = useConvex()
  const { ready } = useHistory()
  // The ring screen reads each alarm's activity from the phone when it can't reach the server.
  useEffect(() => {
    if (ready && mine?.alarms) rememberActivities('practice', mine.alarms)
  }, [ready, mine])

  useFocusEffect(
    useCallback(() => {
      if (!deviceId) return
      syncDevice({ deviceId, ...deviceZone() })
        .then((result) => syncPracticeAlarms(result))
        .catch(() => undefined)
    }, [deviceId, syncDevice]),
  )

  return (
    <AlarmHome
      now={now}
      alarms={mine?.alarms ?? []}
      loading={!mine}
      banner={<PermissionsBanner />}
      onToggle={(alarm, enabled) => {
        if (!deviceId) return
        waitForServer(convex)
          .then((online) => {
            if (!online) throw new Error(OFFLINE_MESSAGE)
            return setAlarmEnabled({ deviceId, alarmId: alarm._id, enabled })
          })
          .then(() => syncDevice({ deviceId, ...deviceZone() }))
          .then((result) => syncPracticeAlarms(result))
          .catch((error: unknown) =>
            Alert.alert(
              'Alarms',
              error instanceof Error && error.message === OFFLINE_MESSAGE ? OFFLINE_MESSAGE : explainChainError(error),
            ),
          )
      }}
    />
  )
}

export default function AlarmsTab() {
  const { setPool } = usePool()

  useFocusEffect(
    useCallback(() => {
      setPool('mock')
    }, [setPool]),
  )

  if (!convexConfigured) {
    return (
      <Screen edges={['top']}>
        <TabHeader title="Alarms" />
        <Card style={{ margin: 20 }}>
          <Text style={type.headline}>Alarms are offline</Text>
          <Text style={[type.body, { marginTop: 6 }]}>
            This version can’t connect to SnoozePool. Ask the app provider for an updated install link.
          </Text>
        </Card>
      </Screen>
    )
  }
  return <MockHome />
}
