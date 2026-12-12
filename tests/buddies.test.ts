import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  addBuddy,
  base58Length,
  boardLine,
  MAX_BUDDIES,
  parseWalletInput,
  rankBoard,
  readBuddies,
  removeBuddy,
  shareText,
  shortAddress,
  type BoardRow,
  type Buddy,
  upToday,
  UP_TODAY_SECONDS,
} from '../app/src/wake/buddies.ts'
import type { WakeRecord } from '../app/src/solana/record.ts'

// Real 32-byte keys: the program id, the system program, the token program.
const A = '6NAXP2vU9yLjdKUXmJrozir7hWqw2xerBRcUSVFrZWgg'
const B = '11111111111111111111111111111111'
const C = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'

function rec(r: Partial<WakeRecord>): WakeRecord {
  return {
    owner: new Uint8Array(32),
    awake: 0,
    missed: 0,
    dozed: 0,
    streak: 0,
    bestStreak: 0,
    streakStartTs: 0,
    lastAlarmTs: 0,
    ...r,
  }
}

test('base58 length: 32-byte keys, junk rejected', () => {
  assert.equal(base58Length(A), 32)
  assert.equal(base58Length(B), 32)
  assert.equal(base58Length(C), 32)
  assert.equal(base58Length('0OIl'), null)
  assert.equal(base58Length(''), null)
  assert.equal(base58Length('2'), 1)
})

test('parses bare addresses and solana: links from wallet Receive QRs', () => {
  assert.deepEqual(parseWalletInput(`  ${A}\n`), { address: A })
  assert.deepEqual(parseWalletInput(`solana:${A}`), { address: A })
  assert.deepEqual(parseWalletInput(`SOLANA:${A}?amount=1&label=x`), { address: A })
  assert.deepEqual(parseWalletInput(`solana://${C}`), { address: C })
  assert.ok('error' in parseWalletInput(''))
  assert.ok('error' in parseWalletInput('hello'))
  assert.ok('error' in parseWalletInput(A.slice(0, -1) + '0')) // not base58
  assert.ok('error' in parseWalletInput(A + A.slice(0, 4))) // too long
  assert.ok('error' in parseWalletInput('https://example.com/' + A))
  assert.ok('error' in parseWalletInput('0x' + 'ab'.repeat(20))) // an EVM address
})

test('add: dedupes, refuses yourself, caps the list, names default to short address', () => {
  let list: Buddy[] = []
  const first = addBuddy(list, A, '  Asha  ', null, 5)
  assert.ok('list' in first)
  list = first.list
  assert.deepEqual(list, [{ address: A, label: 'Asha', addedAt: 5 }])
  const again = addBuddy(list, `solana:${A}`, '', null, 6)
  assert.deepEqual(again, { error: 'Already on your list.' })
  assert.ok('error' in addBuddy(list, B, '', B, 6))
  const unnamed = addBuddy(list, C, '', null, 7)
  assert.ok('list' in unnamed)
  assert.equal(unnamed.list[1].label, shortAddress(C))
  assert.equal(shortAddress(C), 'Toke…Q5DA')
  assert.deepEqual(
    removeBuddy(unnamed.list, A).map((b) => b.address),
    [C],
  )
  const full = Array.from({ length: MAX_BUDDIES }, (_, i) => ({ address: `x${i}`, label: 'x', addedAt: 0 }))
  assert.ok('error' in addBuddy(full, A, '', null, 0))
})

test('stored list: malformed or duplicate entries dropped', () => {
  assert.deepEqual(readBuddies(null), [])
  assert.deepEqual(readBuddies('{bad'), [])
  assert.deepEqual(readBuddies('{"a":1}'), [])
  const json = JSON.stringify([
    { address: A, label: 'Asha', addedAt: 1 },
    { address: A, label: 'dup', addedAt: 2 },
    { address: 'nope', label: 'x' },
    null,
    { address: C, label: '   ' },
  ])
  assert.deepEqual(readBuddies(json), [
    { address: A, label: 'Asha', addedAt: 1 },
    { address: C, label: shortAddress(C), addedAt: 0 },
  ])
})

test('leaderboard: streak, then best, then rate; no record and loading last', () => {
  const rows: BoardRow[] = [
    { address: 'l', label: 'Loading', me: false, record: undefined },
    { address: 'n', label: 'None', me: false, record: null },
    { address: 'a', label: 'Ann', me: false, record: rec({ streak: 2, bestStreak: 5, awake: 6, missed: 1 }) },
    { address: 'b', label: 'Bo', me: false, record: rec({ streak: 3, bestStreak: 3, awake: 3 }) },
    { address: 'c', label: 'Cy', me: false, record: rec({ streak: 2, bestStreak: 5, awake: 9, missed: 0 }) },
    { address: 'm', label: 'You', me: true, record: null },
  ]
  assert.deepEqual(
    rankBoard(rows).map((r) => r.label),
    ['Bo', 'Cy', 'Ann', 'You', 'None', 'Loading'],
  )
  assert.equal(rows[0].label, 'Loading') // input not mutated
})

test('board line', () => {
  assert.equal(boardLine(undefined), 'Reading the chain…')
  assert.equal(boardLine(null), 'No finished challenges yet')
  assert.equal(boardLine(rec({})), 'No finished challenges yet')
  assert.equal(boardLine(rec({ awake: 3, missed: 1, bestStreak: 2 })), '3 awake · 1 missed · best 2 · 75%')
  // Dozed is a subset of missed: shown so buddies can tell a no-show from a check-in-then-sleep.
  assert.equal(boardLine(rec({ missed: 1, dozed: 1 })), '0 awake · 1 missed (1 dozed) · best 0 · 0%')
})

test('up today: kept the latest alarm within 20 h', () => {
  const now = 1_800_000_000
  assert.equal(upToday(rec({ streak: 2, lastAlarmTs: now - 3600 }), now), true)
  assert.equal(upToday(rec({ streak: 2, lastAlarmTs: now - UP_TODAY_SECONDS - 1 }), now), false)
  assert.equal(upToday(rec({ streak: 0, lastAlarmTs: now - 60 }), now), false) // latest was a miss
  assert.equal(upToday(rec({ streak: 1, lastAlarmTs: now + 60 }), now), false) // clock skew
  assert.equal(upToday(null, now), false)
  assert.equal(upToday(undefined, now), false)
})

test('share text: streak, address, and the record link only when there is one', () => {
  assert.equal(shareText(A), `Follow my wake-up streak on SnoozePool.\nAdd me as a wake buddy: ${A}`)
  assert.equal(shareText(A, null, 'https://x'), `Follow my wake-up streak on SnoozePool.\nAdd me as a wake buddy: ${A}`)
  assert.equal(
    shareText(A, rec({ streak: 1, bestStreak: 3, awake: 4, missed: 1 }), 'https://x/r'),
    `I've been up 1 morning in a row on SnoozePool (best 3).\nAdd me as a wake buddy: ${A}\nOn-chain record: https://x/r`,
  )
  assert.match(
    shareText(A, rec({ streak: 0, bestStreak: 3, missed: 1 })),
    /^My SnoozePool streak just reset \(best 3\)/,
  )
  // What a buddy pastes back parses to the address.
  const pasted = shareText(A).split(': ')[1]
  assert.deepEqual(parseWalletInput(pasted), { address: A })
  // ...and so does the whole message, even with the explorer link to the record PDA (C here).
  const whole = shareText(
    A,
    rec({ streak: 2, bestStreak: 2, awake: 2 }),
    `https://explorer.solana.com/address/${C}?cluster=devnet`,
  )
  assert.deepEqual(parseWalletInput(whole), { address: A })
  assert.deepEqual(parseWalletInput(`my wallet is "${A}".`), { address: A })
  assert.ok('error' in parseWalletInput(`${A} and ${C}`))
  assert.ok('error' in parseWalletInput('good morning everyone'))
})
