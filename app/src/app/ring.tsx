import { useCallback, useEffect, useRef, useState } from 'react'
import type { Address } from '@solana/kit'
import { Alert, Text, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { useMutation } from 'convex/react'
import { TX_COPY } from '../solana/tx'
import { TxStatusLine, useInlineTxStatus, useTx } from '../state/tx'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { api } from '../convex-api'
import { canCheckIn, scanRoundIds, WAKE_WINDOW_SECONDS } from '../../../convex/rules'
import { convexConfigured } from './_layout'
import { Dial, PrimaryButton, Screen } from '../components/ui'
import { completeWake, WakeChallenge, type WakeProof } from '../components/WakeChallenge'
import {
  endWake,
  ringAt as nativeRingAt,
  ringIsTest,
  ringPool as nativeRingPool,
  setKeepAwake,
  syncPracticeAlarms,
} from 'wakepool-alarm'
import { useDeviceId } from '../state/device'
import { usePool } from '../state/pool'
import {
  STATUS_AWAKE,
  STATUS_COMMITTED,
  STATUS_MISSED,
  chainClockSkew,
  confirmAwakeInstruction,
  fetchPosition,
  fetchPositions,
  wakeUpInstructions,
  type OnChainPosition,
} from '../solana/program'
import { explainChainError } from '../solana/errors'
import { canonicalJson, evidenceDigest, randomNonce, sha256, utf8, type WakeEvidence } from '../wake/evidence'
import { chainTime, isLiveCheckIn, pickLiveCheckIn } from '../wake/followup'
import { cancelAllFollowUps } from '../wake/noFollowUps'
import { stakedOwnerOf } from '../state/stakedAlarms'
import { shortenAddress } from '../format'
import { colors, type } from '../theme'
import { activityForRing, recordWake } from '../state/history'

function buildEvidence(
  proof: WakeProof,
  context: { alarmTs: number; roundId: number; wallet: string; clockSkewSec: number | null },
): WakeEvidence {
  return {
    v: 3,
    stage: 'wake',
    activity: proof.activity,
    fellBack: proof.fellBack,
    alarmTs: context.alarmTs,
    roundId: context.roundId,
    wallet: context.wallet,
    startedAtMs: proof.startedAtMs,
    solvedAtMs: proof.solvedAtMs,
    math: proof.math,
    motion: {
      available: proof.motion.available && !proof.motion.skipped,
      steps: proof.motion.steps,
      shakes: proof.motion.shakes,
      medianStepMs: Math.round(proof.motion.medianStepMs),
      elapsedMs: Math.round(proof.motion.elapsedMs),
    },
    integrity: {
      gestureServices: proof.integrity.gestureServices.length,
      adbEnabled: proof.integrity.adbEnabled,
      developerOptions: proof.integrity.developerOptions,
      autoTime: proof.integrity.autoTime,
      emulator: proof.integrity.emulator,
    },
    clockSkewSec: context.clockSkewSec,
    missions: proof.missions,
    extra: proof.extra,
    nonce: randomNonce(),
  }
}

/** Server calls on the ring path give up after this, so a dead network can't trap a ringing user. */
const SERVER_TIMEOUT_MS = 5000

function withTimeout<T>(promise: Promise<T>, ms = SERVER_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timed out')), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

/** The practice alarm ringing on the phone right now (seconds), known without the server. */
function localPracticeRing() {
  const at = nativeRingAt()
  return at > 0 && nativeRingPool() === 'practice' ? Math.floor(at / 1000) : null
}

function paramAlarmTs(raw?: string) {
  const value = Number(raw)
  return Number.isFinite(value) && value > 0 ? value : null
}

function OpeningRing() {
  return (
    <Screen>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 }}>
        <Text style={[type.body, { textAlign: 'center' }]}>Opening your alarm…</Text>
      </View>
    </Screen>
  )
}

function EmptyRing({ message, retry }: { message: string; retry?: () => void }) {
  return (
    <Screen>
      <View style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 32, gap: 20 }}>
        <Text style={[type.title, { textAlign: 'center' }]}>{message}</Text>
        {retry ? <PrimaryButton label="Try again" onPress={retry} /> : null}
        <PrimaryButton
          label="Back"
          onPress={() => {
            if (router.canGoBack()) router.back()
            else router.replace('/')
          }}
        />
      </View>
    </Screen>
  )
}

function MockRing() {
  const deviceId = useDeviceId()
  const params = useLocalSearchParams<{ act?: string; ts?: string }>()
  const [open, setOpen] = useState<{
    alarmTs: number
    label: string
    snooze: boolean
    snoozeMinutes: number
    activity?: string
  } | null>(null)
  const [ready, setReady] = useState(false)
  const [local] = useState(localPracticeRing)
  // The reliability test proves the phone rings; it isn't a wake-up for stats.
  const [isTest] = useState(ringIsTest)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const acted = useRef(false)
  const beginRing = useMutation(api.pool.beginRing)
  const dismissAlarm = useMutation(api.pool.dismissAlarm)
  const snoozeAlarm = useMutation(api.pool.snoozeAlarm)

  useEffect(() => {
    if (!deviceId) return
    let alive = true
    const timer = setTimeout(() => {
      if (alive) setReady(true)
    }, 4000)
    beginRing({ deviceId })
      .then((next) => {
        if (!alive) return
        setOpen(next ?? null)
        setReady(true)
      })
      .catch(() => {
        if (alive) setReady(true)
      })
      .finally(() => clearTimeout(timer))
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [beginRing, deviceId])

  const stop = useCallback(
    async (ts: number, solveMs?: number) => {
      // The activity is done: the ring stops even if the server can't be
      // reached. It rolls past this alarm the next time the app syncs.
      if (deviceId) {
        try {
          await syncPracticeAlarms(await withTimeout(dismissAlarm({ deviceId })))
        } catch {
          // Offline, or a test alarm the server never knew about.
        }
      }
      completeWake(ts)
      cancelAllFollowUps()
      if (isTest && !open) {
        router.replace('/')
        return
      }
      recordWake({ pool: 'practice', stage: 'wake', ok: true, alarmTs: ts, solveMs })
      router.replace('/')
    },
    [deviceId, dismissAlarm, isTest, open],
  )

  const snooze = useCallback(
    async (ts: number) => {
      if (!deviceId) throw new Error('No alarm is set')
      const schedule = await snoozeAlarm({ deviceId })
      await syncPracticeAlarms(schedule)
      completeWake(ts)
      router.replace('/')
    },
    [deviceId, snoozeAlarm],
  )

  useEffect(() => {
    if (!ready || !open || acted.current || !deviceId) return
    if (params.act === 'snooze' && open.snooze) {
      acted.current = true
      snooze(open.alarmTs).catch((error: unknown) => Alert.alert('Could not snooze', explainChainError(error)))
    }
  }, [ready, open, params.act, deviceId, snooze])

  if (!ready) return <OpeningRing />

  const alarmTs = open?.alarmTs ?? paramAlarmTs(params.ts) ?? local
  if (alarmTs == null) {
    return <EmptyRing message="No alarm is ringing." />
  }

  return (
    <WakeChallenge
      alarmTs={alarmTs}
      // The server's copy first; offline, the phone's copy of the alarm list.
      activity={open?.activity ?? activityForRing('practice', alarmTs)}
      windowEndsAt={alarmTs + WAKE_WINDOW_SECONDS}
      kicker={open?.label || (isTest ? 'Test alarm' : 'Wake up')}
      snoozeLabel={open?.snooze ? `Snooze ${open.snoozeMinutes} min` : undefined}
      onSnooze={() => {
        snooze(alarmTs).catch((error: unknown) => Alert.alert('Could not snooze', explainChainError(error)))
      }}
      submitting={submitting}
      submitError={submitError}
      onClosed={() => {
        if (!(isTest && !open)) recordWake({ pool: 'practice', stage: 'wake', ok: false, alarmTs })
        router.replace('/')
      }}
      onSolved={async (proof) => {
        setSubmitting(true)
        setSubmitError(null)
        try {
          await stop(alarmTs, solveTime(alarmTs, proof))
        } catch (error: unknown) {
          setSubmitError(explainChainError(error))
          throw error
        } finally {
          setSubmitting(false)
        }
      }}
    />
  )
}

/** One send landed or failed without Solana saying which yet. Never shown as passed or failed. */
const UNSURE_MESSAGE =
  'We can’t tell yet if your wake-up landed on Solana. Tap Check again: it reads Solana first and only asks you to sign if nothing landed.'

/** The staked wake is AWAKE on-chain: stop everything and show "You passed". */
function passedStaked(position: OnChainPosition, ringTs: number | null, solveMs?: number) {
  completeWake(position.alarmTs)
  if (ringTs != null && ringTs !== position.alarmTs) completeWake(ringTs)
  cancelAllFollowUps()
  recordWake({ pool: 'staked', stage: 'wake', ok: true, alarmTs: position.alarmTs, solveMs })
  router.replace({ pathname: '/result', params: { status: 'awake', round: String(position.roundId) } })
}

/** A follow-up ring armed by an older build: nothing to answer any more, so stop it. */
function stopLeftoverRing() {
  setKeepAwake(false)
  endWake()
  cancelAllFollowUps()
}

function RealRing({ leftover = false }: { leftover?: boolean }) {
  const wallet = useMobileWallet()
  const tx = useTx()
  const txState = useInlineTxStatus()
  const params = useLocalSearchParams<{ ts?: string }>()
  const [alarmTs, setAlarmTs] = useState(() => (leftover ? null : paramAlarmTs(params.ts)))
  const [ready, setReady] = useState(alarmTs != null)
  const [skew, setSkew] = useState<number | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [unsure, setUnsure] = useState(false)
  const [unbooked, setUnbooked] = useState<'none' | 'settled' | 'other' | null>(null)
  const [ringOwner, setRingOwner] = useState<string | null>(null)
  const [lone, setLone] = useState<OnChainPosition | null>(null)
  const skewRef = useRef<number | null>(null)
  /** The position the last send was for, so a retry reads it before asking to sign again. */
  const targetRef = useRef<{ owner: Address; roundId: number } | null>(null)

  useEffect(() => {
    let alive = true
    const load = async () => {
      const measured = await chainClockSkew(wallet.client.rpc as never)
      if (!alive) return
      skewRef.current = measured
      setSkew(measured)
      // Which wallet this phone armed the ringing challenge for. Checked
      // first, so another wallet's open challenge is never checked in instead.
      const ringing = leftover ? null : localStakedRing()
      const ringFor = ringing != null ? await stakedOwnerOf(ringing) : null
      if (!alive) return
      setRingOwner(ringFor)
      if (!wallet.account) return
      if (ringFor && ringFor !== wallet.account.address) {
        // This phone armed it for another wallet: its SKR may be at stake.
        setUnbooked('other')
        return
      }
      const at = chainTime(Math.floor(Date.now() / 1000), measured)
      const positions = await fetchPositions(wallet.client.rpc, wallet.account.address, scanRoundIds(at))
      if (!alive) return
      const open = positions.find(
        (position) => position.status === STATUS_COMMITTED && canCheckIn(at, position.alarmTs),
      )
      if (open && !leftover) {
        setAlarmTs(open.alarmTs)
        return
      }
      // A check-in that landed without its confirm (an older build): one
      // signature finishes it.
      const checked = pickLiveCheckIn(positions, at)
      if (checked) {
        setLone(checked)
        return
      }
      if (leftover) {
        router.replace('/pool')
        return
      }
      const next = positions.find(
        (position) =>
          position.status === STATUS_COMMITTED &&
          position.alarmTs >= at &&
          position.alarmTs - at <= WAKE_WINDOW_SECONDS,
      )
      if (next) setAlarmTs(next.alarmTs)
      else if (ringing != null) {
        // Re-ring of a challenge that is already awake or missed on-chain
        // (window closed while the phone was off) vs one never booked at all.
        setUnbooked(positions.some((position) => Math.abs(position.alarmTs - ringing) <= 15 * 60) ? 'settled' : 'none')
      }
    }
    load()
      .catch(() => undefined)
      .finally(() => {
        if (alive) setReady(true)
      })
    return () => {
      alive = false
    }
  }, [wallet.account, wallet.client.rpc, leftover])

  const onSolved = useCallback(
    async (proof: WakeProof) => {
      setSubmitting(true)
      setSubmitError(null)
      setUnsure(false)
      const ringing = localStakedRing()
      let owner: Address | null = null
      let target: OnChainPosition | null = null
      let sent = false
      try {
        const account = wallet.account ?? (await wallet.connect())
        const ringFor = ringing != null ? await stakedOwnerOf(ringing) : null
        if (ringFor && ringFor !== account.address) {
          setRingOwner(ringFor)
          throw new Error(`This alarm is for wallet ${shortenAddress(ringFor)}. Connect that wallet to check in.`)
        }
        owner = account.address
        const at = chainTime(Math.floor(Date.now() / 1000), skewRef.current)
        const earlier = targetRef.current?.owner === owner ? targetRef.current : null
        const positions = await fetchPositions(wallet.client.rpc, owner, [
          ...new Set([...scanRoundIds(at), ...(earlier ? [earlier.roundId] : [])]),
        ])
        if (earlier) {
          // An earlier send may have landed late: never ask to sign twice for it.
          const mine = positions.find((item) => item.roundId === earlier.roundId)
          if (mine?.status === STATUS_AWAKE) {
            passedStaked(mine, ringing, solveTime(mine.alarmTs, proof))
            return
          }
          if (mine?.status === STATUS_MISSED) {
            completeWake(mine.alarmTs)
            cancelAllFollowUps()
            router.replace({ pathname: '/result', params: { status: 'missed', round: String(mine.roundId) } })
            return
          }
        }
        target =
          positions.find((item) => item.status === STATUS_COMMITTED && canCheckIn(at, item.alarmTs)) ??
          pickLiveCheckIn(positions, at)
        if (!target) {
          // Phone clock ahead of the cluster: the window hasn't opened on-chain yet.
          const early = positions.find(
            (item) => item.status === STATUS_COMMITTED && item.alarmTs > at && item.alarmTs - at <= WAKE_WINDOW_SECONDS,
          )
          if (early) {
            throw new Error(
              `Your check-in opens in ${early.alarmTs - at} s (your phone clock is ahead of Solana's). Try again then.`,
            )
          }
          throw new Error('No SKR alarm is open right now')
        }
        targetRef.current = { owner, roundId: target.roundId }
        const evidence = buildEvidence(proof, {
          alarmTs: target.alarmTs,
          roundId: target.roundId,
          wallet: owner,
          clockSkewSec: skewRef.current,
        })
        const digest = evidenceDigest(evidence)
        // One transaction, one signature: check_in + confirm_awake. A check-in
        // that already landed alone (older build) only needs the confirm.
        const instructions =
          target.status === STATUS_COMMITTED
            ? await wakeUpInstructions(owner, target.roundId, digest)
            : [await confirmAwakeInstruction(owner, target.roundId, digest)]
        sent = true
        await tx.send('Wake up', instructions)
        // A slow RPC can return before the transaction is confirmed: only call
        // it passed once the chain says AWAKE.
        const after = await readBack(wallet.client.rpc, owner, target.roundId, STATUS_AWAKE)
        if (after) {
          passedStaked(after, ringing, solveTime(after.alarmTs, proof))
          return
        }
        setUnsure(true)
        setSubmitError(UNSURE_MESSAGE)
        throw new Error(UNSURE_MESSAGE)
      } catch (error: unknown) {
        if (error instanceof Error && error.message === UNSURE_MESSAGE) throw error
        // The send can fail *after* the transaction landed (network drop,
        // wallet closed). Read the chain before saying anything.
        if (owner && target && sent) {
          const landed = await readBack(wallet.client.rpc, owner, target.roundId, STATUS_AWAKE)
          if (landed) {
            passedStaked(landed, ringing, solveTime(landed.alarmTs, proof))
            return
          }
          if (!isWalletCancel(error)) {
            // Failed or unknown: unsure, not passed and not failed, until a
            // fresh read says which.
            setUnsure(true)
            setSubmitError(UNSURE_MESSAGE)
            throw error
          }
        }
        setSubmitError(explainChainError(error))
        throw error
      } finally {
        setSubmitting(false)
      }
    },
    [wallet, tx],
  )

  if (!ready) return <OpeningRing />
  if (lone) return <ConfirmCheckIn position={lone} skew={skew} />
  if (leftover) return <EmptyRing message="This reminder has expired. See your result on the Challenge tab." />
  // A challenge alarm rang but the crank never booked it on Solana (round
  // already taken, no SKR, server down at booking time). Nothing is at stake,
  // but the phone is still ringing: never leave the user without a way to stop it.
  if (unbooked)
    return <UnbookedRing settled={unbooked === 'settled'} otherWallet={unbooked === 'other' ? ringOwner : null} />
  const ringTs = alarmTs ?? localStakedRing()
  if (ringTs == null) return <EmptyRing message="No SKR alarm is ringing." />
  // Wallet not connected yet, or the chain was unreachable: run the activity
  // anyway; onSolved connects the wallet and looks the position up again.
  return (
    <WakeChallenge
      alarmTs={ringTs}
      staked
      activity={activityForRing('staked', ringTs)}
      windowEndsAt={ringTs + WAKE_WINDOW_SECONDS + (alarmTs != null ? (skew ?? 0) : 0)}
      kicker="Wake up"
      solvedLabel={wallet.account ? 'Sign once to pass' : 'Connect and sign once'}
      submitting={submitting}
      submitError={submitError}
      retryLabel={unsure ? 'Check again' : 'Try again'}
      submittingLabel={txState.phase === 'idle' ? undefined : TX_COPY[txState.phase]}
      status={
        ringOwner && !wallet.account ? (
          <Text style={[type.caption, { color: colors.miss, textAlign: 'center' }]}>
            {`This alarm is for wallet ${shortenAddress(ringOwner)}. Connect that wallet to check in.`}
          </Text>
        ) : (
          <TxStatusLine state={txState} />
        )
      }
      onSolved={onSolved}
      onClosed={() => {
        // The window closed on the phone. The chain decides how it ended.
        completeWake(ringTs)
        router.replace('/pool')
      }}
    />
  )
}

/**
 * A check-in that landed without its confirm, from an older build. The
 * activity was already done then: one signature confirms it.
 */
function ConfirmCheckIn({ position, skew }: { position: OnChainPosition; skew: number | null }) {
  const wallet = useMobileWallet()
  const tx = useTx()
  const txState = useInlineTxStatus()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [unsure, setUnsure] = useState(false)

  useEffect(() => {
    // Nothing more to solve: stop the sound while they sign.
    setKeepAwake(false)
    endWake()
    cancelAllFollowUps()
  }, [])

  const confirm = async () => {
    setBusy(true)
    setError(null)
    let owner: Address | null = null
    try {
      const account = wallet.account ?? (await wallet.connect())
      owner = account.address
      const current = await fetchPosition(wallet.client.rpc, owner, position.roundId)
      if (current?.status === STATUS_AWAKE) return passedStaked(current, null)
      const at = chainTime(Math.floor(Date.now() / 1000), skew)
      if (!current || !isLiveCheckIn(current, at)) {
        router.replace('/pool')
        return
      }
      const digest = sha256(
        utf8(canonicalJson({ v: 3, stage: 'confirm', roundId: position.roundId, wallet: owner, nonce: randomNonce() })),
      )
      await tx.send('Confirm awake', [await confirmAwakeInstruction(owner, position.roundId, digest)])
      const after = await readBack(wallet.client.rpc, owner, position.roundId, STATUS_AWAKE)
      if (after) return passedStaked(after, null)
      setUnsure(true)
      setError(UNSURE_MESSAGE)
    } catch (caught: unknown) {
      const landed = owner ? await readBack(wallet.client.rpc, owner, position.roundId, STATUS_AWAKE) : null
      if (landed) return passedStaked(landed, null)
      setUnsure(!isWalletCancel(caught))
      setError(isWalletCancel(caught) ? explainChainError(caught) : UNSURE_MESSAGE)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Screen>
      <View style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 28, gap: 18 }}>
        <View style={{ alignItems: 'center' }}>
          <Dial size={200} progress={0.5} tone="set">
            <Text style={[type.headline, { marginTop: 4 }]}>Checked in ✓</Text>
          </Dial>
        </View>
        <Text style={[type.title, { textAlign: 'center' }]}>One signature left</Text>
        <Text style={[type.body, { textAlign: 'center' }]}>
          Your check-in is on Solana but not confirmed yet. Sign once within 10 minutes of checking in to keep your SKR.
        </Text>
        {error ? <Text style={[type.detail, { color: colors.miss, textAlign: 'center' }]}>{error}</Text> : null}
        <TxStatusLine state={txState} />
        <PrimaryButton
          label={busy ? 'Signing…' : unsure ? 'Check again' : 'Sign to confirm'}
          disabled={busy}
          onPress={() => void confirm()}
        />
      </View>
    </Screen>
  )
}

/** The challenge alarm ringing on the phone right now (seconds), known without the chain. */
function localStakedRing() {
  const at = nativeRingAt()
  return at > 0 && nativeRingPool() === 'staked' ? Math.floor(at / 1000) : null
}

/**
 * The challenge rang but no position exists on-chain. Run the same activity
 * as a free alarm so the ringing stops only when the user is up, and say
 * plainly that no SKR was at stake.
 */
function UnbookedRing({ settled, otherWallet }: { settled: boolean; otherWallet: string | null }) {
  const [ringTs] = useState(() => localStakedRing() ?? Math.floor(Date.now() / 1000))
  // A re-ring (app killed mid-ring, phone rebooted) can open long after the
  // first ring; with nothing at stake the activity gets a full window from now.
  const [windowEndsAt] = useState(() => Math.max(ringTs, Math.floor(Date.now() / 1000)) + WAKE_WINDOW_SECONDS)
  const finish = (ok: boolean) => {
    completeWake(ringTs)
    cancelAllFollowUps()
    recordWake({ pool: 'practice', stage: 'wake', ok, alarmTs: ringTs })
    router.replace('/pool')
  }
  return (
    <WakeChallenge
      alarmTs={ringTs}
      activity={activityForRing('staked', ringTs)}
      windowEndsAt={windowEndsAt}
      kicker="Wake up"
      solvedLabel="Stop alarm"
      status={
        <Text style={[type.caption, { color: colors.miss, textAlign: 'center' }]}>
          {otherWallet
            ? `This alarm is for wallet ${shortenAddress(otherWallet)}. Connect that wallet on the Challenge tab to check in. Finishing here only stops the sound.`
            : settled
              ? 'This challenge is already settled on Solana, so nothing here changes your stake. Finish the activity to stop the alarm.'
              : 'This challenge wasn’t booked on Solana, so no SKR is at stake. Finish the activity to stop the alarm.'}
        </Text>
      }
      onSolved={async () => finish(true)}
      onClosed={() => finish(false)}
    />
  )
}

/** Poll the position a few times; RPCs can lag the confirmation slightly. */
async function readBack(rpc: Parameters<typeof fetchPosition>[0], owner: Address, roundId: number, want: number) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const position = await fetchPosition(rpc, owner, roundId).catch(() => null)
    if (position?.status === want) return position
    if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 1200))
  }
  return null
}

/** Ring → solved, on the phone clock. Only meaningful when it rang on time. */
function solveTime(alarmTs: number, proof: WakeProof) {
  const ms = proof.solvedAtMs - alarmTs * 1000
  return ms > 0 && ms < 2 * 60 * 60 * 1000 ? ms : undefined
}

/** The wallet sheet was closed or the user said no: nothing was signed or sent. */
function isWalletCancel(error: unknown) {
  return explainChainError(error).startsWith('The wallet request was cancelled')
}

export default function Ring() {
  const { pool: lastTab } = usePool()
  const params = useLocalSearchParams<{ stage?: string; pool?: string }>()
  // A "still awake?" ring armed by an older build. There is no second check
  // any more: stop it, and for a challenge look for a check-in to confirm.
  const leftover = params.stage === 'followup'
  // The native alarm says which set rang; the last-used tab is only a fallback.
  const pool = params.pool === 'real' || params.pool === 'mock' ? params.pool : lastTab
  useEffect(() => {
    if (!leftover) return
    stopLeftoverRing()
    if (pool !== 'real') router.replace('/')
  }, [leftover, pool])
  if (pool === 'real') return <RealRing leftover={leftover} />
  if (leftover) return <OpeningRing />
  if (!convexConfigured) return <EmptyRing message="Alarms need Convex." />
  return <MockRing />
}
