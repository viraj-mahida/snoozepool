import { useRef } from 'react'
import { Platform, ScrollView, Text, View } from 'react-native'
import { router } from 'expo-router'
import { alarmModuleAvailable, criticalPermissionsReady, photoSupported } from 'wakepool-alarm'
import { Chips, Group, ListRow, Screen, StatusDot, Switch, TabHeader } from '../../components/ui'
import { useAlarmSound } from '../../state/alarmSound'
import { useClockFormat } from '../../state/clock'
import { useHistory } from '../../state/history'
import { useAlarmPermissions } from '../../state/permissions'
import { colors, type } from '../../theme'

function VolumeSlider({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  const width = useRef(1)
  function at(x: number) {
    onChange(Math.min(1, Math.max(0, Math.round((x / width.current) * 20) / 20)))
  }
  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel="Alarm volume"
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={({ nativeEvent }) => {
        const delta = nativeEvent.actionName === 'increment' ? 0.05 : -0.05
        onChange(Math.max(0, Math.min(1, value + delta)))
      }}
      accessibilityValue={{ text: `${Math.round(value * 100)} percent` }}
      onLayout={(event) => {
        width.current = Math.max(1, event.nativeEvent.layout.width)
      }}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderGrant={(event) => at(event.nativeEvent.locationX)}
      onResponderMove={(event) => at(event.nativeEvent.locationX)}
      style={{ height: 48, justifyContent: 'center' }}
    >
      <View style={{ height: 8, borderRadius: 4, backgroundColor: colors.surfaceLift, overflow: 'hidden' }}>
        <View style={{ width: `${Math.round(value * 100)}%`, height: 8, backgroundColor: colors.dawn }} />
      </View>
    </View>
  )
}

export default function Settings() {
  const { use24Hour, ready, setUse24Hour } = useClockFormat()
  const permissions = useAlarmPermissions()
  const { settings, missingCustom, patch } = useAlarmSound()
  const { prefs, setPrefs } = useHistory()
  const android = Platform.OS === 'android' && alarmModuleAvailable()
  const reliable = criticalPermissionsReady(permissions.status)

  if (!ready) return <Screen edges={['top']}>{null}</Screen>

  return (
    <Screen edges={['top']}>
      <TabHeader title="Settings" />
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32 }}>
        <Group title="Clock">
          <ListRow
            title="24-hour time"
            detail="Show hours from 00 to 23"
            last
            trailing={<Switch label="24-hour time" value={use24Hour} onChange={setUse24Hour} />}
          />
        </Group>

        <Group title="Wake-up" footer="Pick one activity when you save each alarm. Math is the default.">
          <ListRow
            title="Hard mode"
            detail="Free alarms ask for 20 steps or two-digit sums, the same as an SKR challenge"
            trailing={
              <Switch
                label="Hard mode for free alarms"
                value={prefs.practiceLevel === 'hard'}
                onChange={(value) => setPrefs({ practiceLevel: value ? 'hard' : 'easy' })}
              />
            }
          />
          <ListRow
            title="How SnoozePool works"
            detail="Replay the intro"
            chevron
            last
            onPress={() => router.push('/welcome')}
          />
        </Group>

        <Group
          title="Activity setup"
          footer="Scan a code and Photo of a place need these first. Keep the code or the spot in another room."
        >
          <ListRow
            title="Wake-up code"
            detail={prefs.wakeCode ? prefs.wakeCode.label : 'Not set'}
            chevron
            last={!photoSupported()}
            onPress={() => router.push('/code')}
          />
          {photoSupported() ? (
            <ListRow
              title="Wake-up spot"
              detail={prefs.wakePhoto ? prefs.wakePhoto.label : 'Not set'}
              chevron
              last
              onPress={() => router.push('/photo')}
            />
          ) : null}
        </Group>

        {android ? (
          <>
            <Group title="Reliability">
              <ListRow
                leading={<StatusDot ok={reliable} />}
                title={reliable ? 'Alarms will ring' : 'Alarms may not ring'}
                detail={
                  reliable
                    ? 'Notifications, exact alarms, full-screen and battery are on'
                    : 'Fix permissions so alarms ring with the screen off'
                }
                chevron
                last
                onPress={() => router.push('/setup')}
              />
            </Group>

            <Group title="Sound">
              <ListRow
                title="Alarm sound"
                detail={missingCustom ? 'Custom file missing · using Pulse' : settings.soundLabel}
                chevron
                onPress={() => router.push('/sound')}
              />
              <ListRow
                title="Vibrate"
                detail="Helps if the room is loud or the phone is under a pillow"
                trailing={
                  <Switch
                    label="Vibrate"
                    value={settings.vibrate}
                    onChange={(value) => void patch({ vibrate: value })}
                  />
                }
              />
              <ListRow
                title="Gradually increase volume"
                detail={
                  settings.gradual ? `Full volume after ${settings.rampSeconds} seconds` : 'Full volume immediately'
                }
                last={!settings.gradual}
                trailing={
                  <Switch
                    label="Gradually increase volume"
                    value={settings.gradual}
                    onChange={(value) => void patch({ gradual: value })}
                  />
                }
              />
              {settings.gradual ? (
                <View style={{ paddingHorizontal: 18, paddingBottom: 16 }}>
                  <Chips
                    items={([15, 30, 60] as const).map((seconds) => ({ value: seconds, label: `${seconds} sec` }))}
                    value={settings.rampSeconds}
                    onChange={(seconds) => void patch({ rampSeconds: seconds })}
                  />
                </View>
              ) : null}
            </Group>

            <Group title="Volume">
              <View style={{ paddingHorizontal: 18, paddingVertical: 14 }}>
                <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
                  <Text style={{ flex: 1, fontSize: 16, fontWeight: '500', color: colors.paper }}>Alarm volume</Text>
                  <Text style={[type.label, { color: colors.paper, fontVariant: ['tabular-nums'] }]}>
                    {Math.round(settings.volume * 100)}%
                  </Text>
                </View>
                <VolumeSlider value={settings.volume} onChange={(value) => void patch({ volume: value })} />
                {settings.volume < 0.3 ? (
                  <Text style={[type.label, { color: colors.miss }]}>Below 30% may be too quiet to wake you</Text>
                ) : null}
              </View>
            </Group>
          </>
        ) : null}

        <Text style={[type.caption, { marginTop: 24, marginHorizontal: 4 }]}>
          Free alarms work without a wallet. Open Challenge to manage your wallet and test SKR.
        </Text>
      </ScrollView>
    </Screen>
  )
}
