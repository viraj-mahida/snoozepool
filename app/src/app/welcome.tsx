import { useState } from 'react'
import { ScrollView, Text, View } from 'react-native'
import { router } from 'expo-router'
import { STAKE } from '../../../convex/rules'
import { PermissionList } from '../components/PermissionList'
import { Card, Dial, GhostButton, PrimaryButton, Screen, Wordmark } from '../components/ui'
import { useHistory } from '../state/history'
import { useAlarmPermissions } from '../state/permissions'
import { colors, type } from '../theme'

const STEPS = ['intro', 'wake', 'stake', 'ring'] as const
type Step = (typeof STEPS)[number]

function Dots({ step }: { step: Step }) {
  const index = STEPS.indexOf(step)
  return (
    <View
      accessible
      accessibilityLabel={`Step ${index + 1} of ${STEPS.length}`}
      style={{ flexDirection: 'row', gap: 6, justifyContent: 'center', marginBottom: 12 }}
    >
      {STEPS.map((item, i) => (
        <View
          key={item}
          style={{
            width: i === index ? 22 : 8,
            height: 8,
            borderRadius: 4,
            backgroundColor: i <= index ? colors.dawn : colors.faint,
          }}
        />
      ))}
    </View>
  )
}

function Beat({ n, title, detail, accent }: { n: string; title: string; detail: string; accent?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', gap: 14, alignItems: 'flex-start', paddingVertical: 8 }}>
      <View
        style={{
          minWidth: 34,
          minHeight: 34,
          borderRadius: 17,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: accent ? colors.dawn : colors.dawnSoft,
        }}
      >
        <Text style={{ fontSize: 15, fontWeight: '700', color: accent ? colors.onDawn : colors.dawnDeep }}>{n}</Text>
      </View>
      <View style={{ flex: 1 }}>
        <Text style={type.headline}>{title}</Text>
        <Text style={[type.body, { marginTop: 2 }]}>{detail}</Text>
      </View>
    </View>
  )
}

export default function Welcome() {
  const [step, setStep] = useState<Step>('intro')
  const { setPrefs } = useHistory()
  const permissions = useAlarmPermissions()
  const needsSetup = !permissions.ready || permissions.status.dndBlocksAlarms

  const finish = () => {
    setPrefs({ onboarded: true })
    router.replace('/')
  }
  const next = () => {
    const index = STEPS.indexOf(step)
    if (index >= STEPS.length - 1) finish()
    else setStep(STEPS[index + 1]!)
  }

  return (
    <Screen>
      <ScrollView
        key={step}
        style={{ flex: 1 }}
        contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 22, paddingTop: 24, paddingBottom: 16 }}
      >
        {step === 'intro' ? (
          <View style={{ flexGrow: 1, justifyContent: 'center', alignItems: 'center', gap: 16 }}>
            <Wordmark />
            <View importantForAccessibility="no-hide-descendants">
              <Dial size={208} progress={0.75}>
                <Text
                  maxFontSizeMultiplier={1.2}
                  style={{ fontSize: 46, fontWeight: '700', color: colors.paper, letterSpacing: -1.5 }}
                >
                  06:30
                </Text>
                <Text maxFontSizeMultiplier={1.2} style={type.label}>
                  Alarm time
                </Text>
              </Dial>
            </View>
            <Text
              accessibilityRole="header"
              maxFontSizeMultiplier={1.4}
              style={[type.display, { fontSize: 34, lineHeight: 40, fontWeight: '700' }]}
            >
              Get up. That’s it.
            </Text>
            <Text style={[type.body, { textAlign: 'center' }]}>
              Do one short activity to stop the alarm. Sums are the default, and you can pick another for each alarm.
            </Text>
            <Text style={[type.label, { textAlign: 'center', color: colors.dawnDeep }]}>
              Free alarms work without a wallet.
            </Text>
          </View>
        ) : null}

        {step === 'wake' ? (
          <View style={{ gap: 12 }}>
            <Text accessibilityRole="header" style={type.title}>
              When your alarm rings
            </Text>
            <Card>
              <Beat
                n="1"
                title="Do your activity"
                detail="Three sums by default. You can pick a walk, a code scan, a photo and more when you save the alarm."
              />
              <Beat n="2" title="Keep going" detail="If you pause for 30 seconds, the alarm rings again." />
              <Beat n="3" accent title="Done" detail="For a challenge, sign once in your wallet to finish." />
            </Card>
            <Text style={type.body}>Once the alarm stops, you can put your phone down.</Text>
          </View>
        ) : null}

        {step === 'stake' ? (
          <View style={{ gap: 12 }}>
            <Text accessibilityRole="header" style={type.title}>
              Want a challenge?
            </Text>
            <Card tone="soft" style={{ gap: 6 }}>
              <Text style={[type.headline, { color: colors.dawnDeep }]}>Put {STAKE} test SKR on getting up.</Text>
              <Text style={[type.body, { color: colors.dawnDeep }]}>
                Test tokens on Solana devnet have no cash value.
              </Text>
            </Card>
            <Card>
              <Beat n="1" title="Choose a time" detail="Book on the Challenge tab at least an hour ahead." />
              <Beat
                n="2"
                title="When it rings"
                detail="You have 10 minutes to do one activity and sign once in your wallet."
              />
              <Beat n="3" accent title="You passed" detail="Keep your SKR and share any missed stakes." />
            </Card>
            <Text style={type.body}>
              Miss the deadline and you lose your stake unless everyone misses. Then you all get it back.
            </Text>
          </View>
        ) : null}

        {step === 'ring' ? (
          <View style={{ gap: 6 }}>
            <Text accessibilityRole="header" style={type.title}>
              Make sure it rings
            </Text>
            <Text style={[type.body, { marginBottom: 8 }]}>
              These settings help your alarm ring when your phone is locked.
            </Text>
            <PermissionList status={permissions.status} showOptional={false} />
            {!needsSetup ? (
              <Text style={[type.label, { color: colors.success, marginTop: 12, textAlign: 'center' }]}>
                Ready to try a test alarm.
              </Text>
            ) : null}
          </View>
        ) : null}
      </ScrollView>

      <View style={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: 12 }}>
        <Dots step={step} />
        {step === 'ring' && needsSetup ? (
          // The checklist has its own primary "Turn on …" button; don't compete with it.
          <GhostButton label="Set up later" onPress={next} />
        ) : (
          <PrimaryButton
            label={step === 'ring' ? 'Open alarms' : step === 'stake' ? 'Check alarm settings' : 'Next'}
            onPress={next}
          />
        )}
        {step !== 'ring' ? <GhostButton label="Skip to alarms" onPress={finish} /> : null}
      </View>
    </Screen>
  )
}
