import {testContext} from './canvas-fixture'
import {afterAll, beforeAll, describe, expect, test} from 'bun:test'
import {geoEquirectangular, geoIdentity, geoOrthographic, geoAzimuthalEquidistant} from 'd3-geo'
import {graticule} from '../../src/guides/graticule.ts'
import {createRegionPainter, planeFrameProjection} from '../../src/overlays/index.ts'
import {
  layoutLabels, listLabelIndex, gridLabelIndex, placedLabelBoxes, pointLabelCandidates, REGIONS_FIRST, POINTS_FIRST,
  graticuleLabelRequests, curvedLabelCandidates, glyphAdvances, drawGlyphs,
} from '../../src/labels/index.ts'

// 0.18.0 lib-render (docs/render-0180.md, items 2 and 3): the region painter hands its labels to a layout, per-request
// gaps (#16 minSpacingPx), labels made of several boxes (text along a curve), and seam labels in graticule requests.

const generator = (seed: number) => () => {seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296}
const overlap = (a: import('../../src/labels/layout').LabelBox, b: import('../../src/labels/layout').LabelBox, gx = 0, gy = gx) => a[0] - gx < b[2] && a[2] + gx > b[0] && a[1] - gy < b[3] && a[3] + gy > b[1]

class Path {moveTo() {} lineTo() {} closePath() {} rect() {} arc() {} addPath() {}}
let before: typeof Path2D
beforeAll(() => {before = globalThis.Path2D; Object.assign(globalThis, {Path2D: Path})})
afterAll(() => {globalThis.Path2D = before})
/** A context that keeps the text it draws. */
const context = (width = 800, height = 600) => {
  const texts: [string, number, number][] = []
  const m = {a: 1, b: 0, c: 0, d: 1, e: 0, f: 0}
  return {
    texts, canvas: {width, height}, lineJoin: 'round', miterLimit: 10, globalCompositeOperation: 'source-over', font: '',
    save() {}, restore() {}, getTransform: () => m, transform() {}, beginPath() {}, rect() {}, clip() {}, setTransform() {},
    fill() {}, stroke() {}, fillText(text: string, x: number, y: number) {texts.push([text, x, y])}, measureText: (text: string) => ({width: text.length * 6}),
  }
}
/** A plane layer of n × n square regions over a 100 × 75 frame, with names of varying length. */
const grid = (n: number, random = generator(7)) => {
  const regions = []
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const x0 = i * 100 / n, y0 = j * 75 / n, x1 = (i + 1) * 100 / n, y1 = (j + 1) * 75 / n
    regions.push({id: `r${i}-${j}`, name: {en: 'x'.repeat(3 + Math.floor(random() * 9))}, geometry: {type: 'Polygon' as const, coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]]}})
  }
  return {id: 'grid', title: {en: 'Grid'}, frame: 'plane' as const, claims: [], regions}
}
const frame = {extent: [0, 0, 100, 75] as [number, number, number, number]}

describe('the region painter hands its labels to a layout (item 2)', () => {
  test('layoutLabels with no gap and no canvas places exactly what the painter places itself', () => {
    const layer = grid(14), painter = createRegionPainter(layer), projection = planeFrameProjection(frame, [800, 600])
    const label = (region: import("../../src/content/topology").RegionInfo) => region.name.en
    const own = context(), boxes: import('../../src/labels').LabelBox[] = []
    const a = painter.draw(testContext(own), projection, {label, labelBoxes: boxes})
    const engine = context(), engineBoxes: import('../../src/labels').LabelBox[] = []
    const b = painter.draw(testContext(engine), projection, {label, labelBoxes: engineBoxes, labelLayout: (requests, options) => layoutLabels(requests, {keepOut: options.keepOut, gap: 0, padding: 0})})
    expect(a.labels).toBeGreaterThan(40)
    expect(b.labels).toBe(a.labels)
    expect(engine.texts).toEqual(own.texts)
    expect(engineBoxes).toEqual(boxes)
  })
  test('one collision set with point labels: none overlap, and the order decides who yields', () => {
    const layer = grid(10), painter = createRegionPainter(layer), projection = planeFrameProjection(frame, [800, 600])
    const random = generator(3), points = Array.from({length: 120}, (_, k) => ({name: `place ${k}`, x: 20 + random() * 760, y: 20 + random() * 560}))
    const pointRequests = points.map(p => ({kind: 'point', width: p.name.length * 6, height: 12, candidates: pointLabelCandidates(p.x, p.y, p.name.length * 6, 12), data: p}))
    const counts: Record<string, [number,number]> = {}
    for (const order of [REGIONS_FIRST, POINTS_FIRST]) {
      let placedPoints: import('../../src/labels').PlacedLabel[] = []
      const ctx = context(), boxes: import('../../src/labels').LabelBox[] = []
      const result = painter.draw(testContext(ctx), projection, {label: r => r.name.en, labelBoxes: boxes, labelLayout: (requests, options) => {
        const all = layoutLabels<unknown>([...requests, ...pointRequests], {...options, order, gap: 2})
        placedPoints = all.filter(p => p.request.kind === 'point')
        return all
      }})
      expect(result.labels).toBe(boxes.length)
      expect(ctx.texts.length).toBe(boxes.length)
      // No region label meets a point label, nor another region label.
      const pointBoxes = placedLabelBoxes(placedPoints)
      for (const box of boxes) for (const other of pointBoxes) expect(overlap(box, other, 2)).toBe(false)
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(overlap(boxes[i], boxes[j], 2)).toBe(false)
      counts[order[0]] = [boxes.length, placedPoints.length]
    }
    // Regions first keep more region labels; points first, more point labels.
    expect(counts.region[0]).toBeGreaterThan(counts.point[0])
    expect(counts.point[1]).toBeGreaterThan(counts.region[1])
  })
  test('keep-out rectangles reach the layout, and a canvas from 0, 0 gives it the size', () => {
    const layer = grid(6), painter = createRegionPainter(layer), projection = planeFrameProjection(frame, [800, 600])
    let seen
    painter.draw(testContext(context()), projection, {label: r => r.name.en, labelKeepOut: [[0, 0, 400, 600]], labelLayout: (requests, options) => {seen = options; return layoutLabels(requests, options)}})
    expect(seen!.width).toBe(800)
    expect(seen!.height).toBe(600)
    const ctx = context()
    painter.draw(testContext(ctx), projection, {label: r => r.name.en, labelKeepOut: [[0, 0, 400, 600]], labelLayout: layoutLabels})
    expect(ctx.texts.length).toBeGreaterThan(0)
    for (const [, x] of ctx.texts) expect(x).toBeGreaterThan(400)
  })
})

describe('per-request gaps (#16 minSpacingPx)', () => {
  test('a request keeps its own gap, across and down; others keep the layout gap', () => {
    const random = generator(11)
    const requests = Array.from({length: 300}, (_, k) => {
      const x = random() * 600, y = random() * 400
      return {width: 30, height: 10, candidates: [x, y, 0], gap: k % 2 ? [12, 3] as [number, number] : undefined}
    })
    for (const index of [gridLabelIndex(), listLabelIndex()]) {
      const placed = layoutLabels(requests, {width: 600, height: 400, gap: 1, index})
      for (let i = 0; i < placed.length; i++) for (let j = 0; j < i; j++) {
        const later = placed[i], g = typeof later.request.gap === "number" ? [later.request.gap, later.request.gap] : later.request.gap ?? [1, 1]
        expect(overlap(later.box, placed[j].box, g[0] - 1e-9, g[1] - 1e-9)).toBe(false)
      }
    }
    // Without gaps on requests the result is as before: the gap of the layout.
    const plain = requests.map(({gap, ...r}) => r)
    expect(layoutLabels(plain, {width: 600, height: 400, gap: 1}).map(p => p.index)).toEqual(layoutLabels(plain.map(r => ({...r, gap: 1})), {width: 600, height: 400, gap: 1}).map(p => p.index))
  })
})

describe('text along curves (item 3)', () => {
  const advances = (text: string) => glyphAdvances(text, g => g === ' ' ? 4 : 7).advances
  const arc = (cx: number, cy: number, r: number, a0: number, a1: number, n = 64) => {
    const out = []
    for (let k = 0; k <= n; k++) {const a = a0 + (a1 - a0) * k / n; out.push(cx + r * Math.cos(a), cy + r * Math.sin(a))}
    return out
  }
  test('a straight line turns the text to it; glyphs sit along it, spaced by their advances', () => {
    const line = [100, 100, 300, 300], {candidates, glyphs, parts} = curvedLabelCandidates(line, advances('RIVER'), 10)
    expect(candidates.length).toBeGreaterThan(0)
    const g = glyphs(0)
    for (let k = 0; k < 5; k++) {
      expect(g[3 * k + 2]).toBeCloseTo(Math.PI / 4, 9)
      // On the line y = x.
      expect(g[3 * k + 1]).toBeCloseTo(g[3 * k], 9)
      if (k) expect(Math.hypot(g[3 * k] - g[3 * k - 3], g[3 * k + 1] - g[3 * k - 2])).toBeCloseTo(7, 9)
    }
    expect(parts(0).length).toBe(20)
  })
  test('upright: a line drawn right to left is read left to right; offset moves the text above the line', () => {
    const line = [300, 100, 100, 100]
    const {glyphs} = curvedLabelCandidates(line, advances('ABC'), 10), g = glyphs(0)
    expect(g[0]).toBeLessThan(g[3])
    for (let k = 0; k < 3; k++) expect(Math.abs(g[3 * k + 2])).toBeLessThan(1e-12)
    const raised = curvedLabelCandidates(line, advances('ABC'), 10, {offset: 8}).glyphs(0)
    for (let k = 0; k < 3; k++) expect(raised[3 * k + 1]).toBeCloseTo(92, 9)
    const backwards = curvedLabelCandidates(line, advances('ABC'), 10, {upright: false}).glyphs(0)
    expect(backwards[0]).toBeGreaterThan(backwards[3])
    expect(Math.abs(backwards[2])).toBeCloseTo(Math.PI, 12)
  })
  test('bends sharper than maxTurn are passed over; a line shorter than the text has none', () => {
    const corner = [100, 100, 160, 100, 160, 160]
    const tight = curvedLabelCandidates(corner, advances('ABCDEFGH'), 10, {spacing: 4})
    for (let c = 0; c < tight.candidates.length / 3; c++) {
      const g = tight.glyphs(c)
      for (let k = 1; k < 8; k++) expect(Math.abs(g[3 * k + 2] - g[3 * k - 1])).toBeLessThanOrEqual(Math.PI / 6 + 1e-12)
    }
    expect(curvedLabelCandidates([0, 0, 10, 0], advances('LONG NAME'), 10).candidates.length).toBe(0)
  })
  test('curved labels share the collision set: no glyph box meets another label, upright or curved', () => {
    const random = generator(5), requests = []
    for (let k = 0; k < 60; k++) {
      const text = 'Stream ' + k, cx = 50 + random() * 700, cy = 50 + random() * 500, r = 40 + random() * 120, a0 = random() * 6
      const curved = curvedLabelCandidates(arc(cx, cy, r, a0, a0 + 2.5), advances(text), 11, {spacing: 12})
      if (curved.candidates.length) requests.push({kind: 'line' as const, width: 0, height: 11, ...curved, data: text})
      const x = random() * 800, y = random() * 600
      requests.push({kind: 'point' as const, width: 40, height: 12, candidates: pointLabelCandidates(x, y, 40, 12)})
    }
    const placed = layoutLabels(requests, {width: 800, height: 600, gap: 1, order: ['line', 'point']})
    const boxes = placed.map((p): import("../../src/labels").LabelBox[] => {
      if (!p.request.parts) return [p.box]
      const b = p.request.parts(p.candidate), out: [number,number,number,number][] = []
      for (let o = 0; o < b.length; o += 4) out.push([b[o], b[o + 1], b[o + 2], b[o + 3]])
      return out
    })
    let curvedPlaced = 0
    for (let i = 0; i < boxes.length; i++) {
      if (placed[i].request.parts) curvedPlaced++
      for (let j = 0; j < i; j++) for (const a of boxes[i]) for (const b of boxes[j]) expect(overlap(a, b, 1 - 1e-9)).toBe(false)
      // Every glyph is on the canvas less the padding.
      for (const a of boxes[i]) expect(a[0] >= 2 && a[1] >= 2 && a[2] <= 798 && a[3] <= 598).toBe(true)
    }
    expect(curvedPlaced).toBeGreaterThan(20)
  })
  test('drawGlyphs draws each glyph turned at its place', () => {
    const calls: unknown[] = []
    const ctx = {save() {}, restore() {}, getTransform: () => 'm', setTransform: (m: string) => calls.push(['set', m]), translate: (x: number, y: number) => calls.push(['at', x, y]), rotate: (a: number) => calls.push(['turn', a]), fillText: (t: string) => calls.push(['text', t])}
    drawGlyphs(ctx as typeof ctx & CanvasRenderingContext2D, ['a', 'b'], [1, 2, 0.5, 3, 4, 0.6])
    expect(calls).toEqual([['set', 'm'], ['at', 1, 2], ['turn', 0.5], ['text', 'a'], ['set', 'm'], ['at', 3, 4], ['turn', 0.6], ['text', 'b']])
  })
})

describe('graticule requests on both sides of a seam (item 3)', () => {
  const lines = graticule({step: [30, 30]}), measure = (text: string): [number, number] => [text.length * 7, 12]
  test('±180° on an unrotated world map: two requests, left and right, both placed', () => {
    const projection = geoEquirectangular().fitSize([800, 400], {type: 'Sphere'})
    const one = graticuleLabelRequests(lines, projection, {measure, extent: [[0, 0], [800, 400]]})
    const both = graticuleLabelRequests(lines, projection, {measure, extent: [[0, 0], [800, 400]], seamLabels: 'both'})
    const seam = both.filter(r => r.data!.side)
    // The ±180° meridian lies on both edges of the canvas: `one` has no room for it, `both` labels it beside each edge.
    expect(seam.map(r => [Math.abs(r.data!.value), r.data!.side]).sort()).toEqual([[180, 'left'], [180, 'right']])
    expect(one.some(r => r.data!.kind === 'meridian' && Math.abs(r.data!.value) === 180)).toBe(false)
    expect(both.length).toBe(one.length + 2)
    // The other requests are those of `one`.
    expect(both.filter(r => !r.data!.side)).toEqual(one)
    const placed = layoutLabels(both, {width: 800, height: 400})
    const sides = placed.filter(p => p.request.data!.side)
    expect(sides.length).toBe(2)
    const left = sides.find(p => p.request.data!.side === 'left'), right = sides.find(p => p.request.data!.side === 'right')
    expect(left!.x).toBeLessThan(100)
    expect(right!.x).toBeGreaterThan(700)
  })
  test('a turned world map labels the meridian opposite its centre on both sides; a linear plane chart labels ±180° at both ends', () => {
    const turned = geoEquirectangular().rotate([-30, 0]).fitSize([800, 400], {type: 'Sphere'})
    const seam = graticuleLabelRequests(lines, turned, {measure, extent: [[0, 0], [800, 400]], seamLabels: 'both'}).filter(r => r.data!.side)
    expect(seam.map(r => r.data!.value)).toEqual([-150, -150])
    expect(seam.map(r => r.data!.side).sort()).toEqual(['left', 'right'])
    const chart = geoIdentity().reflectY(true).fitSize([720, 360], {type: 'Polygon', coordinates: [[[-180, -90], [180, -90], [180, 90], [-180, 90], [-180, -90]]]})
    const flat = graticuleLabelRequests(lines, chart, {measure, extent: [[0, 0], [720, 360]], seamLabels: 'both'}).filter(r => r.data!.side)
    expect(flat.map(r => r.data!.side).sort()).toEqual(['left', 'right'])
  })
  test('a globe and an azimuthal disc make no second label off the disc (#54)', () => {
    for (const projection of [geoOrthographic().rotate([-20, -30]).translate([300, 300]).scale(280), geoAzimuthalEquidistant().clipAngle(150).translate([300, 300]).scale(90)]) {
      const one = graticuleLabelRequests(lines, projection, {measure, extent: [[0, 0], [600, 600]]})
      const both = graticuleLabelRequests(lines, projection, {measure, extent: [[0, 0], [600, 600]], seamLabels: 'both'})
      for (const r of both) for (let k = 0; k < r.candidates.length; k += 3) expect(Math.hypot(r.candidates[k] - 300, r.candidates[k + 1] - 300)).toBeLessThan(300)
      expect(both).toEqual(one)
    }
  })
  test('minSpacingPx is each request\'s gap', () => {
    const projection = geoEquirectangular().fitSize([800, 400], {type: 'Sphere'})
    const requests = graticuleLabelRequests(lines, projection, {measure, extent: [[0, 0], [800, 400]], minSpacingPx: [40, 6] as [number, number]})
    expect(requests.every(r => Array.isArray(r.gap) && r.gap[0] === 40 && r.gap[1] === 6)).toBe(true)
    const placed = layoutLabels(requests, {width: 800, height: 400})
    for (let i = 0; i < placed.length; i++) for (let j = 0; j < i; j++) expect(overlap(placed[i].box, placed[j].box, 40 - 1e-9, 6 - 1e-9)).toBe(false)
    expect(graticuleLabelRequests(lines, projection, {measure, extent: [[0, 0], [800, 400]]}).every(r => r.gap === undefined)).toBe(true)
  })
})
