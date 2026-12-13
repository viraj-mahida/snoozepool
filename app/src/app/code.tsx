import { useState } from 'react'
import { ScrollView, Text, TextInput, Vibration, View } from 'react-native'
import { CodeCamera } from '../components/Missions'
import { BackGlyph, Group, Header, IconButton, ListRow, PrimaryButton, Screen, SecondaryButton } from '../components/ui'
import { useHistory } from '../state/history'
import { randomNonce } from '../wake/evidence'
import { codeMatches, registerCode } from '../wake/scan'
import { colors, type } from '../theme'
import { goBack } from '../nav'

type Read = { data: string; format: string }

/** Register (or test) the barcode/QR code the "Scan a code" activity asks for. */
export default function Code() {
  const { prefs, setPrefs } = useHistory()
  const existing = prefs.wakeCode
  const [mode, setMode] = useState<'idle' | 'register' | 'test'>(existing ? 'idle' : 'register')
  const [read, setRead] = useState<Read | null>(null)
  const [label, setLabel] = useState('')
  const [test, setTest] = useState<'match' | 'other' | null>(null)

  function onRegisterScan(data: string, format: string) {
    if (read) return
    Vibration.vibrate(40)
    setRead({ data, format })
  }

  function onTestScan(data: string, format: string) {
    if (!existing) return
    const ok = codeMatches(existing, data, format) || codeMatches(existing, data)
    if (ok && test !== 'match') Vibration.vibrate(40)
    setTest(ok ? 'match' : 'other')
  }

  function save() {
    if (!read) return
    const code = registerCode(read.data, read.format, label, randomNonce(), Date.now())
    if (!code) return
    setPrefs({ wakeCode: code })
    goBack('/settings')
  }

  return (
    <Screen>
      <Header
        title="Wake-up code"
        left={
          <IconButton accessibilityLabel="Back" onPress={() => goBack('/settings')}>
            <BackGlyph />
          </IconButton>
        }
      />
      <ScrollView
        style={{ flex: 1 }}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32, gap: 16 }}
      >
        <Text style={[type.body, { marginTop: 8 }]}>
          Pick a barcode or QR code that stays in another room: the toothpaste in the bathroom, the coffee tin in the
          kitchen. When the alarm rings, you have to walk there and scan it.
        </Text>

        {mode === 'idle' && existing ? (
          <>
            <Group>
              <ListRow
                title={existing.label}
                detail={`Registered ${new Date(existing.registeredAt).toLocaleDateString()} · ${existing.format}`}
                last
              />
            </Group>
            <PrimaryButton
              label="Test it"
              onPress={() => {
                setTest(null)
                setMode('test')
              }}
            />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <SecondaryButton
                label="Use a different code"
                onPress={() => {
                  setRead(null)
                  setMode('register')
                }}
              />
              <SecondaryButton
                label="Remove"
                onPress={() => {
                  setPrefs({ wakeCode: null })
                  goBack('/settings')
                }}
              />
            </View>
          </>
        ) : null}

        {mode === 'test' && existing ? (
          <>
            <CodeCamera onCode={onTestScan} height={320} />
            <Text
              style={[
                type.headline,
                { textAlign: 'center', color: test === 'match' ? colors.success : test ? colors.miss : colors.paper },
              ]}
            >
              {test === 'match'
                ? `That’s ${existing.label}. You’re set.`
                : test
                  ? 'That’s a different code.'
                  : `Scan ${existing.label}`}
            </Text>
            <SecondaryButton label="Done" onPress={() => setMode('idle')} />
          </>
        ) : null}

        {mode === 'register' ? (
          read ? (
            <>
              <View
                style={{
                  borderRadius: 20,
                  padding: 18,
                  backgroundColor: colors.successSoft,
                  alignItems: 'center',
                  gap: 4,
                }}
              >
                <Text style={{ fontSize: 34, color: colors.success }}>✓</Text>
                <Text style={type.headline}>Code read</Text>
                <Text style={type.caption}>Only a salted fingerprint is saved, on this phone.</Text>
              </View>
              <Text style={type.label}>Where is it?</Text>
              <TextInput
                value={label}
                onChangeText={setLabel}
                placeholder="e.g. Bathroom shelf"
                placeholderTextColor={colors.muted}
                maxLength={40}
                accessibilityLabel="Where the code is"
                style={{
                  minHeight: 54,
                  borderRadius: 16,
                  borderWidth: 1,
                  borderColor: colors.border,
                  backgroundColor: colors.card,
                  paddingHorizontal: 16,
                  fontSize: 18,
                  color: colors.paper,
                }}
              />
              <PrimaryButton label="Save code" onPress={save} />
              <SecondaryButton label="Scan again" onPress={() => setRead(null)} />
            </>
          ) : (
            <>
              <CodeCamera onCode={onRegisterScan} height={320} />
              <Text style={[type.caption, { textAlign: 'center' }]}>
                Avoid codes you could keep by the bed. A printed QR on the kettle or bathroom mirror works well.
              </Text>
              {existing ? <SecondaryButton label="Cancel" onPress={() => setMode('idle')} /> : null}
            </>
          )
        ) : null}
      </ScrollView>
    </Screen>
  )
}
