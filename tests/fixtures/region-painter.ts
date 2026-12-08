import {geoEqualEarth, geoEquirectangular, geoOrthographic, type GeoProjection} from 'd3-geo'
import {buildRegionTopology, rankRegionTopology, refineRegionLayer, regionLabelPoint} from '../../dist/content.js'
import {createRegionPainter, createViewRaster, drawRegions, pickRegion, planeFrameProjection, warmRegionPaths} from '../../dist/overlays.js'

type Ring = [number, number][]
interface Cell {id: string; parent?: string; name: {en: string}; kind?: string; geometry: {type: 'Polygon'; coordinates: Ring[]}}

function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
/** A jittered n×n quad mesh of cells in 3×3 parent blocks, mapped into a box. */
function mesh(n: number, box: [number, number, number, number]) {
  const r = rng(7), pts: [number, number][][] = []
  const [x0, y0, x1, y1] = box, sx = (x1 - x0) / n, sy = (y1 - y0) / n
  for (let i = 0; i <= n; i++) {
    pts.push([])
    for (let j = 0; j <= n; j++) {
      const edge = i === 0 || j === 0 || i === n || j === n
      pts[i].push([Number((x0 + (i + (edge ? 0 : (r() - 0.5) * 0.6)) * sx).toFixed(6)), Number((y0 + (j + (edge ? 0 : (r() - 0.5) * 0.6)) * sy).toFixed(6))])
    }
  }
  const regions: Cell[] = [], block = 3
  for (let bi = 0; bi < n; bi += block) for (let bj = 0; bj < n; bj += block) {
    const ring: Ring = [], i1 = Math.min(n, bi + block), j1 = Math.min(n, bj + block)
    for (let i = bi; i < i1; i++) ring.push(pts[i][bj])
    for (let j = bj; j < j1; j++) ring.push(pts[i1][j])
    for (let i = i1; i > bi; i--) ring.push(pts[i][j1])
    for (let j = j1; j > bj; j--) ring.push(pts[bi][j])
    ring.push(ring[0])
    regions.push({id: `b${bi}_${bj}`, name: {en: 'B'}, geometry: {type: 'Polygon', coordinates: [ring]}})
  }
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) regions.push({id: `c${i}_${j}`, parent: `b${i - i % block}_${j - j % block}`, name: {en: `C${i}.${j}`}, kind: (i + j) % 7 === 0 ? 'water' : 'land',
    geometry: {type: 'Polygon', coordinates: [[pts[i][j], pts[i + 1][j], pts[i + 1][j + 1], pts[i][j + 1], pts[i][j]]]}})
  return {id: 'mesh', title: {en: 'Mesh'}, claims: [], regions}
}

const PALETTE = ['#b5651d', '#2e8b57', '#4169e1', '#c71585', '#daa520', '#008b8b', '#9932cc', '#cd5c5c', '#556b2f', '#4682b4', '#d2691e', '#708090']
const colourOf = (region: {id: string}) => {
  let h = 0
  for (let i = 0; i < region.id.length; i++) h = (h * 31 + region.id.charCodeAt(i)) >>> 0
  return PALETTE[h % PALETTE.length]
}
const rgb = (hex: string) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)]
function canvasOf(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width; canvas.height = height
  document.body.append(canvas)
  return canvas.getContext('2d', {willReadFrequently: true})!
}
const clear = (ctx: CanvasRenderingContext2D) => {ctx.save(); ctx.resetTransform(); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height); ctx.restore()}
/** How many of the regions show their fill colour at their label point. */
function coloured(ctx: CanvasRenderingContext2D, regions: Cell[], project: (point: [number, number]) => [number, number] | null, factor = 1) {
  let matches = 0, checked = 0
  for (const region of regions) {
    const label = regionLabelPoint(region)
    const pixel = label && project(label.point as [number, number])
    if (!pixel) continue
    const x = Math.round(pixel[0] * factor), y = Math.round(pixel[1] * factor)
    if (x < 2 || y < 2 || x >= ctx.canvas.width - 2 || y >= ctx.canvas.height - 2) continue
    checked++
    const [r, g, b] = ctx.getImageData(x, y, 1, 1).data, want = rgb(colourOf(region))
    if (Math.abs(r - want[0]) + Math.abs(g - want[1]) + Math.abs(b - want[2]) <= 6) matches++
  }
  return {matches, checked}
}
/** Share of pixels that differ visibly between two canvases of the same size. */
function difference(a: CanvasRenderingContext2D, b: CanvasRenderingContext2D) {
  const {width, height} = a.canvas, p = a.getImageData(0, 0, width, height).data, q = b.getImageData(0, 0, width, height).data
  let differing = 0
  for (let k = 0; k < p.length; k += 4) if (Math.abs(p[k] - q[k]) + Math.abs(p[k + 1] - q[k + 1]) + Math.abs(p[k + 2] - q[k + 2]) > 96) differing++
  return differing / (width * height)
}
/** Median time of a frame in ms; reading a pixel back makes the canvas finish its work. */
function frames(ctx: CanvasRenderingContext2D, count: number, frame: (k: number) => void) {
  const times: number[] = []
  for (let k = 0; k < count; k++) {
    const start = performance.now()
    frame(k)
    ctx.getImageData(0, 0, 1, 1)
    times.push(performance.now() - start)
  }
  times.sort((x, y) => x - y)
  return Number(times[times.length >> 1].toFixed(2))
}

const W = 1200, H = 800

function plane() {
  const source = mesh(30, [0, 0, 300, 300])
  const layer = refineRegionLayer(source, {maxSegment: 0.4, roughness: 0.25, seed: 'painter'}).layer as {id: string; regions: Cell[]}
  const cells = layer.regions.filter(region => region.parent)
  const vertices = layer.regions.reduce((sum, region) => sum + region.geometry.coordinates[0].length - 1, 0)
  const style = {depth: 1, fill: colourOf, fillOpacity: 1}
  const home = planeFrameProjection({extent: [0, 0, 300, 300]}, [W, H], 8)
  const k = (home as unknown as {scale(): number}).scale()
  /** The home projection zoomed about a frame point that stays at the middle of the canvas. */
  const view = (zoom: number, cx: number, cy: number) => (planeFrameProjection({extent: [0, 0, 300, 300]}, [W, H], 8) as unknown as {scale(k: number): {translate(t: [number, number]): GeoProjection}})
    .scale(k * zoom).translate([W / 2 - k * zoom * cx, H / 2 + k * zoom * cy])

  const reference = canvasOf(W, H), painted = canvasOf(W, H)
  clear(reference)
  const drawn = drawRegions(reference, home, layer as never, style as never)
  const painter = createRegionPainter(layer as never, {detail: [0.02, 0.05, 0.1, 0.2, 0.4, 0.8, 1.6]})
  clear(painted)
  const whole = painter.draw(painted, home, style)
  const out: Record<string, unknown> = {vertices, cells: cells.length, whole,
    wholeReference: coloured(reference, cells, p => home(p)), wholePainted: coloured(painted, cells, p => home(p)), wholeDifference: difference(reference, painted)}

  // Zoomed in twelve times on a place off centre.
  const near = view(12, 131, 173)
  clear(reference); clear(painted)
  const drawnNear = drawRegions(reference, near, layer as never, style as never)
  const close = painter.draw(painted, near, style)
  out.close = close
  out.closePainted = coloured(painted, cells, p => near(p))
  out.closeDifference = difference(reference, painted)
  // Picking agrees with the drawn paths away from the borders.
  const random = rng(99)
  let picks = 0, agree = 0, found = 0
  for (let n = 0; n < 400; n++) {
    const pixel: [number, number] = [Math.floor(random() * W) + 0.5, Math.floor(random() * H) + 0.5]
    const expected = pickRegion(reference, drawnNear, pixel)?.id ?? null
    const got = painter.pick(near, pixel, {depth: 1})?.id ?? null
    picks++
    if (got) found++
    if (got === expected) agree++
  }
  out.picks = {picks, agree, found}
  out.pickDeepest = painter.pick(home, home([155, 155])!)?.id ?? null
  out.pickTop = painter.pick(home, home([155, 155])!, {depth: 0})?.id ?? null
  out.pickOutside = painter.pick(home, [2, 2])?.id ?? null

  // A canvas scaled for a dense display draws the same regions with finer detail.
  const dense = canvasOf(W * 2, H * 2)
  clear(dense); dense.scale(2, 2)
  out.dense = painter.draw(dense, home, style)
  out.densePainted = coloured(dense, cells, p => home(p), 2)

  // Emphasis and labels.
  clear(painted)
  const marked = painter.draw(painted, near, {...style, selected: 'c13_17', selectedStroke: '#ff0000', hovered: 'c12_17', strokeWidth: 3, label: region => region.name.en, labelColor: '#ffffff', labelMinSize: 24})
  const pixels = painted.getImageData(0, 0, W, H).data
  let red = 0
  for (let n = 0; n < pixels.length; n += 4) if (pixels[n] > 240 && pixels[n + 1] < 20 && pixels[n + 2] < 20) red++
  out.marked = marked
  out.red = red
  clear(painted)
  out.labelsWhole = painter.draw(painted, home, {...style, label: region => region.name.en, labelMinSize: 40}).labels
  out.labelsAll = painter.draw(painted, home, {...style, label: region => region.name.en}).labels
  out.unfilled = painter.draw(painted, home, {depth: 0, fill: () => null, strokeWidth: 2}).regions

  // An outline on its own, as drawn over a map kept as a bitmap.
  clear(painted)
  painter.outline(painted, near, ['c13_17', null, 'nowhere'], {stroke: '#00ff00', strokeWidth: 3})
  const outlined = painted.getImageData(0, 0, W, H).data
  let green = 0, stray = 0
  for (let n = 0; n < outlined.length; n += 4) {
    if (outlined[n] < 20 && outlined[n + 1] > 240 && outlined[n + 2] < 20) green++
    else if (outlined[n] > 40 || outlined[n + 2] > 40) stray++
  }
  out.outline = {green, stray}

  // A map kept as a bitmap: the same view copies it, a moving view moves it, a settled view paints afresh.
  const raster = createViewRaster()
  const shown = canvasOf(W, H), fresh0 = canvasOf(W, H)
  const show = (projection: GeoProjection, moving: boolean, key = 'k') => {clear(shown); return raster.draw(shown, projection, target => {painter.draw(target, projection, style)}, {moving, key})}
  const exact = (projection: GeoProjection) => {clear(fresh0); painter.draw(fresh0, projection, style); return difference(shown, fresh0)}
  const steps: Record<string, unknown> = {}
  steps.first = [show(home, false), exact(home)]
  steps.again = [show(home, false), exact(home)]
  const shifted = view(1, 150 - 40 / k, 150 + 24 / k)
  steps.dragged = [show(shifted, true), exact(shifted)]
  steps.settled = [show(shifted, false), exact(shifted)]
  const zoomed = view(1.5, 150, 150)
  steps.pinched = [show(zoomed, true), exact(zoomed)]
  steps.far = [show(view(1, 400, 150), true)]
  steps.restyled = [show(view(1, 400, 150), false, 'other')]
  steps.shrunk = [show(view(0.5, 400, 150), true, 'other')]
  out.raster = steps

  // Frame times while panning: every frame has another projection.
  const pan = (n: number) => view(1, 150 + n * 0.37, 150 - n * 0.23), panNear = (n: number) => view(12, 131 + n * 0.11, 173 + n * 0.07)
  const timing: Record<string, number> = {}
  timing.referencePan = frames(reference, 9, n => {clear(reference); drawRegions(reference, pan(n), layer as never, style as never)})
  timing.painterPan = frames(painted, 9, n => {clear(painted); painter.draw(painted, pan(n), style)})
  timing.referencePanNear = frames(reference, 9, n => {clear(reference); drawRegions(reference, panNear(n), layer as never, style as never)})
  timing.painterPanNear = frames(painted, 9, n => {clear(painted); painter.draw(painted, panNear(n), style)})
  // The same view drawn again, as for a hover: both keep their paths.
  timing.referenceStill = frames(reference, 9, n => {clear(reference); drawRegions(reference, home, layer as never, {...style, hovered: cells[n].id} as never)})
  timing.painterStill = frames(painted, 9, n => {clear(painted); painter.draw(painted, home, {...style, hovered: cells[n].id})})
  // With the map kept as a bitmap, a drag moves it and a hover only adds an outline.
  const moving = createViewRaster()
  timing.rasterPan = frames(shown, 9, n => {clear(shown); moving.draw(shown, pan(n), target => {painter.draw(target, pan(n), style)}, {moving: true})})
  moving.draw(shown, home, target => {painter.draw(target, home, style)})
  timing.rasterStill = frames(shown, 9, n => {clear(shown); moving.draw(shown, home, target => {painter.draw(target, home, style)}); painter.outline(shown, home, [cells[n].id])})
  const fresh = createRegionPainter(layer as never, {detail: [0.02, 0.05, 0.1, 0.2, 0.4, 0.8, 1.6]})
  const start = performance.now()
  fresh.draw(painted, home, style); painted.getImageData(0, 0, 1, 1)
  timing.painterFirst = Number((performance.now() - start).toFixed(2))
  const pickStart = performance.now()
  for (let n = 0; n < 10000; n++) painter.pick(near, [random() * W, random() * H])
  timing.picks10000 = Number((performance.now() - pickStart).toFixed(2))
  out.timing = timing

  // Levels of detail computed beforehand travel with a topology; another topology's are refused.
  const topology = buildRegionTopology(layer as never, {ringStarts: false})
  const detail = rankRegionTopology(topology, [0.05, 0.2, 0.8])
  const fromTopology = createRegionPainter(topology, {detail})
  clear(painted)
  out.topology = fromTopology.draw(painted, home, style)
  out.topologyPainted = coloured(painted, cells, p => home(p))
  out.topologyPick = fromTopology.pick(home, home([155, 155])!)?.id ?? null
  const other = buildRegionTopology(mesh(3, [0, 0, 1, 1]) as never)
  let refused = false
  try {createRegionPainter(other, {detail})} catch {refused = true}
  out.refused = refused
  painter.clear()
  clear(painted)
  out.afterClear = painter.draw(painted, home, style).regions
  return out
}

function globe() {
  const source = mesh(12, [-60, -40, 60, 40])
  const layer = refineRegionLayer(source, {maxSegment: 0.5, roughness: 0.25, seed: 'globe'}).layer as {id: string; regions: Cell[]}
  const cells = layer.regions.filter(region => region.parent)
  const style = {depth: 1, fill: colourOf, fillOpacity: 1}
  const ctx = canvasOf(W, H)
  const painter = createRegionPainter(layer as never, {detail: [0.05, 0.1, 0.2, 0.4]})
  const orthographic = geoOrthographic().scale(380).translate([W / 2, H / 2]).rotate([-10, -5])
  const out: Record<string, unknown> = {}
  clear(ctx)
  let start = performance.now()
  out.orthographic = painter.draw(ctx, orthographic, style)
  ctx.getImageData(0, 0, 1, 1)
  const first = performance.now() - start
  out.orthographicPainted = coloured(ctx, cells, p => orthographic(p))
  // drawRegions winds rings for the sphere as well: counter-clockwise outlines are not drawn inside out.
  const reference = canvasOf(W, H)
  clear(reference)
  drawRegions(reference, orthographic, layer as never, style as never)
  out.orthographicReference = coloured(reference, cells, p => orthographic(p))
  out.orthographicDifference = difference(reference, ctx)
  start = performance.now()
  for (let n = 0; n < 5; n++) {clear(ctx); painter.draw(ctx, orthographic, {...style, hovered: cells[n].id}); ctx.getImageData(0, 0, 1, 1)}
  out.timing = {first: Number(first.toFixed(2)), again: Number(((performance.now() - start) / 5).toFixed(2))}
  const label = regionLabelPoint(cells[40])!
  out.pick = [painter.pick(orthographic, orthographic(label.point as [number, number])!, {depth: 1})?.id ?? null, cells[40].id]
  // Turning the globe projects again.
  orthographic.rotate([5, 3])
  clear(ctx)
  painter.draw(ctx, orthographic, style)
  out.turnedPainted = coloured(ctx, cells, p => orthographic(p))

  // A plate carrée maps points like a plane, but draws great-circle edges unless told otherwise.
  const plate = geoEquirectangular().scale(400).translate([W / 2, H / 2])
  clear(ctx)
  out.plate = painter.draw(ctx, plate, style)
  out.platePainted = coloured(ctx, cells, p => plate(p))
  const straight = createRegionPainter(layer as never, {detail: [0.05, 0.1, 0.2, 0.4], straightEdges: true})
  const second = canvasOf(W, H)
  clear(second)
  out.straight = straight.draw(second, plate, style)
  out.straightPainted = coloured(second, cells, p => plate(p))
  out.straightDifference = difference(ctx, second)
  return out
}

/** Exact equality of two canvases. */
function same(a: CanvasRenderingContext2D, b: CanvasRenderingContext2D) {
  const {width, height} = a.canvas, p = a.getImageData(0, 0, width, height).data, q = b.getImageData(0, 0, width, height).data
  for (let k = 0; k < p.length; k++) if (p[k] !== q[k]) return false
  return true
}
const longTasks: {start: number; duration: number}[] = []
new PerformanceObserver(list => {for (const entry of list.getEntries()) longTasks.push({start: entry.startTime, duration: entry.duration})}).observe({type: 'longtask', buffered: true})
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
/** Runs `run` in a task of its own and reports its time, the frames and timers while it ran and the long tasks in it. */
async function watch<T>(run: () => T | Promise<T>) {
  await wait(80)
  let frames = 0, timers = 0, counting = true
  const frame = () => {if (counting) {frames++; requestAnimationFrame(frame)}}
  requestAnimationFrame(frame)
  const tick = () => {if (counting) {timers++; setTimeout(tick, 0)}}
  setTimeout(tick, 0)
  await new Promise(requestAnimationFrame)
  frames = 0; timers = 0
  const start = performance.now()
  const result = await run()
  const end = performance.now()
  counting = false
  // Long tasks are reported after they end.
  await wait(150)
  const inside = longTasks.filter(task => task.start < end && task.start + task.duration > start)
  return {result, ms: Number((end - start).toFixed(1)), frames, timers, longTasks: inside.length, longest: Math.round(Math.max(0, ...inside.map(task => task.duration))),
    blocking: Math.round(inside.reduce((sum, task) => sum + Math.max(0, task.duration - 50), 0))}
}
/** A draw and the read that makes the canvas finish it. */
const timed = (ctx: CanvasRenderingContext2D, draw: () => void) => () => {draw(); ctx.getImageData(0, 0, 1, 1)}

/** A detailed layer on a turned world map: the paths prepared in slices, then drawn. */
async function warm() {
  const source = mesh(24, [-110, -55, 110, 55])
  const layer = refineRegionLayer(source, {maxSegment: 0.35, roughness: 0.25, seed: 'warm'}).layer as {id: string; regions: Cell[]}
  const cells = layer.regions.filter(region => region.parent)
  const vertices = cells.reduce((sum, region) => sum + region.geometry.coordinates[0].length - 1, 0)
  const style = {depth: 1, fill: colourOf, fillOpacity: 1, label: (region: Cell) => region.name.en}
  const view = (lon: number, lat: number) => geoEqualEarth().scale(230).translate([W / 2, H / 2]).rotate([-lon, -lat]).precision(0.5)
  const cold = canvasOf(W, H), warmed = canvasOf(W, H)
  // Once each way first, so that the engine has compiled both.
  drawRegions(cold, view(-30, 20), layer as never, style as never)
  await warmRegionPaths(view(-31, 20), layer as never, {depth: 1, labels: true})
  // Drawn at once: one long task that builds every path.
  clear(cold)
  const first = view(10, 5)
  const whole = await watch(timed(cold, () => {drawRegions(cold, first, layer as never, style as never)}))
  // Another view, prepared in slices and then drawn: the same picture as drawing it at once.
  const second = view(22, 11)
  const prepared = await watch(() => warmRegionPaths(second, layer as never, {depth: 1, labels: true}))
  clear(warmed)
  const draw = await watch(timed(warmed, () => {drawRegions(warmed, second, layer as never, style as never)}))
  clear(cold)
  drawRegions(cold, view(22, 11), {...layer} as never, style as never)
  const identical = same(cold, warmed)
  // Nothing is left to prepare for the same view; a part prepared alone leaves the rest to the draw.
  const again = await watch(() => warmRegionPaths(view(22, 11), layer as never, {depth: 1, labels: true}))
  const outer = await warmRegionPaths(view(31, 2), layer as never, {depth: 0})
  clear(warmed); clear(cold)
  drawRegions(warmed, view(31, 2), layer as never, style as never)
  drawRegions(cold, view(31, 2), {...layer} as never, style as never)
  const partIdentical = same(cold, warmed)
  // A draw of the layer under another view while its paths are being prepared discards them.
  const stale = warmRegionPaths(view(40, -8), layer as never, {depth: 1, budgetMs: 2})
  await wait(12)
  drawRegions(warmed, view(41, -8), layer as never, {...style, depth: 0, label: undefined} as never)
  const staleResult = await stale
  // A draw under the same view meanwhile does not: both build the same paths.
  const shared = warmRegionPaths(view(47, -8), layer as never, {depth: 1, labels: true, budgetMs: 2})
  await wait(12)
  clear(warmed)
  drawRegions(warmed, view(47, -8), layer as never, style as never)
  const sharedResult = await shared
  clear(cold)
  drawRegions(cold, view(47, -8), {...layer} as never, style as never)
  const sharedIdentical = same(cold, warmed)
  // A projection moved in place is noticed as well.
  const moved = view(55, 3)
  const movedRun = warmRegionPaths(moved, layer as never, {depth: 1, budgetMs: 2})
  await wait(12)
  moved.rotate([-56, -3])
  const movedResult = await movedRun
  clear(warmed); clear(cold)
  drawRegions(warmed, moved, layer as never, style as never)
  drawRegions(cold, moved, {...layer} as never, style as never)
  const movedIdentical = same(cold, warmed)
  const controller = new AbortController()
  const aborted = warmRegionPaths(view(70, 0), layer as never, {depth: 1, budgetMs: 2, signal: controller.signal})
  setTimeout(() => controller.abort(new DOMException('gone', 'AbortError')), 10)
  const abortedName = await aborted.then(() => 'finished', error => (error as Error).name)
  const gone = new AbortController()
  gone.abort(new DOMException('gone', 'AbortError'))
  const refused = await warmRegionPaths(view(71, 0), layer as never, {signal: gone.signal}).then(() => 'finished', error => (error as Error).name)
  // A plane frame is prepared the same way.
  const flat = mesh(12, [0, 0, 300, 300]), home = planeFrameProjection({extent: [0, 0, 300, 300]}, [W, H], 8)
  const flatReady = await warmRegionPaths(home, flat as never)
  clear(warmed); clear(cold)
  drawRegions(warmed, home, flat as never, {fill: colourOf, fillOpacity: 1} as never)
  drawRegions(cold, home, {...flat} as never, {fill: colourOf, fillOpacity: 1} as never)
  const empty = await warmRegionPaths(home, {id: 'none', regions: []} as never)
  return {cells: cells.length, vertices, whole, prepared, draw, identical, again, outer, partIdentical, staleResult, sharedResult, sharedIdentical, movedResult, movedIdentical,
    abortedName, refused, flatReady, flatIdentical: same(cold, warmed), empty}
}

declare global {
  interface Window {regionPainter: {plane: typeof plane; globe: typeof globe; warm: typeof warm}}
}
window.regionPainter = {plane, globe, warm}
document.body.dataset.ready = 'true'
