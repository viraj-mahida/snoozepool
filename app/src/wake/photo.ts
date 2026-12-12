/**
 * "Photo of a place" mission. During setup you photograph a spot in another
 * room (the bathroom sink, the kettle and its tiles). When the alarm rings you
 * have to go there and take the same photo again.
 *
 * The phone keeps only a 20x20 colour grid of the photo's centre square (plus
 * the photo itself, in app storage, so Settings can show you what to look
 * for). Matching is lighting-normalised correlation of brightness and edges,
 * tried over small shifts and zooms, so you don't have to stand on the exact
 * same tile. It's a heuristic, not face-ID: the numbers below were tuned on
 * real photos (see docs/ANTI_CHEAT.md, "Photo match calibration").
 */

export const GRID = 20
/** Reference window: centre 16x16 cells of the 20x20 grid. */
export const WINDOW = 16

export type PhotoGrid = { size: number; r: number[]; g: number[]; b: number[] }

export type WakePhoto = {
  /** Brightness of the 20x20 grid, 0..255, row-major. */
  luma: number[]
  /** Mean chromaticity (r, g) of the photo, for a coarse colour check. */
  chroma: [number, number]
  label: string
  /** file:// uri of the reference photo, on this phone only. */
  uri: string | null
  registeredAt: number
}

export type PhotoQuality =
  { ok: true; mean: number; std: number } | { ok: false; reason: string; mean: number; std: number }

export function lumaOf(grid: PhotoGrid): number[] {
  const n = grid.size * grid.size
  const out = new Array<number>(n)
  for (let i = 0; i < n; i += 1) out[i] = 0.299 * grid.r[i] + 0.587 * grid.g[i] + 0.114 * grid.b[i]
  return out
}

export function chromaOf(grid: PhotoGrid): [number, number] {
  let r = 0
  let g = 0
  let b = 0
  for (let i = 0; i < grid.r.length; i += 1) {
    r += grid.r[i]
    g += grid.g[i]
    b += grid.b[i]
  }
  const sum = r + g + b || 1
  return [r / sum, g / sum]
}

function stats(values: number[]) {
  let sum = 0
  for (const v of values) sum += v
  const mean = values.length ? sum / values.length : 0
  let sq = 0
  for (const v of values) sq += (v - mean) * (v - mean)
  return { mean, std: values.length ? Math.sqrt(sq / values.length) : 0 }
}

export const MIN_MEAN = 22
export const MIN_STD = 9

/** A black, blank or finger-over-the-lens photo can't be matched, and shouldn't be registered. */
export function photoQuality(luma: number[]): PhotoQuality {
  const { mean, std } = stats(luma)
  if (mean < MIN_MEAN) return { ok: false, reason: 'Too dark. Turn a light on or use the torch.', mean, std }
  if (std < MIN_STD) return { ok: false, reason: 'Nothing to recognise. Include more of the room.', mean, std }
  return { ok: true, mean, std }
}

export function isPhotoGrid(value: unknown): value is PhotoGrid {
  const grid = value as PhotoGrid
  return (
    !!grid &&
    grid.size === GRID &&
    [grid.r, grid.g, grid.b].every((arr) => Array.isArray(arr) && arr.length === GRID * GRID)
  )
}

/** Stored prefs are untrusted (older builds, corrupt storage). */
export function isWakePhoto(value: unknown): value is WakePhoto {
  const photo = value as WakePhoto
  return (
    !!photo &&
    Array.isArray(photo.luma) &&
    photo.luma.length === GRID * GRID &&
    photo.luma.every((v) => typeof v === 'number' && Number.isFinite(v)) &&
    Array.isArray(photo.chroma) &&
    photo.chroma.length === 2 &&
    typeof photo.label === 'string'
  )
}

export function registerPhoto(grid: PhotoGrid, label: string, uri: string | null, nowMs: number): WakePhoto | null {
  if (!isPhotoGrid(grid)) return null
  const luma = lumaOf(grid).map((v) => Math.round(v))
  if (!photoQuality(luma).ok) return null
  return { luma, chroma: chromaOf(grid), label: label.trim() || 'My wake-up spot', uri, registeredAt: nowMs }
}

/** Bilinear sample of a size x size grid at fractional (x, y). */
function sample(grid: number[], size: number, x: number, y: number) {
  const x0 = Math.max(0, Math.min(size - 1, Math.floor(x)))
  const y0 = Math.max(0, Math.min(size - 1, Math.floor(y)))
  const x1 = Math.min(size - 1, x0 + 1)
  const y1 = Math.min(size - 1, y0 + 1)
  const fx = Math.max(0, Math.min(1, x - x0))
  const fy = Math.max(0, Math.min(1, y - y0))
  const top = grid[y0 * size + x0] * (1 - fx) + grid[y0 * size + x1] * fx
  const bottom = grid[y1 * size + x0] * (1 - fx) + grid[y1 * size + x1] * fx
  return top * (1 - fy) + bottom * fy
}

/** A WINDOW x WINDOW view: `span` cells wide, centred at (cx, cy). */
function view(grid: number[], size: number, cx: number, cy: number, span: number) {
  const out = new Array<number>(WINDOW * WINDOW)
  const step = span / WINDOW
  const start = -span / 2 + step / 2
  for (let y = 0; y < WINDOW; y += 1) {
    for (let x = 0; x < WINDOW; x += 1) {
      out[y * WINDOW + x] = sample(grid, size, cx - 0.5 + start + x * step, cy - 0.5 + start + y * step)
    }
  }
  return out
}

function edges(win: number[]) {
  const out: number[] = []
  for (let y = 0; y < WINDOW; y += 1) {
    for (let x = 0; x < WINDOW; x += 1) {
      if (x + 1 < WINDOW) out.push(win[y * WINDOW + x + 1] - win[y * WINDOW + x])
      if (y + 1 < WINDOW) out.push(win[(y + 1) * WINDOW + x] - win[y * WINDOW + x])
    }
  }
  return out
}

/** Zero-mean, unit-norm copy, so brightness and contrast changes cancel out. */
function normalise(values: number[]) {
  const { mean } = stats(values)
  let norm = 0
  const out = values.map((v) => {
    const d = v - mean
    norm += d * d
    return d
  })
  const scale = norm > 0 ? 1 / Math.sqrt(norm) : 0
  return out.map((v) => v * scale)
}

function dot(a: number[], b: number[]) {
  let s = 0
  for (let i = 0; i < a.length; i += 1) s += a[i] * b[i]
  return s
}

export const SHIFTS = [-2, -1, 0, 1, 2]
export const SPANS = [14, 16, 18]

export type PhotoScore = {
  /** max over shifts/zooms of (brightness correlation + edge correlation) / 2, -1..1 */
  score: number
  luma: number
  edges: number
  chromaDistance: number
}

export function comparePhoto(ref: WakePhoto, candidate: number[], candidateChroma: [number, number]): PhotoScore {
  const centre = GRID / 2
  const refWin = view(ref.luma, GRID, centre, centre, WINDOW)
  const refLuma = normalise(refWin)
  const refEdges = normalise(edges(refWin))
  let best: PhotoScore = { score: -1, luma: -1, edges: -1, chromaDistance: 1 }
  const chromaDistance = Math.hypot(ref.chroma[0] - candidateChroma[0], ref.chroma[1] - candidateChroma[1])
  for (const span of SPANS) {
    for (const dy of SHIFTS) {
      for (const dx of SHIFTS) {
        const win = view(candidate, GRID, centre + dx, centre + dy, span)
        const l = dot(refLuma, normalise(win))
        const e = dot(refEdges, normalise(edges(win)))
        const score = (l + e) / 2
        if (score > best.score) best = { score, luma: l, edges: e, chromaDistance }
      }
    }
  }
  return best
}

/** Tuned so that re-shooting the same spot from a step away passes and other rooms don't. */
export const MATCH_SCORE = 0.64
/** Mean colour can't swing further than this (r,g chromaticity), even with a different bulb. */
export const MAX_CHROMA_DISTANCE = 0.09

export type PhotoVerdict =
  { match: true; score: PhotoScore } | { match: false; reason: string; score: PhotoScore | null }

export function judgePhoto(ref: WakePhoto, grid: PhotoGrid): PhotoVerdict {
  if (!isPhotoGrid(grid)) return { match: false, reason: 'Couldn’t read that photo. Try again.', score: null }
  const luma = lumaOf(grid)
  const quality = photoQuality(luma)
  if (!quality.ok) return { match: false, reason: quality.reason, score: null }
  const score = comparePhoto(ref, luma, chromaOf(grid))
  if (score.score >= MATCH_SCORE && score.chromaDistance <= MAX_CHROMA_DISTANCE) return { match: true, score }
  return {
    match: false,
    reason:
      score.score >= MATCH_SCORE ? 'The colours are off. Is that the right spot?' : 'That doesn’t look like your spot.',
    score,
  }
}

/** After this long on the photo step, offer a way out (moved furniture, broken camera). */
export const PHOTO_ESCAPE_MS = 120_000
/** Problems added when the photo step is skipped. */
export const PHOTO_SKIP_PROBLEMS = 4

/**
 * Wait before the next shot after a miss: 3 s per miss, up to 30 s. Snapping
 * random things around the bed until one happens to pass gets slow quickly.
 */
export function photoCooldownMs(misses: number) {
  return Math.min(30_000, Math.max(0, misses) * 3_000)
}
