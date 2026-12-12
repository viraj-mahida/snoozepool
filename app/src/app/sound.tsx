import { useState } from 'react'
import { Alert, Pressable, ScrollView, Text, View } from 'react-native'
import { BUNDLED_SOUNDS } from 'wakepool-alarm'
import { BackGlyph, Group, Header, IconButton, Screen } from '../components/ui'
import { useAlarmSound } from '../state/alarmSound'
import { colors, type } from '../theme'
import { goBack } from '../nav'

function Row({
  title,
  detail,
  selected,
  onPress,
  last,
}: {
  title: string
  detail?: string
  selected?: boolean
  onPress: () => void
  last?: boolean
}) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 18,
        paddingVertical: 16,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: colors.line,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <View style={{ flex: 1, paddingRight: 12 }}>
        <Text style={{ fontSize: 16, fontWeight: '600', color: colors.paper }}>{title}</Text>
        {detail ? <Text style={[type.caption, { marginTop: 4, lineHeight: 18 }]}>{detail}</Text> : null}
      </View>
      {selected ? <Text style={{ fontSize: 13, fontWeight: '700', color: colors.dawn }}>On</Text> : null}
    </Pressable>
  )
}

export default function Sound() {
  const { settings, missingCustom, chooseBundled, chooseCustom } = useAlarmSound()
  const [picking, setPicking] = useState(false)
  const customOn = settings.soundKind === 'custom'

  return (
    <Screen>
      <Header
        title="Sound"
        left={
          <IconButton accessibilityLabel="Back" onPress={() => goBack('/settings')}>
            <BackGlyph />
          </IconButton>
        }
      />

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32 }}>
        <Text style={[type.body, { marginTop: 8 }]}>
          Pulse is the default. Tap a tone to hear it. Custom files are copied onto the phone so the alarm still rings
          if the original is moved.
        </Text>

        <Group>
          {BUNDLED_SOUNDS.map((sound, index) => (
            <Row
              key={sound.id}
              title={sound.name}
              selected={!customOn && settings.soundId === sound.id}
              onPress={() => chooseBundled(sound.id).catch(() => undefined)}
              last={index === BUNDLED_SOUNDS.length - 1}
            />
          ))}
        </Group>

        <Group>
          <Row
            title={picking ? 'Copying…' : 'Choose from files'}
            detail={customOn ? settings.soundLabel : 'MP3, M4A, WAV, or OGG from this phone'}
            selected={customOn}
            last
            onPress={() => {
              if (picking) return
              setPicking(true)
              chooseCustom()
                .catch((error: unknown) =>
                  Alert.alert('Sound', error instanceof Error ? error.message : 'Could not copy that file'),
                )
                .finally(() => setPicking(false))
            }}
          />
        </Group>

        {missingCustom ? (
          <Text style={[type.caption, { marginTop: 16, lineHeight: 20 }]}>
            The custom file was missing, so Pulse is playing instead.
          </Text>
        ) : (
          <Text style={[type.caption, { marginTop: 16, lineHeight: 20 }]}>
            Pulse is a repeating beep. Classic Bell is analog. Early Light is gentler. Klaxon is the harsh buzzer.
          </Text>
        )}
      </ScrollView>
    </Screen>
  )
}
