import {describe, expect, test} from 'bun:test'
import {geoDistance, geoEquirectangular, geoOrthographic} from 'd3-geo'
import {placeMapLabels} from '../../src/overlays/layout.ts'
import {graticule, graticuleLabels} from '../../src/guides/graticule.ts'
import {
  layoutLabels, gridLabelIndex, listLabelIndex, placedLabelBoxes, REGIONS_FIRST, POINTS_FIRST,
  pointLabelCandidates, lineLabelCandidates, labelProjector,
  regionLabelAnchors, regionLabelCandidates, graticuleLabelRequests, graticuleRuns,
} from '../../src/labels/index.ts'

// 0.17.0 lib-labels (docs/labels-0170.md): one layout engine for region, point, line and graticule labels.
const generator = (seed: number) => () => {seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296}
const overlap = (a: import('../../src/labels/layout').LabelBox, b: readonly number[], gap = 0) => a[0] - gap < b[2] && a[2] + gap > b[0] && a[1] - gap < b[3] && a[3] + gap > b[1]
const deepFreeze = <T>(value: T): T => {
  if (value && typeof value === 'object' && !ArrayBuffer.isView(value)) {Object.freeze(value); for (const v of Object.values(value)) deepFreeze(v)}
  return value
}

/** placeMapLabels's four places, as candidates: top-left x+7 or x-w-7, y-8 or y+10, boxes 14 px tall. */
const asRequest = (label: {x:number; y:number; width:number; id:string; rank?:number}) => {
  const w = label.width, c = []
  for (let attempt = 0; attempt < 4; attempt++) {
    const left = label.x + (attempt < 2 ? 7 : -w - 7), top = label.y + (attempt & 1 ? 10 : -8)
    c.push(left + w / 2, top + 7, attempt)
  }
  return {width: w, height: 14, candidates: c, data: label}
}

describe('layoutLabels', () => {
  test('reproduces placeMapLabels exactly (gap 4, padding 2), with either index', () => {
    let placedTotal = 0
    for (let seed = 1; seed <= 40; seed++) {
      const random = generator(seed), width = 400 + 400 * random(), height = 300 + 300 * random()
      const labels = Array.from({length: 150}, (_, i) => ({id: 'p' + i, x: random() * width, y: random() * height, width: 20 + 60 * random()}))
      const keepOut: [number, number, number, number][] = seed % 2 ? [[0, 0, 120, 40], [width - 90, height - 60, width, height]] : []
      const old = placeMapLabels(labels, width, height, {keepOut})
      for (const index of [gridLabelIndex(), gridLabelIndex(7), listLabelIndex()]) {
        const placed = layoutLabels(labels.map(asRequest), {width, height, padding: 2, gap: 4, keepOut, index})
        expect(placed.map(p => p.request.data!.id)).toEqual(old.map(l => l.id))
        placed.forEach((p, k) => {expect(Math.abs(p.box[0] - old[k].x)).toBeLessThan(1e-9); expect(Math.abs(p.box[1] - old[k].y)).toBeLessThan(1e-9)})
      }
      placedTotal += old.length
    }
    expect(placedTotal).toBeGreaterThan(2000)
  })

  test('the grid index and the list index place the same labels; no two boxes come closer than the gap', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const random = generator(seed * 7), width = 1200, height = 800
      const requests = Array.from({length: 2000}, (_, i) => {
        const w = 10 + 80 * random(), h = 10 + 10 * random(), x = random() * width, y = random() * height
        return {kind: ['region', 'point', 'line'][i % 3], priority: Math.floor(random() * 4), width: w, height: h, candidates: pointLabelCandidates(x, y, w, h)}
      })
      const keepOut: [number, number, number, number][] = [[500, 300, 700, 500]]
      const grid = layoutLabels(requests, {width, height, keepOut, order: REGIONS_FIRST})
      const list = layoutLabels(requests, {width, height, keepOut, order: REGIONS_FIRST, index: listLabelIndex()})
      expect(grid.map(p => [p.index, p.candidate])).toEqual(list.map(p => [p.index, p.candidate]))
      for (let a = 0; a < grid.length; a++) {
        const box = grid[a].box
        expect(box[0] >= 2 && box[1] >= 2 && box[2] <= width - 2 && box[3] <= height - 2).toBe(true)
        expect(overlap(box, keepOut[0])).toBe(false)
        for (let b = a + 1; b < grid.length; b++) expect(overlap(box, grid[b].box, 2)).toBe(false)
      }
    }
  })

  test('category order decides who wins a contested place; priority within a category', () => {
    const region = {kind: 'region' as const, width: 60, height: 12, candidates: [100, 100, 0]}
    const point = {kind: 'point' as const, width: 40, height: 12, candidates: [110, 102, 0]}
    expect(layoutLabels([point, region], {order: REGIONS_FIRST}).map(p => p.request.kind)).toEqual(['region'])
    expect(layoutLabels([region, point], {order: POINTS_FIRST}).map(p => p.request.kind)).toEqual(['point'])
    // Without an order, priority then input order.
    expect(layoutLabels([region, {...point, priority: 1}]).map(p => p.request.kind)).toEqual(['point'])
    expect(layoutLabels([region, point]).map(p => p.request.kind)).toEqual(['region'])
    // A custom comparator replaces both.
    expect(layoutLabels([region, point], {compare: (a, b) => a.width - b.width}).map(p => p.request.kind)).toEqual(['point'])
  })

  test('a blocked label falls back to its next candidate; the cost hook re-ranks and rejects', () => {
    const blocker = {width: 40, height: 12, candidates: pointLabelCandidates(100, 100, 40, 12, {positions: ['ne']})}
    const label = {width: 40, height: 12, candidates: pointLabelCandidates(100, 100, 40, 12)}
    const placed = layoutLabels([blocker, label])
    expect(placed.map(p => p.candidate)).toEqual([0, 1])
    // A cost that refuses the east half leaves only the west places.
    const west = layoutLabels([label], {cost: (x, _y, cost) => x > 100 ? Infinity : cost})
    expect(west[0].x).toBeLessThan(100)
    // The hook may ask the index: a place next to a label already placed costs more.
    const crowd: import('../../src/labels').LabelCost = (x: number, y: number, cost, request, hits) => cost + (hits(x - request.width, y - 2 * request.height, x + request.width, y + 2 * request.height) ? 100 : 0)
    const near = {width: 40, height: 12, candidates: [...pointLabelCandidates(100, 100, 40, 12, {positions: ['se']}), 300, 300, 1]}
    expect(layoutLabels([blocker, near])[1].candidate).toBe(0)
    expect(layoutLabels([blocker, near], {cost: crowd})[1].candidate).toBe(1)
  })

  test('a custom index is used; inputs are not changed; boxes come back for other painters', () => {
    const calls = {insert: 0, hits: 0}
    const counting: import('../../src/labels').LabelIndexFactory = () => {
      const inner = listLabelIndex()(undefined, undefined)
      return {insert: (...a) => {calls.insert++; inner.insert(...a)}, hits: (...a) => {calls.hits++; return inner.hits(...a)}}
    }
    const requests = deepFreeze([{width: 30, height: 10, candidates: [50, 50, 0]}, {width: 30, height: 10, candidates: [55, 52, 0, 50, 80, 1]}])
    const keepOut = deepFreeze<[number,number,number,number][]>([[0, 0, 10, 10]])
    const placed = layoutLabels(requests, {keepOut, index: counting})
    expect(placed.length).toBe(2)
    expect(calls.insert).toBe(3)
    expect(placedLabelBoxes(placed, 1)[0]).toEqual([34, 44, 66, 56])
  })

  test('a huge keep-out rectangle costs no more than the canvas and still keeps labels out', () => {
    const requests = Array.from({length: 100}, (_, i) => ({width: 20, height: 10, candidates: [20 + i * 5, 50, 0]}))
    const t = performance.now()
    const placed = layoutLabels(requests, {keepOut: [[-1e9, -1e9, 1e9, 40]]})
    expect(performance.now() - t).toBeLessThan(200)
    expect(placed.every(p => p.box[1] >= 40)).toBe(true)
    expect(layoutLabels(requests, {width: 800, height: 600, keepOut: [[-1e9, -1e9, 1e9, 1e9]]})).toEqual([])
  })
})

describe('candidates', () => {
  test('point candidates: eight places round the point, cheapest up right', () => {
    const c = pointLabelCandidates(100, 100, 40, 10, {offset: 4})
    expect(c.length).toBe(24)
    expect(c[0]).toBeGreaterThan(100); expect(c[1]).toBeLessThan(100); expect(c[2]).toBe(0)
    for (let k = 0; k < 8; k++) {
      const box = [c[3 * k] - 20, c[3 * k + 1] - 5, c[3 * k] + 20, c[3 * k + 1] + 5]
      expect(box[0] <= 100 && box[2] >= 100 && box[1] <= 100 && box[3] >= 100).toBe(false)
    }
    expect(() => Reflect.apply(pointLabelCandidates, undefined, [0, 0, 1, 1, {positions: ['up']}])).toThrow(RangeError)
  })

  test('line candidates: the middle cheapest, none on a line shorter than its label', () => {
    const line = [0, 0, 100, 0, 100, 100]
    const c = lineLabelCandidates(line, 30, 10, {spacing: 20})
    const costs = []
    for (let k = 0; k < c.length / 3; k++) costs.push(c[3 * k + 2])
    const best = costs.indexOf(Math.min(...costs))
    expect(c[3 * best]).toBeCloseTo(100); expect(c[3 * best + 1]).toBeCloseTo(0)
    expect(Math.max(...costs)).toBeLessThanOrEqual(1)
    expect(lineLabelCandidates([0, 0, 10, 0], 30, 10).length).toBe(0)
    const above = lineLabelCandidates([0, 50, 100, 50], 30, 10, {side: 'above', offset: 3})
    expect(above[1]).toBe(50 - 5 - 3)
  })

  test('labelProjector: a d3 projection clips the far hemisphere away', () => {
    const projection = geoOrthographic().rotate([0, 0]).translate([300, 300]).scale(250)
    const to = labelProjector(projection)
    expect(to([0, 0])).toEqual([300, 300])
    expect(to([170, 0])).toBe(null)
    expect(projection([170, 0])).not.toBe(null)
    expect(labelProjector(() => [NaN, 1])([0, 0])).toBe(null)
  })
})

describe('region anchors', () => {
  // A C-shape: its centre of area lies in the gap, outside.
  const crescent = {type: 'Polygon' as const, coordinates: [[[0, 0], [10, 0], [10, 2], [2, 2], [2, 8], [10, 8], [10, 10], [0, 10], [0, 0]]]}

  test('the pole lies inside a non-convex region, the centroid is left out when outside (#113)', () => {
    const anchors = regionLabelAnchors(deepFreeze(crescent))
    expect(anchors.map(a => a.source)).toEqual(['pole'])
    expect(anchors[0].distance).toBeGreaterThan(0.9)
    expect(anchors[0].point[0]).toBeLessThan(2)
    const square = {type: 'Polygon' as const, coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]]}
    expect(regionLabelAnchors(square).map(a => a.source)).toEqual(['pole', 'centroid'])
  })

  test('a seed inside is kept, one outside is not; other polygons get their poles, largest first', () => {
    expect(regionLabelAnchors(crescent, {seed: [1, 5]}).map(a => a.source)).toEqual(['pole', 'seed'])
    expect(regionLabelAnchors(crescent, {seed: [6, 5]}).map(a => a.source)).toEqual(['pole'])
    const islands = {type: 'MultiPolygon' as const, coordinates: [
      [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]],
      [[[10, 0], [20, 0], [20, 10], [10, 10], [10, 0]]],
      [[[30, 0], [33, 0], [33, 3], [30, 3], [30, 0]]],
      [[[40, 0], [40.5, 0], [40.5, 0.5], [40, 0.5], [40, 0]]],
    ]}
    const anchors = regionLabelAnchors(islands)
    expect(anchors.map(a => a.source)).toEqual(['pole', 'centroid', 'part', 'part'])
    expect(anchors[0].point[0]).toBeCloseTo(15, 0)
    expect(anchors[2].point[0]).toBeCloseTo(31.5, 0)
    expect(anchors[3].point[0]).toBeCloseTo(0.5, 0)
    expect(regionLabelAnchors(islands, {parts: 0}).length).toBe(2)
  })

  test('candidates: nowhere behind the globe, too small left out, overflowing ranked after fitting', () => {
    const projection = geoOrthographic().rotate([0, 0]).translate([300, 300]).scale(250)
    const anchors: import('../../src/labels').RegionLabelAnchor[] = [
      {point: [0, 0] as [number, number], distance: 1, cost: 0, source: 'pole'},
      {point: [170, 0] as [number, number], distance: 20, cost: 1, source: 'centroid'},
      {point: [20, 10] as [number, number], distance: 10, cost: 2, source: 'part'},
    ]
    const c = regionLabelCandidates(anchors, projection, 60, 12)
    expect(c.length).toBe(6)
    // The small first anchor overflows: the wide third wins despite its base cost.
    expect(c[2]).toBeGreaterThan(c[5])
    expect(regionLabelCandidates(anchors, projection, 60, 12, {minSize: 20}).length).toBe(3)
    const placed = layoutLabels([{kind: 'region', width: 60, height: 12, candidates: c}])
    expect(placed[0].candidate).toBe(1)
  })
})

describe('graticule requests', () => {
  const measure = (text: string): [number, number] => [text.length * 6, 10]

  test('a globe: no candidate on the far hemisphere, where graticuleLabels by default puts labels (#108)', () => {
    let oldHidden = 0, newCount = 0
    for (const [lon, lat] of [[0, 0], [-20, -30], [120, 60], [-75, -80]]) {
      const projection = geoOrthographic().rotate([-lon, -lat]).translate([300, 300]).scale(280)
      const lines = graticule({step: [30, 30]})
      for (const label of graticuleLabels(lines, {projection, minSpacingPx: 30})) if (geoDistance(label.position, [lon, lat]) > Math.PI / 2 + 1e-9) oldHidden++
      const requests = graticuleLabelRequests(lines, projection, {measure, extent: [[0, 0], [600, 600]]})
      for (const r of requests) for (let k = 0; k < r.data!.positions.length / 2; k++) {
        expect(geoDistance([r.data!.positions[2 * k], r.data!.positions[2 * k + 1]], [lon, lat])).toBeLessThanOrEqual(Math.PI / 2 + 1e-6)
      }
      const placed = layoutLabels(requests, {width: 600, height: 600})
      newCount += placed.length
      for (const p of placed) {
        const [plon, plat] = [p.request.data!.positions[2 * p.candidate], p.request.data!.positions[2 * p.candidate + 1]]
        expect(geoDistance([plon, plat], [lon, lat])).toBeLessThanOrEqual(Math.PI / 2 + 1e-6)
      }
    }
    expect(oldHidden).toBeGreaterThan(5)
    expect(newCount).toBeGreaterThan(20)
  })

  test('a plate carrée chart window (#112): meridians labelled at the foot, parallels at the left edge', () => {
    // The chart of a frame: 10 px a degree, the window 30°W–40°E, 0–50°N, by a plain function.
    const chart = ([lon, lat]: [number, number]): [number, number] => [(lon + 30) * 10, (50 - lat) * 10]
    const lines = graticule({step: [10, 10], extent: [[-60, -20], [70, 80]]})
    const requests = graticuleLabelRequests(lines, chart, {measure, extent: [[0, 0], [700, 500]]})
    const placed = layoutLabels(requests, {width: 700, height: 500})
    const meridians = placed.filter(p => p.request.data!.kind === 'meridian'), parallels = placed.filter(p => p.request.data!.kind === 'parallel')
    expect(meridians.map(p => p.request.data!.value).sort((a, b) => a - b)).toEqual([-20, -10, 0, 10, 20, 30])
    expect(meridians.every(p => p.request.data!.edges[p.candidate] === 1 && p.box[3] === 498)).toBe(true)
    expect(parallels.map(p => p.request.data!.value).sort((a, b) => a - b)).toEqual([10, 20, 30, 40])
    expect(parallels.every(p => p.request.data!.edges[p.candidate] === 3 && p.box[0] === 2)).toBe(true)
  })

  test('a polar chart drawn by a function (#108): circles and radials, labels on the canvas, apart', () => {
    // Azimuthal equidistant about the north pole, in degrees of arc, 3 px a degree, the whole planet on a 1100 px canvas.
    const RAD = Math.PI / 180
    const chart = ([lon, lat]: [number, number]): [number, number] => {const r = (90 - lat) * 3; return [550 + r * Math.sin(lon * RAD), 550 + r * Math.cos(lon * RAD)]}
    const lines = graticule({step: [30, 20]})
    const runs = graticuleRuns(lines, chart)
    expect(runs.length).toBe(lines.length)
    // A parallel's run is a circle round the pole.
    const sixty = runs.find(r => r.line.properties.kind === 'parallel' && r.line.properties.value === 60)!.runs[0]
    for (let k = 0; k < sixty.length; k += 2) expect(Math.hypot(sixty[k] - 550, sixty[k + 1] - 550)).toBeCloseTo(90, 6)
    const requests = graticuleLabelRequests(lines, chart, {measure, extent: [[0, 0], [1100, 1100]], parallelLongitude: 345, meridianLatitude: 5})
    const placed = layoutLabels(requests, {width: 1100, height: 1100})
    // Every meridian and parallel is labelled once, on the canvas.
    expect(placed.length).toBe(requests.length)
    expect(requests.length).toBe(12 + 9)
    for (const p of placed) {
      const {positions} = p.request.data!
      if (p.request.data!.kind === 'parallel') expect(Math.abs(positions[2 * p.candidate] - -15)).toBeLessThanOrEqual(30)
    }
  })

  test('step, priority by roundness, and nothing where the canvas is not', () => {
    const projection = geoEquirectangular().translate([400, 200]).scale(400 / Math.PI)
    const lines = graticule({step: [15, 15]})
    const requests = graticuleLabelRequests(lines, projection, {measure, extent: [[0, 0], [800, 400]], step: [30, 30]})
    expect(requests.every(r => r.data!.value % 30 === 0)).toBe(true)
    const ninety = requests.find(r => r.data!.kind === 'meridian' && r.data!.value === 90), thirty = requests.find(r => r.data!.kind === 'meridian' && r.data!.value === 30)
    expect(ninety!.priority).toBeGreaterThan(thirty!.priority!)
    const off = graticuleLabelRequests(lines, () => [-1000, -1000], {measure, extent: [[0, 0], [800, 400]]})
    expect(off).toEqual([])
  })
})
