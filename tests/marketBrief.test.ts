import assert from 'node:assert/strict'
import test from 'node:test'
import { coinGeckoEndpoint, coinGeckoTier } from '../convex/coingecko.ts'
import { STAKE } from '../convex/rules.ts'
import {
  COINGECKO_ATTRIBUTION,
  STAKE_SKR,
  applyMarkets,
  awakeBrief,
  estimatedShare,
  formatChange,
  forCurrency,
  formatFiat,
  formatLocal,
  isFresh,
  isUsable,
  missBrief,
  missedPushBody,
  morningPushBody,
  parseSimplePrice,
  roundPoolSkr,
  skrNotional,
  vaultLines,
  PRICE_TTL_MS,
  PRICE_MAX_AGE_MS,
  VS_CURRENCIES,
} from '../convex/marketBrief.ts'
import { LOCAL_CURRENCIES } from '../convex/currencies.ts'

const simple = {
  seeker: { usd: 0.0412, inr: 3.45, eur: 0.038, jpy: 6.2, usd_24h_change: -1.24, inr_24h_change: -1.1 },
  solana: { usd: 142.5, inr: 11900, usd_24h_change: 2.26 },
  bitcoin: { usd: 90123, inr: 7520000, usd_24h_change: 0.04 },
}

test('stake constant matches the on-chain challenge size', () => {
  assert.equal(STAKE_SKR, STAKE)
})

test('demo and pro endpoints keep the key out of the URL', () => {
  const demo = coinGeckoEndpoint('demo', 'simple/price', {
    ids: 'seeker,solana,bitcoin',
    vs_currencies: 'usd,inr',
    include_24hr_change: 'true',
  })
  assert.equal(demo.header, 'x-cg-demo-api-key')
  assert.equal(demo.url.startsWith('https://api.coingecko.com/api/v3/simple/price?'), true)
  assert.equal(new URL(demo.url).searchParams.get('ids'), 'seeker,solana,bitcoin')
  assert.equal(demo.url.includes('api-key'), false)

  const pro = coinGeckoEndpoint('pro', 'coins/markets', {
    vs_currency: 'usd',
    ids: 'seeker,solana,bitcoin',
    price_change_percentage: '7d',
  })
  assert.equal(pro.header, 'x-cg-pro-api-key')
  assert.equal(pro.url.startsWith('https://pro-api.coingecko.com/api/v3/coins/markets?'), true)
  assert.equal(coinGeckoTier('analyst'), 'pro')
  assert.equal(coinGeckoTier('PRO'), 'pro')
  assert.equal(coinGeckoTier(undefined), 'demo')
  assert.equal(coinGeckoTier('basic'), 'demo')
})

test('simple price requires SKR, SOL, and BTC in USD and INR', () => {
  const snapshot = parseSimplePrice(simple, 1_000)
  assert.equal(snapshot.seeker.usd, 0.0412)
  assert.equal(snapshot.seeker.inr, 3.45)
  assert.equal(snapshot.seeker.change24h, -1.24)
  assert.equal(snapshot.bitcoin.change7d, null)
  assert.throws(() => parseSimplePrice({ solana: simple.solana, bitcoin: simple.bitcoin }, 1))
  assert.throws(() => parseSimplePrice({ ...simple, seeker: { usd: -1, inr: 1 } }, 1))
})

test('simple price keeps allowlisted local currencies only', () => {
  const snapshot = parseSimplePrice(
    { ...simple, seeker: { ...simple.seeker, xau: 0.00001, btc: 1e-7, gbp: 'bad', chf: -1 } },
    1_000,
  )
  assert.deepEqual(snapshot.seeker.prices, { eur: 0.038, inr: 3.45, jpy: 6.2 })
  assert.deepEqual(snapshot.solana.prices, { inr: 11900 })
  const asked = VS_CURRENCIES.split(',')
  assert.equal(asked[0], 'usd')
  assert.deepEqual(asked.slice(1), [...LOCAL_CURRENCIES])
  assert.equal(asked.includes('inr') && asked.includes('eur') && asked.includes('jpy'), true)
})

test('a client snapshot carries USD plus at most one local currency', () => {
  const snapshot = parseSimplePrice(simple, 1_000)
  const eur = forCurrency(snapshot, 'eur')
  assert.deepEqual(eur.seeker.prices, { eur: 0.038 })
  assert.equal(eur.seeker.usd, 0.0412)
  assert.deepEqual(eur.solana.prices, {})
  assert.deepEqual(forCurrency(snapshot, 'xau').seeker.prices, {})
  assert.deepEqual(forCurrency(snapshot, '').seeker.prices, {})
  const legacy = forCurrency(snapshot, null)
  assert.equal('prices' in legacy.seeker, false)
  assert.equal(legacy.seeker.inr, 3.45)
})

test('local amounts use the quote, and old INR rows still work', () => {
  const snapshot = parseSimplePrice(simple, 1_000)
  assert.equal(formatLocal(snapshot.seeker, 10, 'eur'), '€0.38')
  assert.equal(formatLocal(snapshot.seeker, 10, 'jpy'), '¥62')
  assert.equal(formatLocal(snapshot.seeker, 10, null), null)
  assert.equal(formatLocal(snapshot.solana, 1, 'eur'), null)
  const { prices: _unused, ...oldRow } = snapshot.seeker
  assert.equal(formatLocal(oldRow, 10, 'inr'), '₹34.50')
  assert.equal(formatLocal(oldRow, 10, 'eur'), null)
})

test('markets fill 7d change and ignore unknown rows', () => {
  const snapshot = applyMarkets(parseSimplePrice(simple, 1_000), [
    { id: 'seeker', price_change_percentage_7d_in_currency: 4.5 },
    { id: 'ethereum', price_change_percentage_7d_in_currency: 9 },
    null,
    { id: 'bitcoin' },
  ])
  assert.equal(snapshot.seeker.change7d, 4.5)
  assert.equal(snapshot.solana.change7d, null)
  assert.equal(snapshot.bitcoin.change7d, null)
  assert.equal(applyMarkets(snapshot, { not: 'an array' }).seeker.change7d, 4.5)
})

test('cache windows', () => {
  assert.equal(isFresh(1_000, 1_000 + PRICE_TTL_MS - 1), true)
  assert.equal(isFresh(1_000, 1_000 + PRICE_TTL_MS), false)
  assert.equal(isUsable(1_000, 1_000 + PRICE_MAX_AGE_MS - 1), true)
  assert.equal(isUsable(1_000, 1_000 + PRICE_MAX_AGE_MS), false)
})

test('money and percent formatting', () => {
  assert.equal(formatFiat(90123, 'USD'), '$90,123')
  assert.equal(formatFiat(1.2, 'USD'), '$1.20')
  assert.equal(formatFiat(0.0412, 'USD'), '$0.0412')
  assert.equal(formatFiat(350.5, 'INR'), '₹350.50')
  assert.equal(formatFiat(1.2, 'eur'), '€1.20')
  assert.equal(formatFiat(1234.5, 'jpy'), '¥1,235')
  assert.equal(formatFiat(1.2, 'chf'), 'CHF 1.20')
  assert.equal(formatFiat(Number.NaN, 'eur'), '€—')
  assert.equal(formatChange(1.26), '+1.3%')
  assert.equal(formatChange(-1.24), '-1.2%')
  assert.equal(formatChange(0.04), '0.0%')
  assert.equal(formatChange(null), null)
  assert.ok(Math.abs(skrNotional(0.0412, 10) - 0.412) < 1e-9)
})

test('result copy prices the stake and any winnings', () => {
  const snapshot = parseSimplePrice(simple, 1_000)
  const unknown = awakeBrief(snapshot, null, 'inr')
  assert.match(unknown.title, /\$0\.412/)
  assert.match(unknown.detail, /₹34\.50/)
  assert.match(unknown.detail, /round ends/)

  const none = awakeBrief(snapshot, 0, 'inr')
  assert.match(none.detail, /No missed stakes/)

  const won = awakeBrief(snapshot, 5, 'inr')
  assert.match(won.detail, /\$0\.206/)
  assert.match(won.detail, /₹17\.25/)

  const lost = missBrief(snapshot, 'inr')
  assert.equal(lost.title, 'Stake value · $0.412')
  assert.match(lost.detail, /Refunded if nobody/)
  assert.match(lost.detail, /10 SKR/)
  assert.match(lost.detail, /₹34\.50/)

  const euro = awakeBrief(snapshot, 5, 'eur')
  assert.match(euro.detail, /^About €0\.38\./)
  assert.match(euro.detail, /\$0\.206 \(€0\.19\)/)
  assert.match(missBrief(snapshot, 'eur').detail, /about €0\.38/)
})

test('USD-only copy has no second currency', () => {
  const snapshot = parseSimplePrice(simple, 1_000)
  const won = awakeBrief(snapshot, 5, null)
  assert.equal(won.detail, 'Plus about $0.206 from missed alarms if the round settled now.')
  assert.equal(awakeBrief(snapshot, null, null).detail.startsWith('You keep the stake.'), true)
  const lost = missBrief(snapshot, null)
  assert.equal(lost.detail, 'Your 10 SKR is refunded if nobody wakes.')
  assert.doesNotMatch(lost.detail + won.detail, /₹|€/)
  const lines = vaultLines(snapshot, { vaultSkr: 120, lockedSkr: 10, poolSkr: null }, null)
  assert.deepEqual(
    lines.map((line) => line.value),
    ['120 SKR · $4.94', '10 SKR · $0.412'],
  )
})

test('push lines attribute CoinGecko and never carry a key', () => {
  const snapshot = parseSimplePrice(simple, 1_000)
  const wake = morningPushBody(snapshot)
  assert.match(wake, /Time to wake up/)
  assert.match(wake, /SKR \$0\.0412/)
  assert.match(wake, /-1\.2% 24h/)
  assert.match(wake, /10 SKR is about \$0\.412/)
  assert.match(wake, new RegExp(COINGECKO_ATTRIBUTION))
  assert.equal(wake.toLowerCase().includes('api-key'), false)

  const miss = missedPushBody('The 10-minute window closed.', snapshot)
  assert.match(miss, /Stake ≈ \$0\.412/)
  assert.match(miss, /Refunded if nobody/)
  assert.match(miss, new RegExp(COINGECKO_ATTRIBUTION))
})

test('vault lines price balance, stake, and the round pool', () => {
  const snapshot = parseSimplePrice(simple, 1_000)
  const lines = vaultLines(snapshot, { vaultSkr: 120, lockedSkr: 10, poolSkr: 40 }, 'inr')
  assert.deepEqual(
    lines.map((line) => line.label),
    ['In your vault', 'On the line', 'This round'],
  )
  assert.match(lines[0].value, /120 SKR · \$4\.94 · ₹414/)
  assert.match(lines[1].value, /10 SKR · \$0\.412 · ₹34\.50/)
  assert.match(lines[2].value, /40 SKR · \$1\.65/)

  const idle = vaultLines(snapshot, { vaultSkr: null, lockedSkr: 0, poolSkr: null }, 'eur')
  assert.equal(idle.length, 1)
  assert.equal(idle[0].label, 'Each challenge')
  assert.equal(idle[0].value, '10 SKR · $0.412 · €0.38')
  assert.equal(roundPoolSkr({ lockedCount: 2, awakeCount: 1, missedCount: 1 }), 20)
  assert.equal(roundPoolSkr({ lockedCount: 2, awakeCount: 0, missedCount: 0 }), 20)
  assert.equal(estimatedShare({ awakeCount: 12, missedCount: 1 }), 10 / 12)
  assert.equal(estimatedShare({ awakeCount: 0, missedCount: 2 }), null)
  assert.equal(roundPoolSkr(null), null)
})
