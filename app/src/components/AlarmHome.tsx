import type { ReactNode } from 'react'
import { router } from 'expo-router'
import { Alert, Platform, ScrollView, Text, View } from 'react-native'
import { scheduleTestAlarm } from 'wakepool-alarm'
import { canCheckIn, formatDuration, STAKE, WAKE_WINDOW_SECONDS } from '../../../convex/rules'
import { formatDayLabel } from '../format'
import { useClockFormat } from '../state/clock'
import { colors, type } from '../theme'
import { AlarmCard, nextAlarm, sortAlarms, type AlarmRow } from './AlarmCard'
import { TimeText } from './ClockHero'
import { StatsCard } from './StatsCard'
import { Banner, Card, GhostButton, PrimaryButton, Screen, TabHeader } from './ui'

export type { AlarmRow }

/**
 * One tap from the empty state: a practice ring in a minute, so a new user
 * hears the alarm and tries the activity before setting a real one.
 */
function tryTestAlarm() {
  if (Platform.OS !== 'android') {
    router.push('/setup')
    return
  }
  scheduleTestAlarm(60_000)
    .then(() =>
      Alert.alert(
        'Test alarm in 1 minute',
        'Lock the phone. When it rings, do your activity to stop it. Nothing is staked.',
      ),
    )
    .catch((error: unknown) => Alert.alert('Test alarm', error instanceof Error ? error.message : 'Could not schedule'))
}

export function AlarmHome({
  now,
  alarms,
  loading,
  banner,
  onToggle,
}: {
  now: number
  alarms: AlarmRow[]
  loading?: boolean
  banner?: ReactNode
  onToggle: (alarm: AlarmRow, enabled: boolean) => void
}) {
  const { use24Hour } = useClockFormat()
  const ringingTs = alarms.find((alarm) => alarm.enabled && canCheckIn(now, alarm.nextTs))?.nextTs
  const upcoming = nextAlarm(alarms, now)
  const sorted = sortAlarms(alarms)
  const onCount = sorted.filter((alarm) => alarm.enabled).length

  return (
    <Screen edges={['top']}>
      <TabHeader
        title="Alarms"
        subtitle="Free alarms · no wallet needed"
        action={{ label: 'New', accessibilityLabel: 'New alarm', onPress: () => router.push('/edit') }}
      />
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 20, gap: 12 }}
        showsVerticalScrollIndicator={false}
      >
        {banner}

        {ringingTs ? (
          <Banner
            title="Ringing now"
            detail={`Do your activity to stop it. ${formatDuration(Math.max(0, ringingTs + WAKE_WINDOW_SECONDS - now))} left.`}
            action={{
              label: 'Start activity',
              onPress: () => router.push({ pathname: '/ring', params: { ts: String(ringingTs) } }),
            }}
          />
        ) : upcoming ? (
          <Card>
            <Text style={type.label}>Next alarm · {formatDayLabel(upcoming.nextTs)}</Text>
            <View style={{ marginTop: 4 }}>
              <TimeText unixSeconds={upcoming.nextTs} use24Hour={use24Hour} size={56} />
            </View>
            <Text style={[type.body, { marginTop: 2 }]}>
              Rings in{' '}
              <Text style={{ fontWeight: '600', color: colors.paper }}>{formatDuration(upcoming.nextTs - now)}</Text>
              {upcoming.label ? ` · ${upcoming.label}` : ''}
            </Text>
          </Card>
        ) : null}

        <StatsCard />

        {loading ? (
          <Card>
            <Text accessibilityLiveRegion="polite" style={type.body}>
              Loading your alarms…
            </Text>
          </Card>
        ) : sorted.length === 0 ? (
          <Card style={{ alignItems: 'center', paddingVertical: 28, gap: 14 }}>
            <Text style={[type.headline, { textAlign: 'center' }]}>No alarms yet</Text>
            <Text style={[type.body, { textAlign: 'center' }]}>
              Try a test alarm with your phone locked. Do its activity to stop it.
            </Text>
            <View style={{ alignSelf: 'stretch' }}>
              <PrimaryButton label="Add alarm" onPress={() => router.push('/edit')} />
              <GhostButton label="Test alarm in 1 minute" onPress={tryTestAlarm} />
            </View>
          </Card>
        ) : (
          <>
            <View style={{ flexDirection: 'row', alignItems: 'baseline', marginTop: 8 }}>
              <Text style={[type.section, { flex: 1 }]}>All alarms</Text>
              <Text style={type.caption}>
                {onCount} of {sorted.length} on
              </Text>
            </View>
            {sorted.map((alarm) => (
              <AlarmCard
                key={alarm._id}
                alarm={alarm}
                now={now}
                next={!ringingTs && upcoming?._id === alarm._id}
                onToggle={(enabled) => onToggle(alarm, enabled)}
              />
            ))}
          </>
        )}

        <Card
          tone="soft"
          onPress={() => router.navigate('/pool')}
          accessibilityLabel={`Open Challenge. Put ${STAKE} test SKR on waking up.`}
          style={{ marginTop: 8, flexDirection: 'row', alignItems: 'center' }}
        >
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 16, fontWeight: '600', color: colors.dawnDeep }}>Try a wake-up challenge</Text>
            <Text style={[type.label, { fontWeight: '400', marginTop: 2, color: colors.dawnDeep }]}>
              Put {STAKE} test SKR on getting up. Do one activity and sign once to keep it.
            </Text>
          </View>
          <Text style={{ fontSize: 22, color: colors.dawnDeep, marginLeft: 8 }}>›</Text>
        </Card>
      </ScrollView>
    </Screen>
  )
}
