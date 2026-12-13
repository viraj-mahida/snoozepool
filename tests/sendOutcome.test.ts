import assert from 'node:assert/strict'
import test from 'node:test'
import { describeSendError, sendWithOutcome, type TrackedRpc } from '../convex/sendOutcome.ts'
import { armedOccurrences, needsCommit, phoneArmed, readyToBook } from '../convex/rules.ts'

class Rejected extends Error {}
class Expired extends Error {}

function rpc(parts: Partial<TrackedRpc>): TrackedRpc {
  return {
    send: async () => 'sig',
    confirm: async () => ({ err: null }),
    status: async () => null,
    isRejected: (error) => error instanceof Rejected,
    isExpired: (error) => error instanceof Expired,
    ...parts,
  }
}

const boom = () => {
  throw new Error('socket hang up')
}

test('a confirmed send landed', async () => {
  assert.deepEqual(await sendWithOutcome(rpc({})), { outcome: 'landed', signature: 'sig' })
})

test('a refused send failed, a lost send is unknown', async () => {
  const refused = await sendWithOutcome(
    rpc({
      send: async () => {
        throw new Rejected('simulation failed')
      },
    }),
  )
  assert.equal(refused.outcome, 'failed')
  assert.equal((await sendWithOutcome(rpc({ send: async () => boom() }))).outcome, 'unknown')
})

test('an on-chain error failed', async () => {
  const result = await sendWithOutcome(rpc({ confirm: async () => ({ err: { Custom: 1 } }) }))
  assert.equal(result.outcome, 'failed')
})

test('a confirm timeout looks the signature up before deciding', async () => {
  const timeout = { confirm: async () => boom() }
  assert.equal(
    (await sendWithOutcome(rpc({ ...timeout, status: async () => ({ err: null, confirmationStatus: 'confirmed' }) }))).outcome,
    'landed',
    'found and fine: it landed (issue 5)',
  )
  assert.equal(
    (await sendWithOutcome(rpc({ ...timeout, status: async () => ({ err: 'x', confirmationStatus: 'finalized' }) }))).outcome,
    'failed',
  )
  assert.equal((await sendWithOutcome(rpc({ ...timeout }))).outcome, 'unknown', 'not found yet')
  assert.equal(
    (await sendWithOutcome(rpc({ ...timeout, status: async () => boom() }))).outcome,
    'unknown',
    'lookup failed',
  )
  const expired = await sendWithOutcome(
    rpc({
      confirm: async () => {
        throw new Expired('block height exceeded')
      },
    }),
  )
  assert.equal(expired.outcome, 'failed', 'an expired blockhash can never land')
})

test('a signature that is only processed stays uncertain (review finding)', async () => {
  const timeout = { confirm: async () => boom() }
  for (const err of [null, 'x']) {
    const result = await sendWithOutcome(
      rpc({ ...timeout, status: async () => ({ err, confirmationStatus: 'processed' as const }) }),
    )
    assert.equal(result.outcome, 'unknown', `processed with err=${err} can still change`)
  }
  const noLevel = await sendWithOutcome(rpc({ ...timeout, status: async () => ({ err: null }) }))
  assert.equal(noLevel.outcome, 'unknown', 'a status without a level is not trusted either')
})

test('send errors keep program error codes readable', () => {
  assert.match(describeSendError({ InstructionError: [0, { Custom: 6013 }] }), /0x177d/)
  const withLogs = Object.assign(new Error('Simulation failed'), { logs: ['Program log: TooSoon'] })
  assert.match(describeSendError(withLogs), /TooSoon/)
})

test('issue 1: only occurrences the phone armed are booked', () => {
  const row = { enabled: true, nextTs: 1000 }
  assert.equal(phoneArmed(row), false)
  assert.equal(phoneArmed({ ...row, armed: [1000, 87400] }), true)
  assert.equal(phoneArmed({ ...row, nextTs: 0, armed: [0] }), false)
  assert.equal(readyToBook({ ...row, armed: [1000] }, 0), needsCommit(row, 0))
  assert.equal(readyToBook({ ...row, armed: [87400] }, 0), false)
  assert.deepEqual(armedOccurrences([1, 2, 3, 4], [4, 2, 9]), [2, 4])
})

test('issue 5: a booking with an unknown result is not booked again', () => {
  const row = { enabled: true, nextTs: 1000, armed: [1000] }
  assert.equal(needsCommit({ ...row, checkTs: 1000 }, 0), false)
  // An old occurrence's check doesn't block the next one.
  assert.equal(needsCommit({ ...row, checkTs: 1 }, 0), needsCommit(row, 0))
})
