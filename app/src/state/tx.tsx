/**
 * One place that sends SnoozePool transactions and tracks their status
 * (see solana/tx.ts for the steps). Screens call `useTx().send(title, ixs)`
 * instead of `wallet.sendTransactions`; a small banner shows the step and an
 * explorer link. The ring screen hides the banner and shows the step inline.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { ActivityIndicator, Linking, Pressable, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import type { Signature } from '@solana/kit'
import { explainChainError } from '../solana/errors'
import {
  describeTxError,
  explorerAddressUrl,
  explorerTxUrl,
  IDLE_TX,
  shortSignature,
  TX_COPY,
  txReducer,
  readRpc,
  waitForSignature,
  type Cluster,
  type SignatureStatus,
  type TxState,
} from '../solana/tx'
import { colors, shadow, type } from '../theme'

export const CLUSTER: Cluster = process.env.EXPO_PUBLIC_SOLANA_CLUSTER === 'localnet' ? 'localnet' : 'devnet'
const LOCAL_RPC = process.env.EXPO_PUBLIC_SOLANA_RPC_URL ?? 'http://localhost:8899'

type Instructions = Parameters<ReturnType<typeof useMobileWallet>['sendTransactions']>[0]

type TxContextValue = {
  state: TxState
  /** Resolves with the signature once confirmed (or still pending after the timeout); rejects on failure. */
  send: (title: string, instructions: Instructions) => Promise<string>
  dismiss: () => void
  /** Hide the floating banner while a screen shows the status itself. */
  hideBanner: (hidden: boolean) => void
}

const TxContext = createContext<TxContextValue | null>(null)

export function txExplorerUrl(signature: string) {
  return explorerTxUrl(signature, CLUSTER, LOCAL_RPC)
}

export function addressExplorerUrl(address: string) {
  return explorerAddressUrl(address, CLUSTER, LOCAL_RPC)
}

export function TxProvider({ children }: { children: ReactNode }) {
  const wallet = useMobileWallet()
  const [state, dispatch] = useReducer(txReducer, IDLE_TX)
  const [hidden, setHidden] = useState(0)
  const rpcRef = useRef(wallet.client.rpc)
  rpcRef.current = wallet.client.rpc
  const sendRef = useRef(wallet.sendTransactions)
  sendRef.current = wallet.sendTransactions

  const getStatus = useCallback(async (signature: string): Promise<SignatureStatus> => {
    const reply = await readRpc(rpcRef.current.getSignatureStatuses([signature as Signature]))
    return (reply.value[0] ?? null) as SignatureStatus
  }, [])

  const send = useCallback(
    async (title: string, instructions: Instructions) => {
      dispatch({ type: 'start', title, at: Date.now() })
      let signature: string
      try {
        signature = await sendRef.current(instructions)
      } catch (error: unknown) {
        dispatch({ type: 'failed', error: explainChainError(error) })
        throw error
      }
      dispatch({ type: 'signed', signature, at: Date.now() })
      const outcome = await waitForSignature(getStatus, signature, { timeoutMs: 45_000 })
      if (outcome.result === 'confirmed') {
        dispatch({ type: 'confirmed', at: Date.now() })
        return signature
      }
      if (outcome.result === 'failed') {
        const error = new Error(describeTxError(outcome.err))
        dispatch({ type: 'failed', error: explainChainError(error) })
        throw error
      }
      // No answer yet: keep watching in the background, and let the caller
      // read the chain (every caller re-reads its account anyway).
      dispatch({ type: 'timeout' })
      void waitForSignature(getStatus, signature, { timeoutMs: 120_000, intervalMs: 3_000 }).then((late) => {
        if (late.result === 'confirmed') dispatch({ type: 'confirmed', at: Date.now(), signature })
        else if (late.result === 'failed')
          dispatch({ type: 'failed', error: explainChainError(new Error(describeTxError(late.err))), signature })
      })
      return signature
    },
    [getStatus],
  )

  const dismiss = useCallback(() => dispatch({ type: 'dismiss' }), [])
  const hideBanner = useCallback((value: boolean) => setHidden((count) => Math.max(0, count + (value ? 1 : -1))), [])

  // A confirmed banner clears itself.
  useEffect(() => {
    if (state.phase !== 'confirmed') return
    const id = setTimeout(() => dispatch({ type: 'dismiss' }), 6_000)
    return () => clearTimeout(id)
  }, [state.phase, state.signature])

  const value = useMemo(() => ({ state, send, dismiss, hideBanner }), [state, send, dismiss, hideBanner])
  return (
    <TxContext.Provider value={value}>
      {children}
      {hidden === 0 ? <TxBanner state={state} onDismiss={dismiss} /> : null}
    </TxContext.Provider>
  )
}

export function useTx() {
  const value = useContext(TxContext)
  if (!value) throw new Error('useTx needs TxProvider')
  return value
}

/** For a screen that shows the status inline (the ring). */
export function useInlineTxStatus() {
  const { state, hideBanner } = useTx()
  useEffect(() => {
    hideBanner(true)
    return () => hideBanner(false)
  }, [hideBanner])
  return state
}

export function TxStatusLine({ state }: { state: TxState }) {
  if (state.phase === 'idle') return null
  return (
    <View style={{ alignItems: 'center', gap: 4 }}>
      <Text style={[type.caption, { textAlign: 'center' }]}>
        {state.title}: {TX_COPY[state.phase]}
        {state.phase === 'confirmed' && state.confirmMs != null ? ` in ${(state.confirmMs / 1000).toFixed(1)} s` : ''}
      </Text>
      {state.signature ? (
        <Text
          accessibilityRole="link"
          onPress={() => void Linking.openURL(txExplorerUrl(state.signature!))}
          style={[type.caption, { color: colors.dawn, textDecorationLine: 'underline' }]}
        >
          {shortSignature(state.signature)} on Explorer
        </Text>
      ) : null}
    </View>
  )
}

function TxBanner({ state, onDismiss }: { state: TxState; onDismiss: () => void }) {
  const insets = useSafeAreaInsets()
  if (state.phase === 'idle') return null
  const pending = state.phase === 'approve' || state.phase === 'confirming'
  const tone = state.phase === 'confirmed' ? colors.success : state.phase === 'failed' ? colors.miss : colors.paper
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', left: 12, right: 12, top: insets.top + 8 }}>
      <View
        accessibilityLiveRegion="polite"
        style={[
          {
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            paddingHorizontal: 16,
            paddingVertical: 12,
            borderRadius: 18,
            backgroundColor: colors.card,
            borderWidth: 1,
            borderColor: colors.border,
            elevation: 6,
          },
          shadow,
        ]}
      >
        {pending ? (
          <ActivityIndicator color={colors.dawn} />
        ) : (
          <Text style={{ fontSize: 18, color: tone }}>{state.phase === 'confirmed' ? '✓' : '!'}</Text>
        )}
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 15, fontWeight: '600', color: colors.paper }} numberOfLines={1}>
            {state.title}
          </Text>
          <Text style={[type.caption, { color: tone }]} numberOfLines={2}>
            {state.phase === 'failed' && state.error ? state.error : TX_COPY[state.phase]}
          </Text>
        </View>
        {state.signature ? (
          <Pressable
            accessibilityRole="link"
            accessibilityLabel="View on Solana Explorer"
            onPress={() => void Linking.openURL(txExplorerUrl(state.signature!))}
            hitSlop={8}
          >
            <Text style={{ fontSize: 14, fontWeight: '600', color: colors.dawn }}>View</Text>
          </Pressable>
        ) : null}
        {!pending ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Dismiss" onPress={onDismiss} hitSlop={10}>
            <Text style={{ fontSize: 18, color: colors.muted }}>×</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  )
}
