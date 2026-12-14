import {afterAll, beforeAll, describe, expect, test} from 'bun:test'
import {createRegionPainter} from '../../src/overlays/index.ts'
import {layoutLabels, pointLabelCandidates} from '../../src/labels/index.ts'
import {createMapRaster} from '../../src/raster/index.ts'
import {serveMapRaster} from '../../src/raster/worker.ts'

// 0.18.0 lib-render (docs/render-0180.md, item 5): what 0.18.0 adds to drawing works in the Worker of ./raster: the
// painters read rings round a pole there, labels go through a layout there, and the boxes of the labels drawn there
// reach the page with the frame, for the labels the page places on top.

function pair() {
  const ends = [new Set(), new Set()]
  const end = (mine, theirs) => ({
    posted: [],
    postMessage(message, transfer = []) {
      this.posted.push({message, transfer})
      const buffers = transfer.filter(item => item instanceof ArrayBuffer)
      // A bitmap stand-in has a method and cannot be cloned; messages with moved buffers are.
      const data = buffers.length ? structuredClone(message, {transfer: buffers}) : message
      setTimeout(() => {for (const listener of theirs) listener({data})}, 0)
    },
    addEventListener: (type, listener) => mine.add(listener),
    removeEventListener: (type, listener) => mine.delete(listener),
  })
  return [end(ends[0], ends[1]), end(ends[1], ends[0])]
}
class Points {
  points = []
  moveTo(x, y) {this.points.push([x, y])}
  lineTo(x, y) {this.points.push([x, y])}
  arc(x, y) {this.points.push([x, y])}
  closePath() {}
}
function context(canvas) {
  const saved = []
  let m = [1, 0, 0, 1, 0, 0]
  return {
    canvas, texts: [], filled: [], lineWidth: 1, globalCompositeOperation: 'source-over', lineJoin: 'round', miterLimit: 10, font: '',
    getTransform: () => ({a: m[0], b: m[1], c: m[2], d: m[3], e: m[4], f: m[5]}),
    setTransform(...t) {m = t}, resetTransform() {m = [1, 0, 0, 1, 0, 0]}, clearRect() {},
    save() {saved.push(m)}, restore() {m = saved.pop() ?? m},
    fill(path) {this.filled.push(path)}, stroke() {}, beginPath() {}, rect() {}, clip() {}, transform() {},
    fillText(text, x, y) {this.texts.push([text, x, y])}, measureText: text => ({width: text.length * 6}),
    isPointInPath(path, x, y) {
      const xs = path.points.map(p => p[0]), ys = path.points.map(p => p[1])
      return x >= Math.min(...xs) && x <= Math.max(...xs) && y >= Math.min(...ys) && y <= Math.max(...ys)
    },
  }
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

const wrap = x => ((x + 180) % 360 + 360) % 360 - 180
/** An Arctic cap at 60°N written running east (as RFC 7946 might): not split at the antimeridian. */
const cap = Array.from({length: 73}, (_, k) => [wrap(-180 + k * 5), 60])
const square = (lon, lat, r) => [[[lon - r, lat - r], [lon + r, lat - r], [lon + r, lat + r], [lon - r, lat + r], [lon - r, lat - r]]]
const layer = {id: 'w', title: {en: 'W'}, frame: 'earth', claims: [], regions: [
  {id: 'arctic', name: {en: 'Arctic'}, geometry: {type: 'Polygon', coordinates: [cap]}},
  {id: 'a', name: {en: 'Alpha'}, geometry: {type: 'Polygon', coordinates: square(10, 20, 6)}},
  {id: 'b', name: {en: 'Beta'}, geometry: {type: 'Polygon', coordinates: square(30, 20, 6)}},
]}

describe('0.18.0 drawing in the Worker', () => {
  test('a polar cap, labels through a layout, and their boxes back with the frame', async () => {
    const [page, worker] = pair()
    let drawnCtx = null
    serveMapRaster({
      decode: (name, bytes) => createRegionPainter(JSON.parse(new TextDecoder().decode(bytes))),
      draw(ctx, {projection, data, params}) {
        drawnCtx = ctx
        const painter = data.get('regions'), labelBoxes = []
        painter.draw(ctx, projection, {label: r => r.name.en, labelBoxes, labelLayout: (requests, options) => layoutLabels([...requests, ...params.points], options)})
        return {hits: [{id: 'arctic', path: ctx.filled[0]}], labels: labelBoxes}
      },
    }, worker)
    const raster = createMapRaster(page)
    expect(await raster.supported).toBe(true)
    await raster.load('regions', new TextEncoder().encode(JSON.stringify(layer)))
    // A point label the page wants right on Alpha's label point competes in the Worker's layout.
    const points = [{kind: 'point', width: 30, height: 12, candidates: Array.from(pointLabelCandidates(0, 0, 30, 12))}]
    const frame = await raster.render({projection: {kind: 'map', id: 'orthographic', camera: {longitude: 20, latitude: 50, zoom: 1}}, viewport: {width: 400, height: 300}, params: {points}})
    expect(frame.labels.length).toBe(drawnCtx.texts.length)
    expect(frame.labels.length).toBeGreaterThanOrEqual(2)
    expect(drawnCtx.texts.map(t => t[0])).toContain('Arctic')
    // The cap is the cap round the pole, not the rest of the globe: its fill is far smaller than the disc.
    const xs = drawnCtx.filled[0].points.map(p => p[0]), ys = drawnCtx.filled[0].points.map(p => p[1])
    expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(200)
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(400)
    // Each box is a plain array of four numbers, as the page's layout takes them for keepOut.
    for (const box of frame.labels) expect(box.length).toBe(4)
    const keep = layoutLabels([{width: 40, height: 12, candidates: [frame.labels[0][0] + 10, frame.labels[0][1] + 3, 0]}], {keepOut: frame.labels})
    expect(keep.length).toBe(0)
    raster.dispose()
  })
  test('a draw that returns its hits as an array still answers pick, and its frame has no labels', async () => {
    const [page, worker] = pair()
    serveMapRaster({decode: () => null, draw: ctx => {const path = new Points(); path.moveTo(0, 0); path.lineTo(50, 50); return [{id: 'x', path}]}}, worker)
    const raster = createMapRaster(page)
    const frame = await raster.render({projection: {kind: 'map', id: 'orthographic', camera: {longitude: 0, latitude: 0, zoom: 1}}, viewport: {width: 100, height: 100}})
    expect(frame.labels).toBeUndefined()
    expect(await raster.pick([10, 10])).toBe('x')
    raster.dispose()
  })
})
