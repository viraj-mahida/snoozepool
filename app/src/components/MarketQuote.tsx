import { Component, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Linking, Pressable, Text, View } from 'react-native'
import { useAction, useQuery } from 'convex/react'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { api } from '../convex-api'
import { convexConfigured } from '../app/_layout'
import { useNow } from '../state/now'
import { localCurrency } from '../state/localCurrency'
import type { LocalCurrency } from '../../../convex/currencies'
import { STAKE } from '../../../convex/rules'
import {
  awakeBrief,
  COINGECKO_ATTRIBUTION,
  COINGECKO_URL,
  COIN_IDS,
  COIN_LABEL,
  formatChange,
  estimatedShare,
  formatFiat,
  formatLocal,
  isFresh,
  isUsable,
  missBrief,
  PRICE_TTL_MS,
  roundPoolSkr,
  vaultLines,
  type CoinQuote,
  type MarketSnapshot,
} from '../../../convex/marketBrief'
import { fetchRound, type OnChainRound } from '../solana/program'
import { colors, type } from '../theme'
import { Card } from './ui'

type RoundCounts = { lockedCount: number; awakeCount: number; missedCount: number }

type Props = {
  kind: 'awake' | 'miss' | 'vault' | 'booking'
  resultRoundId?: number
  vaultSkr?: number | null
  lockedSkr?: number | null
  round?: RoundCounts | null
}

/** Keep price failures separate from the alarm and its outcome. */
class QuietBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    if (this.state.failed) return <PriceStatus />
    return this.props.children
  }
}

function useMarketSnapshot(currency: LocalCurrency | null) {
  // Recheck expiry each second. A new quote can be newer than the rounded
  // tick, so compare its millisecond timestamp with the current time below.
  useNow()
  const [attempted, setAttempted] = useState(false)
  // The server sends USD plus this one currency. `usd` means USD only.
  const latest = useQuery(api.prices.latest, { currency: currency ?? 'usd' }) as MarketSnapshot | null | undefined
  const refresh = useAction(api.prices.refresh)
  useEffect(() => {
    if (latest === undefined) return
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const schedule = (delay: number) => {
      timer = setTimeout(() => {
        void run()
      }, delay)
    }
    const run = async () => {
      if (!alive) return
      if (latest && isFresh(latest.fetchedAt, Date.now())) {
        schedule(Math.max(1_000, PRICE_TTL_MS - (Date.now() - latest.fetchedAt)))
        return
      }
      try {
        await refresh()
      } catch {
        // Quotes are optional. The alarm, check-in, and result still stand.
      }
      if (alive) {
        setAttempted(true)
        schedule(PRICE_TTL_MS)
      }
    }
    void run()
    return () => {
      alive = false
      if (timer) clearTimeout(timer)
    }
  }, [latest, refresh])
  return {
    snapshot: latest && isUsable(latest.fetchedAt, Date.now()) ? latest : null,
    loading: latest === undefined || (!attempted && latest === null),
  }
}

function useResultRound(id?: number): OnChainRound | null {
  const rpc = useMobileWallet().client.rpc
  const [round, setRound] = useState<OnChainRound | null>(null)
  useEffect(() => {
    if (id == null) return
    let alive = true
    fetchRound(rpc, id)
      .then((found) => {
        if (alive) setRound(found)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [id, rpc])
  return round?.roundId === id ? round : null
}

function PriceStatus({ loading = false }: { loading?: boolean }) {
  return (
    <View style={{ paddingHorizontal: 4, paddingVertical: 10 }}>
      <Text accessibilityLiveRegion="polite" style={type.label}>
        {loading ? 'Checking CoinGecko prices…' : 'CoinGecko prices are unavailable right now.'}
      </Text>
      {!loading ? <Text style={type.caption}>Prices don’t affect the {STAKE} test SKR stake.</Text> : null}
    </View>
  )
}

function Change({ pct, period }: { pct: number | null; period?: string }) {
  const value = formatChange(pct)
  const neutral = !value || value === '0.0%'
  const up = pct != null && pct > 0
  return (
    <View
      style={{
        backgroundColor: neutral ? colors.surfaceLift : up ? colors.successSoft : colors.missSoft,
        paddingVertical: 4,
        paddingHorizontal: 8,
        borderRadius: 8,
      }}
    >
      <Text
        accessibilityLabel={`${period ?? '24h'} change, ${value ?? 'unavailable'}`}
        style={{
          fontSize: 13,
          fontWeight: '700',
          fontVariant: ['tabular-nums'],
          color: neutral ? colors.paperDim : up ? colors.success : colors.miss,
        }}
      >
        {period ? `${period}  ` : ''}
        {value ?? '—'}
      </Text>
    </View>
  )
}

function PriceCard({ fetchedAt, children }: { fetchedAt: number; children: ReactNode }) {
  const time = new Date(fetchedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  return (
    <Card style={{ paddingTop: 0, paddingBottom: 12 }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          columnGap: 8,
        }}
      >
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={COINGECKO_ATTRIBUTION}
          onPress={() => {
            Linking.openURL(COINGECKO_URL).catch(() => undefined)
          }}
          style={{ minHeight: 48, justifyContent: 'center' }}
        >
          <Text style={[type.caption, { fontWeight: '600', color: colors.dawnDeep, textDecorationLine: 'underline' }]}>
            {COINGECKO_ATTRIBUTION} ↗
          </Text>
        </Pressable>
        <Text style={type.caption}>As of {time}</Text>
      </View>
      <View style={{ paddingTop: 10, borderTopWidth: 1, borderColor: colors.line }}>{children}</View>
      <Text style={[type.caption, { marginTop: 8 }]}>Test SKR has no cash value.</Text>
    </Card>
  )
}

function MarketQuoteLive({ kind, vaultSkr, lockedSkr, round, resultRoundId }: Props) {
  const currency = useMemo(localCurrency, [])
  const { snapshot, loading } = useMarketSnapshot(currency)
  const fetchedRound = useResultRound(kind === 'awake' ? resultRoundId : undefined)
  if (!snapshot) return <PriceStatus loading={loading} />
  const skr = snapshot.seeker

  if (kind === 'booking') {
    return (
      <PriceCard fetchedAt={snapshot.fetchedAt}>
        <Text style={type.label}>Market value of {STAKE} SKR</Text>
        <Text style={[type.title, { marginTop: 4 }]}>
          {[formatFiat(skr.usd * STAKE, 'USD'), formatLocal(skr, STAKE, currency)].filter(Boolean).join(' · ')}
        </Text>
      </PriceCard>
    )
  }

  if (kind === 'vault') {
    const lines = vaultLines(
      snapshot,
      {
        vaultSkr: vaultSkr ?? null,
        lockedSkr: lockedSkr ?? null,
        poolSkr: roundPoolSkr(round ?? null),
      },
      currency,
    )
    const localPerSkr = formatLocal(skr, 1, currency)
    return (
      <PriceCard fetchedAt={snapshot.fetchedAt}>
        <Text accessibilityRole="header" style={type.section}>
          SKR market price
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 10, marginTop: 4 }}>
          <Text style={[type.title, { fontSize: 28, fontWeight: '700' }]}>{formatFiat(skr.usd, 'USD')}</Text>
          <Text style={type.body}>{localPerSkr ? `${localPerSkr} per SKR` : 'per SKR'}</Text>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
          <Change period="24h" pct={skr.change24h} />
          {skr.change7d != null ? <Change period="7d" pct={skr.change7d} /> : null}
        </View>
        {lines.map((line) => (
          <View key={line.label} accessible style={{ marginTop: 12 }}>
            <Text style={type.caption}>{line.label}</Text>
            <Text style={[type.headline, { marginTop: 2, fontVariant: ['tabular-nums'] }]}>{line.value}</Text>
          </View>
        ))}
      </PriceCard>
    )
  }

  const brief =
    kind === 'awake' ? awakeBrief(snapshot, estimatedShare(fetchedRound), currency) : missBrief(snapshot, currency)
  return (
    <PriceCard fetchedAt={snapshot.fetchedAt}>
      <Text accessibilityRole="header" style={type.section}>
        Morning brief
      </Text>
      <Text style={[type.headline, { marginTop: 8 }]}>{brief.title}</Text>
      <Text style={[type.body, { fontSize: 14, lineHeight: 20, marginTop: 4 }]}>{brief.detail}</Text>
      <View
        style={{
          flexDirection: 'row',
          justifyContent: 'space-between',
          marginTop: 12,
          marginBottom: 4,
          flexWrap: 'wrap',
        }}
      >
        <Text style={type.caption}>Market price</Text>
        <Text style={type.caption}>24h change</Text>
      </View>
      {COIN_IDS.map((id) => (
        <CoinRow key={id} id={id} coin={snapshot[id]} currency={currency} />
      ))}
    </PriceCard>
  )
}

function CoinRow({
  id,
  coin,
  currency,
}: {
  id: (typeof COIN_IDS)[number]
  coin: CoinQuote
  currency: LocalCurrency | null
}) {
  const price = formatFiat(coin.usd, 'USD')
  const local = formatLocal(coin, 1, currency)
  return (
    <View
      accessible
      accessibilityLabel={`${COIN_LABEL[id]}, ${[price, local].filter(Boolean).join(', ')}. 24 hour change, ${formatChange(coin.change24h) ?? 'unavailable'}`}
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 6,
        paddingVertical: 6,
        borderTopWidth: 1,
        borderColor: colors.line,
      }}
    >
      <Text style={[type.headline, { minWidth: 44 }]}>{COIN_LABEL[id]}</Text>
      <View style={{ flexGrow: 1 }}>
        <Text style={[type.label, { color: colors.paper, fontVariant: ['tabular-nums'] }]}>{price}</Text>
        {local ? <Text style={type.caption}>{local}</Text> : null}
      </View>
      <Change pct={coin.change24h} />
    </View>
  )
}

export function MarketQuote(props: Props) {
  if (!convexConfigured) return null
  return (
    <QuietBoundary>
      <MarketQuoteLive {...props} />
    </QuietBoundary>
  )
}
