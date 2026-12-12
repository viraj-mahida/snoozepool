import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { explainChainError, WAKE_ERRORS } from '../app/src/solana/errors.ts'

test('app error table matches the program WakeError enum, in order', () => {
  const errors = readFileSync(new URL('../program/programs/wakepool/src/errors.rs', import.meta.url), 'utf8')
  const body = errors.slice(errors.indexOf('pub enum WakeError'))
  const messages = [...body.matchAll(/#\[msg\("([^"]+)"\)\]/g)].map((m) => m[1])
  assert.deepEqual(WAKE_ERRORS, messages)
})

test('program codes and common wallet/network failures read as plain language', () => {
  assert.equal(explainChainError(new Error('custom program error: 0x177a')), WAKE_ERRORS[0x177a - 6000])
  assert.equal(explainChainError(new Error('Error Number: 6018')), 'Check in first')
  assert.match(explainChainError(new Error('Network request failed')), /Network problem/)
  assert.match(explainChainError(new Error('-4/transactions not submitted')), /couldn’t send it/)
  assert.match(explainChainError(new Error('ERROR_NOT_SUBMITTED')), /couldn’t send it/)
  assert.match(explainChainError(new Error('ActivityNotFoundException: No Activity found')), /No Solana wallet/)
  // Exact text from @wallet-ui/react-native-kit on a phone with no wallet (seen on the emulator).
  assert.match(
    explainChainError(new Error('Found no installed wallet that supports the mobile wallet protocol.')),
    /No Solana wallet/,
  )
  assert.match(explainChainError(new Error('Blockhash not found')), /expired/)
  assert.equal(explainChainError(''), 'Try again')
})

test('Convex server errors show only their message', () => {
  // Exact text the drip action produced on the emulator with SKR_MINT unset.
  const raw =
    '[CONVEX A(chain:drip)] [Request ID: b30fc28a136a190f] Server Error\nUncaught Error: SKR_MINT is not set on the Convex deployment\n    at handler (../convex/chain.ts:456:16)\n\n  Called by client'
  assert.equal(explainChainError(new Error(raw)), 'SKR_MINT is not set on the Convex deployment')
  assert.equal(
    explainChainError(new Error('[CONVEX M(session:login)] [Request ID: 1] Server Error\nUncaught ConvexError: Bad signature\n  Called by client')),
    'Bad signature',
  )
  assert.equal(explainChainError(new Error('[CONVEX A(x)] Server Error')), 'Server error. Try again.')
})

test('ConvexError data is shown as is (prod deployments redact plain Error messages)', async () => {
  const { ConvexError } = await import('convex/values')
  const { LOCKED_CHALLENGE_MESSAGE } = await import('../convex/rules.ts')
  assert.equal(explainChainError(new ConvexError(LOCKED_CHALLENGE_MESSAGE)), LOCKED_CHALLENGE_MESSAGE)
  const redacted = Object.assign(new Error('[CONVEX A(live:saveAlarm)] [Request ID: 1] Server Error'), {
    data: 'You already have an alarm at this time',
  })
  assert.equal(explainChainError(redacted), 'You already have an alarm at this time')
  assert.equal(new ConvexError('x').message, 'x')
})
