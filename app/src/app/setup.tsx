import { useState } from 'react'
import { Alert, Linking, Pressable, ScrollView, Text, View } from 'react-native'
import { scheduleTestAlarm } from 'wakepool-alarm'
import { PermissionList, readLateRings } from '../components/PermissionList'
import { CloseGlyph, Header, IconButton, PrimaryButton, Screen } from '../components/ui'
import { useAlarmPermissions } from '../state/permissions'
import { type } from '../theme'
import { goBack } from '../nav'

export default function Setup() {
  const { status, ready, android } = useAlarmPermissions()
  const [testing, setTesting] = useState(false)
  // Cheap synchronous read; re-done on each render (status refreshes on focus).
  const late = android ? readLateRings() : null

  return (
    <Screen>
      <Header
        title="Alarm reliability"
        left={
          <IconButton accessibilityLabel="Close" onPress={() => goBack('/')}>
            <CloseGlyph />
          </IconButton>
        }
      />

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32 }}>
        <Text style={[type.body, { marginTop: 8 }]}>
          {!ready
            ? 'Turn these on before locking SKR. The alarm has to fire with the screen off.'
            : status.dndBlocksAlarms
              ? 'Permissions are on, but Do Not Disturb is muting alarms right now. Fix it below.'
              : late
                ? 'Permissions are on, but this phone delayed an alarm recently. See Alarm timing below.'
                : 'Critical permissions are on. Optional rows still help on some phones.'}
        </Text>

        <PermissionList status={status} />

        <Text style={[type.caption, { marginTop: 16, lineHeight: 20 }]}>
          After a Fix tap, come back here. Android only applies some of these once you leave Settings.
        </Text>

        {android ? (
          <View style={{ marginTop: 24 }}>
            <PrimaryButton
              disabled={testing}
              label={testing ? 'Test alarm set…' : 'Test alarm in 1 minute'}
              onPress={() => {
                setTesting(true)
                scheduleTestAlarm(60_000)
                  .then(() => Alert.alert('Test alarm', 'Lock the phone. It should ring in about a minute.'))
                  .catch((error: unknown) =>
                    Alert.alert('Test alarm', error instanceof Error ? error.message : 'Could not schedule'),
                  )
                  .finally(() => setTesting(false))
              }}
            />
            <Pressable
              onPress={() => Linking.openURL('https://dontkillmyapp.com').catch(() => undefined)}
              style={{ paddingVertical: 16, alignItems: 'center' }}
            >
              <Text style={type.ghost}>Phone-maker background tips</Text>
            </Pressable>
          </View>
        ) : (
          <Text style={[type.caption, { marginTop: 24 }]}>Alarm permissions are Android-only.</Text>
        )}
      </ScrollView>
    </Screen>
  )
}
