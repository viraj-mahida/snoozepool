import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, ScrollView, Text, View } from 'react-native'
import { router, useFocusEffect } from 'expo-router'
import { useAction, useConvex, useQuery } from 'convex/react'
import { convexConfigured } from '../_layout'
import { api } from '../../convex-api'
import {
  canCheckIn,
  formatDuration,
  FOLLOW_UP_WINDOW_SECONDS,
  WAKE_WINDOW_SECONDS,
  roundId,
  scanRoundIds,
  STAKE,
  stakeSummary,
  upcomingAlarmTimes,
} from '../../../../convex/rules'
import { AlarmCard, nextAlarm, sortAlarms, type AlarmRow } from '../../components/AlarmCard'
import { NextChallenge } from '../../components/NextChallenge'
import { PermissionsBanner } from '../../components/PermissionsBanner'
import { HowItWorks } from '../../components/HowItWorks'
import { useVault, VaultActions, VaultSetup } from '../../components/Vault'
import { MarketQuote } from '../../components/MarketQuote'
import { RecordCard } from '../../components/RecordCard'
import { Banner, Card, GhostButton, PrimaryButton, Screen, StatTile, TabHeader } from '../../components/ui'
import { shortenAddress } from '../../format'
import { useClockFormat } from '../../state/clock'
import { useDeviceId } from '../../state/device'
import { useNow } from '../../state/now'
import { waitForServer, OFFLINE_MESSAGE } from '../../state/online'
import { usePool } from '../../state/pool'
import { useSession } from '../../state/session'
import { explainChainError } from '../../solana/errors'
import { chainTime, wakeVerdict } from '../../wake/followup'
import { syncStakedAlarms } from '../../state/stakedAlarms'
import { chainOutcomes } from '../../wake/stats'
import { recordWake, rememberActivities, useHistory } from '../../state/history'
import {
  chainClockSkew,
  fetchPositions,
  fetchRound,
  STATUS_AWAKE,
  STATUS_CHECKED_IN,
  STATUS_COMMITTED,
  STATUS_MISSED,
  tokenUnits,
  type OnChainRound,
} from '../../solana/program'
import { colors, type } from '../../theme'

type Position = { status: string; alarmTs: number; roundId: number; followUpAt: number }

function statusName(status: number) {
  if (status === STATUS_AWAKE) return 'awake'
  if (status === STATUS_MISSED) return 'missed'
  if (status === STATUS_CHECKED_IN) return 'checked'
  if (status === STATUS_COMMITTED) return 'committed'
  return 'committed'
}

export default function PoolTab() {
  if (!convexConfigured)
    return (
      <Screen>
        <Card style={{ margin: 20 }}>
          <Text style={type.title}>Challenges are offline</Text>
          <Text style={type.body}>
            This version can’t connect to SnoozePool. Ask the app provider for an updated install link.
          </Text>
        </Card>
      </Screen>
    )
  return <ChallengeTab />
}

function ChallengeTab() {
  const { setPool } = usePool()
  const phone = useNow()
  const [offset, setOffset] = useState<number | null>(null)
  const now = chainTime(phone, offset)
  const { use24Hour } = useClockFormat()
  const { session } = useSession()
  const deviceId = useDeviceId()
  const vault = useVault()
  const rpc = vault.wallet.client.rpc
  const refreshVault = vault.refresh
  const mine = useQuery(api.live.mine, session ? { session } : 'skip') as
    { owner: string; alarms: AlarmRow[] } | null | undefined
  const convex = useConvex()
  const setEnabled = useAction(api.live.setEnabled)
  const [positions, setPositions] = useState<Position[]>([])
  const { ready: historyReady } = useHistory()
  // The ring screen reads each challenge's activity from the phone.
  useEffect(() => {
    if (historyReady && mine?.alarms) rememberActivities('staked', mine.alarms)
  }, [historyReady, mine])
  const [round, setRound] = useState<OnChainRound | null>(null)

  const [refreshError, setRefreshError] = useState(false)
  const pending = useRef(0)
  const owner = vault.wallet.account?.address
  const refresh = useCallback(async () => {
    const id = ++pending.current
    setRefreshError(false)
    if (!mine?.owner || mine.owner !== owner) {
      setPositions([])
      setRound(null)
      return
    }
    const phoneNow = Math.floor(Date.now() / 1000)
    const skew = await chainClockSkew(rpc as never)
    const at = chainTime(phoneNow, skew)
    if (pending.current !== id) return
    setOffset(skew)
    const [found, currentRound] = await Promise.all([
      fetchPositions(rpc, owner, scanRoundIds(at)),
      fetchRound(rpc, roundId(at)).catch(() => null),
    ])
    if (pending.current !== id) return
    setRound(currentRound)
    // Use the same fresh verdict for history and the card. A cached position
    // must never become a loss just because time passed, and without a clock
    // reading the phone's time alone can't make one.
    const verdicts = found.map((p) => {
      const verdict = wakeVerdict({ kind: 'position', ...p }, at)
      return verdict === 'missed' && skew == null && p.status !== STATUS_MISSED ? 'pending' : verdict
    })
    const settled = found.filter((_, i) => verdicts[i] === 'missed' || verdicts[i] === 'over')
    for (const outcome of chainOutcomes(settled, at, {
      wakeSeconds: WAKE_WINDOW_SECONDS,
      followUpSeconds: FOLLOW_UP_WINDOW_SECONDS,
    })) {
      recordWake(outcome)
    }
    setPositions(
      found.map((p, i) => ({
        status: verdicts[i] === 'missed' ? 'missed' : statusName(p.status),
        alarmTs: p.alarmTs,
        roundId: p.roundId,
        followUpAt: p.followUpAt,
      })),
    )
    const times = [
      ...new Set([
        ...found.filter((p) => p.status === STATUS_COMMITTED).map((p) => p.alarmTs),
        ...mine.alarms
          .filter((alarm) => alarm.enabled && alarm.nextTs > 0)
          .flatMap((alarm) => upcomingAlarmTimes(alarm.nextTs, alarm)),
      ]),
    ]
    // Staked times are on-chain alarm_ts: ring them by the cluster clock.
    // A newer refresh (or a toggle) has fresher alarms: don't report these.
    if (pending.current !== id) return
    if (session && deviceId) await syncStakedAlarms(convex, { owner, times, session, deviceId, skewSec: skew })
    if (pending.current === id) await refreshVault()
  }, [mine, owner, rpc, refreshVault, convex, session, deviceId])

  const retry = useCallback(() => {
    void refresh().catch(() => setRefreshError(true))
  }, [refresh])

  useFocusEffect(
    useCallback(() => {
      setPool('real')
      retry()
      return () => {
        pending.current += 1
      }
    }, [setPool, retry]),
  )

  const ready = vault.step === 3 && !vault.loading && mine?.owner === owner && mine
  const canBook = ready && vault.delegated && !vault.readError && !refreshError
  const alarms = ready && mine ? sortAlarms(mine.alarms) : []
  const upcoming = ready && mine ? nextAlarm(mine.alarms, now) : undefined
  const ringing = positions.find((p) => p.status === 'committed' && canCheckIn(now, p.alarmTs))
  const checked = positions.find(
    (p) => p.status === 'checked' && p.followUpAt > 0 && now <= p.followUpAt + FOLLOW_UP_WINDOW_SECONDS,
  )
  const awaitingResult = positions.some(
    (p) =>
      (p.status === 'committed' && now > p.alarmTs + WAKE_WINDOW_SECONDS) ||
      (p.status === 'checked' && now > p.followUpAt + FOLLOW_UP_WINDOW_SECONDS),
  )
  useFocusEffect(
    useCallback(() => {
      if (!awaitingResult) return
      const timer = setInterval(retry, 30_000)
      return () => clearInterval(timer)
    }, [awaitingResult, retry]),
  )
  const summary = stakeSummary(positions, now)
  const wins = positions.filter((p) => p.status === 'awake').length
  const lockedTs = new Set(positions.filter((p) => p.status === 'committed').map((p) => p.alarmTs))
  const until = upcoming ? upcoming.nextTs - now : 0

  return (
    <Screen edges={['top']}>
      <TabHeader
        title="Challenge"
        subtitle={`Devnet · ${STAKE} test SKR per alarm`}
        action={
          canBook
            ? { label: 'New', accessibilityLabel: 'New challenge', onPress: () => router.push('/edit') }
            : undefined
        }
      />
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 20, gap: 14 }}
        showsVerticalScrollIndicator={false}
      >
        <PermissionsBanner />

        {refreshError || vault.readError ? (
          <Banner
            tone="warn"
            title="Can’t refresh your challenge"
            detail="Balances and bookings may be out of date. Check your connection before signing."
            action={{
              label: 'Retry',
              onPress: () => {
                void refreshVault()
                retry()
              },
            }}
          />
        ) : null}
        {!ready && vault.readError ? (
          <MarketQuote kind="vault" />
        ) : !ready && (vault.loading || (vault.step === 3 && mine === undefined)) ? (
          // First chain/session read still in flight: don't flash "Open vault"
          // at someone who already has one. Prices do not wait on that read.
          <>
            <Card style={{ alignItems: 'center', paddingVertical: 28 }}>
              <Text style={type.body} accessibilityLiveRegion="polite">
                Checking your vault and bookings…
              </Text>
            </Card>
            <MarketQuote kind="vault" vaultSkr={null} lockedSkr={null} round={round} />
          </>
        ) : !ready ? (
          <>
            {/* Setup first: it's the only thing a new user can act on, and below
                How it works it sat under the fold on a 6" phone. */}
            <VaultSetup state={vault} />
            <MarketQuote kind="vault" vaultSkr={null} lockedSkr={null} round={round} />
            <HowItWorks />
          </>
        ) : (
          <>
            {ringing ? (
              <Banner
                title="Time to check in"
                detail={`Do your activity and sign once. ${formatDuration(Math.max(0, ringing.alarmTs + 600 - now))} left.`}
                action={{
                  label: 'Check in',
                  onPress: () =>
                    router.push({ pathname: '/ring', params: { pool: 'real', ts: String(ringing.alarmTs) } }),
                }}
              />
            ) : null}

            {checked && !ringing ? (
              <Banner
                title="Checked in, not confirmed"
                detail={
                  now >= checked.followUpAt
                    ? 'Your check-in landed without its confirm. Sign once to keep your SKR.'
                    : 'Your check-in landed. The confirm opens in a moment.'
                }
                action={
                  now >= checked.followUpAt
                    ? { label: 'Confirm', onPress: () => router.push({ pathname: '/ring', params: { pool: 'real' } }) }
                    : undefined
                }
              />
            ) : null}

            {!vault.delegated ? (
              <Banner
                tone="warn"
                title="Automatic locks are off"
                detail="Existing stakes still count. Allow locks below to book or cancel challenges."
              />
            ) : vault.vault && vault.vault.free < 10_000_000n && !ringing && !checked ? (
              <Card style={{ gap: 10 }}>
                <Text style={type.headline}>Add test SKR to your vault</Text>
                <Text style={type.body}>
                  Each challenge needs {STAKE} available SKR. You can request 100 free test tokens once an hour.
                </Text>
                <PrimaryButton
                  label={vault.busy === 'Test SKR' ? 'Sending…' : 'Get test SKR'}
                  disabled={Boolean(vault.busy)}
                  onPress={() => void vault.actions.drip()}
                />
              </Card>
            ) : alarms.length === 0 && canBook && !ringing && !checked ? (
              <PrimaryButton label="Add a challenge" onPress={() => router.push('/edit')} />
            ) : null}
            {summary.atRisk > 0 || summary.awaitingPayout > 0 || summary.lost > 0 ? (
              <Card tone="soft" style={{ flexDirection: 'row', alignItems: 'center' }}>
                <View style={{ flex: 1 }}>
                  <Text style={[type.headline, { color: colors.dawnDeep }]}>
                    {summary.atRisk > 0
                      ? `${summary.atRisk * STAKE} SKR on the line`
                      : summary.awaitingPayout > 0
                        ? 'You woke up. Your SKR is safe'
                        : `${summary.lost * STAKE} SKR missed this round`}
                  </Text>
                  <Text style={[type.label, { color: colors.dawnDeep, fontWeight: '400', marginTop: 2 }]}>
                    {summary.payoutIn != null
                      ? summary.payoutIn > 0
                        ? `Round ends in ${formatDuration(summary.payoutIn)}`
                        : 'Waiting for the round to settle'
                      : awaitingResult
                        ? 'Waiting for the result on Solana'
                        : summary.atRisk > 0
                          ? 'Wake up, do your activity and sign once to keep it'
                          : 'If everyone missed, you get your stake back.'}
                  </Text>
                </View>
              </Card>
            ) : null}

            {!ringing && upcoming ? <NextChallenge alarm={upcoming} until={until} use24Hour={use24Hour} /> : null}

            <View style={{ flexDirection: 'row', gap: 10 }}>
              <StatTile label="SKR free" value={String(vault.vault ? tokenUnits(vault.vault.free) : 0)} />
              <StatTile
                label="SKR locked"
                value={String(vault.vault ? tokenUnits(vault.vault.locked) : 0)}
                emphasis={Boolean(vault.vault && vault.vault.locked > 0n)}
              />
              <StatTile label="Wake-ups" value={String(vault.record ? vault.record.awake : wins)} />
            </View>
            <MarketQuote
              kind="vault"
              vaultSkr={vault.vault ? tokenUnits(vault.vault.balance) : null}
              lockedSkr={vault.vault ? tokenUnits(vault.vault.locked) : null}
              round={round}
            />
            {!vault.readError ? <VaultActions state={vault} /> : null}

            {alarms.length > 0 ? (
              <Text accessibilityRole="header" style={[type.section, { marginTop: 10 }]}>
                Your challenges
              </Text>
            ) : null}
            {alarms.length === 0 ? (
              <HowItWorks />
            ) : (
              alarms.map((alarm) => (
                <AlarmCard
                  key={alarm._id}
                  alarm={alarm}
                  now={now}
                  next={!ringing && upcoming?._id === alarm._id}
                  staked={
                    lockedTs.has(alarm.nextTs) ||
                    (alarm.enabled && alarm.committedTs === alarm.nextTs && alarm.nextTs > now)
                  }
                  onToggle={(enabled) => {
                    if (!deviceId || !session) return
                    // A refresh already running read the alarms before this
                    // change; stop it from reporting stale times. The change
                    // updates the alarm list, which runs a fresh refresh.
                    pending.current += 1
                    waitForServer(convex)
                      .then((online) => {
                        if (!online) throw new Error(OFFLINE_MESSAGE)
                        return setEnabled({ session, deviceId, alarmId: alarm._id, enabled })
                      })
                      .then((times) =>
                        mine?.owner ? syncStakedAlarms(convex, { owner: mine.owner, times, session, deviceId }) : null,
                      )
                      .catch((error: unknown) => Alert.alert('Alarms', explainChainError(error)))
                  }}
                />
              ))
            )}
            {vault.wallet.account ? <RecordCard owner={vault.wallet.account.address} record={vault.record} /> : null}
          </>
        )}

        {vault.wallet.account ? (
          <GhostButton
            label={
              vault.busy === 'Disconnect'
                ? 'Disconnecting…'
                : `Disconnect ${shortenAddress(vault.wallet.account.address)}`
            }
            onPress={() =>
              Alert.alert(
                'Disconnect wallet?',
                'Alarms and automatic locks stay active. Turn off challenges first to cancel them. You’ll need this wallet for any active stake.',
                [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Disconnect', style: 'destructive', onPress: () => void vault.actions.disconnect() },
                ],
              )
            }
          />
        ) : null}
      </ScrollView>
    </Screen>
  )
}
