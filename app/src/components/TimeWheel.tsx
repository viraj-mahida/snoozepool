import { useEffect, useRef } from 'react'
import { Pressable, ScrollView, Text, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native'
import { colors } from '../theme'

const ITEM_HEIGHT = 68

export function TimeWheel({
  items,
  label,
  value,
  onChange,
  format,
  width = 104,
  textClassName,
}: {
  items: number[]
  label: string
  value: number
  onChange: (value: number) => void
  format: (value: number) => string
  width?: number
  textClassName?: string
}) {
  const ref = useRef<ScrollView>(null)
  const index = Math.max(0, items.indexOf(value))

  useEffect(() => {
    ref.current?.scrollTo({ y: index * ITEM_HEIGHT, animated: false })
  }, [index])

  function settle(event: NativeSyntheticEvent<NativeScrollEvent>) {
    const next = Math.round(event.nativeEvent.contentOffset.y / ITEM_HEIGHT)
    const item = items[Math.min(items.length - 1, Math.max(0, next))]
    if (item === undefined) return
    if (item !== value) onChange(item)
    // Re-snap even when the value didn't change, so a slow drag never leaves
    // the wheel resting between two numbers.
    else ref.current?.scrollTo({ y: index * ITEM_HEIGHT, animated: true })
  }

  function step(delta: number) {
    const item = items[(index + delta + items.length) % items.length]
    if (item !== undefined) onChange(item)
  }

  return (
    <View style={{ height: 204, width, overflow: 'hidden' }}>
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          left: 4,
          right: 4,
          top: 68,
          height: 68,
          borderRadius: 16,
          borderWidth: 1,
          borderColor: colors.dawn,
          backgroundColor: colors.dawnSoft,
        }}
      />
      <ScrollView
        ref={ref}
        // Inside the edit screen's own ScrollView: without this Android hands
        // the vertical drag to the parent and the wheel never turns.
        nestedScrollEnabled
        showsVerticalScrollIndicator={false}
        snapToInterval={ITEM_HEIGHT}
        decelerationRate="fast"
        contentContainerStyle={{ paddingVertical: ITEM_HEIGHT }}
        onLayout={() => ref.current?.scrollTo({ y: index * ITEM_HEIGHT, animated: false })}
        onMomentumScrollEnd={settle}
        // A slow drag that stops dead has no momentum phase on Android.
        onScrollEndDrag={(event) => {
          if (Math.abs(event.nativeEvent.velocity?.y ?? 0) < 0.05) settle(event)
        }}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{ text: format(value) }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(event) => step(event.nativeEvent.actionName === 'increment' ? 1 : -1)}
      >
        {items.map((item) => {
          const selected = item === value
          return (
            <Pressable
              key={item}
              // Tapping the number above or below the highlight picks it.
              onPress={selected ? undefined : () => onChange(item)}
              importantForAccessibility="no"
              style={{ height: ITEM_HEIGHT, alignItems: 'center', justifyContent: 'center' }}
            >
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                maxFontSizeMultiplier={1.3}
                style={{
                  fontSize: textClassName ? 22 : 40,
                  fontWeight: selected ? '600' : '500',
                  letterSpacing: textClassName ? 0.4 : -1,
                  color: selected ? colors.paper : colors.muted,
                  fontVariant: ['tabular-nums'],
                }}
              >
                {format(item)}
              </Text>
            </Pressable>
          )
        })}
      </ScrollView>
    </View>
  )
}
