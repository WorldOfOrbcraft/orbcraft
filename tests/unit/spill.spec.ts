import {expect, test} from 'bun:test'
import {connectedOcean, floodFill} from '../../src/terrain/coastEstimate'
import {
  downsampleSpillI16, globalCellIndex, seaMaskAtLevel, spillLevels, spillLevelsI16,
  SPILL_NODATA_I16, SPILL_UNREACHED_I16,
} from '../../src/terrain/spill'
import {lcg} from '../fixtures/random'

// Independent reference: the spill level of a cell is the lowest level L at which a plain
// flood fill from the seeds over cells with elevation <= L reaches it. Integer grids only
// need the distinct elevations as candidate levels.
function referenceByLevels(h: Int16Array, w: number, ht: number, seeds: number[], wrapX: boolean, nodata?: number) {
  const ref = new Int32Array(h.length).fill(SPILL_UNREACHED_I16)
  const levels = [...new Set(h)].filter(v => v !== nodata).sort((a, b) => a - b)
  for (const level of levels) {
    const open = (i: number) => h[i] !== nodata && h[i] <= level
    const {filled} = floodFill(w, ht, open, seeds.filter(open), {wrapX})
    for (let i = 0; i < h.length; i++) if (filled[i] && ref[i] === SPILL_UNREACHED_I16) ref[i] = level
  }
  for (let i = 0; i < h.length; i++) if (h[i] === nodata) ref[i] = SPILL_NODATA_I16
  return ref
}

// Second independent reference with an explicit neighbour list, used for the pole crossing.
function referenceWithPoles(h: Int16Array, w: number, ht: number, seeds: number[]) {
  const nb = (i: number) => {
    const x = i % w, y = (i - x) / w, out = [y * w + (x + w - 1) % w, y * w + (x + 1) % w]
    out.push(y > 0 ? i - w : (x + w / 2) % w)
    out.push(y < ht - 1 ? i + w : (ht - 1) * w + (x + w / 2) % w)
    return out
  }
  const ref = new Int32Array(h.length).fill(SPILL_UNREACHED_I16)
  for (const level of [...new Set(h)].sort((a, b) => a - b)) {
    const seen = new Uint8Array(h.length), stack = seeds.filter(s => h[s] <= level)
    for (const s of stack) seen[s] = 1
    while (stack.length) {
      const c = stack.pop()!
      if (ref[c] === SPILL_UNREACHED_I16) ref[c] = level
      for (const m of nb(c)) if (!seen[m] && h[m] <= level) { seen[m] = 1; stack.push(m) }
    }
  }
  return ref
}

function randomGrid(seed: number, w: number, ht: number, range = 40) {
  const r = lcg(seed)
  return Int16Array.from({length: w * ht}, () => Math.floor(r() * range) - range / 2)
}

test('integer bucket queue matches multi-level flood fill on random grids with and without wrap', () => {
  for (let trial = 0; trial < 40; trial++) {
    const w = 3 + trial % 9, ht = 2 + (trial * 7) % 8, h = randomGrid(trial + 1, w, ht, 6 + trial)
    const before = h.slice()
    const seeds = [0, (w * ht) >> 1, w * ht - 1].filter((v, i, a) => a.indexOf(v) === i)
    for (const wrapX of [true, false]) {
      const {spill, reached} = spillLevelsI16(h, w, ht, {seeds, wrapX})
      expect(Array.from(spill)).toEqual(Array.from(referenceByLevels(h, w, ht, seeds, wrapX)))
      expect(reached).toBe(w * ht)
      for (let i = 0; i < h.length; i++) expect(spill[i]).toBeGreaterThanOrEqual(h[i])
      // Float heap path gives the same answer.
      expect(Array.from(spillLevels(Float32Array.from(h), w, ht, {seeds, wrapX}).spill)).toEqual(Array.from(spill))
    }
    expect(h).toEqual(before)
  }
})

test('without wrap the masks agree with the existing connectedOcean estimate at every level', () => {
  const w = 17, ht = 11, h = randomGrid(99, w, ht, 30), seeds = [3 * w + 4]
  h[seeds[0]] = -20
  const {spill} = spillLevelsI16(h, w, ht, {seeds, wrapX: false})
  for (let level = -20; level <= 10; level++) {
    const {ocean} = connectedOcean(h, w, ht, level, seeds)
    expect(Array.from(seaMaskAtLevel(spill, level))).toEqual(Array.from(ocean))
  }
})

test('pole crossing matches an explicit-neighbour reference', () => {
  for (let trial = 0; trial < 20; trial++) {
    const w = 2 * (2 + trial % 6), ht = 2 + trial % 5, h = randomGrid(500 + trial, w, ht, 12)
    const seeds = [w * ht - 1 - (trial % w)]
    const {spill} = spillLevelsI16(h, w, ht, {seeds, crossPoles: true})
    expect(Array.from(spill)).toEqual(Array.from(referenceWithPoles(h, w, ht, seeds)))
    expect(Array.from(spillLevels(h, w, ht, {seeds, crossPoles: true}).spill)).toEqual(Array.from(spill))
  }
  // A polar gap: the only water route between two halves of the top row goes over the pole cell pair.
  const w = 8, ht = 3, h = new Int16Array(w * ht).fill(50)
  h[1] = -5; h[5] = -5; h[2 * w + 1] = -10; h[w + 1] = -5
  const off = spillLevelsI16(h, w, ht, {seeds: [2 * w + 1]}).spill
  const on = spillLevelsI16(h, w, ht, {seeds: [2 * w + 1], crossPoles: true}).spill
  expect(off[5]).toBe(50)
  expect(on[5]).toBe(-5)
  expect(() => spillLevelsI16(new Int16Array(9), 3, 3, {seeds: [0], crossPoles: true})).toThrow('even')
})

test('closed depressions take the level of their outlet, not their floor', () => {
  // A basin floored at -400 m behind a +30 m rim, beside an ocean at -3000 m.
  const w = 12, ht = 9, h = new Int16Array(w * ht).fill(100)
  for (let y = 0; y < ht; y++) for (let x = 0; x < 3; x++) h[y * w + x] = -3000
  for (let y = 2; y < 7; y++) for (let x = 6; x < 10; x++) h[y * w + x] = y === 4 && x === 7 ? -400 : -50
  for (let y = 3; y < ht; y++) h[y * w + 3] = 120 // coast wall with a gap at y 0-2
  for (let x = 3; x < 6; x++) h[1 * w + x] = 30 // the outlet sill
  for (let x = 6; x < 10; x++) h[1 * w + x] = 30
  const {spill} = spillLevelsI16(h, w, ht, {seeds: [4 * w], wrapX: false})
  expect(spill[4 * w + 7]).toBe(30)
  expect(spill[4 * w + 1]).toBe(-3000)
  expect(seaMaskAtLevel(spill, 0)[4 * w + 7]).toBe(0)
  expect(seaMaskAtLevel(spill, 30)[4 * w + 7]).toBe(1)
})

test('the antimeridian joins the first and last column', () => {
  const w = 10, ht = 3, h = new Int16Array(w * ht).fill(500)
  h[w] = -100; h[2 * w - 1] = -1 // channel crossing the dateline in row 1
  const wrap = spillLevelsI16(h, w, ht, {seeds: [w]}).spill
  const flat = spillLevelsI16(h, w, ht, {seeds: [w], wrapX: false}).spill
  expect(wrap[2 * w - 1]).toBe(-1)
  expect(flat[2 * w - 1]).toBe(500)
  expect(globalCellIndex(180, 0, 360, 180)).toBe(globalCellIndex(-180, 0, 360, 180))
  expect(globalCellIndex(-180, 90, 360, 180)).toBe(0)
  expect(globalCellIndex(179.999, -90, 360, 180)).toBe(360 * 180 - 1)
})

test('missing data blocks water and can isolate cells', () => {
  const w = 6, ht = 3, ND = SPILL_NODATA_I16, h = new Int16Array(w * ht).fill(-10)
  for (let y = 0; y < ht; y++) h[y * w + 2] = ND, h[y * w + 4] = ND
  const {spill, nodata, reached} = spillLevelsI16(h, w, ht, {seeds: [0], nodata: ND, wrapX: false})
  expect(nodata).toBe(6)
  expect(reached).toBe(6)
  expect(spill[3]).toBe(SPILL_UNREACHED_I16)
  expect(spill[2]).toBe(ND)
  expect(Array.from(spill)).toEqual(Array.from(referenceByLevels(h, w, ht, [0], false, ND)))
  const f = spillLevels(Float32Array.from(h, v => v === ND ? NaN : v), w, ht, {seeds: [0], wrapX: false}).spill
  expect(Number.isNaN(f[2])).toBe(true)
  expect(f[3]).toBe(Infinity)
  expect(seaMaskAtLevel(spill, 1000)[3]).toBe(0)
  expect(() => spillLevelsI16(h, w, ht, {seeds: [2], nodata: ND})).toThrow('missing')
  expect(() => spillLevelsI16(h, w, ht, {seeds: []})).toThrow('seed')
  expect(() => spillLevelsI16(new Int16Array([32767]), 1, 1, {seeds: [0]})).toThrow('range')
})

test('seed components equal seeding every deep cell joined to the seeds', () => {
  for (let trial = 0; trial < 15; trial++) {
    const w = 14, ht = 8, h = randomGrid(900 + trial, w, ht, 60), seed = 5 * w + 3
    h[seed] = -30
    const t = -12
    const clamped = spillLevelsI16(h, w, ht, {seeds: [seed], seedComponentMaxM: t}).spill
    const {filled} = floodFill(w, ht, i => h[i] <= t, [seed], {wrapX: true})
    const component = [...filled.keys()].filter(i => filled[i])
    const direct = spillLevelsI16(h, w, ht, {seeds: component}).spill
    expect(Array.from(clamped)).toEqual(Array.from(direct))
    const plain = spillLevelsI16(h, w, ht, {seeds: [seed]}).spill
    for (let i = 0; i < h.length; i++) if (plain[i] > t) expect(clamped[i]).toBe(plain[i])
    expect(Array.from(spillLevels(h, w, ht, {seeds: [seed], seedComponentMaxM: t}).spill)).toEqual(Array.from(clamped))
  }
  expect(() => spillLevelsI16(new Int16Array([5, -5]), 2, 1, {seeds: [0], seedComponentMaxM: 0})).toThrow('above')
})

test('block lower-median downsampling keeps spill >= elevation and skips missing cells', () => {
  const w = 40, ht = 20, h = randomGrid(7, w, ht, 400)
  h[0] = SPILL_NODATA_I16
  for (let i = 0; i < 100; i++) h[2 * w + 30 + (i % 10) + Math.floor(i / 10) * w] = SPILL_NODATA_I16 // not all inside one block
  for (let y = 10; y < 20; y++) for (let x = 0; x < 10; x++) h[y * w + x] = SPILL_NODATA_I16
  const {spill} = spillLevelsI16(h, w, ht, {seeds: [5 * w + 5], nodata: SPILL_NODATA_I16})
  const out = downsampleSpillI16(h, spill, w, ht, 10)
  expect([out.width, out.height]).toEqual([4, 2])
  expect(out.elevation[4]).toBe(SPILL_NODATA_I16)
  expect(out.spill[4]).toBe(SPILL_NODATA_I16)
  for (let i = 0; i < 8; i++) if (i !== 4) expect(out.spill[i]).toBeGreaterThanOrEqual(out.elevation[i])
  // Block (1, 0): lower median of its 100 values.
  const block: number[] = []
  for (let y = 0; y < 10; y++) for (let x = 10; x < 20; x++) block.push(h[y * w + x])
  block.sort((a, b) => a - b)
  expect(out.elevation[1]).toBe(block[49])
  expect(() => downsampleSpillI16(h, spill, w, ht, 3)).toThrow('divide')
})
