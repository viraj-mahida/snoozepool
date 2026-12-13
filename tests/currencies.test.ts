import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CURRENCY_OF_REGION,
  LOCAL_CURRENCIES,
  currencyForLocales,
  currencyPrefix,
  isLocalCurrency,
} from '../convex/currencies.ts'

test('phone region picks the local currency', () => {
  assert.equal(currencyForLocales(['de-DE']), 'eur')
  assert.equal(currencyForLocales(['en-IN']), 'inr')
  assert.equal(currencyForLocales(['ja-JP']), 'jpy')
  assert.equal(currencyForLocales(['en_GB']), 'gbp')
  assert.equal(currencyForLocales(['zh-Hant-TW']), 'twd')
  assert.equal(currencyForLocales(['fr-CI']), 'xof')
  // Language alone says nothing: English in Germany is still EUR.
  assert.equal(currencyForLocales(['en-DE']), 'eur')
})

test('USD regions and unsupported currencies show USD only', () => {
  assert.equal(currencyForLocales(['en-US']), null)
  assert.equal(currencyForLocales(['es-EC']), null)
  assert.equal(currencyForLocales(['es-SV']), null)
  assert.equal(currencyForLocales(['es-VE']), null)
  assert.equal(currencyForLocales(['fa-IR']), null)
  assert.equal(currencyForLocales([]), null)
  assert.equal(currencyForLocales([null, undefined, '']), null)
})

test('the first locale with a region decides', () => {
  assert.equal(currencyForLocales(['en', 'de_DE']), 'eur')
  assert.equal(currencyForLocales(['es-419', 'es_MX']), 'mxn')
  assert.equal(currencyForLocales(['en-US', 'de_DE']), null)
})

test('an explicit Unicode currency key wins when allowlisted', () => {
  assert.equal(currencyForLocales(['en-US-u-cu-eur']), 'eur')
  assert.equal(currencyForLocales(['de-DE-u-ca-gregory-cu-chf']), 'chf')
  assert.equal(currencyForLocales(['de-DE-u-cu-usd']), null)
  assert.equal(currencyForLocales(['de-DE-u-cu-xau']), null)
})

test('every mapped region points at an allowlisted currency', () => {
  for (const [region, code] of Object.entries(CURRENCY_OF_REGION)) {
    assert.match(region, /^[A-Z]{2}$/)
    assert.equal(isLocalCurrency(code), true, `${region} -> ${code}`)
  }
  assert.equal(isLocalCurrency('usd'), false)
  assert.equal(isLocalCurrency('vef'), false)
  assert.equal(isLocalCurrency('EUR'), false)
  assert.equal(isLocalCurrency(42), false)
  assert.equal(new Set(LOCAL_CURRENCIES).size, LOCAL_CURRENCIES.length)
  for (const code of LOCAL_CURRENCIES) assert.match(code, /^[a-z]{3}$/)
})

test('prefixes', () => {
  assert.equal(currencyPrefix('USD'), '$')
  assert.equal(currencyPrefix('eur'), '€')
  assert.equal(currencyPrefix('sek'), 'SEK ')
})
