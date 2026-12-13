/**
 * Wake evidence: what the phone saw while you proved you were up.
 *
 * The JSON is hashed (SHA-256) and the 32-byte digest goes on-chain with the
 * check-in. The program does not verify it (it can't: it's client data), but
 * it makes every check-in auditable and lets a future verifier (a server
 * that receives the preimage, or a TEE/attestation step) be added without
 * another program change. See docs/ANTI_CHEAT.md for the honest limits.
 */

export type MotionEvidence = {
  available: boolean
  steps: number
  shakes: number
  medianStepMs: number
  elapsedMs: number
}

export type IntegrityEvidence = {
  gestureServices: number
  adbEnabled: boolean
  developerOptions: boolean
  autoTime: boolean
  emulator: boolean
}

/** Details of a non-math, non-walk activity (scan, photo, phrase, memory, lights on). */
export type ExtraEvidence = {
  kind: 'scan' | 'photo' | 'type' | 'memory' | 'light'
  /** Given up after the escape timer (lost code, broken camera); sums were solved instead. */
  skipped: boolean
  /** Distinct wrong codes, rejected photos, typos, or wrong taps. */
  mistakes: number
  /** Scan only: the registered code was scanned. */
  matched?: boolean
  /** Photo only: match score of the accepted photo (0..1, two decimals). */
  score?: number
  /** Phrase only: paste or autofill attempts refused. */
  pastes?: number
  /** Memory only: rounds played. */
  rounds?: number
  /** Lights on only: [baseline, brightest] ambient light in whole lux. */
  lux?: [number, number]
}

export type WakeEvidence = {
  /** 3: one activity per wake-up (`activity`), no follow-up stage. 2 added `missions` and `extra`. */
  v: 3
  stage: 'wake'
  /** The one activity picked for this alarm (math, walk, scan, photo, type, memory, light). */
  activity: string
  /** True when the activity was swapped for sums with the escape button. */
  fellBack: boolean
  alarmTs: number
  roundId: number
  wallet: string
  startedAtMs: number
  solvedAtMs: number
  math: { solved: number; wrong: number; level: 'easy' | 'hard' }
  motion: MotionEvidence
  integrity: IntegrityEvidence
  /** Phone clock minus cluster clock, seconds; null when unknown. */
  clockSkewSec: number | null
  /** What ran on screen, in order: the activity, plus "math" after an escape (e.g. ["steps","math"]). */
  missions: string[]
  extra: ExtraEvidence | null
  nonce: string
}

/** Stable JSON: keys sorted at every level, so the hash is reproducible. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`
}

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98,
  0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8,
  0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819,
  0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
  0xc67178f2,
])

/** Dependency-free SHA-256 (tested against node:crypto). */
export function sha256(message: Uint8Array): Uint8Array {
  const length = message.length
  const padded = new Uint8Array(((length + 9 + 63) >> 6) << 6)
  padded.set(message)
  padded[length] = 0x80
  const view = new DataView(padded.buffer)
  const bits = length * 8
  view.setUint32(padded.length - 8, Math.floor(bits / 0x1_0000_0000))
  view.setUint32(padded.length - 4, bits >>> 0)
  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ])
  const w = new Uint32Array(64)
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n))
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(offset + i * 4)
    for (let i = 16; i < 64; i += 1) {
      const a = w[i - 15]!
      const b = w[i - 2]!
      const s0 = rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3)
      const s1 = rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10)
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0
    }
    let [a, b, c, d, e, f, g, hh] = [h[0]!, h[1]!, h[2]!, h[3]!, h[4]!, h[5]!, h[6]!, h[7]!]
    for (let i = 0; i < 64; i += 1) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
      const ch = (e & f) ^ (~e & g)
      const t1 = (hh + S1 + ch + K[i]! + w[i]!) >>> 0
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const t2 = (S0 + maj) >>> 0
      hh = g
      g = f
      f = e
      e = (d + t1) >>> 0
      d = c
      c = b
      b = a
      a = (t1 + t2) >>> 0
    }
    h[0] = (h[0]! + a) >>> 0
    h[1] = (h[1]! + b) >>> 0
    h[2] = (h[2]! + c) >>> 0
    h[3] = (h[3]! + d) >>> 0
    h[4] = (h[4]! + e) >>> 0
    h[5] = (h[5]! + f) >>> 0
    h[6] = (h[6]! + g) >>> 0
    h[7] = (h[7]! + hh) >>> 0
  }
  const out = new Uint8Array(32)
  const outView = new DataView(out.buffer)
  for (let i = 0; i < 8; i += 1) outView.setUint32(i * 4, h[i]!)
  return out
}

export function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text)
}

export function toHex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** The 32 bytes passed to `check_in`. */
export function evidenceDigest(evidence: WakeEvidence): Uint8Array {
  return sha256(utf8(canonicalJson(evidence)))
}

export function randomNonce(rng: () => number = Math.random) {
  let out = ''
  for (let i = 0; i < 16; i += 1)
    out += Math.floor(rng() * 256)
      .toString(16)
      .padStart(2, '0')
  return out
}
