import { ScrollView, Text, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { formatDuration, roundEnd, STAKE } from '../../../convex/rules'
import { MarketQuote } from '../components/MarketQuote'
import { Dial, PrimaryButton, Screen } from '../components/ui'
import { useNow } from '../state/now'
import { colors, type } from '../theme'

export default function Result() {
  const params = useLocalSearchParams<{ status?: string; round?: string }>()
  const awake = params.status === 'awake'
  const now = useNow()
  const id = Number(params.round)
  const resultRoundId = Number.isSafeInteger(id) && id > 0 && id < 1_000_000 ? id : undefined
  const left = resultRoundId === undefined ? null : roundEnd(resultRoundId) - now
  const color = awake ? colors.success : colors.miss

  return (
    <Screen>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{
          flexGrow: 1,
          justifyContent: 'center',
          paddingHorizontal: 20,
          paddingVertical: 12,
          gap: 14,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <View importantForAccessibility="no-hide-descendants">
            <Dial size={98} ticks={32} progress={1} tone={awake ? 'success' : 'missed'}>
              <Text allowFontScaling={false} style={{ fontSize: 26, fontWeight: '700', color }}>
                {awake ? '✓' : '×'}
              </Text>
            </Dial>
          </View>
          <View style={{ flex: 1, gap: 4 }}>
            <Text accessibilityRole="header" style={[type.title, { fontSize: 28, fontWeight: '700' }]}>
              {awake ? 'You passed' : 'You missed it'}
            </Text>
            <Text style={[type.headline, { color }]}>
              {awake ? `You kept ${STAKE} SKR. The alarm is off.` : `${STAKE} SKR goes into the pool`}
            </Text>
          </View>
        </View>
        <MarketQuote resultRoundId={resultRoundId} kind={awake ? 'awake' : 'miss'} />
        <View style={{ paddingHorizontal: 4, gap: 4 }}>
          <Text style={type.headline}>
            {left != null && left > 0 ? `Round ends in ${formatDuration(left)}` : 'Round payout'}
          </Text>
          <Text style={[type.body, { fontSize: 15, lineHeight: 20 }]}>
            {awake
              ? 'Once the round closes and all alarms are final, you share any missed stakes.'
              : 'The people who woke up split the pool. If everyone missed, you get your SKR back.'}
          </Text>
        </View>
      </ScrollView>
      <View style={{ paddingHorizontal: 20, paddingBottom: 16, paddingTop: 8 }}>
        <PrimaryButton label="Back to Challenge" onPress={() => router.replace('/pool')} />
      </View>
    </Screen>
  )
}
