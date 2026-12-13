import { Text, View } from 'react-native'
import { useHistory } from '../state/history'
import { formatSolveTime, localDayKey, recentDays, type DayMark } from '../wake/stats'
import { colors, type } from '../theme'
import { Card, StatTile } from './ui'

function days(n: number) {
  return n === 1 ? '1 day' : `${n} days`
}

/** Streak and recent wake-ups, from this phone's history. Hidden until the first wake-up. */
export function StatsCard() {
  const { ready, stats, events } = useHistory()
  // Cheap (a few hundred events); history re-renders every minute, so it rolls over at midnight.
  const strip = recentDays(events, Date.now(), localDayKey)
  if (!ready || stats.wakes === 0) return null
  return (
    <Card style={{ gap: 12 }} accessibilityLabel={`Wake streak ${days(stats.streak)}`}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
        <Text style={[type.label, { flex: 1 }]}>Wake streak</Text>
        <Text style={type.caption}>Best {days(stats.best)}</Text>
      </View>
      <Text style={{ fontSize: 34, fontWeight: '700', letterSpacing: -1, color: colors.paper }}>
        {days(stats.streak)}
        {stats.streak >= 3 ? ' 🔥' : ''}
      </Text>
      <DayStrip days={strip} />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <StatTile label="Last 7 days" value={String(stats.last7)} />
        <StatTile label="Wake-ups" value={String(stats.wakes)} />
        <StatTile label="Solve time" value={formatSolveTime(stats.medianSolveSec)} />
      </View>
    </Card>
  )
}

const WEEKDAY = ['S', 'M', 'T', 'W', 'T', 'F', 'S']

/** Two weeks at a glance: filled = woke, red = dozed, outline = no alarm. */
function DayStrip({ days: marks }: { days: DayMark[] }) {
  const woke = marks.filter((d) => d.mark === 'woke').length
  const dozed = marks.filter((d) => d.mark === 'dozed').length
  return (
    <View
      accessible
      accessibilityLabel={`Last two weeks: woke ${woke} ${woke === 1 ? 'day' : 'days'}, dozed ${dozed} ${dozed === 1 ? 'day' : 'days'}`}
      style={{ flexDirection: 'row', justifyContent: 'space-between' }}
    >
      {marks.map((d, i) => (
        <View key={d.day} style={{ alignItems: 'center', gap: 4 }}>
          <View
            style={{
              width: 16,
              height: 16,
              borderRadius: 8,
              backgroundColor: d.mark === 'woke' ? colors.success : d.mark === 'dozed' ? colors.miss : 'transparent',
              borderWidth: d.mark === 'none' ? 1.5 : 0,
              borderColor: colors.faint,
            }}
          />
          <Text style={{ fontSize: 10, color: i === marks.length - 1 ? colors.paper : colors.muted }}>
            {WEEKDAY[d.weekday]}
          </Text>
        </View>
      ))}
    </View>
  )
}
