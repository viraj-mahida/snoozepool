import { Text, View } from 'react-native'
import { STAKE } from '../../../convex/rules'
import { colors, type } from '../theme'
import { Card } from './ui'

const STEPS = [
  { title: 'Set a wake-up time', detail: 'Choose one alarm per 12-hour round. Aim for at least 70 minutes from now.' },
  {
    title: `Check that ${STAKE} test SKR is locked`,
    detail: 'Booking can take five minutes and closes an hour before your alarm.',
  },
  {
    title: 'Get up and prove it',
    detail: 'Do the one activity you picked (sums by default) and sign once in your wallet within 10 minutes.',
  },
  {
    title: 'That’s it',
    detail: 'Once Solana confirms, the alarm stops and your stake unlocks.',
  },
]

export function HowItWorks() {
  return (
    <Card style={{ gap: 4 }}>
      <Text style={type.headline}>How a challenge works</Text>
      {STEPS.map((step, index) => (
        <View key={step.title} style={{ flexDirection: 'row', gap: 12, paddingVertical: 6, alignItems: 'center' }}>
          <View
            style={{
              width: 26,
              height: 26,
              borderRadius: 13,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: colors.dawnSoft,
            }}
          >
            <Text style={{ fontSize: 13, fontWeight: '700', color: colors.dawnDeep }}>{index + 1}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 15, fontWeight: '600', color: colors.paper }}>{step.title}</Text>
            <Text style={type.caption}>{step.detail}</Text>
          </View>
        </View>
      ))}
      <View style={{ flexDirection: 'row', gap: 10, marginTop: 8 }}>
        <View style={{ flex: 1, borderRadius: 14, padding: 12, backgroundColor: colors.successSoft }}>
          <Text style={{ fontSize: 14, fontWeight: '700', color: colors.success }}>Woke up</Text>
          <Text style={[type.caption, { color: colors.success, marginTop: 2 }]}>
            Keep your {STAKE} SKR and share the missed stakes.
          </Text>
        </View>
        <View style={{ flex: 1, borderRadius: 14, padding: 12, backgroundColor: colors.missSoft }}>
          <Text style={{ fontSize: 14, fontWeight: '700', color: colors.miss }}>Missed the alarm</Text>
          <Text style={[type.caption, { color: colors.miss, marginTop: 2 }]}>
            Lose your stake unless everyone misses. Then you get it back.
          </Text>
        </View>
      </View>
    </Card>
  )
}
