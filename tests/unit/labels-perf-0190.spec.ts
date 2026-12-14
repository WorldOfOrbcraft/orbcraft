import {expect, test} from 'bun:test'
import {geoOrthographic} from 'd3-geo'
import {geoMollweide} from 'd3-geo-projection'
import {graticule} from '../../src/guides/index.ts'
import {
  createLabelLayoutCache, graticuleLabelRequests, layoutLabels, pointLabelCandidates, POINTS_FIRST, regionLabelAnchors, regionLabelCandidates,
  shrinkOrShift, visibleRegionLabelCandidates, withFallbacks,
} from '../../src/labels/index.ts'

// 0.19.0 lib-labels (docs/labels-0190.md): benchmarks, printed for the docs. Medians; sequences run alternately three
// times so that a busy machine slows each alike.
const generator = (seed: number) => () => {seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296}
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1]
const p95 = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length * 0.95)]
const round = (v: number) => +v.toFixed(3)

for (const [scene, spread] of [['spread over 4× the canvas', 2], ['on 1.2× the canvas (dense)', 1.2]] as const) test(`10,000 labels ${scene}, panned over 60 frames: per-frame layout, full against the cache`, () => {
  const W = 1600, H = 1000, random = generator(5)
  const points = Array.from({length: 10000}, (_, i) => ({id: i, x: (random() * spread - (spread - 1) / 2) * W, y: (random() * spread - (spread - 1) / 2) * H, w: 20 + 60 * random(), rank: i % 7}))
  // The frames' requests, built beforehand (the same for every method): a drag of 6 px across and 2.5 px down a frame.
  const frames = Array.from({length: 61}, (_, f) => points.map(p => ({kind: 'point', priority: p.rank, width: p.w, height: 12,
    candidates: pointLabelCandidates(p.x - 6 * f, p.y - 2.5 * f, p.w, 12), data: p.id})))
  const options = {width: W, height: H, order: POINTS_FIRST}
  const runs: Record<string, number[]> = {full: [], incremental: [], sticky: [], stickyEvery4: []}, placed = {full: 0, incremental: 0, sticky: 0, stickyEvery4: 0}
  const sequence = (name: string) => {
    const cache = name === 'full' ? null : createLabelLayoutCache({key: r => r.data, interaction: name === 'incremental' ? {} : {mode: 'sticky', every: name === 'stickyEvery4' ? 4 : 0}})
    if (cache) cache.layout(frames[0], options)
    const times = []
    let count = 0
    for (let f = 1; f <= 60; f++) {
      const t = performance.now()
      const out = cache ? cache.layout(frames[f], {...options, interacting: true}) : layoutLabels(frames[f], options)
      times.push(performance.now() - t)
      count += out.length
    }
    placed[name as keyof typeof placed] = count / 60
    return times
  }
  for (const name of Object.keys(runs)) sequence(name)
  for (let round = 0; round < 5; round++) for (const name of Object.keys(runs)) runs[name as keyof typeof runs].push(...sequence(name))
  const rows = Object.entries(runs).map(([name, times]) => ({scene, method: name, medianMs: round(median(times)), p95Ms: round(p95(times)), labelsPerFrame: Math.round(placed[name as keyof typeof placed])}))
  console.log(JSON.stringify(rows, null, 1))
  const full = median(runs.full), incremental = median(runs.incremental), sticky = median(runs.sticky)
  // Loose bounds (other processes share the machine); the docs give the medians.
  expect(incremental).toBeLessThan(full)
  expect(sticky * 1.3).toBeLessThan(full)
  expect(placed.incremental / placed.full).toBeGreaterThan(0.93)
}, 300000)

test('graticule options: limb and convergence tests cost little; fallbacks and visible-region poles in numbers', () => {
  const W = 1200, H = 800, lines = graticule({step: [10, 10]}), measure = (t: string): [number, number] => [t.length * 7, 12], rows = []
  const time = (fn: () => void, runs = 21) => {fn(); const out = []; for (let k = 0; k < runs; k++) {const t = performance.now(); fn(); out.push(performance.now() - t)} return median(out)}
  for (const [name, projection] of [['orthographic', geoOrthographic().scale(360).translate([W / 2, H / 2]).rotate([20, -30])], ['mollweide', geoMollweide().fitSize([W, H], {type: 'Sphere'})]] as const) {
    const extent: [[number, number], [number, number]] = [[0, 0], [W, H]]
    const old = time(() => graticuleLabelRequests(lines, projection, {measure, extent, limb: false, convergence: false}))
    const now = time(() => graticuleLabelRequests(lines, projection, {measure, extent}))
    const split = time(() => graticuleLabelRequests(lines, projection, {measure, extent, edges: 'split'}))
    rows.push({what: `graticuleLabelRequests 10° on ${name}`, before: round(old), after: round(now), split: round(split)})
    expect(now).toBeLessThan(old * 3 + 1)
  }
  // 2,000 region labels on 1,200 × 800, crowded: the share placed with and without fallbacks, and the time.
  const random = generator(9)
  const regions = Array.from({length: 2000}, () => {
    const w = 30 + 50 * random(), x = random() * W, y = random() * H
    return {kind: 'region', width: w, height: 12, candidates: [x, y, 0, x + 10, y, 1, x, y + 8, 2]}
  })
  const variants = regions.map(r => withFallbacks(r, shrinkOrShift(12)))
  let plain = 0, fallen = 0
  const before = time(() => {plain = layoutLabels(regions, {width: W, height: H}).length}, 9)
  const after = time(() => {fallen = layoutLabels(variants, {width: W, height: H}).length}, 9)
  const wrap = time(() => regions.map(r => withFallbacks(r, shrinkOrShift(12))), 9)
  rows.push({what: '2,000 crowded region labels, 3 candidates', before: round(before), after: round(after), placedBefore: plain, placedAfter: fallen, withFallbacksMs: round(wrap)})
  expect(fallen).toBeGreaterThan(plain)
  // A region of 4,000 vertices zoomed in on: its anchors (once) against the visible pole (each frame).
  const ring = []
  for (let k = 0; k < 4000; k++) {const a = -2 * Math.PI * k / 4000, r = 30 + 4 * Math.sin(13 * a); ring.push([r * Math.cos(a), r * Math.sin(a) * 0.8])}
  ring.push(ring[0])
  const region = {type: 'Polygon' as const, coordinates: [ring]}
  const projection = geoOrthographic().scale(1500).translate([W / 2, H / 2]).rotate([-20, -15])
  const anchors = time(() => regionLabelAnchors(region), 9)
  const fromAnchors = regionLabelCandidates(regionLabelAnchors(region), projection, 80, 14)
  let placedAnchors = 0
  for (let c = 0; c < fromAnchors.length; c += 3) if (fromAnchors[c] > 40 && fromAnchors[c] < W - 40 && fromAnchors[c + 1] > 7 && fromAnchors[c + 1] < H - 7) placedAnchors++
  const visible = time(() => visibleRegionLabelCandidates(region, projection, [W, H], 80, 14), 9)
  rows.push({what: 'region of 4,000 vertices, zoomed in', anchorsOnceMs: round(anchors), anchorCandidatesOnCanvas: placedAnchors,
    visiblePerFrameMs: round(visible), visibleCandidates: visibleRegionLabelCandidates(region, projection, [W, H], 80, 14).length / 3})
  console.log(JSON.stringify(rows, null, 1))
}, 300000)
