/** Must list the program's WakeError messages in order (tests check this). */
export const WAKE_ERRORS = [
  'Alarm time is invalid',
  'Alarm must be at least 1 hour away',
  'Wake window must end before the round ends',
  'Alarm is outside this round',
  'Cancel closes 15 minutes before the alarm',
  'Check-in is outside the 10 minute window',
  'The wake window is still open',
  'This alarm is not open',
  'Round is still open',
  'Every alarm in the round must be finalized first',
  'Alarm is not resolved',
  'Wrong round',
  'Mint decimals are too large',
  'Not enough SKR in the vault',
  'Not allowed',
  'Amount must be greater than zero',
  'Arithmetic overflow',
  'Allow scheduled locks in the vault first',
  'Check in first',
  'The still-awake check is not open',
  'Alarm must be within 14 days',
]

/** Plain-language versions of wallet, network and RPC failures. */
const FRIENDLY: [RegExp, string][] = [
  [
    /no (compatible |installed )?wallet|found no .*wallet|wallet.*not (found|installed)|ActivityNotFound|ERROR_WALLET_NOT_FOUND/i,
    'No Solana wallet app found. Install or open Seed Vault Wallet (or another Mobile Wallet Adapter wallet) and try again.',
  ],
  [
    /user (rejected|declined|cancel)|cancell?ed by user|authorization request (failed|declined)|ERROR_AUTHORIZATION_FAILED|-1 ?: ?/i,
    'The wallet request was cancelled. Tap to try again.',
  ],
  [
    /network request failed|failed to fetch|ENOTFOUND|ECONNRESET|timed? ?out|timeout|socket/i,
    'Network problem. Check your connection and try again.',
  ],
  [/blockhash not found|block height exceeded|expired/i, 'The transaction expired before it landed. Try again.'],
  // MWA ERROR_NOT_SUBMITTED: the wallet signed but its RPC refused the send,
  // most often because the blockhash expired while the wallet sheet was open
  // (seen on a slow emulator: "-4/transactions not submitted").
  [
    /transactions? not submitted|ERROR_NOT_SUBMITTED|^-4\b/i,
    'Your wallet couldn’t send it, usually because it sat open too long. Try again and approve straight away.',
  ],
  [
    /insufficient (funds|lamports)|0x1\b|attempt to debit/i,
    'Not enough SOL for the network fee. On devnet, airdrop some SOL to this wallet.',
  ],
]

/**
 * Convex wraps server errors as "[CONVEX A(fn)] [Request ID: …] Server Error
 * Uncaught Error: <message>\n    at handler (…)\n  Called by client". Keep the message.
 */
export function unwrapConvexError(text: string): string {
  if (!text.startsWith('[CONVEX')) return text
  const body = text.replace(/^\[CONVEX[^\]]*\]\s*(\[Request ID:[^\]]*\]\s*)?(Server Error\s*)?/, '')
  const message = body.replace(/^Uncaught (\w*Error: )?/, '').split(/\n\s+at |\n\s*Called by/)[0]
  return message.trim() || 'Server error. Try again.'
}

export function explainChainError(error: unknown): string {
  // ConvexError: production deployments redact plain Error messages to
  // "Server Error", so user-facing failures are thrown as ConvexError(text).
  const data = (error as { data?: unknown } | null)?.data
  if (typeof data === 'string' && data) return data
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  const text = unwrapConvexError(raw)
  const hex = text.match(/custom program error: 0x([0-9a-f]+)/i)
  const numbered = text.match(/Error Number: (\d+)/)
  const code = hex ? Number.parseInt(hex[1], 16) : numbered ? Number(numbered[1]) : null
  if (code !== null && code >= 6000 && code - 6000 < WAKE_ERRORS.length) {
    return WAKE_ERRORS[code - 6000] ?? 'The transaction was rejected'
  }
  const logged = text.match(/Error Message: (.+)/)
  if (logged?.[1]) return logged[1].trim()
  if (!text) return 'Try again'
  for (const [pattern, message] of FRIENDLY) if (pattern.test(text)) return message
  if (text.length > 220) return 'The transaction was rejected. Check your wallet and try again.'
  return text
}
