import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import {
  comparePhoto,
  chromaOf,
  GRID,
  isPhotoGrid,
  isWakePhoto,
  judgePhoto,
  lumaOf,
  MATCH_SCORE,
  photoCooldownMs,
  photoQuality,
  registerPhoto,
  type PhotoGrid,
} from '../app/src/wake/photo.ts'

function unpack(hex: string): PhotoGrid {
  const r: number[] = []
  const g: number[] = []
  const b: number[] = []
  for (let i = 0; i < hex.length; i += 6) {
    r.push(parseInt(hex.slice(i, i + 2), 16))
    g.push(parseInt(hex.slice(i + 2, i + 4), 16))
    b.push(parseInt(hex.slice(i + 4, i + 6), 16))
  }
  return { size: GRID, r, g, b }
}

const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures-photo.json', import.meta.url), 'utf8')) as {
  refs: string[]
  cases: { kind: 'pos' | 'neg'; ref: number; grid: string }[]
}

/** Deterministic "room": a few soft blobs and hard edges, rendered as a block-averaged grid. */
function scene(seed: number) {
  let s = seed >>> 0
  const rand = () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32
  const blobs = Array.from({ length: 10 }, () => ({
    x: rand(),
    y: rand(),
    r: 0.03 + rand() * 0.12,
    v: rand() * 220 - 110,
  }))
  const edges = Array.from({ length: 3 }, () => ({ x: rand(), y: rand(), a: rand() * Math.PI, v: rand() * 120 - 60 }))
  return (x: number, y: number) => {
    let v = 120
    for (const e of edges) if ((x - e.x) * Math.cos(e.a) + (y - e.y) * Math.sin(e.a) > 0) v += e.v
    for (const b of blobs) v += b.v * Math.exp(-((x - b.x) ** 2 + (y - b.y) ** 2) / (b.r * b.r))
    return v
  }
}

function render(
  field: (x: number, y: number) => number,
  opts: { dx?: number; dy?: number; zoom?: number; gain?: number; offset?: number; tint?: number } = {},
): PhotoGrid {
  const { dx = 0, dy = 0, zoom = 1, gain = 1, offset = 0, tint = 1 } = opts
  const r: number[] = []
  const g: number[] = []
  const b: number[] = []
  for (let gy = 0; gy < GRID; gy += 1) {
    for (let gx = 0; gx < GRID; gx += 1) {
      let sum = 0
      for (let sy = 0; sy < 4; sy += 1)
        for (let sx = 0; sx < 4; sx += 1) {
          const u = 0.5 + ((gx + (sx + 0.5) / 4) / GRID - 0.5) * 0.6 * zoom + dx
          const v = 0.5 + ((gy + (sy + 0.5) / 4) / GRID - 0.5) * 0.6 * zoom + dy
          sum += field(u, v)
        }
      const l = Math.max(0, Math.min(255, (sum / 16) * gain + offset))
      r.push(Math.round(Math.min(255, l * tint)))
      g.push(Math.round(l))
      b.push(Math.round(Math.min(255, l / tint)))
    }
  }
  return { size: GRID, r, g, b }
}

test('photo: same spot re-shot a step away, in other light, still matches', () => {
  for (let seed = 1; seed <= 12; seed += 1) {
    const ref = registerPhoto(render(scene(seed)), 'Kitchen', null, 0)
    assert.ok(ref, `seed ${seed} registers`)
    const again = render(scene(seed), { dx: 0.02, dy: -0.015, zoom: 1.06, gain: 0.7, offset: 15, tint: 1.04 })
    const verdict = judgePhoto(ref, again)
    assert.equal(verdict.match, true, `seed ${seed}: ${JSON.stringify(verdict.score)}`)
  }
})

test('photo: a different room does not match', () => {
  let accepted = 0
  for (let seed = 1; seed <= 12; seed += 1) {
    const ref = registerPhoto(render(scene(seed)), 'Kitchen', null, 0)!
    for (let other = 100; other < 104; other += 1)
      if (judgePhoto(ref, render(scene(seed * 31 + other))).match) accepted += 1
  }
  assert.ok(accepted <= 1, `accepted ${accepted} of 48 strangers`)
})

test('photo: real-photo fixture (same pipeline as PhotoPrint.kt)', () => {
  const refs = fixture.refs.map((hex) => registerPhoto(unpack(hex), 'Spot', null, 0))
  assert.ok(refs.every(Boolean))
  for (const c of fixture.cases) {
    const verdict = judgePhoto(refs[c.ref]!, unpack(c.grid))
    assert.equal(verdict.match, c.kind === 'pos', `${c.kind} case for ref ${c.ref}: ${JSON.stringify(verdict.score)}`)
  }
})

test('photo: dark, blank and malformed photos are refused, at registration and at the alarm', () => {
  const dark = render(() => 8)
  const flat = render(() => 140)
  assert.equal(photoQuality(lumaOf(dark)).ok, false)
  assert.equal(photoQuality(lumaOf(flat)).ok, false)
  assert.equal(registerPhoto(dark, 'x', null, 0), null)
  assert.equal(registerPhoto(flat, 'x', null, 0), null)
  assert.equal(registerPhoto({ size: 10, r: [], g: [], b: [] }, 'x', null, 0), null)
  assert.equal(isPhotoGrid({ size: GRID, r: [1], g: [1], b: [1] }), false)
  const ref = registerPhoto(render(scene(5)), '  ', 'file:///x.jpg', 7)!
  assert.equal(ref.label, 'My wake-up spot')
  assert.equal(ref.uri, 'file:///x.jpg')
  // A finger over the lens at the alarm is "too dark", not a mismatch.
  const blocked = judgePhoto(ref, dark)
  assert.equal(blocked.match, false)
  assert.match(blocked.match ? '' : blocked.reason, /dark/i)
})

test('photo: matching is lighting-invariant but not colour-blind', () => {
  const ref = registerPhoto(render(scene(9)), 'Hall', null, 0)!
  const dim = render(scene(9), { gain: 0.45, offset: 20 })
  assert.ok(comparePhoto(ref, lumaOf(dim), chromaOf(dim)).score > 0.95)
  const red = render(scene(9), { tint: 1.6 })
  const verdict = judgePhoto(ref, red)
  assert.equal(verdict.match, false)
  assert.ok(verdict.score && verdict.score.score >= MATCH_SCORE, 'shape matches, colour does not')
})

test('photo: cooldown grows with each miss and caps at 30 s', () => {
  assert.equal(photoCooldownMs(0), 0)
  assert.equal(photoCooldownMs(1), 3000)
  assert.equal(photoCooldownMs(4), 12000)
  assert.equal(photoCooldownMs(50), 30000)
  assert.equal(photoCooldownMs(-2), 0)
})

test('stored photos are validated before use', () => {
  const grid = storageGrid()
  const photo = registerPhoto(grid, '  ', 'file:///x.jpg', 5)
  assert.ok(photo)
  assert.equal(photo.label, 'My wake-up spot')
  assert.ok(isWakePhoto(JSON.parse(JSON.stringify(photo))))
  assert.equal(isWakePhoto(null), false)
  assert.equal(isWakePhoto({ ...photo, luma: photo.luma.slice(1) }), false)
  assert.equal(isWakePhoto({ ...photo, luma: photo.luma.map(() => Number.NaN) }), false)
  assert.equal(isWakePhoto({ ...photo, chroma: [0.3] }), false)
  // A flat grey frame can't be registered: nothing to recognise.
  const flat = { size: GRID, r: grid.r.map(() => 120), g: grid.g.map(() => 120), b: grid.b.map(() => 120) }
  assert.equal(registerPhoto(flat, 'x', null, 0), null)
})

function storageGrid(): PhotoGrid {
  const r: number[] = []
  const g: number[] = []
  const b: number[] = []
  for (let i = 0; i < GRID * GRID; i++) {
    const x = i % GRID
    const y = Math.floor(i / GRID)
    r.push(40 + ((x * 11 + y * 3) % 180))
    g.push(60 + ((x * 5 + y * 13) % 150))
    b.push(30 + ((x * 7 + y * 17) % 160))
  }
  return { size: GRID, r, g, b }
}
