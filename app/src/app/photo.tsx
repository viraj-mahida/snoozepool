import { useState } from 'react'
import { Image, ScrollView, Text, TextInput, View } from 'react-native'
import { discardPhoto, keepPhoto, photoSupported } from 'wakepool-alarm'
import { PhotoCamera } from '../components/Missions'
import { BackGlyph, Group, Header, IconButton, ListRow, PrimaryButton, Screen, SecondaryButton } from '../components/ui'
import { useHistory } from '../state/history'
import { judgePhoto, lumaOf, photoQuality, registerPhoto, type PhotoGrid } from '../wake/photo'
import { colors, type } from '../theme'
import { goBack } from '../nav'

type Shot = { uri: string; grid: PhotoGrid }
type Test = { ok: boolean; text: string } | null

/** Register (or test) the place the "Photo of a place" activity asks for. */
export default function Photo() {
  const { prefs, setPrefs } = useHistory()
  const existing = prefs.wakePhoto
  const supported = photoSupported()
  const [mode, setMode] = useState<'idle' | 'register' | 'test'>(existing ? 'idle' : 'register')
  const [shot, setShot] = useState<Shot | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [label, setLabel] = useState('')
  const [saving, setSaving] = useState(false)
  const [test, setTest] = useState<Test>(null)

  function onRegisterShot(next: Shot | null) {
    if (!next) {
      setProblem('Couldn’t take that photo. Try again.')
      return
    }
    const quality = photoQuality(lumaOf(next.grid))
    if (!quality.ok) {
      discardPhoto(next.uri)
      setProblem(quality.reason)
      return
    }
    setProblem(null)
    setShot(next)
  }

  function retake() {
    if (shot) discardPhoto(shot.uri)
    setShot(null)
  }

  async function save() {
    if (!shot || saving) return
    setSaving(true)
    try {
      // Validate before keeping: keeping replaces (deletes) the current reference file.
      const photo = registerPhoto(shot.grid, label, shot.uri, Date.now())
      if (!photo) {
        discardPhoto(shot.uri)
        setProblem('That photo can’t be used. Take another.')
        setShot(null)
        return
      }
      const kept = await keepPhoto(shot.uri)
      setPrefs({ wakePhoto: { ...photo, uri: kept } })
      setShot(null)
      setTest(null)
      setMode('idle')
    } catch {
      discardPhoto(shot.uri)
      setProblem('Couldn’t save that photo. Take another.')
      setShot(null)
    } finally {
      setSaving(false)
    }
  }

  function onTestShot(next: Shot | null) {
    if (!existing) return
    if (!next) {
      setTest({ ok: false, text: 'Couldn’t take that photo. Try again.' })
      return
    }
    const verdict = judgePhoto(existing, next.grid)
    const pct = verdict.score ? ` (${Math.round(verdict.score.score * 100)}% alike)` : ''
    setTest(
      verdict.match
        ? { ok: true, text: `That’s ${existing.label}${pct}. You’re set.` }
        : { ok: false, text: `${verdict.reason}${pct}` },
    )
  }

  return (
    <Screen>
      <Header
        title="Wake-up spot"
        left={
          <IconButton
            accessibilityLabel="Back"
            onPress={() => {
              if (shot) discardPhoto(shot.uri)
              goBack('/settings')
            }}
          >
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
          Photograph a spot in another room that doesn’t move: the bathroom sink, the kettle, the front door. When the
          alarm rings, walk there and take the same photo.
        </Text>

        {!supported ? (
          <Text style={[type.body, { color: colors.miss }]}>
            This build can’t compare photos. Update SnoozePool to use this activity.
          </Text>
        ) : null}

        {supported && mode === 'idle' && existing ? (
          <>
            <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}>
              {existing.uri ? (
                <Image
                  source={{ uri: existing.uri }}
                  accessibilityLabel={`Your photo of ${existing.label}`}
                  style={{ width: 96, height: 96, borderRadius: 16, backgroundColor: colors.surfaceLift }}
                />
              ) : null}
              <View style={{ flex: 1 }}>
                <Group>
                  <ListRow
                    title={existing.label}
                    detail={`Registered ${new Date(existing.registeredAt).toLocaleDateString()}`}
                    last
                  />
                </Group>
              </View>
            </View>
            <Text style={type.caption}>
              Test it from where you’d stand half-asleep. If it doesn’t match, retake the photo from there.
            </Text>
            <PrimaryButton
              label="Test it"
              onPress={() => {
                setTest(null)
                setMode('test')
              }}
            />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <SecondaryButton
                label="Retake"
                onPress={() => {
                  setShot(null)
                  setProblem(null)
                  setMode('register')
                }}
              />
              <SecondaryButton
                label="Remove"
                onPress={() => {
                  if (existing.uri) discardPhoto(existing.uri)
                  setPrefs({ wakePhoto: null })
                  goBack('/settings')
                }}
              />
            </View>
          </>
        ) : null}

        {supported && mode === 'test' && existing ? (
          <>
            <PhotoCamera height={320} keepFile={false} shutterLabel="Take test photo" onShot={onTestShot} />
            <Text
              style={[
                type.headline,
                { textAlign: 'center', color: test?.ok ? colors.success : test ? colors.miss : colors.paper },
              ]}
            >
              {test ? test.text : `Take the same photo of ${existing.label}`}
            </Text>
            <SecondaryButton label="Done" onPress={() => setMode('idle')} />
          </>
        ) : null}

        {supported && mode === 'register' ? (
          shot ? (
            <>
              <Image
                source={{ uri: shot.uri }}
                accessibilityLabel="The photo you just took"
                style={{ height: 240, borderRadius: 20, backgroundColor: colors.surfaceLift }}
                resizeMode="cover"
              />
              <Text style={type.caption}>
                The photo and a 20×20 colour fingerprint stay on this phone. Nothing is uploaded.
              </Text>
              <Text style={type.label}>Where is it?</Text>
              <TextInput
                value={label}
                onChangeText={setLabel}
                placeholder="e.g. Bathroom sink"
                placeholderTextColor={colors.muted}
                maxLength={40}
                accessibilityLabel="Where the spot is"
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
              <PrimaryButton label={saving ? 'Saving…' : 'Save spot'} disabled={saving} onPress={() => void save()} />
              <SecondaryButton label="Retake" onPress={retake} />
            </>
          ) : (
            <>
              <PhotoCamera
                height={320}
                keepFile
                busyLabel="Reading…"
                shutterLabel="Take photo"
                onShot={onRegisterShot}
              />
              <Text style={[type.caption, { textAlign: 'center', color: problem ? colors.miss : colors.muted }]}>
                {problem ??
                  'Fill the square with something with edges and colour. Avoid blank walls, windows and screens.'}
              </Text>
              {existing ? <SecondaryButton label="Cancel" onPress={() => setMode('idle')} /> : null}
            </>
          )
        ) : null}
      </ScrollView>
    </Screen>
  )
}
