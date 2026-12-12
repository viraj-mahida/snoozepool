import { Text, View } from 'react-native'
import { formatDuration } from '../../../convex/rules'
import { formatDayLabel } from '../format'
import { colors, type } from '../theme'
import type { AlarmRow } from './AlarmCard'
import { TimeText } from './ClockHero'
import { Card, Dial, TabIcon } from './ui'

const HORIZON = 12 * 60 * 60

export function NextChallenge({ alarm, until, use24Hour }: { alarm: AlarmRow; until: number; use24Hour: boolean }) {
  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View importantForAccessibility="no-hide-descendants">
          <Dial size={84} ticks={24} progress={1 - Math.min(until, HORIZON) / HORIZON}>
            <TabIcon kind="clock" color={colors.dawn} />
          </Dial>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={type.label}>
            {formatDayLabel(alarm.nextTs)} · in {formatDuration(until)}
          </Text>
          <TimeText unixSeconds={alarm.nextTs} use24Hour={use24Hour} size={40} />
          {alarm.label ? <Text style={type.caption}>{alarm.label}</Text> : null}
        </View>
      </View>
      {alarm.commitError ? (
        <Text accessibilityLiveRegion="polite" style={[type.label, { color: colors.miss, marginTop: 10 }]}>
          Booking failed. {alarm.commitError}
        </Text>
      ) : null}
    </Card>
  )
}
