import { router } from 'expo-router'
import { Pressable, Text, View } from 'react-native'
import { formatRepeat, STAKE } from '../../../convex/rules'
import { formatClock } from '../format'
import { useClockFormat } from '../state/clock'
import { colors, type } from '../theme'
import { TimeText } from './ClockHero'
import { Card, Switch, Tag } from './ui'

export type AlarmRow = {
  _id: string
  hour: number
  minute: number
  days: number
  label: string
  enabled: boolean
  nextTs: number
  committedTs?: number | null
  timeZone?: string
  tzOffset?: number
  commitError?: string | null
}

export function sortAlarms(alarms: AlarmRow[]) {
  return alarms.slice().sort((a, b) => a.hour * 60 + a.minute - (b.hour * 60 + b.minute))
}

export function nextAlarm(alarms: AlarmRow[], now: number) {
  return alarms
    .filter((alarm) => alarm.enabled && alarm.nextTs > now)
    .slice()
    .sort((a, b) => a.nextTs - b.nextTs)[0]
}

function clockAt(now: number, hour: number, minute: number) {
  const date = new Date(now * 1000)
  date.setHours(hour, minute, 0, 0)
  return Math.floor(date.getTime() / 1000)
}

export function AlarmCard({
  alarm,
  now,
  next,
  staked,
  onToggle,
}: {
  alarm: AlarmRow
  now: number
  next: boolean
  staked?: boolean
  onToggle: (enabled: boolean) => void
}) {
  const { use24Hour } = useClockFormat()
  const ts = alarm.nextTs > 0 ? alarm.nextTs : clockAt(now, alarm.hour, alarm.minute)
  const pending = staked === false && alarm.enabled && !alarm.commitError && alarm.nextTs > now
  const open = () => router.push({ pathname: '/edit', params: { alarm: alarm._id } })
  const spoken = formatClock(ts, use24Hour)
  const meta = [alarm.label, alarm.enabled ? formatRepeat(alarm.days) : 'Off'].filter(Boolean).join(' · ')

  const booking = pending
    ? alarm.nextTs - now < 3600
      ? 'No confirmed lock. Check your vault.'
      : 'Booking pending · allow up to 5 minutes'
    : null
  const stakeLabel = staked ? `${STAKE} SKR locked` : null
  const editLabel = [
    staked === undefined ? 'Edit alarm' : 'Edit challenge',
    spoken,
    meta,
    next && 'Next',
    stakeLabel,
    booking,
    alarm.enabled && alarm.commitError,
  ]
    .filter(Boolean)
    .join(', ')

  return (
    <Card style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 0, paddingLeft: 0 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={editLabel}
        onPress={open}
        onLongPress={open}
        style={({ pressed }) => ({
          flex: 1,
          paddingLeft: 18,
          paddingRight: 12,
          paddingVertical: 16,
          opacity: pressed ? 0.7 : 1,
        })}
      >
        <TimeText
          unixSeconds={ts}
          use24Hour={use24Hour}
          size={32}
          color={alarm.enabled ? colors.paper : colors.muted}
        />
        <Text style={[type.label, { fontWeight: '400', marginTop: 2 }]}>{meta}</Text>
        {booking ? (
          <Text style={type.caption} accessibilityLiveRegion="polite">
            {booking}
          </Text>
        ) : null}
        {alarm.enabled && alarm.commitError ? (
          <Text style={[type.label, { marginTop: 4, color: colors.miss }]}>{alarm.commitError}</Text>
        ) : null}
        {next || staked ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
            {next ? <Tag label="Next" /> : null}
            {stakeLabel ? <Tag label={stakeLabel} tone="neutral" /> : null}
          </View>
        ) : null}
      </Pressable>
      <Switch
        label={`${alarm.enabled ? 'Turn off' : 'Turn on'} the ${spoken} alarm`}
        value={alarm.enabled}
        onChange={onToggle}
      />
    </Card>
  )
}
