import {testContext} from './canvas-fixture'
import {afterAll, beforeAll, describe, expect, test} from 'bun:test'
import {geoOrthographic, geoPath} from 'd3-geo'
import {drawRegions, planeFrameProjection, warmRegionPaths} from '../../src/overlays/regions.ts'
import {drawPlaneRegions, warmPlaneRegionPaths} from '../../src/overlays/regionDraw.ts'

/** A Path2D that keeps the calls d3 makes on it. */
class Recorded {
  calls: (string | number)[]
  beginPath() {}
  constructor() {this.calls = []}
  moveTo(x: number, y: number) {this.calls.push('M', x, y)}
  lineTo(x: number, y: number) {this.calls.push('L', x, y)}
  closePath() {this.calls.push('Z')}
  arc(x: number, y: number, r: number) {this.calls.push('A', x, y, r)}
  rect(x: number, y: number, w: number, h: number) {this.calls.push('R', x, y, w, h)}
}
let before: typeof Path2D
beforeAll(() => {before = globalThis.Path2D; Object.assign(globalThis, {Path2D: Recorded})})
afterAll(() => {globalThis.Path2D = before})

/** A 2D context that keeps every call and every setting made on it, in order, with the paths it is given as their calls. */
const context = (width: number, height: number, matrix: { a: number; b: number; c: number; d: number; e: number; f: number; }) => {
  const log: (string | [string, ...unknown[]])[] = [], state = {font: '10px sans-serif', textAlign: 'start', textBaseline: 'alphabetic', globalAlpha: 1, fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, lineJoin: 'miter', miterLimit: 10,
    shadowBlur: 0, shadowOffsetX: 0, shadowOffsetY: 0, globalCompositeOperation: 'source-over', filter: 'none'}
  const target = {
    canvas: {width, height},
    getTransform: () => ({...matrix}),
    save() {log.push('save')}, restore() {log.push('restore')},
    fill(path: Recorded, rule: string) {log.push(['fill', path.calls, rule])}, stroke(path: Recorded) {log.push(['stroke', path.calls])},
    fillText(text: string, x: number, y: number) {log.push(['text', text, x, y])},
    measureText: (text: string) => ({width: text.length * 6, actualBoundingBoxLeft: text.length * 3, actualBoundingBoxRight: text.length * 3, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2}),
  }
  const ctx = new Proxy(target, {
    get: (t, key) => key in t ? Reflect.get(t, key) : Reflect.get(state, key),
    set: (t, key, value) => {Reflect.set(state, key, value); log.push(['set', key, value]); return true},
  })
  return {ctx, log}
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/** Seeded plane layers and views: regions with holes and several parts across a frame, drawn panned, zoomed, clipped and under canvas transforms. */
function planeViews(count: number, seed: number) {
  let s = seed
  const random = () => {s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296}
  const ring = (cx: number, cy: number, r: number, n: number, turn: number) => {
    const out = []
    for (let i = 0; i < n; i++) {const a = turn * i / n * 2 * Math.PI, reach = r * (0.6 + 0.4 * random()); out.push([cx + reach * Math.cos(a), cy + reach * Math.sin(a)])}
    out.push(out[0])
    return out
  }
  const views = []
  for (let v = 0; v < count; v++) {
    const extent: [number, number, number, number] = [-random() * 500, -random() * 400, 100 + random() * 900, 100 + random() * 700], [w0, s0, e0, n0] = extent
    const regions = Array.from({length: 3 + Math.floor(random() * 14)}, (_, i) => {
      const cx = w0 + (e0 - w0) * (random() * 1.4 - 0.2), cy = s0 + (n0 - s0) * (random() * 1.4 - 0.2), r = (e0 - w0) * 10 ** (random() * 2 - 2.5)
      const turn = random() < 0.5 ? 1 : -1, outer = ring(cx, cy, r, 4 + Math.floor(random() * 60), turn)
      const polygon = random() < 0.3 ? [outer, ring(cx, cy, r * 0.3, 8, -turn)] : [outer]
      const geometry = random() < 0.25 ? {type: 'MultiPolygon' as const, coordinates: [polygon, [ring(cx + r * 3, cy, r * 0.5, 12, turn)]]} : {type: 'Polygon' as const, coordinates: polygon}
      return {name: {en: String(i)}, id: `r${i}`, kind: random() < 0.2 ? 'water' : 'land', parent: i && random() < 0.3 ? `r${Math.floor(random() * i)}` : undefined, geometry}
    })
    const width = 200 + Math.floor(random() * 1000), height = 200 + Math.floor(random() * 800)
    const projection = planeFrameProjection({extent}, [width, height], random() < 0.5 ? 10 : 0)
    const [tx, ty] = projection.translate()
    projection.translate([tx + (random() - 0.5) * width, ty + (random() - 0.5) * height]).scale(projection.scale() * 2 ** (random() * 6 - 1))
    if (random() < 0.3) projection.clipExtent([[random() * width / 3, random() * height / 3], [width * (1 - random() / 3), height * (1 - random() / 3)]])
    const k = random() < 0.3 ? 0.5 + random() * 2 : 1
    const matrix = {a: k, b: 0, c: 0, d: k, e: random() < 0.3 ? (random() - 0.5) * width : 0, f: random() < 0.3 ? (random() - 0.5) * height : 0}
    const style: import('../../src/overlays/regionDraw').RegionStyle = {
      fill: random() < 0.2 ? region => region.kind === 'water' ? null : undefined : random() < 0.5 ? region => `#${region.id.length}${region.id.length}0` : undefined,
      strokeWidth: [0, 0.8, 1.1, 3][Math.floor(random() * 4)], fillOpacity: random(), selected: random() < 0.3 ? 'r1' : null, hovered: random() < 0.3 ? 'r2' : null,
      depth: random() < 0.2 ? Math.floor(random() * 2) : undefined, label: random() < 0.4 ? region => region.id === 'r0' ? null : region.id : undefined,
      unculled: random() < 0.1,
    }
    views.push({regions, width, height, projection, matrix, style})
  }
  return views
}

describe('drawPlaneRegions', () => {
  test('under plane frames draws, returns and keeps what drawRegions does, call for call', async () => {
    let calls = 0, culled = 0
    // PLANE_VIEWS runs more of them, PLANE_SEED others.
    for (const {regions, width, height, projection, matrix, style} of planeViews(Number(process.env.PLANE_VIEWS ?? 1500), Number(process.env.PLANE_SEED ?? 7))) {
      // Layer objects of their own, so that each keeps its own paths.
      const sphere = {id: 'test', title: {en: 'Test'}, claims: [], regions}, plane = {id: 'test', title: {en: 'Test'}, claims: [], regions}
      for (let pass = 0; pass < 2; pass++) {
        const a = context(width, height, matrix), b = context(width, height, matrix)
        const drawnA = drawRegions(testContext(a.ctx), projection, sphere, style), drawnB = drawPlaneRegions(testContext(b.ctx), projection, plane, style)
        expect(same(a.log, b.log)).toBe(true)
        expect(same(drawnA.map(({region, path}) => [region.id, (path as Path2D & Recorded).calls]), drawnB.map(({region, path}) => [region.id, (path as Path2D & Recorded).calls]))).toBe(true)
        calls += a.log.length
        culled += drawnA.filter(({path}) => !(path as Path2D & Recorded).calls.length).length
      }
      // Paths built ahead in slices, then drawn.
      const warmA = {id: 'test', title: {en: 'Test'}, claims: [], regions}, warmB = {id: 'test', title: {en: 'Test'}, claims: [], regions}, view: [number, number, number, number] = [0, 0, width, height]
      expect(await warmRegionPaths(projection, warmA, {view, labels: true})).toBe(await warmPlaneRegionPaths(projection, warmB, {view, labels: true}))
      const a = context(width, height, matrix), b = context(width, height, matrix)
      expect(same(drawRegions(testContext(a.ctx), projection, warmA, style).map(({path}) => (path as Path2D & Recorded).calls), drawPlaneRegions(testContext(b.ctx), projection, warmB, style).map(({path}) => (path as Path2D & Recorded).calls))).toBe(true)
      expect(same(a.log, b.log)).toBe(true)
    }
    expect(calls).toBeGreaterThan(50000)
    expect(culled).toBeGreaterThan(1000)
  })

  test('shares the paths drawRegions keeps under a plane frame', () => {
    const [{regions, width, height, projection, matrix}] = planeViews(1, 3), layer = {id: 'test', title: {en: 'Test'}, claims: [], regions}
    const first = drawRegions(testContext(context(width, height, matrix).ctx), projection, layer)
    const again = drawPlaneRegions(testContext(context(width, height, matrix).ctx), projection, layer)
    expect(again.every(({path}, i) => path === first[i].path)).toBe(true)
  })

  test('under a projection of a sphere gives d3 every region as it is, and keeps those paths apart from drawRegions', () => {
    const projection = geoOrthographic().rotate([-10, -20]).translate([200, 200]).scale(150).clipExtent([[0, 0], [400, 400]])
    // Counter-clockwise, as plane frames often have their rings: d3 reads it as the rest of the globe.
    const square = {type: 'Polygon' as const, coordinates: [[[0, 0], [20, 0], [20, 20], [0, 20], [0, 0]]]}
    const layer = {id: 'test', title: {en: 'Test'}, claims: [], regions: [{id: 'a', name: {en: 'a'}, geometry: square}]}
    const sphere = drawRegions(testContext(context(400, 400, {a: 1, b: 0, c: 0, d: 1, e: 0, f: 0}).ctx), projection, layer)
    const plain = drawPlaneRegions(testContext(context(400, 400, {a: 1, b: 0, c: 0, d: 1, e: 0, f: 0}).ctx), projection, layer)
    const whole = new Recorded()
    geoPath(projection, whole)(square)
    expect((plain[0].path as Path2D & Recorded).calls).toEqual(whole.calls)
    expect(plain[0].path).not.toBe(sphere[0].path)
    expect((sphere[0].path as Path2D & Recorded).calls).not.toEqual(whole.calls)
  })
})
