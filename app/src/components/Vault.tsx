import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, Text, View } from 'react-native'
import { useAction, useConvex, useMutation, useQuery } from 'convex/react'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { api } from '../convex-api'
import { waitForServer, OFFLINE_MESSAGE } from '../state/online'
import { loginMessage, useSession } from '../state/session'
import { shortenAddress } from '../format'
import { useTx } from '../state/tx'
import { explainChainError } from '../solana/errors'
import {
  depositInstruction,
  ensureWalletTokenInstruction,
  fetchDelegateEnabled,
  fetchTokenAmount,
  fetchVault,
  fetchWakeRecord,
  openVaultInstruction,
  setDelegateInstruction,
  tokenUnits,
  withdrawInstruction,
  type OnChainVault,
} from '../solana/program'
import type { WakeRecord } from '../solana/record'
import { colors, type } from '../theme'
import { Card, GhostButton, PrimaryButton, SecondaryButton, Sheet } from './ui'

function bytesToBase64(bytes: Uint8Array) {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return globalThis.btoa(binary)
}

export function useVault() {
  const wallet = useMobileWallet()
  const tx = useTx()
  const convex = useConvex()
  const { session, setSession } = useSession()
  const me = useQuery(api.session.me, session ? { session } : 'skip') as { owner: string } | null | undefined
  const challenge = useMutation(api.session.challenge)
  const login = useAction(api.siws.login)
  const logout = useAction(api.live.logout)
  const drip = useAction(api.chain.drip)
  const [busy, setBusy] = useState<string | null>(null)
  const [vault, setVault] = useState<OnChainVault | null>(null)
  const [walletSkr, setWalletSkr] = useState(0n)
  const [delegated, setDelegated] = useState(false)
  const [record, setRecord] = useState<WakeRecord | null>(null)
  // Address whose chain state is in `vault`/`delegated`. Until the first read
  // for the connected wallet lands, the setup card would wrongly show "Open
  // vault" for a user who already has one, so callers show a loading state.
  const [loadedFor, setLoadedFor] = useState<string | null>(null)

  const request = useRef(0)
  const [readError, setReadError] = useState(false)
  const refresh = useCallback(async () => {
    const id = ++request.current
    const account = wallet.account
    if (!account) {
      setLoadedFor(null)
      setReadError(false)
      setVault(null)
      setWalletSkr(0n)
      setDelegated(false)
      setRecord(null)
      return
    }
    const [nextVault, nextWallet, nextDelegated, nextRecord] = await Promise.all([
      fetchVault(wallet.client.rpc, account.address),
      fetchTokenAmount(wallet.client.rpc, account.address),
      fetchDelegateEnabled(wallet.client.rpc, account.address),
      fetchWakeRecord(wallet.client.rpc, account.address).catch(() => null),
    ]).catch(() => {
      if (request.current === id) setReadError(true)
      return [null, null, null, null] as const
    })
    if (request.current !== id || nextWallet === null) return
    setReadError(false)
    setVault(nextVault)
    setWalletSkr(nextWallet)
    setDelegated(nextDelegated)
    setRecord(nextRecord)
    setLoadedFor(account.address)
  }, [wallet.account, wallet.client.rpc])

  useEffect(() => {
    void refresh()
    return () => {
      request.current += 1
    }
  }, [refresh])

  const signedIn = Boolean(session && me?.owner && wallet.account && me.owner === wallet.account.address)
  // Step 2 covers both opening the vault and the owner-signed consent that
  // lets the scheduler lock stake for repeating challenges.
  const step = !wallet.account ? 0 : !signedIn ? 1 : vault == null ? 2 : 3
  const loading = Boolean(
    wallet.account && ((session != null && me === undefined) || loadedFor !== wallet.account.address),
  )

  /** Resolves true only when the work succeeded; failures are shown here. */
  function run(title: string, work: () => Promise<void>): Promise<boolean> {
    if (busy) return Promise.resolve(false)
    setBusy(title)
    return (async () => {
      if (['Sign in', 'Test SKR', 'Disconnect'].includes(title) && !(await waitForServer(convex))) {
        throw new Error(OFFLINE_MESSAGE)
      }
      await work()
    })()
      .then(() => true)
      .catch((error: unknown) => {
        Alert.alert(title, explainChainError(error))
        return false
      })
      .finally(() => setBusy(null))
  }

  const actions = {
    connect: () =>
      run('Connect wallet', async () => {
        await wallet.connect()
      }),
    signIn: () =>
      run('Sign in', async () => {
        const account = wallet.account ?? (await wallet.connect())
        const { nonce } = (await challenge()) as { nonce: string }
        const message = new TextEncoder().encode(loginMessage(account.address, nonce))
        const signed = await wallet.signMessages(message)
        await setSession((await login({ owner: account.address, nonce, signature: bytesToBase64(signed) })).session)
      }),
    openVault: () =>
      run('Open vault', async () => {
        const account = wallet.account ?? (await wallet.connect())
        const instructions = []
        if (vault == null) instructions.push(await openVaultInstruction(account.address))
        if (!delegated) instructions.push(await setDelegateInstruction(account.address, true))
        if (instructions.length) await tx.send(vault == null ? 'Open vault' : 'Allow scheduled locks', instructions)
        await refresh()
      }),
    pauseScheduling: () =>
      run('Pause challenges', async () => {
        const account = wallet.account ?? (await wallet.connect())
        await tx.send('Pause challenges', [await setDelegateInstruction(account.address, false)])
        await refresh()
      }),
    deposit: () =>
      run('Deposit', async () => {
        const account = wallet.account ?? (await wallet.connect())
        await tx.send('Deposit SKR', [await depositInstruction(account.address, walletSkr)])
        await refresh()
      }),
    withdraw: () =>
      run('Withdraw', async () => {
        if (!vault) return
        const account = wallet.account ?? (await wallet.connect())
        await tx.send('Withdraw SKR', [
          await ensureWalletTokenInstruction(account.address),
          await withdrawInstruction(account.address, vault.free),
        ])
        await refresh()
      }),
    drip: () =>
      run('Test SKR', async () => {
        if (!session) throw new Error('Sign in first')
        await drip({ session })
        await refresh()
      }),
    disconnect: () =>
      run('Disconnect', async () => {
        if (session) await logout({ session })
        await setSession(null)
        await wallet.disconnect()
      }),
  }

  return { wallet, vault, walletSkr, delegated, record, signedIn, step, loading, readError, busy, refresh, actions }
}

export type VaultState = ReturnType<typeof useVault>

const STEPS = [
  {
    title: 'Connect wallet',
    detail: 'Use a Solana mobile wallet with devnet SOL for fees. You’ll sign in, then open a vault for your test SKR.',
  },
  {
    title: 'Sign in',
    detail: 'Sign a message to show this wallet is yours. Signing in is free and moves no tokens.',
  },
  {
    title: 'Open vault',
    detail:
      'This transaction uses devnet SOL to open your vault. It also lets SnoozePool lock 10 test SKR per round and cancel bookings for you. You can stop automatic locks at any time.',
  },
]

export function VaultSetup({ state }: { state: VaultState }) {
  const { step, busy, actions, wallet } = state
  const run = [actions.connect, actions.signIn, actions.openVault][step]
  const current = STEPS[step]
  return (
    <Card style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 4 }}>
        <Text accessibilityRole="header" style={type.section}>
          {current ? `Setup · ${step + 1} of ${STEPS.length}` : 'Challenge setup'}
        </Text>
        {wallet.account ? <Text style={type.label}>{shortenAddress(wallet.account.address)}</Text> : null}
      </View>
      <View style={{ flexDirection: 'row', gap: 6 }}>
        {STEPS.map((item, index) => (
          <View
            key={item.title}
            style={{
              flex: 1,
              height: 4,
              borderRadius: 2,
              backgroundColor: index <= step ? colors.dawn : colors.surfaceLift,
            }}
          />
        ))}
      </View>
      <Text accessibilityLiveRegion="polite" style={type.body}>
        {current?.detail ?? 'Check that you’re signed in with the wallet you used to open your vault.'}
      </Text>
      {run ? (
        <PrimaryButton
          label={busy ? 'Waiting for wallet…' : step === 2 && state.vault ? 'Allow challenges' : STEPS[step].title}
          disabled={Boolean(busy)}
          onPress={() => {
            void run()
          }}
        />
      ) : null}
    </Card>
  )
}

export function VaultActions({ state }: { state: VaultState }) {
  const { vault, walletSkr, busy, actions, delegated } = state
  const [sheet, setSheet] = useState<'deposit' | 'withdraw' | null>(null)
  if (!vault) return null
  const free = tokenUnits(vault.free)

  return (
    <>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <SecondaryButton label="Deposit" onPress={() => setSheet('deposit')} />
        <SecondaryButton label="Withdraw" onPress={() => setSheet('withdraw')} />
        {state.signedIn ? (
          <SecondaryButton
            label={busy === 'Test SKR' ? 'Sending…' : 'Test SKR'}
            disabled={Boolean(busy)}
            onPress={() => {
              void actions.drip().then((ok) => ok && Alert.alert('Test SKR', '100 test SKR is in your vault.'))
            }}
          />
        ) : null}
      </View>

      <Sheet visible={sheet === 'deposit'} title="Deposit SKR" onClose={() => setSheet(null)}>
        <Text style={[type.body, { marginBottom: 18 }]}>
          {walletSkr > 0n
            ? `Move all ${tokenUnits(walletSkr)} SKR from your wallet into your vault. Each challenge uses 10.`
            : 'Your wallet has no test SKR. Tap Test SKR on the Challenge tab to add some directly to your vault.'}
        </Text>
        <PrimaryButton
          label={busy === 'Deposit' ? 'Depositing…' : `Deposit ${tokenUnits(walletSkr)} SKR`}
          disabled={walletSkr <= 0n || Boolean(busy)}
          onPress={() => {
            void actions.deposit().then((ok) => ok && setSheet(null))
          }}
        />
        <GhostButton label="Cancel" onPress={() => setSheet(null)} />
      </Sheet>

      <Sheet visible={sheet === 'withdraw'} title="Withdraw SKR" onClose={() => setSheet(null)}>
        <Text style={[type.body, { marginBottom: 18 }]}>
          {free > 0
            ? `Send ${free} SKR back to your wallet. Locked SKR stays in the challenge. Your first withdrawal may need SOL for a token account.`
            : 'There’s no free SKR in your vault to withdraw.'}
        </Text>
        <PrimaryButton
          label={busy === 'Withdraw' ? 'Withdrawing…' : `Withdraw ${free} SKR`}
          disabled={free <= 0 || Boolean(busy)}
          onPress={() => {
            void actions.withdraw().then((ok) => ok && setSheet(null))
          }}
        />
        <GhostButton label="Cancel" onPress={() => setSheet(null)} />
      </Sheet>
      {delegated ? (
        <GhostButton
          label={busy === 'Pause challenges' ? 'Waiting for wallet…' : 'Stop automatic SKR locks'}
          onPress={() =>
            Alert.alert(
              'Stop automatic locks?',
              'SnoozePool will no longer be able to set SKR aside for your challenges. Existing stakes stay active. You’ll need to allow locks again for the scheduler to cancel them.',
              [
                { text: 'Keep', style: 'cancel' },
                { text: 'Stop', style: 'destructive', onPress: () => void actions.pauseScheduling() },
              ],
            )
          }
        />
      ) : (
        <PrimaryButton
          label="Allow scheduled locks"
          disabled={Boolean(busy)}
          onPress={() => void actions.openVault()}
        />
      )}
    </>
  )
}
