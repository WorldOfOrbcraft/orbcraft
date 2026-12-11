import {afterAll, beforeAll, describe, expect, test} from 'bun:test'
import {geoPath} from 'd3-geo'
import {decodeRecords, encodeRecords} from '../../src/content/index.ts'
import {drawRegions} from '../../src/overlays/index.ts'
import {createMapRaster} from '../../src/raster/index.ts'
import {serveMapRaster} from '../../src/raster/worker.ts'

// 0.16.0 lib-render (docs/render-0160.md, #90): a map drawn in a Worker. The Worker side runs here on a pair of
// ports and a stand-in OffscreenCanvas (Bun has none); tools/perf/raster-tbt.mjs measures the real thing in Chromium.

/** Two ends of a channel: what one posts, the other's listeners get in a later task; ArrayBuffers move, as transfers do. */
function pair() {
  const ends = [new Set(), new Set()]
  const end = (mine, theirs) => ({
    posted: [],
    postMessage(message, transfer = []) {
      this.posted.push({message, transfer})
      const buffers = transfer.filter(item => item instanceof ArrayBuffer)
      const data = buffers.length ? structuredClone(message, {transfer: buffers}) : message
      setTimeout(() => {for (const listener of theirs) listener({data})}, 0)
    },
    addEventListener: (type, listener) => mine.add(listener),
    removeEventListener: (type, listener) => mine.delete(listener),
  })
  return [end(ends[0], ends[1]), end(ends[1], ends[0])]
}
/** A context that keeps paths and answers isPointInPath by the bounding box of the path's points. */
class Points {
  points = []
  moveTo(x, y) {this.points.push([x, y])}
  lineTo(x, y) {this.points.push([x, y])}
  arc(x, y) {this.points.push([x, y])}
  closePath() {}
}
function context(canvas) {
  const calls = [], saved = []
  let m = [1, 0, 0, 1, 0, 0]
  return new Proxy({
    canvas, calls,
    getTransform: () => ({a: m[0], b: m[1], c: m[2], d: m[3], e: m[4], f: m[5]}),
    setTransform: (...t) => {m = t; calls.push(['setTransform', ...t])},
    // As a canvas: the transform is part of the saved state (0.17.0: picking resets it and tests CSS pixels).
    resetTransform: () => {m = [1, 0, 0, 1, 0, 0]},
    save() {saved.push(m)}, restore() {m = saved.pop() ?? m},
    // Within half the line width of a horizontal line through the path's points (enough for the line picked below).
    isPointInStroke(path, x, y) {
      const py = (y - m[5]) / m[3], px = (x - m[4]) / m[0], xs = path.points.map(p => p[0])
      return path.points.some(p => Math.abs(p[1] - py) <= this.lineWidth / 2) && px >= Math.min(...xs) && px <= Math.max(...xs)
    },
    lineWidth: 1,
    isPointInPath(path, x, y) {
      const px = (x - m[4]) / m[0], py = (y - m[5]) / m[3], xs = path.points.map(p => p[0]), ys = path.points.map(p => p[1])
      return px >= Math.min(...xs) && px <= Math.max(...xs) && py >= Math.min(...ys) && py <= Math.max(...ys)
    },
    globalCompositeOperation: 'source-over',
  }, {get: (t, key) => key in t ? t[key] : (...args) => {calls.push([key, ...args])}, set: (t, key, value) => {t[key] = value; return true}})
}
let saved
beforeAll(() => {
  saved = [globalThis.OffscreenCanvas, globalThis.Path2D]
  globalThis.Path2D = Points
  globalThis.OffscreenCanvas = class {
    constructor(width, height) {this.width = width; this.height = height}
    getContext() {return this.ctx ??= context(this)}
    transferToImageBitmap() {return {width: this.width, height: this.height, closed: false, close() {this.closed = true}}}
  }
})
afterAll(() => {[globalThis.OffscreenCanvas, globalThis.Path2D] = saved})

const square = (lon, lat, r) => ({type: 'Polygon', coordinates: [[[lon - r, lat - r], [lon + r, lat - r], [lon + r, lat + r], [lon - r, lat + r], [lon - r, lat - r]]]})
function setup(draws = []) {
  const [page, worker] = pair()
  serveMapRaster({
    decode: (name, bytes) => ({name, layer: {id: name, regions: decodeRecords(bytes)}}),
    draw(ctx, frame) {
      draws.push(frame)
      const layer = frame.data.get('regions')?.layer
      if (!layer) return
      return drawRegions(ctx, frame.projection, layer, {unculled: true}).map(({region, path}) => ({id: region.id, path}))
    },
  }, worker)
  return {page, worker, raster: createMapRaster(page)}
}
const regions = [{id: 'a', name: {en: 'A'}, geometry: square(-71, 42, 1)}, {id: 'b', name: {en: 'B'}, geometry: square(-60, 42, 1)}]
const request = (camera, params) => ({projection: {kind: 'map', id: 'orthographic', camera}, viewport: {width: 400, height: 300}, pixelRatio: 2, params})

describe('createMapRaster and serveMapRaster', () => {
  test('0.17.0: a line is picked within the tolerance of its stroke, in CSS pixels whatever the pixel ratio', async () => {
    const [page, worker] = pair()
    serveMapRaster({
      decode: () => null,
      draw() {
        const road = new Path2D(); road.moveTo(100, 150); road.lineTo(300, 150)
        return [{id: 'road', path: road, line: true, width: 2}]
      },
    }, worker)
    const raster = createMapRaster(page)
    await raster.render(request({longitude: 0, latitude: 0, zoom: 1}))
    expect(await raster.pick([200, 151])).toBe('road')
    expect(await raster.pick([200, 155])).toBeNull()
    expect(await raster.pick([200, 155], {tolerance: 4})).toBe('road')
    expect(page.posted.at(-1).message.tolerance).toBe(4)
    raster.dispose()
  })

  test('the Worker says it can draw, decodes moved bytes, draws at the pixel ratio and picks', async () => {
    const {page, raster} = setup()
    expect(await raster.supported).toBe(true)
    const bytes = encodeRecords(regions), length = bytes.length
    await raster.load('regions', bytes)
    // The bytes moved to the Worker: the page's view of them is empty.
    expect(bytes.length).toBe(0)
    expect(page.posted.find(p => p.message.t === 'load').transfer.length).toBe(1)
    expect(length).toBeGreaterThan(100)
    const frame = await raster.render(request({longitude: -71, latitude: 42, zoom: 3}))
    expect(frame.frame).toBeGreaterThan(0)
    expect([frame.bitmap.width, frame.bitmap.height]).toEqual([800, 600])
    // The region at the middle of the map is under the middle of the viewport; the corner has nothing.
    expect(await raster.pick([200, 150])).toBe('a')
    expect(await raster.pick([2, 2])).toBeNull()
    raster.dispose()
    expect(frame.bitmap.closed).toBe(true)
    await expect(raster.render(request({longitude: 0, latitude: 0, zoom: 1}))).rejects.toThrow('disposed')
  })
  test('one frame at a time, the latest request wins', async () => {
    const draws = [], {raster} = setup(draws)
    const first = raster.render(request({longitude: 0, latitude: 0, zoom: 1}, 1))
    const second = raster.render(request({longitude: 1, latitude: 0, zoom: 1}, 2))
    const third = raster.render(request({longitude: 2, latitude: 0, zoom: 1}, 3))
    expect(await second).toBeNull()
    const [a, c] = await Promise.all([first, third])
    expect(draws.map(d => d.params)).toEqual([1, 3])
    expect(raster.latest()).toBe(c)
    // The frame replaced is closed.
    expect(a.bitmap.closed).toBe(true)
  })
  test('the projection is made in the Worker from its description', async () => {
    const draws = [], {raster} = setup(draws)
    await raster.render(request({longitude: -71, latitude: 42, zoom: 3}))
    expect(draws[0].projection([-71, 42]).map(Math.round)).toEqual([200, 150])
    await raster.render({projection: {kind: 'plane', frame: {extent: [0, 0, 100, 50]}, camera: {longitude: 50, latitude: 25, zoom: 0}}, viewport: {width: 400, height: 300}})
    expect(draws[1].projection([50, 25])).toEqual([200, 150])
    expect(draws[1].pixelRatio).toBe(1)
    // An error in the Worker rejects the request.
    await expect(raster.render({...request(), projection: {kind: 'map', id: 'nope', camera: {longitude: 0, latitude: 0, zoom: 1}}})).rejects.toThrow('nope')
  })
  test('paint puts a plane frame where the camera now shows it', async () => {
    const {raster} = setup()
    const frame = {extent: [0, 0, 100, 50]}
    await raster.render({projection: {kind: 'plane', frame, camera: {longitude: 50, latitude: 25, zoom: 0}}, viewport: {width: 400, height: 300}})
    const calls = [], ctx = {drawImage: (...args) => calls.push(args)}
    expect(raster.paint(ctx)).toBe(true)
    expect(calls[0].slice(1)).toEqual([0, 0, 400, 300])
    // Zoomed in by one about a camera moved 10 units east: a point keeps its place on the map.
    raster.paint(ctx, {longitude: 60, latitude: 25, zoom: 1})
    const [, x, y, w, h] = calls[1]
    expect([w, h]).toEqual([800, 600])
    // The frame point [60, 25] was at pixel 200 + 10 · 2.56 = 225.6 and is now in the middle.
    expect(x + 225.6 * 2).toBeCloseTo(200, 9)
    expect(y + 150 * 2).toBeCloseTo(150, 9)
  })
  test('a Worker without OffscreenCanvas says so', async () => {
    const keep = globalThis.OffscreenCanvas
    globalThis.OffscreenCanvas = undefined
    try {expect(await setup().raster.supported).toBe(false)} finally {globalThis.OffscreenCanvas = keep}
  })
  test('URLs are fetched in the Worker; a copy leaves the page its bytes', async () => {
    const {raster} = setup()
    const bytes = encodeRecords(regions)
    await raster.load('regions', bytes, {copy: true})
    expect(bytes.length).toBeGreaterThan(0)
    const server = Bun.serve({port: 0, fetch: () => new Response(encodeRecords(regions))})
    try {await raster.load('regions', `http://127.0.0.1:${server.port}/r.bin`)} finally {server.stop(true)}
    await raster.render(request({longitude: -60, latitude: 42, zoom: 3}))
    expect(await raster.pick([200, 150])).toBe('b')
  })
})
