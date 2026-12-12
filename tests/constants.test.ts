import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import * as rules from '../convex/rules.ts'

test('convex/rules.ts matches the on-chain constants in rules.rs', () => {
  const source = readFileSync(new URL('../program/programs/wakepool/src/rules.rs', import.meta.url), 'utf8')
  const rust = (name: string) => {
    const match = new RegExp(`pub const ${name}: [iu]64 = ([0-9 *]+);`).exec(source)
    assert.ok(match, `${name} not found in rules.rs`)
    return match[1]!.split('*').reduce((product, part) => product * Number(part.trim()), 1)
  }
  assert.equal(rules.ROUND_SECONDS, rust('ROUND_SECONDS'))
  assert.equal(rules.STAKE, rust('STAKE_WHOLE'))
  assert.equal(rules.MIN_LEAD_SECONDS, rust('MIN_LEAD'))
  assert.equal(rules.MAX_LEAD_SECONDS, rust('MAX_LEAD'))
  assert.equal(rules.validateCommit(1, 1 + rules.MAX_LEAD_SECONDS), null)
  assert.equal(rules.validateCommit(1, 2 + rules.MAX_LEAD_SECONDS), 'Alarm must be within 14 days')
  assert.equal(rules.CANCEL_CUTOFF_SECONDS, rust('CANCEL_CUTOFF'))
  assert.equal(rules.WAKE_WINDOW_SECONDS, rust('WAKE_WINDOW'))
  assert.equal(rules.FOLLOW_UP_MIN_SECONDS, rust('FOLLOW_UP_MIN'))
  assert.equal(rules.FOLLOW_UP_MAX_SECONDS, rust('FOLLOW_UP_MAX'))
  assert.equal(rules.FOLLOW_UP_WINDOW_SECONDS, rust('FOLLOW_UP_WINDOW'))
  // One check: confirm_awake opens at check-in, so both fit in one transaction.
  assert.equal(rules.FOLLOW_UP_MIN_SECONDS, 0)
  assert.equal(rules.FOLLOW_UP_MAX_SECONDS, 0)
  assert.equal(rules.SETTLE_SPAN_SECONDS, 20 * 60)
})
