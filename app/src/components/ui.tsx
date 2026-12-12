import { useEffect, useRef, type ReactNode } from 'react'
import { Animated, Modal, Pressable, Switch as NativeSwitch, Text, View } from 'react-native'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { accentShadow, colors, shadow, type } from '../theme'

export function Screen({ children, edges }: { children: ReactNode; edges?: ('top' | 'bottom')[] }) {
  return (
    <SafeAreaView edges={edges ?? ['top', 'bottom']} style={{ flex: 1, backgroundColor: colors.ink }}>
      <View style={{ flex: 1, width: '100%', maxWidth: 430, alignSelf: 'center' }}>{children}</View>
    </SafeAreaView>
  )
}

export function Wordmark() {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
      <Text style={type.wordmarkItalic}>Snooze</Text>
      <Text style={type.wordmarkSans}>Pool</Text>
    </View>
  )
}

export function Header({ title, left, right }: { title?: string; left?: ReactNode; right?: ReactNode }) {
  return (
    <View style={{ paddingHorizontal: 20, paddingTop: 8, minHeight: 56, flexDirection: 'row', alignItems: 'center' }}>
      <View style={{ width: 44 }}>{left}</View>
      <Text accessibilityRole="header" style={[type.headline, { flex: 1, textAlign: 'center' }]}>
        {title}
      </Text>
      <View style={{ width: 44, alignItems: 'flex-end' }}>{right}</View>
    </View>
  )
}

export function TabHeader({
  title,
  subtitle,
  action,
}: {
  title: string
  subtitle?: string
  action?: { label: string; accessibilityLabel?: string; onPress: () => void }
}) {
  return (
    <View
      style={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: 4, flexDirection: 'row', alignItems: 'center' }}
    >
      <View style={{ flex: 1, paddingRight: 12 }}>
        <Text accessibilityRole="header" style={[type.title, { fontWeight: '700', fontSize: 28, letterSpacing: -0.8 }]}>
          {title}
        </Text>
        {subtitle ? <Text style={[type.label, { fontWeight: '400', marginTop: 2 }]}>{subtitle}</Text> : null}
      </View>
      {action ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={action.accessibilityLabel ?? action.label}
          onPress={action.onPress}
          hitSlop={8}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            paddingHorizontal: 14,
            minHeight: 48,
            borderRadius: 24,
            backgroundColor: pressed ? colors.dawnDeep : colors.dawn,
          })}
        >
          <PlusGlyph size={12} />
          <Text maxFontSizeMultiplier={1.4} numberOfLines={1} style={[type.button, { fontSize: 15 }]}>
            {action.label}
          </Text>
        </Pressable>
      ) : null}
    </View>
  )
}

export function IconButton({
  onPress,
  accessibilityLabel,
  children,
  accent,
  size = 44,
}: {
  onPress: () => void
  accessibilityLabel: string
  children: ReactNode
  accent?: boolean
  size?: number
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      hitSlop={8}
      style={({ pressed }) => ({
        width: size,
        height: size,
        borderRadius: size / 2,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: accent ? 0 : 1,
        borderColor: colors.border,
        backgroundColor: accent
          ? pressed
            ? colors.dawnDeep
            : colors.dawn
          : pressed
            ? colors.surfaceLift
            : colors.card,
      })}
    >
      {children}
    </Pressable>
  )
}

export function PlusGlyph({ color = colors.onDawn, size = 18 }: { color?: string; size?: number }) {
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ position: 'absolute', width: size, height: 2, borderRadius: 1, backgroundColor: color }} />
      <View style={{ position: 'absolute', width: 2, height: size, borderRadius: 1, backgroundColor: color }} />
    </View>
  )
}

export function MinusGlyph({ color = colors.paper, size = 16 }: { color?: string; size?: number }) {
  return <View style={{ width: size, height: 2, borderRadius: 1, backgroundColor: color }} />
}

export function CloseGlyph() {
  return <Text style={{ color: colors.paper, fontSize: 16, lineHeight: 20 }}>✕</Text>
}

export function BackGlyph() {
  return <Text style={{ color: colors.paper, fontSize: 28, lineHeight: 30, marginTop: -3, marginLeft: -2 }}>‹</Text>
}

export function Chevron() {
  return <Text style={{ color: colors.muted, fontSize: 22, lineHeight: 24, marginLeft: 8 }}>›</Text>
}

export function Card({
  children,
  onPress,
  onLongPress,
  style,
  accessibilityLabel,
  tone = 'plain',
}: {
  children: ReactNode
  onPress?: () => void
  onLongPress?: () => void
  style?: object
  accessibilityLabel?: string
  tone?: 'plain' | 'accent' | 'soft' | 'danger'
}) {
  const bg =
    tone === 'accent'
      ? colors.dawn
      : tone === 'soft'
        ? colors.dawnSoft
        : tone === 'danger'
          ? colors.missSoft
          : colors.card
  const base = [
    {
      borderRadius: 20,
      paddingHorizontal: 18,
      paddingVertical: 16,
      backgroundColor: bg,
      borderWidth: tone === 'plain' ? 1 : 0,
      borderColor: colors.border,
    },
    tone === 'accent' ? accentShadow : shadow,
    style,
  ]
  if (!onPress) return <View style={base}>{children}</View>
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [...base, pressed ? { opacity: 0.85 } : null]}
    >
      {children}
    </Pressable>
  )
}

export function Tag({ label, tone = 'accent' }: { label: string; tone?: 'accent' | 'neutral' | 'success' | 'danger' }) {
  const palette = {
    accent: [colors.dawnSoft, colors.dawnDeep],
    neutral: [colors.surfaceLift, colors.paperDim],
    success: [colors.successSoft, colors.success],
    danger: [colors.missSoft, colors.miss],
  }[tone]
  return (
    <View
      style={{
        alignSelf: 'flex-start',
        paddingHorizontal: 9,
        paddingVertical: 3,
        borderRadius: 999,
        backgroundColor: palette[0],
      }}
    >
      <Text style={{ fontSize: 13, fontWeight: '600', color: palette[1] }}>{label}</Text>
    </View>
  )
}

export function Switch({
  value,
  onChange,
  label,
}: {
  value: boolean
  onChange: (value: boolean) => void
  label: string
}) {
  return (
    <NativeSwitch
      hitSlop={10}
      accessibilityLabel={label}
      value={value}
      onValueChange={onChange}
      trackColor={{ false: colors.faint, true: colors.dawn }}
      thumbColor={colors.card}
      ios_backgroundColor={colors.faint}
    />
  )
}

export function Group({ title, children, footer }: { title?: string; children: ReactNode; footer?: string }) {
  return (
    <View style={{ marginTop: 24 }}>
      {title ? <Text style={[type.section, { marginBottom: 8, marginLeft: 4 }]}>{title}</Text> : null}
      <View
        style={{
          backgroundColor: colors.card,
          borderRadius: 20,
          borderWidth: 1,
          borderColor: colors.border,
          overflow: 'hidden',
        }}
      >
        {children}
      </View>
      {footer ? <Text style={[type.caption, { marginTop: 8, marginHorizontal: 4 }]}>{footer}</Text> : null}
    </View>
  )
}

export function ListRow({
  title,
  detail,
  onPress,
  trailing,
  chevron,
  last,
  leading,
  danger,
  selected,
}: {
  title: string
  detail?: string
  onPress?: () => void
  trailing?: ReactNode
  chevron?: boolean
  last?: boolean
  leading?: ReactNode
  danger?: boolean
  /** One of a set of choices: TalkBack reads "selected". */
  selected?: boolean
}) {
  return (
    <Pressable
      accessible={Boolean(onPress)}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityState={selected === undefined ? undefined : { selected }}
      onPress={onPress}
      disabled={!onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: 56,
        paddingHorizontal: 18,
        paddingVertical: 14,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: colors.line,
        backgroundColor: pressed && onPress ? colors.inkLift : 'transparent',
      })}
    >
      {leading ? <View style={{ marginRight: 12 }}>{leading}</View> : null}
      <View style={{ flex: 1, paddingRight: 12 }}>
        <Text style={{ fontSize: 16, fontWeight: '500', color: danger ? colors.miss : colors.paper }}>{title}</Text>
        {detail ? (
          <Text style={[type.label, { marginTop: 3, fontWeight: '400', lineHeight: 19 }]}>{detail}</Text>
        ) : null}
      </View>
      {trailing}
      {chevron ? <Chevron /> : null}
    </Pressable>
  )
}

export function StatusDot({ ok }: { ok: boolean }) {
  return <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: ok ? colors.success : colors.miss }} />
}

export function StatTile({ label, value, emphasis }: { label: string; value: string; emphasis?: boolean }) {
  return (
    <View
      style={{
        flex: 1,
        borderRadius: 18,
        paddingVertical: 14,
        paddingHorizontal: 12,
        backgroundColor: emphasis ? colors.dawnSoft : colors.card,
        borderWidth: emphasis ? 0 : 1,
        borderColor: colors.border,
      }}
    >
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        style={{
          fontSize: 22,
          fontWeight: '600',
          letterSpacing: -0.6,
          color: emphasis ? colors.dawnDeep : colors.paper,
          fontVariant: ['tabular-nums'],
        }}
      >
        {value}
      </Text>
      <Text
        numberOfLines={2}
        style={[type.caption, { marginTop: 2, color: emphasis ? colors.dawnDeep : colors.paperDim }]}
      >
        {label}
      </Text>
    </View>
  )
}

export function Banner({
  title,
  detail,
  action,
  tone = 'accent',
}: {
  title: string
  detail?: string
  action?: { label: string; onPress: () => void }
  tone?: 'accent' | 'warn'
}) {
  const accent = tone === 'accent'
  return (
    <View
      style={[
        { borderRadius: 20, padding: 18, backgroundColor: accent ? colors.dawn : colors.missSoft },
        accent ? accentShadow : null,
      ]}
    >
      <Text style={{ fontSize: 18, fontWeight: '600', color: accent ? colors.onDawn : colors.miss }}>{title}</Text>
      {detail ? (
        <Text style={{ fontSize: 15, lineHeight: 21, marginTop: 4, color: accent ? colors.onDawn : colors.paperDim }}>
          {detail}
        </Text>
      ) : null}
      {action ? (
        <Pressable
          accessibilityRole="button"
          onPress={action.onPress}
          style={({ pressed }) => ({
            marginTop: 14,
            minHeight: 48,
            borderRadius: 14,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: accent ? colors.card : colors.miss,
            opacity: pressed ? 0.85 : 1,
          })}
        >
          <Text style={{ fontSize: 16, fontWeight: '600', color: accent ? colors.dawnDeep : colors.onDawn }}>
            {action.label}
          </Text>
        </Pressable>
      ) : null}
    </View>
  )
}

export function Sheet({
  visible,
  title,
  onClose,
  children,
}: {
  visible: boolean
  title: string
  onClose: () => void
  children: ReactNode
}) {
  const insets = useSafeAreaInsets()
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: 'rgba(26,23,21,0.35)' }} onPress={onClose} />
      <View
        style={{
          backgroundColor: colors.ink,
          borderTopLeftRadius: 28,
          borderTopRightRadius: 28,
          paddingHorizontal: 20,
          paddingTop: 10,
          paddingBottom: Math.max(16, insets.bottom + 12),
          width: '100%',
          maxWidth: 430,
          alignSelf: 'center',
        }}
      >
        <View style={{ alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: colors.faint }} />
        <Text style={[type.title, { marginTop: 16, marginBottom: 12 }]}>{title}</Text>
        {children}
      </View>
    </Modal>
  )
}

export function PrimaryButton({
  label,
  onPress,
  disabled,
}: {
  label: string
  onPress?: () => void
  disabled?: boolean
}) {
  const off = disabled || !onPress
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: off }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 54,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 16,
        paddingHorizontal: 16,
        backgroundColor: off ? colors.faint : pressed ? colors.dawnDeep : colors.dawn,
      })}
    >
      <Text
        numberOfLines={2}
        maxFontSizeMultiplier={1.5}
        style={[type.button, { textAlign: 'center' }, off ? { color: colors.paperDim } : null]}
      >
        {label}
      </Text>
    </Pressable>
  )
}

export function SecondaryButton({
  label,
  onPress,
  disabled,
}: {
  label: string
  onPress?: () => void
  disabled?: boolean
}) {
  const off = disabled || !onPress
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: off }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => ({
        flex: 1,
        minHeight: 52,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 16,
        paddingHorizontal: 6,
        paddingVertical: 8,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: pressed ? colors.surfaceLift : colors.card,
        opacity: off ? 0.5 : 1,
      })}
    >
      <Text style={[type.ghost, { textAlign: 'center' }]}>{label}</Text>
    </Pressable>
  )
}

export function GhostButton({ label, onPress, disabled }: { label: string; onPress?: () => void; disabled?: boolean }) {
  if (!label || !onPress) return null
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        alignItems: 'center',
        minHeight: 48,
        justifyContent: 'center',
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <Text style={[type.ghost, { color: colors.paperDim }]}>{label}</Text>
    </Pressable>
  )
}

export function ActionBar({
  secondary,
  primary,
}: {
  secondary?: { label: string; onPress: () => void; danger?: boolean }
  primary: { label: string; onPress?: () => void; disabled?: boolean }
}) {
  const off = primary.disabled || !primary.onPress
  return (
    <View style={{ flexDirection: 'row', gap: 10 }}>
      {secondary ? (
        <Pressable
          accessibilityRole="button"
          onPress={secondary.onPress}
          style={({ pressed }) => ({
            flex: 1,
            minHeight: 54,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 16,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: pressed ? colors.surfaceLift : colors.card,
          })}
        >
          <Text style={[type.ghost, { color: secondary.danger ? colors.miss : colors.paper }]}>{secondary.label}</Text>
        </Pressable>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: off }}
        disabled={off}
        onPress={primary.onPress}
        style={({ pressed }) => ({
          flex: secondary ? 1.5 : 1,
          minHeight: 54,
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: 16,
          backgroundColor: off ? colors.faint : pressed ? colors.dawnDeep : colors.dawn,
        })}
      >
        <Text
          numberOfLines={2}
          maxFontSizeMultiplier={1.5}
          style={[type.button, { textAlign: 'center' }, off ? { color: colors.paperDim } : null]}
        >
          {primary.label}
        </Text>
      </Pressable>
    </View>
  )
}

export function Chips<T extends string | number>({
  items,
  value,
  onChange,
}: {
  items: { value: T; label: string }[]
  value: T
  onChange: (value: T) => void
}) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {items.map((item) => {
        const selected = item.value === value
        return (
          <Pressable
            key={String(item.value)}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            onPress={() => onChange(item.value)}
            style={{
              minHeight: 48,
              minWidth: 48,
              alignItems: 'center',
              paddingHorizontal: 14,
              borderRadius: 999,
              justifyContent: 'center',
              borderWidth: 1,
              borderColor: selected ? colors.paper : colors.border,
              backgroundColor: selected ? colors.paper : colors.card,
            }}
          >
            <Text style={{ fontSize: 14, fontWeight: '600', color: selected ? colors.card : colors.paper }}>
              {item.label}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}

export function DayCircles({
  names,
  isOn,
  onToggle,
}: {
  names: readonly string[]
  isOn: (index: number) => boolean
  onToggle: (index: number) => void
}) {
  return (
    <View style={{ flexDirection: 'row' }}>
      {names.map((name, index) => {
        const on = isOn(index)
        return (
          <View key={name} style={{ flex: 1, alignItems: 'center', paddingHorizontal: 1 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={name}
              accessibilityState={{ selected: on }}
              onPress={() => onToggle(index)}
              style={({ pressed }) => ({
                width: '100%',
                maxWidth: 48,
                minHeight: 48,
                borderRadius: 24,
                alignItems: 'center',
                justifyContent: 'center',
                borderWidth: on ? 0 : 1,
                borderColor: colors.border,
                backgroundColor: on ? colors.dawn : colors.card,
                transform: [{ scale: pressed ? 0.94 : 1 }],
              })}
            >
              <Text
                maxFontSizeMultiplier={1.3}
                style={{ fontSize: 14, fontWeight: '600', color: on ? colors.onDawn : colors.paper }}
              >
                {name.slice(0, 2)}
              </Text>
            </Pressable>
          </View>
        )
      })}
    </View>
  )
}

export function Dial({
  size = 280,
  progress,
  ticks = 60,
  tone = 'set',
  children,
}: {
  size?: number
  progress: number
  ticks?: number
  tone?: 'set' | 'ring' | 'idle' | 'missed' | 'success'
  children?: ReactNode
}) {
  const pulse = useRef(new Animated.Value(0)).current
  useEffect(() => {
    if (tone !== 'ring') {
      pulse.setValue(0)
      return
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 900, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0, duration: 900, useNativeDriver: true }),
      ]),
    )
    loop.start()
    return () => loop.stop()
  }, [pulse, tone])

  const filled = Math.round(Math.min(1, Math.max(0, progress)) * ticks)
  const on = tone === 'missed' ? colors.miss : tone === 'success' ? colors.success : colors.dawn
  const scale = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.03] })
  const inner = size - 40

  return (
    <Animated.View
      style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center', transform: [{ scale }] }}
    >
      <View
        style={{
          position: 'absolute',
          width: inner,
          height: inner,
          borderRadius: inner / 2,
          backgroundColor: colors.card,
          borderWidth: 1,
          borderColor: colors.border,
        }}
      />
      {Array.from({ length: ticks }, (_, index) => {
        const lit = tone !== 'idle' && index < filled
        return (
          <View
            key={index}
            pointerEvents="none"
            style={{
              position: 'absolute',
              width: size,
              height: size,
              alignItems: 'center',
              transform: [{ rotate: `${(index / ticks) * 360}deg` }],
            }}
          >
            <View
              style={{
                width: lit ? 4 : 3,
                height: lit ? 14 : 10,
                marginTop: lit ? 2 : 4,
                borderRadius: 2,
                backgroundColor: lit ? on : colors.faint,
              }}
            />
          </View>
        )
      })}
      <View style={{ alignItems: 'center', justifyContent: 'center', paddingHorizontal: 36 }}>{children}</View>
    </Animated.View>
  )
}

export type TabIconKind = 'clock' | 'target' | 'sliders'

/** 22 px tab icons drawn with plain Views (no icon font or SVG dependency). */
export function TabIcon({ kind, color }: { kind: TabIconKind; color: string }) {
  const box = { width: 22, height: 22, alignItems: 'center', justifyContent: 'center' } as const
  if (kind === 'clock') {
    return (
      <View style={box}>
        <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: color }} />
        <View
          style={{
            position: 'absolute',
            width: 2,
            height: 7,
            left: 10,
            top: 5,
            borderRadius: 1,
            backgroundColor: color,
          }}
        />
        <View
          style={{
            position: 'absolute',
            width: 5,
            height: 2,
            left: 10,
            top: 10,
            borderRadius: 1,
            backgroundColor: color,
          }}
        />
      </View>
    )
  }
  if (kind === 'target') {
    return (
      <View style={box}>
        <View
          style={{
            width: 20,
            height: 20,
            borderRadius: 10,
            borderWidth: 2,
            borderColor: color,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />
        </View>
      </View>
    )
  }
  return (
    <View style={[box, { gap: 4 }]}>
      {[12, 4, 9].map((knob, i) => (
        <View key={i} style={{ width: 18, height: 2, borderRadius: 1, backgroundColor: color }}>
          <View
            style={{
              position: 'absolute',
              left: knob - 3,
              top: -2,
              width: 6,
              height: 6,
              borderRadius: 3,
              backgroundColor: color,
            }}
          />
        </View>
      ))}
    </View>
  )
}

export function TabBar({
  tabs,
  active,
  onSelect,
}: {
  tabs: { key: string; label: string; icon: TabIconKind }[]
  active: string
  onSelect: (key: string) => void
}) {
  return (
    <View style={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 10, backgroundColor: colors.ink }}>
      <View
        style={[
          {
            flexDirection: 'row',
            gap: 6,
            padding: 6,
            borderRadius: 24,
            backgroundColor: colors.card,
            borderWidth: 1,
            borderColor: colors.border,
          },
          shadow,
        ]}
      >
        {tabs.map((tab) => {
          const selected = tab.key === active
          return (
            <Pressable
              key={tab.key}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              accessibilityLabel={tab.label}
              onPress={() => onSelect(tab.key)}
              style={{
                flex: 1,
                minHeight: 52,
                borderRadius: 18,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: selected ? colors.dawn : 'transparent',
              }}
            >
              <TabIcon kind={tab.icon} color={selected ? colors.onDawn : colors.paperDim} />
              <Text
                numberOfLines={1}
                maxFontSizeMultiplier={1.3}
                style={{
                  fontSize: 12,
                  fontWeight: '600',
                  marginTop: 4,
                  letterSpacing: 0.2,
                  color: selected ? colors.onDawn : colors.paperDim,
                }}
              >
                {tab.label}
              </Text>
            </Pressable>
          )
        })}
      </View>
    </View>
  )
}
