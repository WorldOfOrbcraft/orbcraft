import {expect, test} from 'bun:test'
import {geoEquirectangular, geoIdentity, geoOrthographic} from 'd3-geo'
import {createProjection, registeredProjections, visiblePointProjector} from '../../src/core/projection.ts'
import {registerExtendedProjections} from '../../src/projections/index.ts'
import {graticule, graticuleLabels, viewGraticule} from '../../src/guides/index.ts'
import {graticuleLabelRequests, graticuleProjectionCache, labelProjector, regionLabelCandidates} from '../../src/labels/index.ts'
import {inViewExtent, longitudeInExtent, viewExtent} from '../../src/view/extent.ts'
import {createPlaneProjection} from '../../src/view/planeCamera.ts'

// 0.20.0 lib-view (docs/view-0200.md): the extent a view shows (#178), graticule requests near the view and at the
// canvas's edges (#162, #170).
registerExtendedProjections()
const W = 900, H = 600, measure = (t: string): [number, number] => [t.length * 6 + 4, 12], extent: [[number, number], [number, number]] = [[0, 0], [W, H]]
const generator = (seed: number) => () => {seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296}
const views = (seed: number, per: number) => {
  const random = generator(seed), out = []
  // The library's own projections (other test files may register custom ones in the same process).
  for (const kind of registeredProjections().filter(id => !id.startsWith('custom:'))) for (let c = 0; c < per; c++) {
    const camera = {longitude: random() * 360 - 180, latitude: random() * 140 - 70, zoom: random() * 5}
    try {out.push({kind, camera, projection: createProjection(kind, camera, {width: W, height: H})})} catch {}
  }
  return out
}

test('viewExtent (#178) holds every position shown on the canvas, on every registered projection', () => {
  const all = views(11, 3)
  expect(all.length).toBeGreaterThan(200)
  let narrowed = 0
  for (const {kind, camera, projection} of all) {
    const e = viewExtent(projection, {width: W, height: H}, {samples: 8})
    const shown = visiblePointProjector(projection)
    // Null only when nothing of the map is on the canvas.
    if (!e) {
      for (let lon = -180; lon < 180; lon += 1) for (let lat = -89.5; lat < 90; lat += 1) {
        const q = shown([lon, lat])
        if (q && q[0] >= 1 && q[0] <= W - 1 && q[1] >= 1 && q[1] <= H - 1) throw new Error(`${kind} ${JSON.stringify(camera)}: null though ${lon}, ${lat} is shown`)
      }
      continue
    }
    for (let lon = -180; lon < 180; lon += 1) for (let lat = -89.5; lat < 90; lat += 1) {
      const q = shown([lon, lat])
      if (!q || q[0] < 0 || q[0] > W || q[1] < 0 || q[1] > H) continue
      if (!inViewExtent(e, lon, lat)) throw new Error(`${kind} ${JSON.stringify(camera)}: ${lon}, ${lat} is shown but not in ${JSON.stringify(e)}`)
    }
    const span = e[1][0] >= e[0][0] ? e[1][0] - e[0][0] : e[1][0] - e[0][0] + 360
    if (span < 180) narrowed++
  }
  // It is useful as well as safe: a zoomed-in view gets a narrow rectangle.
  expect(narrowed).toBeGreaterThan(all.length / 5)
})

test('viewExtent: a globe, a pole in view, the antimeridian, a plane frame, nothing in view', () => {
  // A globe seen whole: its cap, from the limb.
  const globe = geoOrthographic().scale(200).translate([W / 2, H / 2]).rotate([-30, -40]).clipAngle(90)
  const g = viewExtent(globe, {width: W, height: H})
  expect(g![1][1]).toBe(90)
  // The cap reaches 50°S; the margin (the step between samples near the limb) may take it further.
  expect(g![0][1]).toBeLessThanOrEqual(-49.99)
  // Zoomed in across the antimeridian: west greater than east.
  const pacific = createProjection('equirectangular', {longitude: 180, latitude: 0, zoom: 4}, {width: W, height: H})
  const p = viewExtent(pacific, {width: W, height: H})
  expect(p![0][0]).toBeGreaterThan(p![1][0])
  expect(longitudeInExtent(p!, 180)).toBe(true)
  expect(longitudeInExtent(p!, 0)).toBe(false)
  // A plane frame: its own units, no wrap.
  const plane = createPlaneProjection({extent: [0, 0, 1000, 500] as [number, number, number, number]}, {longitude: 200, latitude: 100, zoom: 1}, {width: W, height: H})
  const q = viewExtent(plane, {width: W, height: H})
  const k = 512 / 1000
  expect(q![0][0]).toBeCloseTo(200 - W / 2 / k - (W / 16) / k, 0)
  expect(q![1][1]).toBeCloseTo(100 + H / 2 / k + (H / 16) / k, 0)
  // A globe off the canvas, and a projection without invert.
  expect(viewExtent(geoOrthographic().scale(50).translate([-500, -500]).clipAngle(90), {width: W, height: H})).toBeNull()
  expect(viewExtent(Object.assign((p: [number,number]) => p, {}) as import('d3-geo').GeoProjection, {width: W, height: H})).toBeNull()
})

test('viewGraticule (#178): the lines near the view, the same array while the rounded extent stays', () => {
  const lines = viewGraticule({step: [2, 2], precision: 0.4})
  const world = lines(null)
  expect(world.length).toBe(graticule({step: [2, 2]}).length)
  const near = lines([[10.3, 40.1], [25.7, 50.2]])
  // Rounded out to 8° (4 steps): 8°–32°E, 40°–56°N.
  expect(near.length).toBeLessThan(world.length / 6)
  expect(lines([[10.5, 40.5], [25, 49]])).toBe(near)
  expect(lines.reused).toBe(1)
  // Every line of the extent is there, with the values of the world's graticule.
  const values = new Set(near.map(l => `${l.properties.kind}${l.properties.value}`))
  for (let lon = 10; lon <= 26; lon += 2) expect(values.has(`meridian${lon}`)).toBe(true)
  for (let lat = 40; lat <= 50; lat += 2) expect(values.has(`parallel${lat}`)).toBe(true)
  // Across the antimeridian.
  const across = lines([[170, -10], [-170, 10]])
  const meridians = across.filter(l => l.properties.kind === 'meridian').map(l => l.properties.value)
  expect(meridians).toContain(180)
  expect(meridians).toContain(-170)
  expect(meridians).toContain(170)
  expect(meridians).not.toContain(0)
})

test('labelProjector offCanvas (#170): what only the clip rectangle cuts away is projected, the far side still is not; the projection is left as it was', () => {
  const projection = createProjection('orthographic', {longitude: 0, latitude: 0, zoom: 3}, {width: W, height: H})
  const before = JSON.stringify(projection.clipExtent())
  const plain = labelProjector(projection), off = labelProjector(projection, {offCanvas: true})
  expect(plain([70, 0])).toBeNull()
  const at = off([70, 0])
  expect(at![0]).toBeGreaterThan(W)
  expect(off([150, 0])).toBeNull()
  expect(JSON.stringify(projection.clipExtent())).toBe(before)
  // Region candidates round an anchor just off the canvas.
  const anchors = [{point: [46, 0] as [number, number], distance: 4, cost: 0, source: 'pole' as const}]
  expect(regionLabelCandidates(anchors, projection, 40, 12, {around: 8}).length).toBe(0)
  const around = regionLabelCandidates(anchors, projection, 40, 12, {around: 8, offCanvas: true})
  let onCanvas = 0
  for (let k = 0; k < around.length; k += 3) if (around[k] >= 0 && around[k] <= W) onCanvas++
  expect(onCanvas).toBeGreaterThan(0)
})

test('graticuleLabelRequests on a projection made for a viewport (#170): edge candidates', () => {
  const lines = graticule({step: [10, 10]})
  const projection = createProjection('equirectangular', {longitude: 10, latitude: 45, zoom: 3}, {width: W, height: H})
  const old = graticuleLabelRequests(lines, projection, {measure, extent, offCanvas: false})
  const now = graticuleLabelRequests(lines, projection, {measure, extent})
  const edges = (requests: import('../../src/labels/layout').LabelRequest<import('../../src/labels/graticule').GraticuleLabelData>[]) => requests.reduce((n: number, r) => n + [...r.data!.edges].filter(Boolean).length, 0)
  expect(edges(old)).toBe(0)
  expect(edges(now)).toBeGreaterThan(20)
  for (const r of now) for (let k = 0; k < r.candidates.length; k += 3) {
    expect(r.candidates[k]).toBeGreaterThanOrEqual(0); expect(r.candidates[k]).toBeLessThanOrEqual(W)
    expect(r.candidates[k + 1]).toBeGreaterThanOrEqual(0); expect(r.candidates[k + 1]).toBeLessThanOrEqual(H)
  }
})

test('graticuleLabelRequests (#162): `stride: 1, within: false` is 0.19.0; the default keeps the edge candidates of every position', () => {
  const lines = graticule({step: [10, 10], precision: 1})
  const key = (r: import('../../src/labels/layout').LabelRequest<import('../../src/labels/graticule').GraticuleLabelData>) => `${r.data!.kind}${r.data!.value}${r.data!.side ?? ''}`
  const edgesOf = (r: import('../../src/labels/layout').LabelRequest<import('../../src/labels/graticule').GraticuleLabelData>) => {
    const out = []
    for (let i = 0; i < r.data!.edges.length; i++) if (r.data!.edges[i]) out.push(`${r.data!.edges[i]}:${r.candidates[3 * i].toFixed(3)},${r.candidates[3 * i + 1].toFixed(3)}`)
    return out.sort().join(' ')
  }
  let lineCount = 0, same = 0, missing = 0
  for (const {projection} of views(7, 3)) {
    const exact = graticuleLabelRequests(lines, projection, {measure, extent, stride: 1, within: false})
    const fast = new Map(graticuleLabelRequests(lines, projection, {measure, extent}).map(r => [key(r), r]))
    for (const r of exact) {
      lineCount++
      const f = fast.get(key(r))
      if (!f) {if (r.data!.edges.some(Boolean)) missing++; continue}
      if (edgesOf(f) === edgesOf(r)) same++
      // Candidates on the line are drawn positions of the line on the canvas, at most `samples`.
      for (let i = 0; i < f.data!.edges.length; i++) if (!f.data!.edges[i]) {
        expect(f.candidates[3 * i]).toBeGreaterThan(0); expect(f.candidates[3 * i]).toBeLessThan(W)
      }
    }
  }
  expect(lineCount).toBeGreaterThan(3000)
  // Missed only where a line comes onto the canvas and leaves it between two positions beyond the same edge (a sliver
  // by a pole of Bottomley in these views).
  expect(missing / lineCount).toBeLessThan(0.002)
  expect(same / lineCount).toBeGreaterThan(0.995)
  // Stride 1 and no `within`: the 0.19.0 path, position by position (on a projection without a clip rectangle).
  const d3 = geoEquirectangular().scale(300).translate([W / 2, H / 2])
  const a = graticuleLabelRequests(lines, d3, {measure, extent, stride: 1, within: false})
  const b = graticuleLabelRequests(lines, d3, {measure, extent, stride: 1, within: false, offCanvas: false})
  expect(a.map(r => Array.from(r.candidates).join())).toEqual(b.map(r => Array.from(r.candidates).join()))
})

test('graticuleLabelRequests with the projection cache, the fast path and a plane chart', () => {
  const lines = graticule({step: [5, 5], precision: 0.5}), cache = graticuleProjectionCache()
  for (let f = 0; f < 10; f++) {
    const projection = geoEquirectangular().scale(700).translate([W / 2 - 23 * f, H / 2 + 7 * f])
    const plain = graticuleLabelRequests(lines, projection, {measure, extent})
    const kept = graticuleLabelRequests(lines, projection, {measure, extent, cache})
    expect(kept.length).toBe(plain.length)
    for (let k = 0; k < plain.length; k++) {
      expect(kept[k].candidates.length).toBe(plain[k].candidates.length)
      for (let c = 0; c < plain[k].candidates.length; c++) expect(Math.abs(kept[k].candidates[c] - plain[k].candidates[c])).toBeLessThan(1e-6)
    }
  }
  expect(cache.reused).toBe(9)
  // A plane chart (geoIdentity): lines in its units, `within` without wrap.
  const chart = geoIdentity().reflectY(true).scale(2).translate([0, H])
  const plane = graticuleLabelRequests(graticule({step: [10, 10], extent: [[0, 0], [400, 300]]}), chart, {measure, extent})
  expect(plane.length).toBeGreaterThan(10)
})

test('benchmark (#162): graticuleLabelRequests against graticuleLabels, 2° and 10°, printed for the docs', () => {
  const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1]
  const time = (f: () => void) => {for (let i = 0; i < 5; i++) f(); const ts = []; for (let i = 0; i < 31; i++) {const t = performance.now(); f(); ts.push(performance.now() - t)} return +median(ts).toFixed(2)}
  const rows = []
  for (const step of [2, 10]) {
    const lines = graticule({step: [step, step], precision: step / 5})
    for (const [kind, zoom] of [['equirectangular', 2.2], ['equirectangular', 4], ['orthographic', 1.5], ['equal-earth', 2]] as const) {
      const projection = createProjection(kind, {longitude: 10, latitude: 20, zoom}, {width: 1200, height: 800}), ex = [[0, 0], [1200, 800]] as const
      rows.push({step, kind, zoom, graticuleLabels: time(() => graticuleLabels(lines, {projection, measure, extent: ex, minSpacingPx: 4})),
        exact: time(() => graticuleLabelRequests(lines, projection, {measure, extent: ex, stride: 1, within: false})),
        now: time(() => graticuleLabelRequests(lines, projection, {measure, extent: ex}))})
    }
  }
  console.log(JSON.stringify(rows))
  for (const row of rows) expect(row.now).toBeLessThan(row.exact)
}, 120000)
