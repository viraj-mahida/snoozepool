import '../global.css'

import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { ConvexProvider, ConvexReactClient } from 'convex/react'
import {
  AppIdentity,
  createSolanaDevnet,
  createSolanaLocalnet,
  MobileWalletProvider,
} from '@wallet-ui/react-native-kit'
import { ClockFormatProvider } from '../state/clock'
import { HistoryProvider } from '../state/history'
import { PoolProvider } from '../state/pool'
import { PushHost } from '../state/push'
import { SessionProvider } from '../state/session'
import { TxProvider } from '../state/tx'
import { colors } from '../theme'
import { useClearFollowUps } from '../wake/noFollowUps'

const sentryDsn = process.env.EXPO_PUBLIC_SENTRY_DSN
if (sentryDsn) {
  void import('@sentry/react-native')
    .then((Sentry) => {
      Sentry.init({ dsn: sentryDsn, enabled: !__DEV__ })
    })
    .catch(() => undefined)
}

// Devnet by default. EXPO_PUBLIC_SOLANA_RPC_URL swaps in a private devnet RPC
// (the public one rate-limits). EXPO_PUBLIC_SOLANA_CLUSTER=localnet targets a
// solana-test-validator through `adb reverse tcp:8899 tcp:8899` for end-to-end QA.
const rpcUrl = process.env.EXPO_PUBLIC_SOLANA_RPC_URL?.trim() || undefined
const cluster =
  process.env.EXPO_PUBLIC_SOLANA_CLUSTER === 'localnet'
    ? createSolanaLocalnet(rpcUrl ?? 'http://localhost:8899')
    : createSolanaDevnet(rpcUrl ?? 'https://api.devnet.solana.com')
const identity: AppIdentity = { name: 'SnoozePool', uri: 'https://wakepool.app' }
const convexUrl = process.env.EXPO_PUBLIC_CONVEX_URL
const convex = convexUrl ? new ConvexReactClient(convexUrl) : null

function Screens() {
  useClearFollowUps()
  return (
    <ClockFormatProvider>
      <HistoryProvider>
        <PoolProvider>
          <SessionProvider>
            {convex ? <PushHost /> : null}
            <MobileWalletProvider cluster={cluster} identity={identity}>
              <TxProvider>
                <StatusBar style="dark" />
                <Stack
                  screenOptions={{
                    headerShown: false,
                    contentStyle: { backgroundColor: colors.ink },
                    animation: 'fade',
                  }}
                >
                  <Stack.Screen name="(tabs)" />
                  <Stack.Screen name="welcome" options={{ gestureEnabled: false }} />
                  <Stack.Screen name="edit" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
                  <Stack.Screen name="sound" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
                  <Stack.Screen name="setup" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
                  <Stack.Screen name="code" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
                  <Stack.Screen name="photo" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
                  <Stack.Screen name="buddies" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
                  <Stack.Screen name="ring" />
                  <Stack.Screen name="result" />
                </Stack>
              </TxProvider>
            </MobileWalletProvider>
          </SessionProvider>
        </PoolProvider>
      </HistoryProvider>
    </ClockFormatProvider>
  )
}

export default function Layout() {
  if (!convex) return <Screens />
  return (
    <ConvexProvider client={convex}>
      <Screens />
    </ConvexProvider>
  )
}

export const convexConfigured = convex !== null
