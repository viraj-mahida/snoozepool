import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Alert, Pressable, ScrollView, Text, TextInput, useWindowDimensions, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { useAction, useConvex, useMutation, useQuery } from 'convex/react'
import { api } from '../convex-api'
import { MarketQuote } from '../components/MarketQuote'
import { TimeWheel } from '../components/TimeWheel'
import { TimeText } from '../components/ClockHero'
import {
  ActionBar,
  Card,
  CloseGlyph,
  DayCircles,
  Header,
  IconButton,
  MinusGlyph,
  Chips,
  Group,
  ListRow,
  PlusGlyph,
  Screen,
  Switch,
} from '../components/ui'
import {
  DAY_NAMES,
  EVERY_DAY,
  formatRepeat,
  editorLeadNotice,
  formatDuration,
  SNOOZE_DEFAULT_MINUTES,
  SNOOZE_PRESETS,
  toggleDay,
  WEEKDAYS,
  WEEKENDS,
} from '../../../convex/rules'
import { convexConfigured } from './_layout'
import { lightAvailable, motionAvailable, photoSupported, syncPracticeAlarms } from 'wakepool-alarm'
import { rememberActivity, useHistory } from '../state/history'
import {
  activityBlocker,
  activityOf,
  activitySentence,
  ACTIVITIES,
  DEFAULT_ACTIVITY,
  resolveActivity,
  type ActivitySupport,
  type WakeActivity,
} from '../wake/missions'
import { useDeviceId } from '../state/device'
import { syncStakedAlarms } from '../state/stakedAlarms'
import { deviceZone } from '../state/zone'
import { useAlarmPermissions } from '../state/permissions'
import { usePool } from '../state/pool'
import { useSession } from '../state/session'
import { useClockFormat } from '../state/clock'
import { formatClock, pad2 } from '../format'
import { explainChainError } from '../solana/errors'
import { OFFLINE_MESSAGE, waitForServer } from '../state/online'
import { colors, type } from '../theme'
import { useAlarmSound } from '../state/alarmSound'
import { goBack } from '../nav'

const HOURS_24 = Array.from({ length: 24 }, (_, index) => index)
const HOURS_12 = Array.from({ length: 12 }, (_, index) => index + 1)
const MINUTES = Array.from({ length: 60 }, (_, index) => index)
const PERIODS = [0, 1]

function TimePickers({
  hour,
  minute,
  use24Hour,
  setHour,
  setMinute,
}: {
  hour: number
  minute: number
  use24Hour: boolean
  setHour: (hour: number) => void
  setMinute: (minute: number) => void
}) {
  function setHour12(value: number) {
    setHour((hour >= 12 ? 12 : 0) + (value % 12))
  }

  function setPeriod(period: number) {
    setHour((hour % 12) + (period === 1 ? 12 : 0))
  }

  const { width } = useWindowDimensions()
  const inner = Math.min(width, 430) - 76
  const colon = 24
  const periodWidth = use24Hour ? 0 : Math.min(72, Math.floor(inner * 0.22))
  const wheel = Math.min(108, Math.floor((inner - colon - (use24Hour ? 0 : periodWidth + 8)) / 2))

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 }}>
      <TimeWheel
        key={use24Hour ? 'hour-24' : 'hour-12'}
        label="Hour"
        items={use24Hour ? HOURS_24 : HOURS_12}
        value={use24Hour ? hour : hour % 12 || 12}
        onChange={use24Hour ? setHour : setHour12}
        format={use24Hour ? pad2 : (value) => String(value)}
        width={wheel}
      />
      <Text style={type.colon}>:</Text>
      <TimeWheel label="Minute" items={MINUTES} value={minute} onChange={setMinute} format={pad2} width={wheel} />
      {use24Hour ? null : (
        <TimeWheel
          label="AM or PM"
          items={PERIODS}
          value={hour >= 12 ? 1 : 0}
          onChange={setPeriod}
          format={(value) => (value === 1 ? 'PM' : 'AM')}
          width={periodWidth}
          textClassName="period"
        />
      )}
    </View>
  )
}

function nextRing(hour: number, minute: number, days: number) {
  const now = new Date()
  for (let offset = 0; offset < 8; offset++) {
    const at = new Date(now)
    at.setDate(now.getDate() + offset)
    at.setHours(hour, minute, 0, 0)
    if (at <= now) continue
    if (days === 0 || (days & (1 << at.getDay())) !== 0) return Math.floor((at.getTime() - now.getTime()) / 1000)
  }
  return null
}

function useActivitySupport(): ActivitySupport {
  const { prefs } = useHistory()
  const [sensors] = useState(() => ({ motion: motionAvailable(), light: lightAvailable(), photo: photoSupported() }))
  return {
    motion: sensors.motion,
    light: sensors.light,
    hasCode: !!prefs.wakeCode,
    hasPhoto: !!prefs.wakePhoto && sensors.photo,
  }
}

/** The one activity that stops this alarm. Math is the default. */
function ActivityPicker({ value, onChange }: { value: WakeActivity; onChange: (activity: WakeActivity) => void }) {
  const support = useActivitySupport()
  const runs = resolveActivity(value, support)
  return (
    <Group
      title="Wake-up activity"
      footer={
        runs !== value
          ? `${activityBlocker(value, support) ?? ''} Until then this alarm asks for sums.`
          : 'Choose one activity for this alarm.'
      }
    >
      {ACTIVITIES.map((item, index) => {
        // Nothing to set up can fix a missing sensor: hide those.
        if (item.id === 'walk' && !support.motion) return null
        if (item.id === 'light' && !support.light) return null
        if (item.id === 'photo' && !photoSupported()) return null
        const blocker = activityBlocker(item.id, support)
        return (
          <ListRow
            key={item.id}
            title={item.title}
            detail={blocker ? `${item.detail} ${blocker}` : item.detail}
            selected={value === item.id}
            last={index === ACTIVITIES.length - 1}
            trailing={
              value === item.id ? (
                <Text style={{ fontSize: 13, fontWeight: '700', color: colors.dawn }}>On</Text>
              ) : undefined
            }
            onPress={() => {
              onChange(item.id)
              if (item.id === 'scan' && blocker) router.push('/code')
              else if (item.id === 'photo' && blocker) router.push('/photo')
            }}
          />
        )
      })}
    </Group>
  )
}

function AlarmForm({
  title,
  hour,
  minute,
  setHour,
  setMinute,
  use24Hour,
  days,
  setDays,
  label,
  setLabel,
  activity,
  setActivity,
  note,
  busy,
  onSave,
  onDelete,
  children,
  footer,
  quote,
  saveLabel = 'Save alarm',
}: {
  title: string
  saveLabel?: string
  hour: number
  minute: number
  setHour: (hour: number) => void
  setMinute: (minute: number) => void
  use24Hour: boolean
  days: number
  setDays: (update: (days: number) => number) => void
  label: string
  setLabel: (label: string) => void
  activity: WakeActivity
  setActivity: (activity: WakeActivity) => void
  note: string
  busy: boolean
  onSave: () => void
  onDelete?: () => void
  children?: ReactNode
  footer?: ReactNode
  quote?: ReactNode
}) {
  const [fine, setFine] = useState(false)
  const { width, fontScale } = useWindowDimensions()
  // Leave room for both five-minute buttons, even with a two-digit hour and AM/PM.
  const timeSize = Math.max(24, Math.min(54, (width - 190) / (use24Hour ? 2.6 : 3.2) / Math.min(fontScale, 1.2)))
  const inSeconds = nextRing(hour, minute, days)

  function step(delta: number) {
    const current = hour * 60 + minute
    const target = delta > 0 ? Math.floor((current + delta) / 5) * 5 : Math.ceil((current + delta) / 5) * 5
    const next = ((target % 1440) + 1440) % 1440
    setHour(Math.floor(next / 60))
    setMinute(next % 60)
  }

  function confirmDelete() {
    if (!onDelete) return
    Alert.alert('Delete this alarm?', 'It will stop ringing on every day it repeats.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: onDelete },
    ])
  }

  const presets = [
    { label: 'Once', value: 0 },
    { label: 'Every day', value: EVERY_DAY },
    { label: 'Weekdays', value: WEEKDAYS },
    { label: 'Weekends', value: WEEKENDS },
  ]
  const preset = presets.find((item) => item.value === days)?.value ?? -1
  const sampleTs = (() => {
    const date = new Date()
    date.setHours(hour, minute, 0, 0)
    return Math.floor(date.getTime() / 1000)
  })()

  return (
    <Screen>
      <Header
        title={title}
        left={
          <IconButton accessibilityLabel="Close" onPress={() => goBack('/')}>
            <CloseGlyph />
          </IconButton>
        }
      />

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24 }}>
        <Card style={{ marginTop: 8, paddingVertical: 20 }}>
          {fine ? (
            <TimePickers hour={hour} minute={minute} use24Hour={use24Hour} setHour={setHour} setMinute={setMinute} />
          ) : (
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <IconButton accessibilityLabel="Five minutes earlier" size={52} onPress={() => step(-5)}>
                <MinusGlyph />
              </IconButton>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Pick exact time, ${formatClock(sampleTs, use24Hour)}`}
                style={{ flex: 1, alignItems: 'center' }}
                onPress={() => setFine(true)}
              >
                <TimeText unixSeconds={sampleTs} use24Hour={use24Hour} size={timeSize} />
              </Pressable>
              <IconButton accessibilityLabel="Five minutes later" size={52} onPress={() => step(5)}>
                <PlusGlyph color={colors.paper} size={16} />
              </IconButton>
            </View>
          )}
          <Text style={[type.detail, { marginTop: 12 }]}>
            {inSeconds == null ? 'Pick at least one day' : `Rings in ${formatDuration(inSeconds)}`}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => setFine(!fine)}
            hitSlop={8}
            style={{ alignSelf: 'center', paddingVertical: 8 }}
          >
            <Text style={{ fontSize: 14, fontWeight: '600', color: colors.dawn }}>
              {fine ? 'Done' : 'Set exact minute'}
            </Text>
          </Pressable>
        </Card>

        {quote ? <View style={{ marginTop: 14 }}>{quote}</View> : null}
        <Text style={[type.section, { marginTop: 24, marginBottom: 10 }]}>Repeat · {formatRepeat(days)}</Text>
        <DayCircles
          names={DAY_NAMES}
          isOn={(index) => (days & (1 << index)) !== 0}
          onToggle={(index) => setDays((current) => toggleDay(current, index))}
        />
        <View style={{ marginTop: 12 }}>
          <Chips items={presets} value={preset} onChange={(value) => setDays(() => value)} />
        </View>

        <Text style={[type.section, { marginTop: 24, marginBottom: 10 }]}>Label</Text>
        <TextInput
          value={label}
          onChangeText={setLabel}
          accessibilityLabel="Alarm label"
          placeholder="Gym, flight, standup"
          placeholderTextColor={colors.muted}
          maxLength={40}
          style={{
            backgroundColor: colors.card,
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: 16,
            color: colors.paper,
            fontSize: 16,
            minHeight: 52,
            paddingHorizontal: 16,
          }}
        />

        <ActivityPicker value={activity} onChange={setActivity} />

        {children}

        <Text style={[type.caption, { textAlign: 'center', marginTop: 20 }]}>{note}</Text>
      </ScrollView>

      <View style={{ paddingHorizontal: 20, paddingBottom: 12, paddingTop: 8, gap: 10 }}>
        {footer}
        <ActionBar
          secondary={
            onDelete
              ? { label: 'Delete', onPress: confirmDelete, danger: true }
              : { label: 'Cancel', onPress: () => goBack('/') }
          }
          primary={{ label: busy ? 'Saving…' : saveLabel, onPress: onSave, disabled: busy }}
        />
      </View>
    </Screen>
  )
}

/** The next whole minute, rolling over the hour (at 9:59 the default was 9:59, i.e. tomorrow). */
function nextMinute() {
  const date = new Date(Date.now() + 60_000)
  return { hour: date.getHours(), minute: date.getMinutes() }
}

function PracticeEditor() {
  const params = useLocalSearchParams<{ alarm?: string }>()
  const deviceId = useDeviceId()
  const { use24Hour, ready } = useClockFormat()
  const mine = useQuery(api.pool.mine, deviceId ? { deviceId } : 'skip') as
    | {
        alarms: {
          _id: string
          hour: number
          minute: number
          days: number
          label: string
          snooze: boolean
          snoozeMinutes: number
          activity?: string
        }[]
      }
    | undefined
  const convex = useConvex()
  const saveAlarm = useMutation(api.pool.saveAlarm)
  const deleteAlarm = useMutation(api.pool.deleteAlarm)
  const syncDevice = useMutation(api.pool.syncDevice)
  const existing = mine?.alarms.find((alarm) => alarm._id === params.alarm)
  const [hour, setHour] = useState(() => nextMinute().hour)
  const [minute, setMinute] = useState(() => nextMinute().minute)
  const [days, setDays] = useState(0)
  const [label, setLabel] = useState('')
  const [snooze, setSnooze] = useState(true)
  const [snoozeMinutes, setSnoozeMinutes] = useState(SNOOZE_DEFAULT_MINUTES)
  const [activity, setActivity] = useState<WakeActivity>(DEFAULT_ACTIVITY)
  const [busy, setBusy] = useState(false)
  const loaded = useRef(false)
  const { settings: sound, missingCustom } = useAlarmSound()
  const soundLabel = missingCustom ? 'Custom file missing · Pulse' : sound.soundLabel

  useEffect(() => {
    if (!existing || loaded.current) return
    loaded.current = true
    setHour(existing.hour)
    setMinute(existing.minute)
    setDays(existing.days)
    setLabel(existing.label)
    setSnooze(existing.snooze)
    setSnoozeMinutes(existing.snoozeMinutes)
    setActivity(activityOf(existing.activity))
  }, [existing])

  async function persist() {
    if (!deviceId) return Alert.alert('Still preparing this phone', 'Try again in a moment.')
    setBusy(true)
    try {
      if (!(await waitForServer(convex))) {
        Alert.alert('Could not save the alarm', OFFLINE_MESSAGE)
        return
      }
      await saveAlarm({
        deviceId,
        alarmId: existing?._id ?? null,
        hour,
        minute,
        days,
        label,
        snooze,
        snoozeMinutes,
        activity,
        ...deviceZone(),
      })
      rememberActivity('practice', hour, minute, activity)
      const result = await syncDevice({ deviceId, ...deviceZone() })
      await syncPracticeAlarms(result)
      goBack('/')
    } catch (caught) {
      Alert.alert('Could not save the alarm', explainChainError(caught))
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!deviceId || !existing) return
    setBusy(true)
    try {
      if (!(await waitForServer(convex))) {
        Alert.alert('Could not delete the alarm', OFFLINE_MESSAGE)
        return
      }
      await deleteAlarm({ deviceId, alarmId: existing._id })
      const result = await syncDevice({ deviceId, ...deviceZone() })
      await syncPracticeAlarms(result)
      goBack('/')
    } catch (caught) {
      Alert.alert('Could not delete the alarm', explainChainError(caught))
    } finally {
      setBusy(false)
    }
  }

  if (!ready) return <Screen>{null}</Screen>

  return (
    <AlarmForm
      title={existing ? 'Edit alarm' : 'New alarm'}
      hour={hour}
      minute={minute}
      setHour={setHour}
      setMinute={setMinute}
      use24Hour={use24Hour}
      days={days}
      setDays={setDays}
      label={label}
      setLabel={setLabel}
      activity={activity}
      setActivity={setActivity}
      note="Free alarm · no SKR involved. Two alarms cannot share the same time."
      busy={busy}
      onSave={() => persist().catch(() => undefined)}
      onDelete={existing ? () => remove().catch(() => undefined) : undefined}
    >
      <Group title="When it rings">
        <ListRow
          title="Snooze"
          detail={snooze ? `${snoozeMinutes} minutes each time` : 'Off · only solving stops it'}
          last={!snooze}
          trailing={<Switch label="Snooze" value={snooze} onChange={setSnooze} />}
        />
        {snooze ? (
          <View
            style={{ paddingHorizontal: 18, paddingBottom: 14, borderBottomWidth: 1, borderBottomColor: colors.line }}
          >
            <Chips
              items={SNOOZE_PRESETS.map((minutes) => ({ value: minutes, label: `${minutes} min` }))}
              value={snoozeMinutes}
              onChange={setSnoozeMinutes}
            />
          </View>
        ) : null}
        <ListRow title="Sound" detail={soundLabel} chevron last onPress={() => router.push('/sound')} />
      </Group>
    </AlarmForm>
  )
}

function LiveEditor() {
  const params = useLocalSearchParams<{ alarm?: string }>()
  const support = useActivitySupport()
  const { session } = useSession()
  const deviceId = useDeviceId()
  const permissions = useAlarmPermissions()
  const { use24Hour, ready } = useClockFormat()
  const mine = useQuery(api.live.mine, session ? { session } : 'skip') as
    | {
        owner: string
        alarms: {
          _id: string
          hour: number
          minute: number
          days: number
          label: string
          nextTs: number
          committedTs: number | null
          activity?: string
        }[]
      }
    | undefined
  const convex = useConvex()
  const saveAlarm = useAction(api.live.saveAlarm)
  const deleteAlarm = useAction(api.live.deleteAlarm)
  const existing = mine?.alarms.find((alarm) => alarm._id === params.alarm)
  // Leave time for the five-minute scheduler and the on-chain one-hour lead.
  const [initial] = useState(() => new Date(Date.now() + 70 * 60_000))
  const [hour, setHour] = useState(initial.getHours())
  const [minute, setMinute] = useState(initial.getMinutes())
  const [days, setDays] = useState(0)
  const [label, setLabel] = useState('')
  const [activity, setActivity] = useState<WakeActivity>(DEFAULT_ACTIVITY)
  const [busy, setBusy] = useState(false)
  const loaded = useRef(false)

  useEffect(() => {
    if (!existing || loaded.current) return
    loaded.current = true
    setHour(existing.hour)
    setMinute(existing.minute)
    setDays(existing.days)
    setLabel(existing.label)
    setActivity(activityOf(existing.activity))
  }, [existing])

  async function persist() {
    if (!session) throw new Error('Sign in on the Challenge tab first')
    if (!deviceId) return Alert.alert('Still preparing this phone', 'Try again in a moment.')
    if (!permissions.ready) {
      Alert.alert(
        'Alarm reliability',
        'Turn on notifications, exact alarms, full-screen alerts, and battery protection first.',
      )
      router.push('/setup')
      return
    }
    setBusy(true)
    try {
      if (!(await waitForServer(convex))) {
        Alert.alert('Could not save the alarm', OFFLINE_MESSAGE)
        return
      }
      const times = await saveAlarm({
        session,
        deviceId,
        alarmId: existing?._id ?? null,
        hour,
        minute,
        days,
        label,
        activity,
        ...deviceZone(),
      })
      rememberActivity('staked', hour, minute, activity)
      if (mine?.owner) await syncStakedAlarms(convex, { owner: mine.owner, times, session, deviceId })
      goBack('/')
    } catch (caught) {
      Alert.alert('Could not save the alarm', explainChainError(caught))
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!session || !existing) return
    setBusy(true)
    try {
      if (!(await waitForServer(convex))) {
        Alert.alert('Could not delete the alarm', OFFLINE_MESSAGE)
        return
      }
      const times = await deleteAlarm({ session, alarmId: existing._id })
      if (mine?.owner && deviceId) await syncStakedAlarms(convex, { owner: mine.owner, times, session, deviceId })
      goBack('/')
    } catch (caught) {
      Alert.alert('Could not delete the alarm', explainChainError(caught))
    } finally {
      setBusy(false)
    }
  }

  const soon = nextRing(hour, minute, days)
  const notice = editorLeadNotice(existing ?? null, soon, Math.floor(Date.now() / 1000))

  if (!ready) return <Screen>{null}</Screen>
  if (!session) {
    return (
      <Screen>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 }}>
          <Text style={[type.body, { textAlign: 'center' }]}>Sign in on the Challenge tab first.</Text>
        </View>
      </Screen>
    )
  }

  return (
    <AlarmForm
      title={existing ? 'Edit challenge' : 'New challenge'}
      footer={
        <Card tone="soft" style={{ paddingVertical: 12 }}>
          <Text style={{ fontSize: 15, fontWeight: '600', color: colors.dawnDeep }}>10 test SKR per challenge</Text>
          <Text style={[type.label, { marginTop: 2, fontWeight: '400', color: colors.dawnDeep }]}>
            {activitySentence(resolveActivity(activity, support), true)} within 10 minutes. Changes close 15 minutes
            before the alarm.
          </Text>
          {notice?.kind === 'locked' ? (
            <Text style={[type.label, { marginTop: 8, color: colors.miss }]}>
              {notice.ringsIn > 0
                ? `Locked: rings in ${formatDuration(notice.ringsIn)}. Your 10 SKR is booked, so it can’t be changed now.`
                : 'Locked: ringing now. Your 10 SKR is booked, so it can’t be changed now.'}
            </Text>
          ) : notice?.kind === 'soon' ? (
            <Text style={[type.label, { marginTop: 8, color: colors.miss }]}>
              {days === 0
                ? 'Less than an hour away. Challenges need 1 hour’s notice, so pick a later time.'
                : 'Less than an hour away, so the first SKR challenge is the next repeat.'}
            </Text>
          ) : null}
        </Card>
      }
      hour={hour}
      minute={minute}
      setHour={setHour}
      setMinute={setMinute}
      use24Hour={use24Hour}
      days={days}
      setDays={setDays}
      label={label}
      setLabel={setLabel}
      activity={activity}
      setActivity={setActivity}
      note="Booking can take five minutes. Check for a locked stake on the Challenge tab."
      saveLabel="Save challenge"
      busy={busy}
      onSave={() => persist().catch(() => undefined)}
      onDelete={existing ? () => remove().catch(() => undefined) : undefined}
      quote={<MarketQuote kind="booking" />}
    />
  )
}

export default function EditAlarm() {
  const { pool } = usePool()
  if (!convexConfigured) {
    return (
      <Screen>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 }}>
          <Text style={[type.body, { textAlign: 'center' }]}>
            This build can’t connect to SnoozePool to save alarms.
          </Text>
        </View>
      </Screen>
    )
  }
  return pool === 'real' ? <LiveEditor /> : <PracticeEditor />
}
