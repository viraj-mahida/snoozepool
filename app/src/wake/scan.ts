/**
 * "Scan your code" mission: during setup you scan any barcode or QR code that
 * lives in another room (the toothpaste in the bathroom, a QR stuck on the
 * kettle). When the alarm rings, the only way past this step is to go there
 * and scan the same code again.
 *
 * Only a salted hash of the code is stored, never the raw value, and it never
 * leaves the phone. The evidence records whether the scan matched.
 */
import { sha256, toHex, utf8 } from './evidence.ts'

export type WakeCode = {
  /** sha256(salt ‖ normalized code), hex. */
  hash: string
  /** Random per registration, so the same barcode gives a different hash on another phone. */
  salt: string
  /** User's own label, e.g. "Bathroom shelf". */
  label: string
  /** Barcode format reported by the scanner (qr, ean13, …). Informational. */
  format: string
  registeredAt: number
}

/** Scanners disagree on whitespace and on leading zeros of UPC-A vs EAN-13. */
export function normalizeCode(data: string, format = '') {
  const trimmed = data.trim()
  const f = format.toLowerCase().replace(/[^a-z0-9]/g, '')
  if (/^\d+$/.test(trimmed) && (f === 'upca' || f === 'ean13' || f === '')) {
    // UPC-A 012345678905 and EAN-13 0012345678905 are the same product.
    if (trimmed.length === 12) return `0${trimmed}`
  }
  return trimmed
}

export function codeHash(salt: string, data: string, format = '') {
  return toHex(sha256(utf8(`snoozepool-code:v1:${salt}:${normalizeCode(data, format)}`)))
}

export function registerCode(
  data: string,
  format: string,
  label: string,
  salt: string,
  nowMs: number,
): WakeCode | null {
  if (!data.trim()) return null
  return {
    hash: codeHash(salt, data, format),
    salt,
    label: label.trim() || 'My wake-up code',
    format: format || 'unknown',
    registeredAt: nowMs,
  }
}

export function codeMatches(code: WakeCode, data: string, format = '') {
  return codeHash(code.salt, data, format) === code.hash
}

/**
 * The same wrong code fires the scanner many times a second. Count a miss
 * once per distinct value so the evidence's "wrong scans" means something.
 */
export function isNewMiss(seen: string[], data: string) {
  return !seen.includes(data.trim())
}

/** After this long on the scan step, offer a way out (lost code, broken camera). */
export const SCAN_ESCAPE_MS = 120_000
/** Problems added when the scan step is skipped. */
export const SCAN_SKIP_PROBLEMS = 4
