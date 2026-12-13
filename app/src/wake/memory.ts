/**
 * "Memory" mission: a 3×3 grid lights up a sequence of cells, then you tap it
 * back. Working memory is one of the first things to go when you're groggy,
 * and there's nothing to read off the screen once the sequence has played.
 */

export const MEMORY_CELLS = 9
export const MEMORY_LENGTH = 5
/** How long each cell stays lit while the sequence plays. */
export const MEMORY_FLASH_MS = 650
export const MEMORY_GAP_MS = 250

/** No cell twice in a row: a repeat is invisible when it just stays lit. */
export function makeSequence(rng: () => number = Math.random, length = MEMORY_LENGTH, cells = MEMORY_CELLS) {
  const out: number[] = []
  while (out.length < length) {
    const cell = Math.min(cells - 1, Math.floor(rng() * cells))
    if (cell === out[out.length - 1]) continue
    out.push(cell)
  }
  return out
}

export type MemoryTap = 'next' | 'wrong' | 'done'

/** `entered` is what was tapped before this tap. */
export function tapCell(sequence: number[], entered: number[], cell: number): MemoryTap {
  if (sequence[entered.length] !== cell) return 'wrong'
  return entered.length + 1 >= sequence.length ? 'done' : 'next'
}

/** Total playback time, for the "watch" phase. */
export function playbackMs(length: number) {
  return length * (MEMORY_FLASH_MS + MEMORY_GAP_MS)
}

/** Which cell is lit `elapsedMs` into playback, or null between flashes / after. */
export function litCell(sequence: number[], elapsedMs: number): number | null {
  if (elapsedMs < 0) return null
  const slot = Math.floor(elapsedMs / (MEMORY_FLASH_MS + MEMORY_GAP_MS))
  if (slot >= sequence.length) return null
  const into = elapsedMs - slot * (MEMORY_FLASH_MS + MEMORY_GAP_MS)
  return into < MEMORY_FLASH_MS ? sequence[slot]! : null
}
