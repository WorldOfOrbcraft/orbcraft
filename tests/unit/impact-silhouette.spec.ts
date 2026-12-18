import {expect, test} from 'bun:test'
import {rockFieldJob} from '../../src/simulation/impactRock/pixels'
import {blurColumns, blurRows, chamferDown, chamferReference, chamferUp, coverageRows, coverageTable, fullSpans, blankSpans, outsideSeeds} from '../../src/simulation/impactRock/silhouette'
import {rockLevel, rockLook, rockShape} from '../../src/simulation/impactRock'

const same = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false
  return true
}

// The former whole-grid coverage: every edge tested on every sub-row, crossings sorted by Array.prototype.sort.
function coverageReference(outline: ArrayLike<number>, side: number, k: number, c0: number) {
  const cov = new Float32Array(side * side), n = outline.length / 2, SUB = 4, xs: number[] = []
  for (let y = 0; y < side; y++) for (let s = 0; s < SUB; s++) {
    const py = y + (s + .5) / SUB
    xs.length = 0
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const yi = outline[i * 2 + 1] * k + c0, yj = outline[j * 2 + 1] * k + c0
      if ((yi > py) !== (yj > py)) { const xi = outline[i * 2] * k + c0, xj = outline[j * 2] * k + c0; xs.push(xi + (py - yi) / (yj - yi) * (xj - xi)) }
    }
    xs.sort((a, b) => a - b)
    const row = y * side
    for (let q = 0; q + 1 < xs.length; q += 2) {
      const a = Math.max(0, xs[q]), b = Math.min(side, xs[q + 1])
      if (b <= a) continue
      const ia = Math.floor(a), ib = Math.min(side - 1, Math.floor(b))
      if (ia === ib) { cov[row + ia] += (b - a) / SUB; continue }
      cov[row + ia] += (ia + 1 - a) / SUB
      for (let x = ia + 1; x < ib; x++) cov[row + x] += 1 / SUB
      cov[row + ib] += (b - ib) / SUB
    }
  }
  for (let i = 0; i < cov.length; i++) if (cov[i] > 1) cov[i] = 1
  return cov
}

// Outlines that stress the crossing table: rock shapes, a polygon with vertices exactly on sub-row centres, a
// concave comb (four crossings per sub-row), one hanging off the sprite and a sliver thinner than a sub-row.
const outlines = (): [string, number[], number][] => {
  const out: [string, number[], number][] = []
  for (const [seed, id, R] of [[4242, 3, 19], [186, 6, 64], [77, 1, 150], [9001, 12, 2 ** (14 / 3)]]) out.push([`rock ${seed}/${id} R${R}`, Array.from(rockShape(seed, id, rockLevel(R)).outline), R])
  const side = 40, k = side / 2.52, c0 = side / 2, onRow = (py: number) => (py - c0) / k
  out.push(['vertices on sub-row centres', [-.5, onRow(10.125), .5, onRow(10.125), .6, onRow(30.375), 0, onRow(20.625), -.6, onRow(30.375)], side / 2.52])
  const comb: number[] = []
  for (let t = 0; t <= 6; t++) comb.push(-.9 + .3 * t, t & 1 ? -.9 : .2)
  comb.push(.9, .9, -.9, .9)
  out.push(['concave comb', comb, 30])
  out.push(['off the sprite', [-2, -.3, 1.6, -1.5, .4, 2.2], 12])
  out.push(['sliver', [-.8, .1, .8, .1003, .8, .1004, -.8, .1001], 50])
  return out
}

test('banded coverage reproduces the whole-grid coverage bit for bit, in any band split', () => {
  for (const [label, outline, R] of outlines()) {
    const side = Math.ceil(R * 1.26 * 2), k = side / 2.52, c0 = side / 2
    const want = coverageReference(outline, side, k, c0), table = coverageTable(outline, side, k, c0)
    for (const band of [1, 3, 7, side]) {
      const cov = new Float32Array(side * side)
      for (let y = 0; y < side; y += band) coverageRows(table, cov, y, Math.min(side, y + band))
      expect(same(cov, want), `${label} band ${band}`).toBe(true)
    }
  }
})

test('span-limited and banded chamfer sweeps equal the two full passes', () => {
  for (const [label, outline, R] of outlines()) {
    const side = Math.ceil(R * 1.26 * 2), k = side / 2.52, c0 = side / 2
    const cov = coverageReference(outline, side, k, c0), seed = new Uint8Array(side * side)
    for (let i = 0; i < seed.length; i++) seed[i] = cov[i] < .5 ? 1 : 0
    const want = chamferReference(seed, side)
    for (const band of [1, 5, side]) {
      const d = new Float32Array(side * side), sp = blankSpans(side)
      let covered = 0
      for (let y = 0; y < side; y += band) { const y1 = Math.min(side, y + band); covered += outsideSeeds(cov, side, d, sp, y, y1); chamferDown(d, side, sp, y, y1) }
      for (let y = side; y > 0; y -= band) chamferUp(d, side, sp, Math.max(0, y - band), y)
      expect(same(d, want), `${label} band ${band}`).toBe(true)
      expect(covered).toBe(cov.filter(c => c > 0).length)
    }
    // Sparse seeds (the skin case) over the full grid.
    const rim = new Uint8Array(side * side)
    for (let i = 0; i < rim.length; i += 97) rim[i] = 1
    const d = new Float32Array(side * side)
    for (let i = 0; i < d.length; i++) d[i] = rim[i] ? 0 : 1e9
    const all = fullSpans(side)
    for (let y = 0; y < side; y += 4) chamferDown(d, side, all, y, Math.min(side, y + 4))
    for (let y = side; y > 0; y -= 4) chamferUp(d, side, all, Math.max(0, y - 4), y)
    expect(same(d, chamferReference(rim, side)), label + ' sparse').toBe(true)
  }
})

test('banded box blur equals the single-call blur', () => {
  const side = 61, src = new Float32Array(side * side)
  for (let i = 0; i < src.length; i++) src[i] = Math.sin(i * .37) * Math.cos(i * .011)
  for (const r of [1, 2, 9, 70]) {
    const tmpA = new Float32Array(src.length), a = new Float32Array(src.length), tmpB = new Float32Array(src.length), b = new Float32Array(src.length)
    blurRows(src, side, r, tmpA, 0, side); blurColumns(tmpA, side, r, a, 0, side)
    for (let y = 0; y < side; y += 7) blurRows(src, side, r, tmpB, y, Math.min(side, y + 7))
    for (let x = 0; x < side; x += 4) blurColumns(tmpB, side, r, b, x, Math.min(side, x + 4))
    expect(same(a, b), 'r ' + r).toBe(true)
  }
})

test('the job reports the same total work as before and no silhouette step dwarfs a field band', () => {
  // Totals recorded from the former job (one N-unit step each for silhouette, skin and blur).
  const want: Record<string, number> = {'rock-19': 11648, 'rock-60': 110656, 'lava-150': 680556}
  const units: Record<string, number> = {}
  for (const key of Object.keys(want)) {
    const [kind, R] = key.split('-')
    const look = rockLook({material: kind, color: '#386c54', accent: '#9bcf72', shadow: '#1c4035', atmosphere: .65})
    const job = rockFieldJob(rockShape(4242, 3, rockLevel(+R)), look, 4242, +R, 'ts')
    const side = Math.ceil(+R * 1.26 * 2)
    let sum = 0, biggest = 0
    for (let r = job.next(); !r.done; r = job.next()) { sum += r.value; biggest = Math.max(biggest, r.value) }
    units[key] = sum
    // The largest step is now a shading chunk, not a whole-grid N.
    expect(biggest, key).toBeLessThan(side * side)
  }
  expect(units).toEqual(want)
})
