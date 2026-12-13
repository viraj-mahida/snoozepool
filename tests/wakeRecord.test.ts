import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  decodeWakeRecord,
  recordSummary,
  wakeRate,
  WAKE_RECORD_DISC,
  WAKE_RECORD_SIZE,
} from '../app/src/solana/record.ts'
import { explorerAddressUrl } from '../app/src/solana/tx.ts'

function bytes(fields: {
  awake: number
  missed: number
  dozed: number
  streak: number
  best: number
  start: number
  last: number
}) {
  const data = new Uint8Array(WAKE_RECORD_SIZE)
  data.set(WAKE_RECORD_DISC, 0)
  data.fill(9, 8, 40)
  const view = new DataView(data.buffer)
  ;[fields.awake, fields.missed, fields.dozed, fields.streak, fields.best].forEach((v, i) =>
    view.setUint32(41 + i * 4, v, true),
  )
  view.setBigInt64(61, BigInt(fields.start), true)
  view.setBigInt64(69, BigInt(fields.last), true)
  return data
}

test('decodes the program layout and rejects other accounts', () => {
  const r = decodeWakeRecord(bytes({ awake: 9, missed: 3, dozed: 1, streak: 4, best: 6, start: 100, last: 900 }))!
  assert.deepEqual(
    [r.awake, r.missed, r.dozed, r.streak, r.bestStreak, r.streakStartTs, r.lastAlarmTs],
    [9, 3, 1, 4, 6, 100, 900],
  )
  assert.equal(r.owner[0], 9)
  assert.equal(wakeRate(r), 75)
  const wrong = bytes({ awake: 1, missed: 0, dozed: 0, streak: 1, best: 1, start: 1, last: 1 })
  wrong[0] ^= 1
  assert.equal(decodeWakeRecord(wrong), null)
  assert.equal(decodeWakeRecord(new Uint8Array(20)), null)
  assert.equal(decodeWakeRecord(null), null)
})

test('summary reads naturally for new, streaking and reset records', () => {
  assert.match(recordSummary(null).headline, /No mornings/)
  const on = decodeWakeRecord(bytes({ awake: 5, missed: 1, dozed: 1, streak: 1, best: 4, start: 1, last: 2 }))!
  assert.equal(recordSummary(on).headline, '1 morning in a row')
  assert.equal(recordSummary(on).detail, '5 awake · 1 missed · 1 dozed after check-in · best 4 · 83% awake')
  const off = decodeWakeRecord(bytes({ awake: 2, missed: 2, dozed: 0, streak: 0, best: 2, start: 0, last: 2 }))!
  assert.match(recordSummary(off).headline, /reset/)
  assert.equal(wakeRate({ ...off, awake: 0, missed: 0 }), null)
})

test('explorer links point at the account on the right cluster', () => {
  assert.equal(explorerAddressUrl('Abc', 'devnet'), 'https://explorer.solana.com/address/Abc?cluster=devnet')
  assert.match(
    explorerAddressUrl('Abc', 'localnet', 'http://localhost:8899'),
    /cluster=custom&customUrl=http%3A%2F%2Flocalhost%3A8899$/,
  )
})
