import {testContext} from './canvas-fixture'
import {afterAll, beforeAll, describe, expect, test} from 'bun:test'
import {geoEquirectangular} from 'd3-geo'
import {placeMapLabels} from '../../src/overlays/layout.ts'
import {createRegionPainter} from '../../src/overlays/regions.ts'

const generator = (seed: number) => () => {seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296}

/** placeMapLabels as 0.15.0 has it (src/overlays/layout.ts at f1cc5a5), before it took keep-out rectangles. */
function placeBefore(labels: { id: string; x: number; y: number; width: number; rank: number; }[], width: number, height: number) {
  const placed = []
  const rows = new Map()
  const overlapsRow = (bucket: {x: number; y: number; width: number}[] | undefined, x: number, y: number, w: number) => {
    if (!bucket) return false
    for (let i = 0; i < bucket.length; i++) {
      const other = bucket[i]
      if (x < other.x + other.width + 4 && x + w + 4 > other.x && y < other.y + 18 && y + 18 > other.y) return true
    }
    return false
  }
  for (const label of labels) {
    const w = label.width
    for (let attempt = 0; attempt < 4; attempt++) {
      const x = label.x + (attempt < 2 ? 7 : -w - 7), y = label.y + (attempt & 1 ? 10 : -8)
      if (x < 2 || y < 2 || x + w > width - 2 || y + 14 > height - 2) continue
      const row = Math.floor(y / 18)
      if (overlapsRow(rows.get(row), x, y, w) || overlapsRow(rows.get(row - 1), x, y, w) || overlapsRow(rows.get(row + 1), x, y, w)) continue
      const candidate = {...label, x, y}
      const bucket = rows.get(row)
      if (bucket) bucket.push(candidate)
      else rows.set(row, [candidate])
      placed.push(candidate)
      break
    }
  }
  return placed
}

/**
 * The Arda atlas's own copy with keep-out rectangles (arda-atlas src/map/labels.ts, `placeLabelsClear` and
 * `controlKeepOuts`, read 2026-12-10), which the library is to place exactly as.
 */
function controlKeepOuts(width: number, height: number): [number, number, number, number][] {
  return [
    [width - 14 - 40 - 4, height - 15 - 113 - 4, width - 14 + 4, height - 15 + 4],
    [16 - 4, 14 - 4, 16 + 18 + 4, 14 + 48 + 4],
  ]
}
function placeLabelsClear(labels: { id: string; x: number; y: number; width: number; rank: number; }[], width: number, height: number, keepOut: number[][]) {
  const placed = []
  const rows = new Map()
  const overlapsRow = (bucket: {x: number; y: number; width: number}[] | undefined, x: number, y: number, w: number) => {
    if (!bucket) return false
    for (let i = 0; i < bucket.length; i++) {
      const other = bucket[i]
      if (x < other.x + other.width + 4 && x + w + 4 > other.x && y < other.y + 18 && y + 18 > other.y) return true
    }
    return false
  }
  const covered = (x: number, y: number, w: number) => {
    for (const [left, top, right, bottom] of keepOut) if (x < right && x + w > left && y < bottom && y + 14 > top) return true
    return false
  }
  for (const label of labels) {
    const w = label.width
    for (let attempt = 0; attempt < 4; attempt++) {
      const x = label.x + (attempt < 2 ? 7 : -w - 7), y = label.y + (attempt & 1 ? 10 : -8)
      if (x < 2 || y < 2 || x + w > width - 2 || y + 14 > height - 2) continue
      if (covered(x, y, w)) continue
      const row = Math.floor(y / 18)
      if (overlapsRow(rows.get(row), x, y, w) || overlapsRow(rows.get(row - 1), x, y, w) || overlapsRow(rows.get(row + 1), x, y, w)) continue
      const candidate = {...label, x, y}
      const bucket = rows.get(row)
      if (bucket) bucket.push(candidate)
      else rows.set(row, [candidate])
      placed.push(candidate)
      break
    }
  }
  return placed
}

/** Random labels: crowded or sparse, some on the edges, widths from a dot to a long name, fractional positions too. */
function labelsOf(random: () => number, width: number, height: number) {
  const count = Math.floor(random() * (random() < 0.3 ? 2000 : 300)), out = []
  for (let i = 0; i < count; i++) {
    const x = random() < 0.1 ? Math.floor(random() * 3) * width / 2 : random() * width, y = random() < 0.1 ? Math.floor(random() * 3) * height / 2 : random() * height
    out.push({id: `l${i}`, x: random() < 0.5 ? Math.round(x) : x, y: random() < 0.5 ? Math.round(y) : y, width: 1 + Math.floor(random() * 160), rank: i})
  }
  return out
}
/** Random keep-out rectangles: the Arda controls, boxes, slivers and one that covers most of the map. */
function keepOutsOf(random: () => number, width: number, height: number) {
  const out = random() < 0.5 ? controlKeepOuts(width, height) : []
  for (let n = Math.floor(random() * 6); n > 0; n--) {
    const left = random() * width, top = random() * height, w = random() < 0.2 ? random() * 2 : random() * width / 3, h = random() < 0.2 ? random() * 2 : random() * height / 3
    out.push([left, top, left + w, top + h])
  }
  if (random() < 0.05) out.push([width * 0.1, height * 0.1, width * 0.9, height * 0.9])
  return out
}
const sizes = [[1280, 860], [390, 844], [200, 120], [1920, 1080]]

describe('placeMapLabels keep-out rectangles', () => {
  test('without them, labels are placed as 0.15.0 placed them, label for label', () => {
    const random = generator(20261210)
    let placed = 0
    for (let trial = 0; trial < 400; trial++) {
      const [width, height] = sizes[trial % sizes.length], labels = labelsOf(random, width, height), expected = placeBefore(labels, width, height)
      placed += expected.length
      expect(placeMapLabels(labels, width, height)).toEqual(expected)
      expect(placeMapLabels(labels, width, height, {})).toEqual(expected)
      expect(placeMapLabels(labels, width, height, {keepOut: []})).toEqual(expected)
    }
    expect(placed).toBeGreaterThan(20000)
  })

  test('with them, labels are placed as the Arda atlas places them, label for label, and none meets a rectangle', () => {
    const random = generator(7)
    let moved = 0, dropped = 0
    for (let trial = 0; trial < 600; trial++) {
      const [width, height] = sizes[trial % sizes.length], labels = labelsOf(random, width, height), keepOut = keepOutsOf(random, width, height)
      const before = JSON.stringify(labels), expected = placeLabelsClear(labels, width, height, keepOut)
      const placed = placeMapLabels(labels, width, height, {keepOut})
      expect(placed).toEqual(expected)
      expect(JSON.stringify(labels)).toBe(before)
      for (const {x, y, width: w} of placed) for (const [left, top, right, bottom] of keepOut) expect(x < right && x + w > left && y < bottom && y + 14 > top).toBe(false)
      // The rectangles change the outcome: a test that ignored them would fail here.
      const free = new Map(placeBefore(labels, width, height).map(label => [label.id, label]))
      for (const label of placed) {const was = free.get(label.id); if (!was || was.x !== label.x || was.y !== label.y) moved++}
      dropped += Math.max(0, free.size - placed.length)
    }
    expect(moved).toBeGreaterThan(1000)
    expect(dropped).toBeGreaterThan(1000)
  })

  test('a covered position passes to the next, and a label covered in all four is dropped like one that collides', () => {
    const label = {id: 'a', x: 100, y: 100, width: 40}
    expect(placeMapLabels([label], 400, 300)).toEqual([{...label, x: 107, y: 92}])
    // Right/above covered: right/below.
    expect(placeMapLabels([label], 400, 300, {keepOut: [[107, 92, 147, 100]]})).toEqual([{...label, x: 107, y: 110}])
    // Both right positions covered: left/above, then left/below.
    expect(placeMapLabels([label], 400, 300, {keepOut: [[140, 80, 160, 130]]})).toEqual([{...label, x: 53, y: 92}])
    expect(placeMapLabels([label], 400, 300, {keepOut: [[140, 80, 160, 130], [60, 92, 70, 95]]})).toEqual([{...label, x: 53, y: 110}])
    expect(placeMapLabels([label], 400, 300, {keepOut: [[50, 90, 150, 130]]})).toEqual([])
    // Touching an edge of a rectangle is not meeting it.
    expect(placeMapLabels([label], 400, 300, {keepOut: [[147, 0, 200, 300], [0, 0, 400, 92]]})).toEqual([{...label, x: 107, y: 92}])
    // A dropped label leaves room for the next, as a collision does.
    const next = {id: 'b', x: 100, y: 120, width: 40}
    expect(placeMapLabels([label, next], 400, 300, {keepOut: [[50, 90, 150, 112]]})).toEqual([{...next, x: 107, y: 112}])
  })
})

/** A Path2D that keeps nothing, and a context that logs the labels it is given. */
class Quiet {moveTo() {} lineTo() {} closePath() {} arc() {} rect() {} addPath() {}}
let before: typeof Path2D
beforeAll(() => {before = globalThis.Path2D; Object.assign(globalThis, {Path2D: Quiet})})
afterAll(() => {globalThis.Path2D = before})
const painter = (width: number, height: number, texts: [string, number, number][]) => new Proxy({canvas: {width, height}, getTransform: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0}),
  fillText(text: string, x: number, y: number) {texts.push([text, x, y])},
  measureText: (text: string) => ({width: text.length * 6, actualBoundingBoxLeft: 0, actualBoundingBoxRight: 0, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2})},
{get: (t, key) => key in t ? Reflect.get(t, key) : () => {}, set: () => true})

describe('createRegionPainter label keep-out rectangles', () => {
  const square = (id: string, lon: number, lat: number, r: number) => ({id, name: {en: id}, geometry: {type: 'Polygon' as const, coordinates: [[[lon - r, lat - r], [lon - r, lat + r], [lon + r, lat + r], [lon + r, lat - r], [lon - r, lat - r]]]}})
  const regions = [square('west', -40, 0, 10), square('east', 40, 0, 8), square('north', 0, 50, 6)]
  const projection = geoEquirectangular().scale(400 / (2 * Math.PI)).translate([200, 100]).clipExtent([[0, 0], [400, 200]])
  const drawWith = (style: import('../../src/overlays/regions').RegionPaintStyle | undefined) => {
    const texts: [string, number, number][] = [], result = createRegionPainter({id: 'test', title: {en: 'Test'}, claims: [], regions}).draw(testContext(painter(400, 200, texts)), projection, {label: region => region.id, ...style})
    return {texts, labels: result.labels}
  }

  test('without them labels are placed as before; a label that meets one is left out, and the count leaves the rectangles out', () => {
    const all = drawWith({}), none = drawWith({labelKeepOut: []})
    expect(all.texts.map(([text]) => text).sort()).toEqual(['east', 'north', 'west'])
    expect(none).toEqual(all)
    const [, x, y] = all.texts.find(([text]) => text === 'east')!
    const kept = drawWith({labelKeepOut: [[x - 2, y - 2, x + 2, y + 2]]})
    expect(kept.texts).toEqual(all.texts.filter(([text]) => text !== 'east'))
    expect(kept.labels).toBe(2)
    // Far from every label: nothing changes.
    expect(drawWith({labelKeepOut: [[390, 190, 400, 200]]})).toEqual(all)
  })
})
