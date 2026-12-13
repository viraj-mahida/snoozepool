import { Pressable, Text, View } from 'react-native'
import {
  ackRingLog,
  getRingLog,
  openAutostartSettings,
  openDndSettings,
  openExactAlarmSettings,
  openFullScreenSettings,
  openNotificationSettings,
  openOverlaySettings,
  requestIgnoreBatteryOptimizations,
  requestNotifications,
  type PermissionStatus,
} from 'wakepool-alarm'
import { requestNotificationPermission } from '../state/permissions'
import { dndRow, lateRingRow, lateRings, parseRingLog, type LateRings } from '../wake/reliability'
import { colors, type } from '../theme'
import { Group, PrimaryButton } from './ui'

export type RowSpec = {
  title: string
  detail: string
  ok: boolean
  optional?: boolean
  /** Button text when this is the next row to fix (default: "Turn on <title>"). */
  fixLabel?: string
  /** Status text when fine (default "On"). */
  okLabel?: string
  onFix: () => void
}

function Status({ ok, optional, okLabel }: { ok: boolean; optional?: boolean; okLabel?: string }) {
  const label = ok ? (okLabel ?? 'On') : optional ? 'Optional' : 'Fix'
  const color = ok ? colors.success : optional ? colors.muted : colors.miss
  return <Text style={{ fontSize: 13, fontWeight: '700', color }}>{label}</Text>
}

function Row({ item, last }: { item: RowSpec; last?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${item.title}: ${item.ok ? (item.okLabel ?? 'on') : item.optional ? 'optional' : 'needs fixing'}. ${item.detail}`}
      onPress={item.onFix}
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
        <Text style={{ fontSize: 16, fontWeight: '600', color: colors.paper }}>{item.title}</Text>
        <Text style={[type.caption, { marginTop: 4, lineHeight: 18 }]}>{item.detail}</Text>
      </View>
      <Status ok={item.ok} optional={item.optional} okLabel={item.okLabel} />
    </Pressable>
  )
}

/** Late rings from the native timing log, or null. */
export function readLateRings(nowMs = Date.now()): LateRings | null {
  const { log, ackMs } = getRingLog()
  return lateRings(parseRingLog(log), nowMs, ackMs)
}

export function permissionRows(status: PermissionStatus, late: LateRings | null = null): RowSpec[] {
  const timing: RowSpec[] = late
    ? [
        {
          ...lateRingRow(late, status.needsAutostartHint),
          onFix: () => {
            ackRingLog(Date.now())
            if (status.needsAutostartHint) openAutostartSettings()
            else requestIgnoreBatteryOptimizations()
          },
        },
      ]
    : []
  return [
    ...timing,
    {
      title: 'Notifications',
      detail: 'Show the alarm notification on your lock screen.',
      ok: status.notifications,
      onFix: () => {
        requestNotifications()
        requestNotificationPermission().catch(() => undefined)
        openNotificationSettings()
      },
    },
    {
      title: 'Exact alarms',
      detail: 'Let Android ring at the time you picked.',
      ok: status.exactAlarms,
      onFix: openExactAlarmSettings,
    },
    {
      title: 'Full-screen alerts',
      detail: 'Open your wake-up activity while your phone is locked.',
      ok: status.fullScreen,
      onFix: openFullScreenSettings,
    },
    {
      title: 'Battery protection',
      detail: 'Allow background activity to help alarms ring on time.',
      fixLabel: 'Allow background activity',
      ok: status.battery,
      onFix: requestIgnoreBatteryOptimizations,
    },
    { ...dndRow(status.dndBlocksAlarms), onFix: openDndSettings },
    {
      title: 'Display over other apps',
      detail: 'Helps the wake screen open on Xiaomi, Samsung, and similar phones',
      ok: status.overlay,
      optional: true,
      onFix: openOverlaySettings,
    },
    {
      title: 'Autostart',
      detail: status.needsAutostartHint
        ? 'This phone maker may block background apps. Allow autostart for SnoozePool.'
        : 'Only needed on some phone makers. Open if alarms fail after reboot.',
      ok: !status.needsAutostartHint,
      optional: true,
      onFix: openAutostartSettings,
    },
  ]
}

/**
 * The alarm-reliability checklist, with a "fix the next one" button that
 * walks the user through each critical setting in order.
 */
export function PermissionList({ status, showOptional = true }: { status: PermissionStatus; showOptional?: boolean }) {
  // Cheap synchronous read; re-done on each render (status refreshes on focus).
  const late = readLateRings()
  const rows = permissionRows(status, late).filter((row) => showOptional || !row.optional)
  const next = rows.find((row) => !row.ok && !row.optional)
  return (
    <>
      {next ? (
        <View style={{ marginTop: 14 }}>
          <PrimaryButton label={next.fixLabel ?? `Turn on ${next.title.toLowerCase()}`} onPress={next.onFix} />
          <Text style={[type.caption, { marginTop: 8, textAlign: 'center' }]}>
            Follow the Android prompt, then come back here for the next step.
          </Text>
        </View>
      ) : null}
      <Group>
        {rows.map((item, index) => (
          <Row key={item.title} item={item} last={index === rows.length - 1} />
        ))}
      </Group>
    </>
  )
}
