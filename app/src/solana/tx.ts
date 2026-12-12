/**
 * Transaction status, as plain data so it can be tested without React or a
 * wallet. Every SnoozePool transaction goes through the same steps:
 *
 *   approve     the wallet (MWA / Seed Vault) is open, waiting for you
 *   confirming  signed and sent; polling the cluster for the signature
 *   confirmed   the cluster reports `confirmed` or `finalized`
 *   failed      the wallet refused, or the transaction errored on-chain
 *   unknown     sent, but no answer before the timeout: it may still land
 *
 * The screen shows which step you're on and, once there's a signature, a
 * link to the explorer, so "it's spinning" is never the whole story.
 */

export type TxPhase = 'idle' | 'approve' | 'confirming' | 'confirmed' | 'failed' | 'unknown'

export type TxState = {
  phase: TxPhase
  title: string
  signature: string | null
  error: string | null
  startedAtMs: number
  /** Time from wallet approval to confirmation. */
  confirmMs: number | null
  signedAtMs: number | null
}

export type TxEvent =
  | { type: 'start'; title: string; at: number }
  | { type: 'signed'; signature: string; at: number }
  /** `signature` set = a result for that transaction only (a late watcher must not touch a newer send). */
  | { type: 'confirmed'; at: number; signature?: string }
  | { type: 'failed'; error: string; signature?: string }
  | { type: 'timeout' }
  | { type: 'dismiss' }

export const IDLE_TX: TxState = {
  phase: 'idle',
  title: '',
  signature: null,
  error: null,
  startedAtMs: 0,
  confirmMs: null,
  signedAtMs: null,
}

export function txReducer(state: TxState, event: TxEvent): TxState {
  switch (event.type) {
    case 'start':
      return { ...IDLE_TX, phase: 'approve', title: event.title, startedAtMs: event.at }
    case 'signed':
      if (state.phase !== 'approve') return state
      return { ...state, phase: 'confirming', signature: event.signature, signedAtMs: event.at }
    case 'confirmed':
      if (event.signature != null && event.signature !== state.signature) return state
      if (state.phase !== 'confirming' && state.phase !== 'unknown') return state
      return {
        ...state,
        phase: 'confirmed',
        error: null,
        confirmMs: state.signedAtMs != null ? Math.max(0, event.at - state.signedAtMs) : null,
      }
    case 'failed':
      if (event.signature != null && event.signature !== state.signature) return state
      if (state.phase === 'idle' || state.phase === 'confirmed') return state
      return { ...state, phase: 'failed', error: event.error }
    case 'timeout':
      if (state.phase !== 'confirming') return state
      return { ...state, phase: 'unknown' }
    case 'dismiss':
      // A pending transaction can't be dismissed: the user would lose track of it.
      return state.phase === 'approve' || state.phase === 'confirming' ? state : IDLE_TX
  }
}

/** One entry of `getSignatureStatuses().value`. */
export type SignatureStatus = { err: unknown; confirmationStatus?: string | null } | null

/**
 * Only a "confirmed" or "finalized" status is final. A "processed" one, even
 * with an error, can still be dropped with its fork, so keep waiting.
 */
export function readSignatureStatus(status: SignatureStatus): 'pending' | 'confirmed' | 'failed' {
  if (!status) return 'pending'
  const final = status.confirmationStatus === 'confirmed' || status.confirmationStatus === 'finalized'
  if (!final) return 'pending'
  return status.err != null ? 'failed' : 'confirmed'
}

export type Cluster = 'devnet' | 'localnet'

function clusterQuery(cluster: Cluster, localRpc: string) {
  return cluster === 'localnet' ? `cluster=custom&customUrl=${encodeURIComponent(localRpc)}` : 'cluster=devnet'
}

export function explorerTxUrl(signature: string, cluster: Cluster, localRpc = 'http://localhost:8899') {
  return `https://explorer.solana.com/tx/${signature}?${clusterQuery(cluster, localRpc)}`
}

/** An account page, e.g. the public wake record, so anyone can check it. */
export function explorerAddressUrl(address: string, cluster: Cluster, localRpc = 'http://localhost:8899') {
  return `https://explorer.solana.com/address/${address}?${clusterQuery(cluster, localRpc)}`
}

export function shortSignature(signature: string) {
  return signature.length > 12 ? `${signature.slice(0, 6)}…${signature.slice(-4)}` : signature
}

export type ConfirmOptions = {
  timeoutMs?: number
  intervalMs?: number
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

/**
 * Poll until the signature is confirmed, fails, or the timeout passes.
 * RPC errors while polling are not failures: the transaction may be fine.
 */
export async function waitForSignature(
  getStatus: (signature: string) => Promise<SignatureStatus>,
  signature: string,
  { timeoutMs = 60_000, intervalMs = 1_000, now = Date.now, sleep = defaultSleep }: ConfirmOptions = {},
): Promise<{ result: 'confirmed' } | { result: 'failed'; err: unknown } | { result: 'unknown' }> {
  const deadline = now() + timeoutMs
  for (;;) {
    let status: SignatureStatus = null
    try {
      status = await getStatus(signature)
    } catch {
      status = null
    }
    const read = readSignatureStatus(status)
    if (read === 'confirmed') return { result: 'confirmed' }
    if (read === 'failed') return { result: 'failed', err: status?.err }
    if (now() + intervalMs > deadline) return { result: 'unknown' }
    await sleep(intervalMs)
  }
}

function defaultSleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms))
}

export const TX_COPY: Record<Exclude<TxPhase, 'idle'>, string> = {
  approve: 'Approve in your wallet',
  confirming: 'Confirming on Solana…',
  confirmed: 'Confirmed',
  failed: 'Didn’t go through',
  unknown: 'Still waiting for Solana',
}

/**
 * On-chain `err` from a signature status, as text `explainChainError`
 * understands: `{ InstructionError: [0, { Custom: 6005 }] }` becomes
 * "custom program error: 0x1775".
 */
export function describeTxError(err: unknown): string {
  const instruction = (err as { InstructionError?: [number, unknown] } | null)?.InstructionError
  const detail = instruction?.[1] as { Custom?: number | bigint } | string | undefined
  if (detail && typeof detail === 'object' && detail.Custom != null) {
    return `custom program error: 0x${Number(detail.Custom).toString(16)}`
  }
  try {
    return `Transaction failed: ${JSON.stringify(err, (_, value: unknown) => (typeof value === 'bigint' ? value.toString() : value))}`
  } catch {
    return 'Transaction failed'
  }
}

/** Bound each read so a stalled RPC cannot consume the entire wake window.
 * Wallet approvals and sends have a separate lifecycle and must never be aborted here. */
export async function readRpc<T>(
  request: { send: (options: { abortSignal: AbortSignal }) => Promise<T> },
  timeoutMs = 5000,
): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await request.send({ abortSignal: controller.signal })
  } catch (error) {
    if (controller.signal.aborted) throw new Error('Solana RPC timed out')
    throw error
  } finally {
    clearTimeout(timer)
  }
}
