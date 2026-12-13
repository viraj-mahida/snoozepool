import { Text, View } from 'react-native'
import { splitTime } from '../format'
import { colors, type } from '../theme'

export function TimeText({
  unixSeconds,
  use24Hour,
  size = 80,
  color = colors.paper,
}: {
  unixSeconds: number
  use24Hour: boolean
  size?: number
  color?: string
}) {
  const parts = splitTime(unixSeconds, use24Hour)
  return (
    <View style={{ flexDirection: 'row', alignItems: 'baseline', maxWidth: '100%' }}>
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        maxFontSizeMultiplier={1.2}
        style={[
          type.hour,
          { fontSize: size, lineHeight: size * 1.15, letterSpacing: -size / 28, color, flexShrink: 1 },
        ]}
      >
        {parts.hour}:{parts.minute}
      </Text>
      {parts.period ? (
        <Text maxFontSizeMultiplier={1.2} style={[type.period, { fontSize: Math.max(13, size * 0.4), color }]}>
          {parts.period.toLowerCase()}
        </Text>
      ) : null}
    </View>
  )
}
