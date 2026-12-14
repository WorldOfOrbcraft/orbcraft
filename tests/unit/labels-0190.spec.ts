import {expect, test} from 'bun:test'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {geoArea, geoEquirectangular, geoOrthographic} from 'd3-geo'
import {geoMollweide} from 'd3-geo-projection'
import {graticule} from '../../src/guides/index.ts'
import {
  createLabelLayoutCache, curvedLabelCandidates, graticuleLabelRequests, graticuleProjectionCache, labelProjector, labelVariant, layoutLabels, pointLabelCandidates,
  piecePole, POINTS_FIRST, regionLabelAnchors, regionLabelCandidates, shrinkOrShift, visibleRegionLabelCandidates, visibleRegionPieces, withFallbacks,
} from '../../src/labels/index.ts'

// 0.19.0 lib-labels (docs/labels-0190.md).
const root = fileURLToPath(new URL('../../', import.meta.url))
const generator = (seed: number) => () => {seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296}
const W = 1200, H = 800

/** Every box on the canvas less padding, and at least `gap` from every other (the layout's own rules). */
function expectValid(placed: import('../../src/labels/layout').PlacedLabel<unknown>[], {width = W, height = H, padding = 2, gap = 2} = {}) {
  for (const {box: [l, t, r, b]} of placed) {
    expect(l).toBeGreaterThanOrEqual(padding - 1e-9); expect(t).toBeGreaterThanOrEqual(padding - 1e-9)
    expect(r).toBeLessThanOrEqual(width - padding + 1e-9); expect(b).toBeLessThanOrEqual(height - padding + 1e-9)
  }
  const boxes = placed.map(p => p.box).sort((a, b) => a[0] - b[0])
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length && boxes[j][0] < boxes[i][2] + gap; j++) {
    const a = boxes[i], b = boxes[j]
    const overlap = a[0] - gap < b[2] && a[2] + gap > b[0] && a[1] - gap < b[3] && a[3] + gap > b[1]
    expect(overlap).toBe(false)
  }
}

/** A world of labelled points in a plane twice the canvas, seen through a camera offset by (ox, oy). */
function world(n: number, seed = 7) {
  const random = generator(seed)
  return Array.from({length: n}, (_, i) => ({id: 'p' + i, x: random() * 2 * W - W / 2, y: random() * 2 * H - H / 2, w: 20 + 60 * random(), rank: Math.floor(random() * 5)}))
}
const frameOf = (points: { id: string; x: number; y: number; w: number; rank: number; }[], ox: number, oy: number) => points.map(p => ({kind: 'point', priority: p.rank, width: p.w, height: 12,
  candidates: pointLabelCandidates(p.x - ox, p.y - oy, p.w, 12), data: p.id}))

test('cache: still frames are exactly layoutLabels; a frame with nothing moved keeps every label and lays out none', () => {
  const points = world(3000), cache = createLabelLayoutCache({key: r => r.data})
  const requests = frameOf(points, 0, 0), options = {width: W, height: H, order: POINTS_FIRST}
  const a = cache.layout(requests, options), b = layoutLabels(requests, options)
  expect(a.map(p => [p.index, p.candidate])).toEqual(b.map(p => [p.index, p.candidate]))
  expect(cache.stats.mode).toBe('full')
  const again = cache.layout(frameOf(points, 0, 0), {...options, interacting: true})
  expect(cache.stats).toMatchObject({mode: 'incremental' as const, shift: [0, 0], kept: a.length, laidOut: 0, placed: a.length})
  expect(new Map(again.map(p => [p.request.data, p.candidate]))).toEqual(new Map(a.map(p => [p.request.data, p.candidate])))
})

test('cache: a pan of 60 frames keeps labels where they were, lays out only what came in, and nothing overlaps', () => {
  const points = world(4000), cache = createLabelLayoutCache({key: r => r.data})
  const options = {width: W, height: H, order: POINTS_FIRST}
  let previous = new Map(cache.layout(frameOf(points, 0, 0), options).map(p => [p.request.data, p.candidate]))
  let totalKept = 0, totalLaid = 0, totalPlaced = 0, fullPlaced = 0
  for (let f = 1; f <= 60; f++) {
    const ox = 7.25 * f, oy = -3.5 * f, requests = frameOf(points, ox, oy)
    const placed = cache.layout(requests, {...options, interacting: true})
    expect(cache.stats.mode).toBe('incremental')
    expect(cache.stats.shift![0]).toBeCloseTo(-7.25, 9); expect(cache.stats.shift![1]).toBeCloseTo(3.5, 9)
    expectValid(placed)
    // A label on the canvas in both frames keeps its candidate unless it left the canvas.
    for (const p of placed) {
      const c = previous.get(p.request.data)
      if (c === undefined || c === p.candidate) continue
      // Moved: its old candidate's box now leaves the canvas.
      const x = p.request.candidates[3 * c], y = p.request.candidates[3 * c + 1], w = p.request.width / 2, h = p.request.height / 2
      expect(x - w >= 2 && x + w <= W - 2 && y - h >= 2 && y + h <= H - 2).toBe(false)
    }
    totalKept += cache.stats.kept; totalLaid += cache.stats.laidOut; totalPlaced += placed.length
    fullPlaced += layoutLabels(requests, options).length
    previous = new Map(placed.map(p => [p.request.data, p.candidate]))
  }
  // Most labels are kept; few requests are laid out again; about as many labels as a full layout places.
  expect(totalKept / totalPlaced).toBeGreaterThan(0.85)
  expect(totalLaid / (60 * 4000)).toBeLessThan(0.25)
  expect(totalPlaced / fullPlaced).toBeGreaterThan(0.93)
  // At rest the map is the full layout again.
  const rest = cache.layout(frameOf(points, 7.25 * 60, -3.5 * 60), options)
  expect(rest.length).toBe(layoutLabels(frameOf(points, 7.25 * 60, -3.5 * 60), options).length)
})

test('cache: labels that come onto the canvas get places; a label whose neighbour left takes the room', () => {
  // Two labels that want one place; the first wins. Pan until the winner leaves: the other takes its place.
  const make = (ox: number) => [
    {kind: 'point' as const, priority: 2, width: 40, height: 12, candidates: [30 - ox, 100, 0], data: 'a'},
    {kind: 'point' as const, priority: 1, width: 40, height: 12, candidates: [60 - ox, 100, 0], data: 'b'},
    {kind: 'point' as const, priority: 0, width: 40, height: 12, candidates: [W + 60 - ox, 300, 0], data: 'c'},
  ]
  const cache = createLabelLayoutCache({key: r => r.data}), options = {width: W, height: H}
  expect(cache.layout(make(0), options).map(p => p.request.data)).toEqual(['a'])
  const after = cache.layout(make(30), {...options, interacting: true})
  expect(after.map(p => p.request.data).sort()).toEqual(['b'])
  const later = cache.layout(make(130), {...options, interacting: true})
  expect(later.map(p => p.request.data).sort()).toEqual(['c'])
  expect(cache.stats.kept).toBe(0)
})

test('cache: without a common offset (a globe turns) the layout is the full one; sticky keeps candidates and places nothing new', () => {
  const random = generator(3), points = Array.from({length: 800}, (_, i) => ({id: i, lon: random() * 360 - 180, lat: Math.asin(2 * random() - 1) * 180 / Math.PI}))
  const frame = (rotate: number) => {
    const projection = geoOrthographic().scale(380).translate([W / 2, H / 2]).rotate([rotate, -20]), to = labelProjector(projection)
    return points.flatMap(p => {const at = to([p.lon, p.lat]); return at ? [{kind: 'point', width: 30, height: 12, candidates: pointLabelCandidates(at[0], at[1], 30, 12), data: p.id}] : []})
  }
  const cache = createLabelLayoutCache({key: r => r.data, interaction: {mode: 'incremental'}}), options = {width: W, height: H}
  cache.layout(frame(0), options)
  const turned = frame(4), placed = cache.layout(turned, {...options, interacting: true})
  expect(cache.stats.mode).toBe('full')
  expect(placed.map(p => [p.index, p.candidate])).toEqual(layoutLabels(turned, options).map(p => [p.index, p.candidate]))
  // Sticky: the same candidates, a subset of the labels, nothing overlapping.
  const before = new Map(placed.map(p => [p.request.data, p.candidate]))
  const stuck = cache.layout(frame(6), {...options, interacting: true, mode: 'sticky'})
  expect(cache.stats.mode).toBe('sticky')
  expectValid(stuck)
  for (const p of stuck) expect(before.get(p.request.data)).toBe(p.candidate)
  expect(stuck.length).toBeGreaterThan(before.size * 0.8)
  // Then an incremental frame tries the left-out labels again (they were not tried with all candidates).
  const next = cache.layout(frame(6), {...options, interacting: true})
  expect(cache.stats.mode).toBe('incremental')
  expect(next.length).toBeGreaterThanOrEqual(stuck.length)
  expectValid(next)
})

test('cache: interaction skips categories, and sticky with `every` lays out every n-th frame', () => {
  const points = world(500)
  const lines = graticule({step: [30, 30]}), projection = geoEquirectangular().fitSize([W, H], {type: 'Sphere'})
  const cache = createLabelLayoutCache({key: (r, i) => (r.data as {text?: string} | undefined)?.text ?? r.data, interaction: {mode: 'sticky', skip: ['graticule'], every: 3}})
  expect(cache.skips('graticule', true)).toBe(true)
  expect(cache.skips('graticule', false)).toBe(false)
  expect(cache.skips('point', true)).toBe(false)
  const all = (ox: number) => [...frameOf(points, ox, 0), ...graticuleLabelRequests(lines, projection, {measure: t => [t.length * 7, 12], extent: [[0, 0], [W, H]]})]
  const first = cache.layout(all(0), {width: W, height: H, order: POINTS_FIRST})
  expect(first.some(p => p.request.kind === 'graticule')).toBe(true)
  const modes = []
  for (let f = 1; f <= 6; f++) {
    const placed = cache.layout(all(f * 3), {width: W, height: H, order: POINTS_FIRST, interacting: true})
    expect(placed.some(p => p.request.kind === 'graticule')).toBe(false)
    expect(cache.stats.skipped).toBeGreaterThan(0)
    modes.push(cache.stats.mode)
  }
  expect(modes).toEqual(['sticky', 'sticky', 'incremental', 'sticky', 'sticky', 'incremental'])
})

test('cache: keep-out rectangles stay on the canvas while labels move; kept labels never cross them', () => {
  const points = world(3000, 11), keepOut: [number, number, number, number][] = [[0, 0, 300, 120], [W - 200, H - 60, W, H]]
  const cache = createLabelLayoutCache({key: r => r.data}), options = {width: W, height: H, keepOut}
  cache.layout(frameOf(points, 0, 0), options)
  for (let f = 1; f <= 20; f++) {
    const placed = cache.layout(frameOf(points, -9 * f, -5 * f), {...options, interacting: true})
    for (const {box} of placed) for (const k of keepOut) expect(box[0] < k[2] && box[2] > k[0] && box[1] < k[3] && box[3] > k[1]).toBe(false)
    expectValid(placed)
  }
})

test('fallbacks (#118): a crowded label moves, then shrinks, before it is given up; labelVariant says which', () => {
  // A blocker at the label's own place; the label 20×10 wants the same centre.
  const blocker = {kind: 'region' as const, priority: 9, width: 60, height: 14, candidates: [200, 200, 0], data: 'blocker'}
  const label = {kind: 'region' as const, width: 40, height: 12, candidates: [200, 214, 0], data: 'label'}
  expect(layoutLabels([blocker, label], {width: W, height: H}).map(p => p.request.data)).toEqual(['blocker'])
  const withMoves = withFallbacks(label, shrinkOrShift(12, {shift: 6}))
  const placed = layoutLabels([blocker, withMoves], {width: W, height: H})
  expect(placed.map(p => p.request.data)).toEqual(['blocker', 'label'])
  const variant = labelVariant(placed[1])
  expect(variant).toMatchObject({candidate: 0, scale: 1, dy: 6})
  expectValid(placed)
  // No room to move (shift 0, only scales): it shrinks to fit a gap 30 px wide.
  const walls: [number, number, number, number][] = [[0, 0, 185, H], [215, 0, W, H]]
  const shrinking = withFallbacks({...label, candidates: [200, 400, 0]}, shrinkOrShift(12, {shift: 0, scales: [0.85, 0.6]}))
  const fit = layoutLabels([shrinking], {width: W, height: H, keepOut: walls, gap: 2})
  expect(fit.length).toBe(1)
  expect(labelVariant(fit[0])).toMatchObject({variant: 1, scale: 0.6})
  expect(fit[0].box[2] - fit[0].box[0]).toBeCloseTo(24, 9)
  // The request is not changed; a label without fallbacks reports itself.
  expect(label.candidates).toEqual([200, 214, 0])
  expect(labelVariant(placed[0])).toEqual({candidate: 0, variant: -1, dx: 0, dy: 0, scale: 1})
  // Its own candidates always come first.
  const free = layoutLabels([withFallbacks({...label, candidates: [500, 500, 3, 600, 600, 0]}, shrinkOrShift(12))], {width: W, height: H})
  expect(labelVariant(free[0])).toMatchObject({candidate: 1, variant: -1})
})

test('fallbacks: curved labels move and shrink part by part; region candidates round each anchor stay in its circle', () => {
  const line = Float64Array.from({length: 40}, (_, i) => i % 2 ? 300 + 20 * Math.sin(i / 6) : 100 + i * 10)
  const advances = Array(8).fill(9)
  const curved = curvedLabelCandidates(line, advances, 12)
  const request = {kind: 'line' as const, width: advances.reduce((total: number, width: number) => total + width, 0), height: 12, candidates: curved.candidates, parts: curved.parts}
  const blockers = []
  for (let c = 0; c < curved.candidates.length / 3; c++) blockers.push({kind: 'x' as const, priority: 9, width: 4, height: 4, candidates: [curved.candidates[3 * c], curved.candidates[3 * c + 1], 0]})
  expect(layoutLabels([...blockers, request], {width: W, height: H, order: ['x', 'line']}).some(p => p.request === request)).toBe(false)
  const fallback = withFallbacks(request, shrinkOrShift(12, {shift: 14}))
  const placed = layoutLabels([...blockers, fallback], {width: W, height: H, order: ['x', 'line']})
  const label = placed.find(p => p.request === fallback)
  expect(label).toBeDefined()
  expect(labelVariant(label!).variant).toBeGreaterThanOrEqual(0)
  // Region: 8 candidates round the pole of a square, each where the label still fits in the circle.
  const square = {type: 'Polygon' as const, coordinates: [[[-10, -10], [10, -10], [10, 10], [-10, 10], [-10, -10]]]}
  const projection = geoEquirectangular().scale(W / (2 * Math.PI)).translate([W / 2, H / 2])
  const anchors = regionLabelAnchors(square)
  const candidates = regionLabelCandidates(anchors, projection, 40, 12, {around: 8})
  const plain = regionLabelCandidates(anchors, projection, 40, 12)
  expect(candidates.length).toBe(plain.length * 9)
  const [cx, cy] = projection([0, 0])!, radius = Math.abs(projection([0, 10])![1] - cy), half = Math.hypot(40, 12) / 2
  for (let k = 1; k <= 8; k++) {
    expect(Math.hypot(candidates[3 * k] - cx, candidates[3 * k + 1] - cy)).toBeCloseTo(radius - half, 6)
    expect(candidates[3 * k + 2]).toBeCloseTo(candidates[2] + 0.5, 9)
  }
})

test('graticule projection cache (#122): a dragged plane map reuses the projected lines, with the same requests', () => {
  const lines = graticule({step: [10, 10]}), measure = (t: string): [number, number] => [t.length * 7, 12], extent: [[number, number], [number, number]] = [[0, 0], [W, H]]
  const cache = graticuleProjectionCache()
  for (const make of [(f: number) => geoEquirectangular().scale(500).translate([W / 2 - 13.5 * f, H / 2 + 4.25 * f]),
    (f: number) => geoOrthographic().scale(900).translate([W / 2 - 9 * f, H / 2 - 3 * f]).rotate([30, -20])]) {
    for (let f = 0; f < 12; f++) {
      const projection = make(f), options = {measure, extent, seamLabels: 'both' as const}
      const plain = graticuleLabelRequests(lines, projection, options), kept = graticuleLabelRequests(lines, projection, {...options, cache})
      expect(kept.length).toBe(plain.length)
      for (let k = 0; k < plain.length; k++) {
        expect(kept[k].data!.text).toBe(plain[k].data!.text)
        expect(kept[k].candidates.length).toBe(plain[k].candidates.length)
        for (let c = 0; c < plain[k].candidates.length; c++) expect(Math.abs(kept[k].candidates[c] - plain[k].candidates[c])).toBeLessThan(1e-6)
      }
    }
  }
  expect(cache.projected).toBe(2)
  expect(cache.reused).toBe(22)
  // A turn of the globe, other lines, or a plain function: projected again.
  graticuleLabelRequests(lines, geoOrthographic().scale(900).rotate([31, -20]), {measure, cache})
  graticuleLabelRequests(graticule({step: [10, 10]}), geoOrthographic().scale(900).rotate([31, -20]), {measure, cache})
  graticuleLabelRequests(lines, p => [p[0], p[1]], {measure, cache})
  graticuleLabelRequests(lines, geoEquirectangular().clipExtent([[0, 0], [W, H]]), {measure, cache})
  expect(cache.projected).toBe(6)
})

test('graticule edges (#145): `split` keeps meridians to the bottom and top and parallels to the sides', () => {
  const lines = graticule({step: [10, 10]})
  // Zoomed in on a globe: lines leave the canvas through all four edges.
  const projection = geoOrthographic().scale(1400).translate([W / 2, H / 2]).rotate([-20, -35])
  const measure = (t: string): [number, number] => [t.length * 7, 12], extent: [[number, number], [number, number]] = [[0, 0], [W, H]]
  const any = graticuleLabelRequests(lines, projection, {measure, extent})
  const mixed = any.filter(r => r.data!.kind === 'meridian' && [...r.data!.edges].some(e => e === 3 || e === 4)).length
  expect(mixed).toBeGreaterThan(0)
  const split = graticuleLabelRequests(lines, projection, {measure, extent, edges: 'split'})
  for (const r of split) for (const e of r.data!.edges) {
    if (r.data!.kind === 'meridian') expect([0, 1, 2]).toContain(e)
    else expect([0, 3, 4]).toContain(e)
  }
  expect(split.some(r => r.data!.edges.includes(1) || r.data!.edges.includes(2))).toBe(true)
  // A list puts its first edge cheapest: meridians at the top before the bottom.
  const top = graticuleLabelRequests(lines, projection, {measure, extent, edges: {meridian: ['top', 'bottom'], parallel: ['right']}})
  for (const r of top) for (let c = 0; c < r.data!.edges.length; c++) {
    const e = r.data!.edges[c], cost = r.candidates[3 * c + 2]
    if (r.data!.kind === 'meridian' && e === 2) expect(cost).toBe(0)
    if (r.data!.kind === 'meridian' && e === 1) expect(cost).toBe(0.25)
    if (r.data!.kind === 'parallel') expect([0, 4]).toContain(e)
  }
  expect(() => Reflect.apply(graticuleLabelRequests, undefined, [lines, projection, {measure, extent, edges: {meridian: ['up']}}])).toThrow(RangeError)
})

test('graticule convergence (#140): on Mollweide no meridian label sits where its neighbour passes nearer than its width', () => {
  const lines = graticule({step: [30, 15]}), projection = geoMollweide().fitSize([W, H], {type: 'Sphere'})
  const measure = (t: string): [number, number] => [t.length * 7, 12], to = labelProjector(projection)
  const crowdedCount = (requests: import('../../src/labels/layout').LabelRequest<import('../../src/labels/graticule').GraticuleLabelData>[]) => {
    let n = 0
    for (const r of requests) if (r.data!.kind === 'meridian') for (let c = 0; c < r.data!.edges.length; c++) {
      if (r.data!.edges[c]) continue
      const lon = r.data!.positions[2 * c], lat = r.data!.positions[2 * c + 1], x = r.candidates[3 * c], y = r.candidates[3 * c + 1]
      for (const side of [-30, 30]) {
        const at = to([((lon + side + 540) % 360) - 180, lat])
        if (at && Math.hypot(at[0] - x, at[1] - y) < r.width) n++
      }
    }
    return n
  }
  const before = graticuleLabelRequests(lines, projection, {measure, convergence: false, meridianLatitude: 80})
  const after = graticuleLabelRequests(lines, projection, {measure, meridianLatitude: 80})
  expect(crowdedCount(before)).toBeGreaterThan(10)
  expect(crowdedCount(after)).toBe(0)
  // Each meridian still has candidates (lower on its line), and the layout places more meridian labels than none.
  const placed = layoutLabels(after, {width: W, height: H}).filter(p => p.request.data!.kind === 'meridian')
  expect(placed.length).toBeGreaterThanOrEqual(8)
  for (const p of placed) expect(Math.abs(p.request.data!.positions[2 * p.candidate + 1])).toBeLessThan(80)
})

test('graticule limb (#151): on a globe no candidate lies within 15° of the rim; a plain function takes the cap it is given', () => {
  const lines = graticule({step: [15, 15]}), measure = (t: string): [number, number] => [t.length * 7, 12]
  const distance = (a: number[], b: number[]) => {
    const r = Math.PI / 180
    return Math.acos(Math.min(1, Math.sin(a[1] * r) * Math.sin(b[1] * r) + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.cos((a[0] - b[0]) * r))) / r
  }
  for (const rotate of [[0, -30], [100, 10], [-60, -80]] as ([number, number] | [number, number, number])[]) {
    const projection = geoOrthographic().scale(360).translate([W / 2, H / 2]).rotate(rotate), centre = [-rotate[0], -rotate[1]]
    const before = graticuleLabelRequests(lines, projection, {measure, limb: false})
    const after = graticuleLabelRequests(lines, projection, {measure})
    const far = (rs: import('../../src/labels/layout').LabelRequest<import('../../src/labels/graticule').GraticuleLabelData>[]) => rs.reduce((n: number, r) => n + Array.from({length: r.data!.edges.length}, (_, c) => distance([r.data!.positions[2 * c], r.data!.positions[2 * c + 1]], centre)).filter(d => d > 75).length, 0)
    expect(far(before)).toBeGreaterThan(0)
    expect(far(after)).toBe(0)
    expect(layoutLabels(after, {width: W, height: H}).length).toBeGreaterThan(10)
  }
  // A globe drawn by a plain function (no clipAngle): only the explicit cap applies.
  const projection = geoOrthographic().scale(360).translate([W / 2, H / 2]).rotate([0, -30])
  const plain = (point: readonly [number, number]) => labelProjector(projection)(point)
  const free = graticuleLabelRequests(lines, plain, {measure})
  const capped = graticuleLabelRequests(lines, plain, {measure, limb: {centre: [0, 30], radius: 90, margin: 15}})
  expect(free.reduce((n, r) => n + r.data!.edges.length, 0)).toBeGreaterThan(capped.reduce((n, r) => n + r.data!.edges.length, 0))
  for (const r of capped) for (let c = 0; c < r.data!.edges.length; c++) expect(distance([r.data!.positions[2 * c], r.data!.positions[2 * c + 1]], [0, 30])).toBeLessThanOrEqual(75 + 1e-9)
})

test('visible region labels (#152): zoomed in on a corner of a large region, the label goes in the part on the canvas', () => {
  // A region 120° × 80° (RFC 7946 winding: outer ring counterclockwise), seen zoomed in on its north-east corner.
  const ring = [[-60, -40], [60, -40], [60, 40], [-60, 40], [-60, -40]], region = {geometry: {type: 'Polygon' as const, coordinates: [ring]}}
  const projection = geoEquirectangular().scale(2000).translate([W / 2, H / 2]).rotate([-55, 0]).center([0, 35])
  const anchors = regionLabelAnchors(region)
  const fromAnchors = regionLabelCandidates(anchors, projection, 80, 14)
  for (let c = 0; c < fromAnchors.length; c += 3) {
    const [x, y] = [fromAnchors[c], fromAnchors[c + 1]]
    expect(x >= 0 && x <= W && y >= 0 && y <= H).toBe(false)
  }
  const visible = visibleRegionLabelCandidates(region, projection, [W, H], 80, 14)
  expect(visible.length).toBe(3)
  const [x, y] = visible
  expect(x > 0 && x < W && y > 0 && y < H).toBe(true)
  const [lon, lat] = projection.invert!([x, y])!
  expect(lon < 60 && lon > -60 && lat < 40 && lat > -40).toBe(true)
  // The pole is the point of the visible piece farthest from its outline (the region's edges are great circles, as
  // d3 draws them, cut by the canvas): a 5 px grid finds none farther by more than the precision.
  const [piece] = visibleRegionPieces(region, projection, [[0, 0], [W, H]]), pole = piecePole(piece, 1)
  expect([pole.x, pole.y]).toEqual([x, y])
  const distance = (px: number, py: number) => {
    let inside = false, min = Infinity
    for (const ring of piece) for (let i = 0, n = ring.length / 2, j = n - 1; i < n; j = i++) {
      const xi = ring[2 * i], yi = ring[2 * i + 1], xj = ring[2 * j], yj = ring[2 * j + 1]
      if ((yi > py) !== (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi) inside = !inside
      const dx = xi - xj, dy = yi - yj, t = Math.max(0, Math.min(1, ((px - xj) * dx + (py - yj) * dy) / (dx * dx + dy * dy || 1)))
      min = Math.min(min, Math.hypot(px - xj - dx * t, py - yj - dy * t))
    }
    return inside ? min : -min
  }
  let best = 0
  for (let gx = 0; gx <= W; gx += 5) for (let gy = 0; gy <= H; gy += 5) best = Math.max(best, distance(gx, gy))
  expect(pole.distance).toBeGreaterThan(best - 1.01)
  expect(pole.distance).toBeCloseTo(distance(x, y), 9)
  // The other winding gives the same pieces; a plain function gives the same pole.
  const reversed = {type: 'Polygon' as const, coordinates: [[...ring].reverse()]}
  expect(geoArea(reversed)).toBeLessThan(geoArea({type: 'Polygon', coordinates: [ring]}))
  const again = visibleRegionLabelCandidates(reversed, projection, [W, H], 80, 14)
  expect(again[0]).toBeCloseTo(x, 0); expect(again[1]).toBeCloseTo(y, 0)
  // A plain function joins the vertices straight on the canvas (no great circles): the visible part is the rectangle
  // from the corner (60°E, 40°N) to the canvas's left and bottom edges, and its pole half its smaller side inside.
  const plain = visibleRegionLabelCandidates(region, (p: [number, number]) => projection(p), [W, H], 80, 14)
  const [cx, cy] = projection([60, 40])!, half = Math.min(cx, H - cy) / 2
  expect(Math.min(plain[0], cx - plain[0], plain[1] - cy, H - plain[1])).toBeCloseTo(half, 0)
  // Off the canvas altogether: none; the input is not changed.
  expect(visibleRegionLabelCandidates({type: 'Polygon', coordinates: [[[-170, -5], [-160, -5], [-160, 5], [-170, 5], [-170, -5]]]}, projection, [W, H], 80, 14).length).toBe(0)
  expect(ring).toEqual([[-60, -40], [60, -40], [60, 40], [-60, 40], [-60, -40]])
  expect(() => visibleRegionLabelCandidates(region, projection, [0, H], 10, 10)).toThrow(RangeError)
})

test('visible region labels on a globe: a region half behind the limb is labelled on the near side', () => {
  const region = {type: 'Polygon' as const, coordinates: [[[40, -30], [140, -30], [140, 30], [40, 30], [40, -30]]]}
  const projection = geoOrthographic().scale(360).translate([W / 2, H / 2]).rotate([-20, 0])
  const pieces = visibleRegionPieces(region, projection, [[0, 0], [W, H]])
  expect(pieces.length).toBe(1)
  const [x, y] = visibleRegionLabelCandidates(region, projection, [W, H], 60, 14)
  const [lon, lat] = projection.invert!([x, y])!
  expect(lon).toBeGreaterThan(40); expect(lon).toBeLessThan(110); expect(Math.abs(lat)).toBeLessThan(30)
  // A multipolygon: two pieces, widest first, the second costing 1 more.
  const two = {type: 'MultiPolygon' as const, coordinates: [region.coordinates, [[[-30, -10], [-10, -10], [-10, 10], [-30, 10], [-30, -10]]]]}
  const both = visibleRegionLabelCandidates(two, projection, [W, H], 60, 14, {pieces: 2})
  expect(both.length).toBe(6)
  expect(both[5]).toBeGreaterThan(both[2])
})

test('types (#116, #136): a d3 GeoProjection, a Region, a Feature and readonly coordinates need no cast', () => {
  const tsc = spawnSync(process.execPath, ['node_modules/typescript/bin/tsc', '--ignoreConfig', '--noEmit', '--strict', '--skipLibCheck', '--target', 'ES2022', '--module', 'ESNext',
    '--moduleResolution', 'Bundler', '--types', 'node,vite/client', '--lib', 'ES2022,DOM', '--allowImportingTsExtensions', 'tests/types/labels-0190.ts'], {cwd: root, encoding: 'utf8'})
  expect(tsc.stdout + tsc.stderr).toBe('')
  expect(tsc.status).toBe(0)
}, 120000)
