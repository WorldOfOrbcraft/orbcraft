import {geoAzimuthalEqualArea, geoConicEqualArea, geoEqualEarth, geoEquirectangular, geoGnomonic, geoIdentity, geoMercator, geoNaturalEarth1, geoOrthographic, geoPath, geoStereographic, type GeoProjection} from 'd3-geo'
import {buildRegionTopology, rankRegionTopology, refineRegionLayer, regionLabelPoint} from '../../dist/content.js'
import {equalEarthFrame, registerProjectionFrame} from '../../dist/orbcraft.js'
import {createRegionPainter, createViewRaster, drawRegions, pickRegion, planeFrameProjection, warmRegionPaths} from '../../dist/overlays.js'

type RegionInfo = import('../../src/content/topology').RegionInfo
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
  const layer = refineRegionLayer(source, {maxSegment: 0.4, roughness: 0.25, seed: 'painter'}).layer as {id: string; regions: Cell[]} & import('../../src/content/types').RegionLayer
  const cells = layer.regions.filter(region => region.parent)
  const vertices = layer.regions.reduce((sum, region) => sum + region.geometry.coordinates[0].length - 1, 0)
  const style = {depth: 1, fill: colourOf, fillOpacity: 1}
  const home = planeFrameProjection({extent: [0, 0, 300, 300] as [number, number, number, number]}, [W, H], 8)
  const k = home.scale()
  /** The home projection zoomed about a frame point that stays at the middle of the canvas. */
  const view = (zoom: number, cx: number, cy: number) => (planeFrameProjection({extent: [0, 0, 300, 300] as [number, number, number, number]}, [W, H], 8))
    .scale(k * zoom).translate([W / 2 - k * zoom * cx, H / 2 + k * zoom * cy])

  const reference = canvasOf(W, H), painted = canvasOf(W, H)
  clear(reference)
  const drawn = drawRegions(reference, home, layer, style)
  const painter = createRegionPainter(layer, {detail: [0.02, 0.05, 0.1, 0.2, 0.4, 0.8, 1.6]})
  clear(painted)
  const whole = painter.draw(painted, home, style)
  const out = {vertices, cells: cells.length, whole,
    wholeReference: coloured(reference, cells, p => home(p)), wholePainted: coloured(painted, cells, p => home(p)), wholeDifference: difference(reference, painted)}

  // Zoomed in twelve times on a place off centre.
  const near = view(12, 131, 173)
  clear(reference); clear(painted)
  const drawnNear = drawRegions(reference, near, layer, style)
  const close = painter.draw(painted, near, style)
  const resultClose = close
  const resultClosepainted = coloured(painted, cells, p => near(p))
  const resultClosedifference = difference(reference, painted)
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
  const resultPicks = {picks, agree, found}
  const resultPickdeepest = painter.pick(home, home([155, 155])!)?.id ?? null
  const resultPicktop = painter.pick(home, home([155, 155])!, {depth: 0})?.id ?? null
  const resultPickoutside = painter.pick(home, [2, 2])?.id ?? null

  // A canvas scaled for a dense display draws the same regions with finer detail.
  const dense = canvasOf(W * 2, H * 2)
  clear(dense); dense.scale(2, 2)
  const resultDense = painter.draw(dense, home, style)
  const resultDensepainted = coloured(dense, cells, p => home(p), 2)

  // Emphasis and labels.
  clear(painted)
  const marked = painter.draw(painted, near, {...style, selected: 'c13_17', selectedStroke: '#ff0000', hovered: 'c12_17', strokeWidth: 3, label: region => region.name.en, labelColor: '#ffffff', labelMinSize: 24})
  const pixels = painted.getImageData(0, 0, W, H).data
  let red = 0
  for (let n = 0; n < pixels.length; n += 4) if (pixels[n] > 240 && pixels[n + 1] < 20 && pixels[n + 2] < 20) red++
  const resultMarked = marked
  const resultRed = red
  clear(painted)
  const resultLabelswhole = painter.draw(painted, home, {...style, label: region => region.name.en, labelMinSize: 40}).labels
  const resultLabelsall = painter.draw(painted, home, {...style, label: region => region.name.en}).labels
  const resultUnfilled = painter.draw(painted, home, {depth: 0, fill: () => null, strokeWidth: 2}).regions

  // An outline on its own, as drawn over a map kept as a bitmap.
  clear(painted)
  painter.outline(painted, near, ['c13_17', null, 'nowhere'], {stroke: '#00ff00', strokeWidth: 3})
  const outlined = painted.getImageData(0, 0, W, H).data
  let green = 0, stray = 0
  for (let n = 0; n < outlined.length; n += 4) {
    if (outlined[n] < 20 && outlined[n + 1] > 240 && outlined[n + 2] < 20) green++
    else if (outlined[n] > 40 || outlined[n + 2] > 40) stray++
  }
  const resultOutline = {green, stray}

  // A map kept as a bitmap: the same view copies it, a moving view moves it, a settled view paints afresh.
  const raster = createViewRaster()
  const shown = canvasOf(W, H), fresh0 = canvasOf(W, H)
  const show = (projection: GeoProjection, moving: boolean, key = 'k') => {clear(shown); return raster.draw(shown, projection, target => {painter.draw(target, projection, style)}, {moving, key})}
  const exact = (projection: GeoProjection) => {clear(fresh0); painter.draw(fresh0, projection, style); return difference(shown, fresh0)}
  const steps: Record<string, [ReturnType<typeof show>, number?]> = {}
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
  const resultRaster = steps

  // Frame times while panning: every frame has another projection.
  const pan = (n: number) => view(1, 150 + n * 0.37, 150 - n * 0.23), panNear = (n: number) => view(12, 131 + n * 0.11, 173 + n * 0.07)
  const timing: Record<string, number> = {}
  timing.referencePan = frames(reference, 9, n => {clear(reference); drawRegions(reference, pan(n), layer, style)})
  timing.painterPan = frames(painted, 9, n => {clear(painted); painter.draw(painted, pan(n), style)})
  // From close by, `drawRegions` leaves out what the canvas does not show; the reference projects every region, as it always did.
  timing.referencePanNear = frames(reference, 9, n => {clear(reference); drawRegions(reference, panNear(n), layer, {...style, unculled: true})})
  timing.culledPanNear = frames(reference, 9, n => {clear(reference); drawRegions(reference, panNear(n), layer, style)})
  timing.painterPanNear = frames(painted, 9, n => {clear(painted); painter.draw(painted, panNear(n), style)})
  // The same view drawn again, as for a hover: both keep their paths.
  timing.referenceStill = frames(reference, 9, n => {clear(reference); drawRegions(reference, home, layer, {...style, hovered: cells[n].id})})
  timing.painterStill = frames(painted, 9, n => {clear(painted); painter.draw(painted, home, {...style, hovered: cells[n].id})})
  // With the map kept as a bitmap, a drag moves it and a hover only adds an outline.
  const moving = createViewRaster()
  timing.rasterPan = frames(shown, 9, n => {clear(shown); moving.draw(shown, pan(n), target => {painter.draw(target, pan(n), style)}, {moving: true})})
  moving.draw(shown, home, target => {painter.draw(target, home, style)})
  timing.rasterStill = frames(shown, 9, n => {clear(shown); moving.draw(shown, home, target => {painter.draw(target, home, style)}); painter.outline(shown, home, [cells[n].id])})
  const fresh = createRegionPainter(layer, {detail: [0.02, 0.05, 0.1, 0.2, 0.4, 0.8, 1.6]})
  const start = performance.now()
  fresh.draw(painted, home, style); painted.getImageData(0, 0, 1, 1)
  timing.painterFirst = Number((performance.now() - start).toFixed(2))
  const pickStart = performance.now()
  for (let n = 0; n < 10000; n++) painter.pick(near, [random() * W, random() * H])
  timing.picks10000 = Number((performance.now() - pickStart).toFixed(2))
  const resultTiming = timing

  // Levels of detail computed beforehand travel with a topology; another topology's are refused.
  const topology = buildRegionTopology(layer, {ringStarts: false})
  const detail = rankRegionTopology(topology, [0.05, 0.2, 0.8])
  const fromTopology = createRegionPainter(topology, {detail})
  clear(painted)
  const resultTopology = fromTopology.draw(painted, home, style)
  const resultTopologypainted = coloured(painted, cells, p => home(p))
  const resultTopologypick = fromTopology.pick(home, home([155, 155])!)?.id ?? null
  const other = buildRegionTopology(mesh(3, [0, 0, 1, 1]))
  let refused = false
  try {createRegionPainter(other, {detail})} catch {refused = true}
  const resultRefused = refused
  painter.clear()
  clear(painted)
  const resultAfterclear = painter.draw(painted, home, style).regions
  return {...out,
    close: resultClose,
    closePainted: resultClosepainted,
    closeDifference: resultClosedifference,
    picks: resultPicks,
    pickDeepest: resultPickdeepest,
    pickTop: resultPicktop,
    pickOutside: resultPickoutside,
    dense: resultDense,
    densePainted: resultDensepainted,
    marked: resultMarked,
    red: resultRed,
    labelsWhole: resultLabelswhole,
    labelsAll: resultLabelsall,
    unfilled: resultUnfilled,
    outline: resultOutline,
    raster: resultRaster,
    timing: resultTiming,
    topology: resultTopology,
    topologyPainted: resultTopologypainted,
    topologyPick: resultTopologypick,
    refused: resultRefused,
    afterClear: resultAfterclear
  }
}

function globe() {
  const source = mesh(12, [-60, -40, 60, 40])
  const layer = refineRegionLayer(source, {maxSegment: 0.5, roughness: 0.25, seed: 'globe'}).layer as {id: string; regions: Cell[]} & import('../../src/content/types').RegionLayer
  const cells = layer.regions.filter(region => region.parent)
  const style = {depth: 1, fill: colourOf, fillOpacity: 1}
  const ctx = canvasOf(W, H)
  const painter = createRegionPainter(layer, {detail: [0.05, 0.1, 0.2, 0.4]})
  const orthographic = geoOrthographic().scale(380).translate([W / 2, H / 2]).rotate([-10, -5])
  const out = {}
  clear(ctx)
  let start = performance.now()
  const resultOrthographic = painter.draw(ctx, orthographic, style)
  ctx.getImageData(0, 0, 1, 1)
  const first = performance.now() - start
  const resultOrthographicpainted = coloured(ctx, cells, p => orthographic(p))
  // drawRegions winds rings for the sphere as well: counter-clockwise outlines are not drawn inside out.
  const reference = canvasOf(W, H)
  clear(reference)
  drawRegions(reference, orthographic, layer, style)
  const resultOrthographicreference = coloured(reference, cells, p => orthographic(p))
  const resultOrthographicdifference = difference(reference, ctx)
  start = performance.now()
  for (let n = 0; n < 5; n++) {clear(ctx); painter.draw(ctx, orthographic, {...style, hovered: cells[n].id}); ctx.getImageData(0, 0, 1, 1)}
  const resultTiming = {first: Number(first.toFixed(2)), again: Number(((performance.now() - start) / 5).toFixed(2))}
  const label = regionLabelPoint(cells[40])!
  const resultPick = [painter.pick(orthographic, orthographic(label.point as [number, number])!, {depth: 1})?.id ?? null, cells[40].id]
  // Turning the globe projects again.
  orthographic.rotate([5, 3])
  clear(ctx)
  painter.draw(ctx, orthographic, style)
  const resultTurnedpainted = coloured(ctx, cells, p => orthographic(p))

  // A plate carrée maps points like a plane, but draws great-circle edges unless told otherwise.
  const plate = geoEquirectangular().scale(400).translate([W / 2, H / 2])
  clear(ctx)
  const resultPlate = painter.draw(ctx, plate, style)
  const resultPlatepainted = coloured(ctx, cells, p => plate(p))
  const straight = createRegionPainter(layer, {detail: [0.05, 0.1, 0.2, 0.4], straightEdges: true})
  const second = canvasOf(W, H)
  clear(second)
  const resultStraight = straight.draw(second, plate, style)
  const resultStraightpainted = coloured(second, cells, p => plate(p))
  const resultStraightdifference = difference(ctx, second)
  return {...out,
    orthographic: resultOrthographic,
    orthographicPainted: resultOrthographicpainted,
    orthographicReference: resultOrthographicreference,
    orthographicDifference: resultOrthographicdifference,
    timing: resultTiming,
    pick: resultPick,
    turnedPainted: resultTurnedpainted,
    plate: resultPlate,
    platePainted: resultPlatepainted,
    straight: resultStraight,
    straightPainted: resultStraightpainted,
    straightDifference: resultStraightdifference
  }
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
  const layer = refineRegionLayer(source, {maxSegment: 0.35, roughness: 0.25, seed: 'warm'}).layer as {id: string; regions: Cell[]} & import('../../src/content/types').RegionLayer
  const cells = layer.regions.filter(region => region.parent)
  const vertices = cells.reduce((sum, region) => sum + region.geometry.coordinates[0].length - 1, 0)
  const style = {depth: 1, fill: colourOf, fillOpacity: 1, label: (region: RegionInfo) => region.name.en}
  const view = (lon: number, lat: number) => geoEqualEarth().scale(230).translate([W / 2, H / 2]).rotate([-lon, -lat]).precision(0.5)
  const cold = canvasOf(W, H), warmed = canvasOf(W, H)
  // Once each way first, so that the engine has compiled both.
  drawRegions(cold, view(-30, 20), layer, style)
  await warmRegionPaths(view(-31, 20), layer, {depth: 1, labels: true})
  // Drawn at once: one long task that builds every path.
  clear(cold)
  const first = view(10, 5)
  const whole = await watch(timed(cold, () => {drawRegions(cold, first, layer, style)}))
  // Another view, prepared in slices and then drawn: the same picture as drawing it at once.
  const second = view(22, 11)
  const prepared = await watch(() => warmRegionPaths(second, layer, {depth: 1, labels: true}))
  clear(warmed)
  const draw = await watch(timed(warmed, () => {drawRegions(warmed, second, layer, style)}))
  clear(cold)
  drawRegions(cold, view(22, 11), {...layer}, style)
  const identical = same(cold, warmed)
  // Nothing is left to prepare for the same view; a part prepared alone leaves the rest to the draw.
  const again = await watch(() => warmRegionPaths(view(22, 11), layer, {depth: 1, labels: true}))
  const outer = await warmRegionPaths(view(31, 2), layer, {depth: 0})
  clear(warmed); clear(cold)
  drawRegions(warmed, view(31, 2), layer, style)
  drawRegions(cold, view(31, 2), {...layer}, style)
  const partIdentical = same(cold, warmed)
  // A draw of the layer under another view while its paths are being prepared discards them.
  const stale = warmRegionPaths(view(40, -8), layer, {depth: 1, budgetMs: 2})
  await wait(12)
  drawRegions(warmed, view(41, -8), layer, {...style, depth: 0, label: undefined})
  const staleResult = await stale
  // A draw under the same view meanwhile does not: both build the same paths.
  const shared = warmRegionPaths(view(47, -8), layer, {depth: 1, labels: true, budgetMs: 2})
  await wait(12)
  clear(warmed)
  drawRegions(warmed, view(47, -8), layer, style)
  const sharedResult = await shared
  clear(cold)
  drawRegions(cold, view(47, -8), {...layer}, style)
  const sharedIdentical = same(cold, warmed)
  // A projection moved in place is noticed as well.
  const moved = view(55, 3)
  const movedRun = warmRegionPaths(moved, layer, {depth: 1, budgetMs: 2})
  await wait(12)
  moved.rotate([-56, -3])
  const movedResult = await movedRun
  clear(warmed); clear(cold)
  drawRegions(warmed, moved, layer, style)
  drawRegions(cold, moved, {...layer}, style)
  const movedIdentical = same(cold, warmed)
  const controller = new AbortController()
  const aborted = warmRegionPaths(view(70, 0), layer, {depth: 1, budgetMs: 2, signal: controller.signal})
  setTimeout(() => controller.abort(new DOMException('gone', 'AbortError')), 10)
  const abortedName = await aborted.then(() => 'finished', error => (error as Error).name)
  const gone = new AbortController()
  gone.abort(new DOMException('gone', 'AbortError'))
  const refused = await warmRegionPaths(view(71, 0), layer, {signal: gone.signal}).then(() => 'finished', error => (error as Error).name)
  // A plane frame is prepared the same way.
  const flat = mesh(12, [0, 0, 300, 300]), home = planeFrameProjection({extent: [0, 0, 300, 300] as [number, number, number, number]}, [W, H], 8)
  const flatReady = await warmRegionPaths(home, flat)
  clear(warmed); clear(cold)
  drawRegions(warmed, home, flat, {fill: colourOf, fillOpacity: 1})
  drawRegions(cold, home, {...flat}, {fill: colourOf, fillOpacity: 1})
  const empty = await warmRegionPaths(home, {id: 'none', title: {en: 'none'}, claims: [], regions: []})
  return {cells: cells.length, vertices, whole, prepared, draw, identical, again, outer, partIdentical, staleResult, sharedResult, sharedIdentical, movedResult, movedIdentical,
    abortedName, refused, flatReady, flatIdentical: same(cold, warmed), empty}
}

/** A projection that draws as the given one and tells nothing about its clipping, so that no region is left out. */
function untold(projection: GeoProjection): GeoProjection {
  const draw = ((point: [number, number]) => projection(point)) as GeoProjection
  return Object.assign(draw, {stream: (sink: never) => projection.stream(sink), rotate: () => projection.rotate(), scale: () => projection.scale()})
}
/** A projection that draws as the given one and tells all it tells, and counts the points it is given to draw. */
function counted(projection: GeoProjection, tally: {points: number}): GeoProjection {
  const draw = ((point: [number, number]) => projection(point)) as GeoProjection
  // Keep d3's stream identity. A fresh wrapper for the same stream signals a
  // custom clip to sphereView and would disable the optimisation being measured.
  const wrappers = new WeakMap<object, object>()
  return Object.assign(draw, projection, {stream: (sink: never) => {
    const inner = projection.stream(sink)
    const cached = wrappers.get(inner)
    if (cached) return cached
    const wrapper = {
      point: (x: number, y: number, z?: number) => {tally.points++; inner.point(x, y, z)},
      sphere: () => inner.sphere!(), lineStart: () => inner.lineStart(), lineEnd: () => inner.lineEnd(), polygonStart: () => inner.polygonStart(), polygonEnd: () => inner.polygonEnd(),
    }
    wrappers.set(inner, wrapper)
    return wrapper
  }})
}
type Shape = {type: 'Polygon'; coordinates: Ring[]} | {type: 'MultiPolygon'; coordinates: Ring[][]}
const circle = (lon: number, lat: number, radius: number, steps: number, clockwise: boolean): Ring => {
  const ring: Ring = []
  for (let k = 0; k < steps; k++) {
    const a = (clockwise ? -1 : 1) * k / steps * 2 * Math.PI
    ring.push([lon + radius * Math.cos(a) / Math.max(0.2, Math.cos(lat * Math.PI / 180)), lat + radius * Math.sin(a)])
  }
  ring.push(ring[0])
  return ring
}
/** Regions that try the rules for leaving a region out: every way d3 can read a ring. */
function oddRegions(): {id: string; name: {en: string}; geometry: Shape}[] {
  const shapes: [string, Shape][] = [
    // Rings around a pole, one each way: one of them is the rest of the globe to d3.
    ['pole-east', {type: 'Polygon', coordinates: [Array.from({length: 37}, (_, k) => [-180 + k * 10, 84] as [number, number])]}],
    ['pole-west', {type: 'Polygon', coordinates: [Array.from({length: 37}, (_, k) => [180 - k * 10, -84] as [number, number])]}],
    // A band around the globe and a region wider than a hemisphere.
    ['band', {type: 'Polygon', coordinates: [[[-170, -8], [-60, -8], [60, -8], [170, -8], [170, 8], [60, 8], [-60, 8], [-170, 8], [-170, -8]]]}],
    ['wide', {type: 'Polygon', coordinates: [[[-100, 30], [0, 20], [100, 30], [100, 70], [0, 75], [-100, 70], [-100, 30]]]}],
    // Long edges far north: the great circle between the first two points passes north of the third.
    ['long-edges', {type: 'Polygon', coordinates: [[[-50, 60], [50, 60], [0, 62], [-50, 60]]]}],
    ['long-edges-back', {type: 'Polygon', coordinates: [[[-50, -60], [0, -62], [50, -60], [-50, -60]]]}],
    // Across the antimeridian: with longitudes that run on, and with a jump.
    ['runs-on', {type: 'Polygon', coordinates: [[[170, 10], [190, 10], [190, 25], [170, 25], [170, 10]]]}],
    ['jumps', {type: 'Polygon', coordinates: [[[175, -30], [-175, -30], [-175, -20], [175, -20], [175, -30]]]}],
    // Holes, several parts near and far, both ways round.
    ['holed', {type: 'Polygon', coordinates: [circle(40, 35, 9, 40, true), circle(40, 35, 4, 24, false)]}],
    ['holed-back', {type: 'Polygon', coordinates: [circle(-70, -30, 9, 40, false), circle(-70, -30, 4, 24, true)]}],
    ['hole-outside', {type: 'Polygon', coordinates: [circle(-120, 40, 5, 24, true), circle(-100, 40, 3, 24, false)]}],
    ['hole-larger', {type: 'Polygon', coordinates: [circle(130, -45, 3, 24, true), circle(130, -45, 8, 24, false)]}],
    ['parts-near', {type: 'MultiPolygon', coordinates: [[circle(10, -50, 4, 24, true)], [circle(25, -55, 3, 24, false)], [circle(18, -62, 2, 12, true)]]}],
    ['parts-far', {type: 'MultiPolygon', coordinates: [[circle(-150, 20, 5, 24, true)], [circle(20, -15, 5, 24, true)]]}],
    ['parts-opposite', {type: 'MultiPolygon', coordinates: [[circle(-90, 0, 4, 24, true)], [circle(90, 0, 4, 24, true)]]}],
    // A figure of eight, very small regions, and shapes that are no area at all.
    ['eight', {type: 'Polygon', coordinates: [[[60, -40], [70, -30], [70, -40], [60, -30], [60, -40]]]}],
    ['tiny', {type: 'Polygon', coordinates: [circle(-20, 48, 0.0004, 8, true)]}],
    ['tiny-back', {type: 'Polygon', coordinates: [circle(-21, 48, 0.0004, 8, false)]}],
    ['two-points', {type: 'Polygon', coordinates: [[[100, 10], [110, 12], [100, 10]]]}],
    ['one-point', {type: 'Polygon', coordinates: [[[100, 20], [100, 20], [100, 20], [100, 20]]]}],
    ['flat', {type: 'Polygon', coordinates: [[[80, 40], [90, 40], [100, 40], [90, 40], [80, 40]]]}],
    ['empty', {type: 'Polygon', coordinates: []}],
    ['no-parts', {type: 'MultiPolygon', coordinates: []}],
    ['at-pole', {type: 'Polygon', coordinates: [[[0, 90], [-30, 80], [30, 80], [0, 90]]]}],
    ['over-pole', {type: 'Polygon', coordinates: [[[0, 80], [90, 80], [180, 80], [-90, 80], [0, 80]]]}],
    ['over-pole-back', {type: 'Polygon', coordinates: [[[0, -80], [-90, -80], [180, -80], [90, -80], [0, -80]]]}],
  ]
  return shapes.map(([id, geometry]) => ({id, name: {en: id}, geometry}))
}
const kinds: Record<string, () => GeoProjection> = {
  equalEarth: geoEqualEarth, mercator: geoMercator, orthographic: geoOrthographic, equirectangular: geoEquirectangular, naturalEarth: geoNaturalEarth1,
  azimuthalEqualArea: geoAzimuthalEqualArea, stereographic: geoStereographic, gnomonic: geoGnomonic, conicEqualArea: geoConicEqualArea,
}
/** The v-th view of a kind: from the whole globe to sixty times that, anywhere, turned about the view axis now and then. */
function randomView(r: () => number, kind: string, v: number, w: number, h: number) {
  const extents: ([[number, number], [number, number]] | null)[] = [[[0, 0], [w, h]], [[0, 0], [w, h]], [[0, 0], [w, h]], [[90.5, 40.25], [500, 330.75]], null]
  const zoom = v < 2 ? 1 : Math.exp(r() * Math.log(60))
  const lon = r() * 360 - 180, lat = v % 5 === 4 ? (r() < 0.5 ? -1 : 1) * (82 + r() * 8) : Math.asin(r() * 2 - 1) * 180 / Math.PI
  const gamma = v % 3 === 2 ? r() * 360 - 180 : 0, extent = extents[v % extents.length]
  const settings = {kind, zoom, rotate: [-lon, -lat, gamma], extent, angle: v % 7 === 6 ? r() * 60 - 30 : 0, mirrored: v % 11 === 10}
  const build = () => {
    const projection = kinds[kind]().translate([w / 2, h / 2]).rotate(settings.rotate as [number, number, number]).precision(0.5)
    projection.scale(projection.scale() * (kind === 'gnomonic' || kind === 'stereographic' ? 0.6 : 0.75) * zoom)
    if (settings.angle) projection.angle(settings.angle)
    if (settings.mirrored) projection.reflectX(true)
    if (extent) projection.clipExtent(extent)
    return projection
  }
  return {settings, build}
}
/**
 * Regions wholly out of view are not projected: the picture, the labels and the picked regions of drawing every one.
 * `fine` gives every cell some two hundred points instead of thirty: of a region that shows, d3 is then given the
 * points in and near the view, and at the cut of the map nothing of a region it would close out of view.
 */
function culled(viewsPerKind: number, seed = 20261208, fine = false) {
  const w = 640, h = 420
  const partition = refineRegionLayer(mesh(15, [-172, -82, 172, 82]), {maxSegment: fine ? 0.4 : 2.5, roughness: 0.2, seed: 'cull'}).layer as {id: string; regions: Cell[]} & import('../../src/content/types').RegionLayer
  const odd = oddRegions()
  const layer = {...partition, regions: [...odd, ...partition.regions]}
  const style = {fill: colourOf, fillOpacity: 1, strokeWidth: 1.5, label: (region: RegionInfo) => region.parent ? null : region.name.en}
  const a = canvasOf(w, h), b = canvasOf(w, h)
  const r = rng(seed), failures: unknown[] = []
  let views = 0, told = 0, left = 0, most = 0, picks = 0
  for (const kind of Object.keys(kinds)) for (let v = 0; v < viewsPerKind; v++) {
    const {settings, build} = randomView(r, kind, v, w, h)
    clear(a); clear(b)
    const drawn = drawRegions(a, build(), layer, style)
    const all = drawRegions(b, untold(build()), {...layer}, style)
    views++
    const paths = new Set(drawn.map(item => item.path)).size
    // Every region left out shares one empty path.
    const out = drawn.length - paths + (paths < drawn.length ? 1 : 0)
    if (out) told++
    left += out
    if (out > most) most = out
    let wrong = drawn.length === all.length && drawn.every((item, i) => item.region === all[i].region) ? '' : 'regions returned'
    if (!wrong && !same(a, b)) wrong = `${Math.round(difference(a, b) * w * h)} pixels`
    for (let k = 0; !wrong && k < 6; k++) {
      const pixel: [number, number] = [Math.floor(r() * w), Math.floor(r() * h)]
      picks++
      if (pickRegion(a, drawn, pixel)?.id !== pickRegion(b, all, pixel)?.id) wrong = `pick at ${pixel}`
    }
    if (wrong && failures.length < 12) {
      // Which of the regions left out would have shown.
      const uses = new Map<Path2D, number>()
      for (const item of drawn) uses.set(item.path, (uses.get(item.path) ?? 0) + 1)
      const blamed: unknown[] = []
      for (const item of drawn) if (uses.get(item.path)! > 1 || uses.size === drawn.length) {
        clear(b)
        drawRegions(b, untold(build()), {id: 'one', title: {en: 'one'}, claims: [], regions: [item.region]}, style)
        const data = b.getImageData(0, 0, w, h).data
        let lit = 0, x0 = w, y0 = h, x1 = -1, y1 = -1
        for (let k = 0; k < data.length; k += 4) if (data[k] || data[k + 1] || data[k + 2]) {
          const x = (k >> 2) % w, y = Math.floor((k >> 2) / w)
          lit++; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y)
        }
        if (lit && blamed.length < 6) blamed.push({id: item.region.id, lit, box: [x0, y0, x1, y1]})
      }
      failures.push({...settings, wrong, out, blamed})
    }
  }
  const points = partition.regions.reduce((sum, region) => sum + region.geometry.coordinates.reduce((part, ring) => part + ring.length - 1, 0), 0)
  return {views, regions: layer.regions.length, pointsEach: Math.round(points / partition.regions.length), told, left, most, picks, failures}
}
/** The painter leaves out regions and borders the same way: fills and borders as when it projects them all. */
function painterCulled(viewsPerKind: number, seed = 20261208, fine = false) {
  const w = 640, h = 420
  const partition = refineRegionLayer(mesh(15, [-172, -82, 172, 82]), {maxSegment: fine ? 0.4 : 2.5, roughness: 0.2, seed: 'cull'}).layer as {id: string; regions: Cell[]} & import('../../src/content/types').RegionLayer
  const painter = createRegionPainter(partition, {detail: [0.02, 0.05, 0.1, 0.2]})
  const style = {depth: 1, fill: colourOf, fillOpacity: 1, strokeWidth: 1.5, hovered: 'c7_7', selected: 'c3_11'}
  const a = canvasOf(w, h), b = canvasOf(w, h)
  const r = rng(seed), failures: unknown[] = [], levels = new Set<number>()
  let views = 0, told = 0, fewest = Infinity
  for (const kind of Object.keys(kinds)) for (let v = 0; v < viewsPerKind; v++) {
    const {settings, build} = randomView(r, kind, v, w, h)
    clear(a); clear(b)
    const drawn = painter.draw(a, build(), style)
    const all = painter.draw(b, untold(build()), style)
    views++
    levels.add(drawn.level)
    if (drawn.regions < all.regions) told++
    if (drawn.regions < fewest) fewest = drawn.regions
    const wrong = drawn.level !== all.level ? 'level' : drawn.regions > all.regions ? 'regions' : same(a, b) ? '' : `${Math.round(difference(a, b) * w * h)} pixels`
    if (wrong && failures.length < 12) failures.push({...settings, wrong, regions: [drawn.regions, all.regions]})
  }
  // Labels: none for a region behind the globe.
  const globe = geoOrthographic().scale(190).translate([w / 2, h / 2]).rotate([-150, 0]).clipExtent([[0, 0], [w, h]])
  clear(a)
  const front = painter.draw(a, globe, {...style, label: (region: {name: {en: string}}) => region.name.en})
  return {views, told, fewest, levels: [...levels].sort(), failures, front}
}
/** What leaving regions out saves on a detailed layer seen from close by, each frame under a view of its own. */
function culledCost() {
  // Direct d3 constructors bypass createProjection's automatic frame registration.
  registerProjectionFrame(equalEarthFrame)
  const layer = refineRegionLayer(mesh(24, [-110, -55, 110, 55]), {maxSegment: 0.35, roughness: 0.25, seed: 'warm'}).layer as {id: string; regions: Cell[]} & import('../../src/content/types').RegionLayer
  const style = {depth: 1, fill: colourOf, fillOpacity: 1}
  const ctx = canvasOf(W, H), reference = canvasOf(W, H)
  const view = (k: number, zoom: number) => geoEqualEarth().scale(230 * zoom).translate([W / 2, H / 2]).rotate([-12 - k * 0.4, -9 - k * 0.2]).precision(0.5).clipExtent([[0, 0], [W, H]])
  const run = (zoom: number) => {
    const times = {culled: [] as number[], all: [] as number[]}
    let seen = 0, identical = true
    for (let k = 0; k < 8; k++) {
      clear(ctx); clear(reference)
      let start = performance.now()
      const drawn = drawRegions(ctx, view(k, zoom), layer, style)
      ctx.getImageData(0, 0, 1, 1)
      times.culled.push(performance.now() - start)
      start = performance.now()
      drawRegions(reference, untold(view(k, zoom)), layer, style)
      reference.getImageData(0, 0, 1, 1)
      times.all.push(performance.now() - start)
      // Every region left out shares one empty path.
      const paths = new Set(drawn.map(item => item.path)).size
      seen = paths < drawn.length ? paths - 1 : paths
      identical &&= same(ctx, reference)
    }
    const median = (list: number[]) => Number(list.slice().sort((p, q) => p - q)[list.length >> 1].toFixed(1))
    return {zoom, seen, of: layer.regions.filter(region => region.parent).length, culledMs: median(times.culled), allMs: median(times.all), firstMs: Number(times.culled[0].toFixed(1)), identical}
  }
  return [run(1), run(4), run(12), run(40)]
}
/** How many ring points d3 is given for a frame, against those of the regions that show something of themselves. */
function givenPoints() {
  registerProjectionFrame(equalEarthFrame)
  const layer = refineRegionLayer(mesh(24, [-110, -55, 110, 55]), {maxSegment: 0.35, roughness: 0.25, seed: 'warm'}).layer as {id: string; regions: Cell[]} & import('../../src/content/types').RegionLayer
  const style = {depth: 1, fill: colourOf, fillOpacity: 1}
  const ctx = canvasOf(W, H), reference = canvasOf(W, H)
  const view = (k: number, zoom: number) => geoEqualEarth().scale(230 * zoom).translate([W / 2, H / 2]).rotate([-12 - k * 0.4, -9 - k * 0.2]).precision(0.5).clipExtent([[0, 0], [W, H]])
  const pointsOf = (region: Cell) => region.geometry.coordinates.reduce((sum, ring) => sum + ring.length - 1, 0)
  return [1, 4, 12, 40, 160].map(zoom => {
    let given = 0, shown = 0, identical = true
    for (let k = 0; k < 8; k++) {
      const tally = {points: 0}
      clear(ctx); clear(reference)
      const drawn = drawRegions(ctx, counted(view(k, zoom), tally), {...layer}, style)
      drawRegions(reference, untold(view(k, zoom)), {...layer}, style)
      identical &&= same(ctx, reference)
      given += tally.points
      // Every region left out shares one empty path.
      const uses = new Map<unknown, number>()
      for (const item of drawn) uses.set(item.path, (uses.get(item.path) ?? 0) + 1)
      for (const item of drawn) if (uses.get(item.path) === 1) shown += pointsOf(item.region as Cell)
    }
    return {zoom, given, shown, identical}
  })
}


/** A plane frame that `drawRegions` cannot read anything off: every region is projected, as before there was any leaving out. */
function untoldPlane(projection: GeoProjection): GeoProjection {
  return {stream: (sink: never) => projection.stream(sink)} as GeoProjection
}
/** Regions of a plane that try the rules for leaving a region out of a canvas. */
function oddPlaneRegions(): {id: string; name: {en: string}; geometry: Shape}[] {
  const round = (x: number, y: number, radius: number, steps = 24): Ring => {
    const ring: Ring = []
    for (let k = 0; k < steps; k++) ring.push([x + radius * Math.cos(k / steps * 2 * Math.PI), y + radius * Math.sin(k / steps * 2 * Math.PI)])
    ring.push(ring[0])
    return ring
  }
  /** A triangle whose corner at the point is twelve degrees wide: the longest mitre a limit of ten allows. */
  const spike = (x: number, y: number, towards: number, length = 40): Ring => {
    const half = 6 * Math.PI / 180
    return [[x, y], [x - length * Math.cos(towards - half), y - length * Math.sin(towards - half)], [x - length * Math.cos(towards + half), y - length * Math.sin(towards + half)], [x, y]]
  }
  /** One ring that crosses itself: a large lobe one way round and a small one the other. */
  const eight = (x: number, y: number, large: number, small: number): Ring => {
    const ring: Ring = []
    for (let k = 0; k <= 24; k++) ring.push([x - large + large * Math.cos(k / 24 * 2 * Math.PI), y + large * Math.sin(k / 24 * 2 * Math.PI)])
    for (let k = 1; k < 24; k++) ring.push([x + small - small * Math.cos(k / 24 * 2 * Math.PI), y + small * Math.sin(k / 24 * 2 * Math.PI)])
    ring.push(ring[0])
    return ring
  }
  const shapes: [string, Shape][] = [
    // Rings that run opposite ways: d3 takes one area from the other, and the label lands where the region has nothing.
    ['wound-apart', {type: 'MultiPolygon', coordinates: [[round(200, 200, 14.2)], [round(260, 200, 10).reverse()]]}],
    ['wound-apart-up', {type: 'MultiPolygon', coordinates: [[round(430, 150, 12)], [round(430, 190, 9).reverse()]]}],
    ['eight', {type: 'Polygon', coordinates: [eight(110, 60, 16, 11)]}],
    ['hole-apart', {type: 'Polygon', coordinates: [round(520, 220, 15), round(480, 250, 11).reverse()]}],
    // Areas that cancel, or none: the label is wherever d3's rounding puts it.
    ['cancelling', {type: 'MultiPolygon', coordinates: [[round(330, 90, 9)], [round(394, 90, 9).reverse()]]}],
    ['sliver', {type: 'Polygon', coordinates: [[[80, 250], [180, 280], [130, 265.0000001], [80, 250]]]}],
    ['collinear', {type: 'Polygon', coordinates: [[[300, 20], [350, 20], [420, 20], [300, 20]]]}],
    ['hole-outside', {type: 'Polygon', coordinates: [round(100, 100, 20), round(300, 300, 30)]}],
    ['parts-far', {type: 'MultiPolygon', coordinates: [[round(20, 20, 12)], [round(580, 380, 12)]]}],
    ['tiny', {type: 'Polygon', coordinates: [round(250, 120, 0.004, 8)]}],
    ['two-points', {type: 'Polygon', coordinates: [[[400, 60], [430, 70], [400, 60]]]}],
    ['one-point', {type: 'Polygon', coordinates: [[[450, 250], [450, 250], [450, 250], [450, 250]]]}],
    ['unclosed', {type: 'Polygon', coordinates: [[[560, 120], [590, 120], [590, 150], [560, 150], [470, 330]]]}],
    ['empty', {type: 'Polygon', coordinates: []}],
    ['no-parts', {type: 'MultiPolygon', coordinates: []}],
    ['no-number', {type: 'Polygon', coordinates: [[[500, 100], [520, 100], [NaN, 120], [520, 130], [500, 100]]]}],
    ['all-of-it', {type: 'Polygon', coordinates: [[[-900, -900], [1500, -900], [1500, 1300], [-900, 1300], [-900, -900]], round(300, 200, 260, 64).reverse()]}],
    ['far-out', {type: 'Polygon', coordinates: [round(-300, -280, 25)]}],
    ['far-out-too', {type: 'Polygon', coordinates: [round(980, 760, 40)]}],
    ['spike-east', {type: 'Polygon', coordinates: [spike(150, 300, 0)]}],
    ['spike-west', {type: 'Polygon', coordinates: [spike(450, 90, Math.PI)]}],
    ['spike-north', {type: 'Polygon', coordinates: [spike(330, 330, Math.PI / 2)]}],
    ['spike-south', {type: 'Polygon', coordinates: [spike(210, 60, -Math.PI / 2)]}],
    ['spike-aslant', {type: 'Polygon', coordinates: [spike(520, 300, 0.7)]}],
    ['long-name', {type: 'Polygon', coordinates: [round(60, 330, 7, 12)]}],
    ['long-name-too', {type: 'Polygon', coordinates: [round(540, 40, 5, 12)]}],
    // A square with a spur that runs out and back on itself: where a clip rectangle cuts the spur, d3 can make the whole rectangle of it.
    ['spur', {type: 'Polygon', coordinates: [[[100, 100], [140, 100], [140, 140], [200, 140], [140, 140], [100, 140], [100, 100]]]}],
  ]
  return shapes.map(([id, geometry]) => ({id, name: {en: id.startsWith('long') ? `A name that reaches a long way to either side of ${id}` : id}, geometry}))
}
/** The first of the odd regions whose label lands away from them, the spikes and the long names. */
const WILD = 4, SPIKES = 19, LONG = 24
const JOINS: [CanvasLineJoin, number][] = [['miter', 10], ['miter', 10], ['round', 10], ['bevel', 10], ['miter', 4], ['miter', 1]]
const WIDTHS = [0.8, 0.3, 1.5, 4, 9]
/**
 * Under a plane frame, a region that can leave no mark on the canvas is not projected: the
 * picture and the picked regions are those of projecting every one, whatever the context's
 * transform, the pen, the labels and the clip rectangle. The reference is drawn under a
 * projection that nothing can be read off.
 */
async function planeCulled(views: number, seed = 20261209) {
  const w = 640, h = 420
  const partition = refineRegionLayer(mesh(15, [0, 0, 600, 400]), {maxSegment: 5, roughness: 0.2, seed: 'plane'}).layer as {id: string; regions: Cell[]} & import('../../src/content/types').RegionLayer
  const odd = oddPlaneRegions()
  // The one that covers everything lies beneath the partition, the others on top of it, where their strokes show.
  const layer = {...partition, regions: [...odd.filter(region => region.id === 'all-of-it'), ...partition.regions, ...odd.filter(region => region.id !== 'all-of-it')]}
  const cells = partition.regions.filter(region => region.parent)
  const a = canvasOf(w, h), b = canvasOf(w, h), c = canvasOf(w, h)
  const r = rng(seed), failures: unknown[] = []
  let told = 0, left = 0, most = 0, picks = 0, labelsIn = 0
  /** Regions that share a path with another: those left out. */
  const leftOut = (drawn: {path: Path2D}[]) => {
    const uses = new Map<Path2D, number>()
    for (const item of drawn) uses.set(item.path, (uses.get(item.path) ?? 0) + 1)
    let count = 0
    for (const item of drawn) if (uses.get(item.path)! > 1) count++
    return count
  }
  for (let v = 0; v < views; v++) {
    // The context: device pixels per unit, an origin moved as a bitmap with a margin moves it, now and then turned.
    // Every third view is aimed at the point of a spike: nothing but the pen decides those.
    const pointed = v % 3 === 0 && v > 2
    // Every tenth has a clip rectangle three times the canvas, whose edge cuts the spur well outside the canvas.
    const cutting = !pointed && v % 10 === 7
    const ratio = [1, 1, 1.5, 2, 3, 0.5][v % 6], turn = !pointed && v % 13 === 12 ? (r() - 0.5) * 0.6 : 0
    const ox = v % 4 === 1 ? Math.round(r() * 120 - 20) + 0.5 : 0, oy = v % 4 === 1 ? Math.round(r() * 80 - 20) + 0.25 : 0
    const matrix: [number, number, number, number, number, number] = [ratio * Math.cos(turn), ratio * Math.sin(turn), -ratio * Math.sin(turn), ratio * Math.cos(turn), ox, oy]
    // The window in the context's units, when it is not turned.
    const wx0 = -ox / ratio, wy0 = -oy / ratio, ww = w / ratio, wh = h / ratio
    const zoom = v < 2 ? 1 : cutting ? 1 + r() * 7 : Math.exp(r() * Math.log(60)) * (v % 17 === 16 ? 300 : 1)
    const angle = v % 7 === 6 ? r() * 360 : 0, mirrored = v % 11 === 10, north = v % 9 !== 8
    const extent: [[number, number], [number, number]] | null = pointed ? null : cutting ? [[wx0 - ww, wy0 - wh], [wx0 + 2 * ww, wy0 + 2 * wh]]
      : v % 5 === 3 ? [[wx0 + ww * 0.14, wy0 + wh * 0.1], [wx0 + ww * 0.78, wy0 + wh * 0.79]] : v % 5 === 4 ? [[wx0, wy0], [wx0 + ww, wy0 + wh]] : null
    const [join, limit] = JOINS[v % JOINS.length], width = WIDTHS[v % WIDTHS.length]
    const labelled = v % 2 === 1, font = v % 4 === 3 ? '26px serif' : undefined
    const depth = !pointed && v % 8 === 7 ? 1 : undefined
    // The spike that a view of every third kind is aimed at; half of those views select it, which makes its pen the widest.
    const spike = SPIKES + Math.floor(r() * 5)
    const selected = v % 3 === 0 ? (r() < 0.5 ? odd[spike].id : cells[Math.floor(r() * cells.length)].id) : null
    const hovered = v % 5 === 2 ? cells[Math.floor(r() * cells.length)].id : null
    const plain = () => {
      const projection = geoIdentity().reflectY(north).scale(Math.min(ww / 600, wh / 400) * 0.9 * zoom)
      if (mirrored) projection.reflectX(true)
      if (angle) projection.angle(angle)
      return projection.translate([0, 0])
    }
    // Where the view looks: anywhere, or with something that reaches far put just outside an edge.
    let cx = -40 + r() * 680, cy = -40 + r() * 480, px = wx0 + ww / 2, py = wy0 + wh / 2
    const aimed = v % 3
    const outside = () => {
      // That point comes to lie up to 130 units outside one of the four edges.
      const out = 0.5 + r() * 130, along = 0.1 + r() * 0.8, edge = Math.floor(r() * 4)
      px = edge === 0 ? wx0 - out : edge === 1 ? wx0 + ww + out : wx0 + ww * along
      py = edge === 2 ? wy0 - out : edge === 3 ? wy0 + wh + out : edge < 2 ? wy0 + wh * along : py
    }
    if (pointed) {
      // The point of a spike just outside the edge it points across: its mitre reaches in, or just fails to.
      const ring = (odd[spike].geometry as {coordinates: Ring[]}).coordinates[0], tip = ring[0]
      cx = tip[0]; cy = tip[1]
      const flat = plain()
      const at = flat(tip)!, base = flat([(ring[1][0] + ring[2][0]) / 2, (ring[1][1] + ring[2][1]) / 2])!
      const dx = at[0] - base[0], dy = at[1] - base[1]
      const carried = width * (selected === odd[spike].id ? 2.5 : 1) / 2 * (join === 'miter' && limit >= 10 ? 9.6 : 1)
      const out = 0.3 + r() * Math.max(4, carried * 1.4), along = 0.15 + r() * 0.7
      if (Math.abs(dx) >= Math.abs(dy)) {px = dx > 0 ? wx0 - out : wx0 + ww + out; py = wy0 + wh * along}
      else {py = dy > 0 ? wy0 - out : wy0 + wh + out; px = wx0 + ww * along}
    } else if (cutting) {
      // The middle of the spur on the edge of the clip rectangle that it runs out through.
      const flat = plain()
      const root = flat([140, 140])!, end = flat([200, 140])!, dx = end[0] - root[0], dy = end[1] - root[1]
      cx = 170; cy = 140
      if (Math.abs(dx) >= Math.abs(dy)) {px = extent![dx > 0 ? 1 : 0][0]; py = wy0 + wh * (r() * 2.6 - 0.8)}
      else {py = extent![dy > 0 ? 1 : 0][1]; px = wx0 + ww * (r() * 2.6 - 0.8)}
    } else if (aimed === 1 && labelled) {
      const ring = (odd[LONG + Math.floor(r() * 2)].geometry as {coordinates: Ring[]}).coordinates[0]
      cx = ring[0][0]; cy = ring[0][1]
      outside()
    } else if (aimed === 2 && labelled) {
      // A label that lands away from its region: the label inside an edge, the region beyond it.
      const geometry = odd[Math.floor(r() * WILD)].geometry, flat = plain(), path = geoPath(flat)
      const [lx, ly] = path.centroid(geometry), [[bx0, by0], [bx1, by1]] = path.bounds(geometry)
      const at = flat.invert!([lx, ly])!
      cx = at[0]; cy = at[1]
      px = wx0 + ww * (0.1 + r() * 0.8); py = wy0 + wh * (0.1 + r() * 0.8)
      const gap = Math.max(bx0 - lx, lx - bx1, by0 - ly, ly - by1), inside = 0.5 + r() * Math.max(1, gap * 1.2)
      if (gap === bx0 - lx) px = wx0 + ww - inside
      else if (gap === lx - bx1) px = wx0 + inside
      else if (gap === by0 - ly) py = wy0 + wh - inside
      else py = wy0 + inside
    }
    const build = () => {
      const projection = plain()
      const at = projection([cx, cy])!
      projection.translate([px - at[0], py - at[1]])
      if (extent) projection.clipExtent(extent)
      return projection as GeoProjection
    }
    const style = {fill: colourOf, fillOpacity: 1, strokeWidth: width, selected, hovered, depth, font,
      label: labelled ? (region: RegionInfo) => region.parent ? null : region.name.en : undefined}
    for (const ctx of [a, b, c]) {clear(ctx); ctx.setTransform(...matrix); ctx.lineJoin = join; ctx.miterLimit = limit}
    const drawn = drawRegions(a, build(), layer, style)
    const all = drawRegions(b, untoldPlane(build()), {...layer}, style)
    const out = leftOut(drawn)
    if (out) told++
    left += out
    if (out > most) most = out
    let wrong = drawn.length === all.length && drawn.every((item, i) => item.region === all[i].region) ? '' : 'regions returned'
    if (!wrong && leftOut(all)) wrong = 'the reference left regions out'
    if (!wrong && !same(a, b)) wrong = `${Math.round(difference(a, b) * w * h)} pixels differ visibly`
    for (let k = 0; !wrong && !turn && k < 6; k++) {
      const pixel: [number, number] = [wx0 + r() * ww, wy0 + r() * wh]
      picks++
      if (pickRegion(a, drawn, pixel)?.id !== pickRegion(b, all, pixel)?.id) wrong = `pick at ${pixel}`
    }
    if (!wrong && v % 3 === 2) {
      // Every path on request: the same picture, and nothing shared but what the clip rectangle cuts away.
      const every = drawRegions(c, build(), {...layer}, {...style, unculled: true})
      if (!same(c, b)) wrong = 'unculled: pixels differ'
      else if (!extent && leftOut(every)) wrong = 'unculled: regions left out'
    }
    // How often a label was drawn for a region whose shape was left out.
    if (labelled && !wrong) {
      const centroid = geoPath(build()).centroid
      for (let i = 0; i < WILD; i++) {
        const item = drawn.find(entry => entry.region.id === odd[i].id)
        if (!item || !drawn.some(entry => entry !== item && entry.path === item.path)) continue
        const [x, y] = centroid(odd[i].geometry)
        if (x > wx0 && x < wx0 + ww && y > wy0 && y < wy0 + wh) labelsIn++
      }
    }
    if (wrong && failures.length < 12) {
      // Which of the regions left out would have shown.
      const uses = new Map<Path2D, number>()
      for (const item of drawn) uses.set(item.path, (uses.get(item.path) ?? 0) + 1)
      const blamed: unknown[] = []
      for (const item of drawn) if (uses.get(item.path)! > 1 && blamed.length < 6) {
        clear(c); c.setTransform(...matrix); c.lineJoin = join; c.miterLimit = limit
        drawRegions(c, untoldPlane(build()), {id: 'one', title: {en: 'one'}, claims: [], regions: [item.region]}, {...style, depth: undefined})
        const data = c.getImageData(0, 0, w, h).data
        let lit = 0
        for (let k = 0; k < data.length; k += 4) if (data[k] || data[k + 1] || data[k + 2]) lit++
        if (lit) blamed.push({id: item.region.id, lit})
      }
      failures.push({v, ratio, turn, ox, oy, zoom, angle, mirrored, north, extent, join, limit, width, labelled, font, depth, selected, hovered, aimed, wrong, out, blamed})
    }
    for (const ctx of [a, b, c]) ctx.resetTransform()
  }

  // The same layer object on canvases of other sizes, under one projection: what one canvas left out, the next one builds.
  const big = canvasOf(1100, 800), reference = canvasOf(1100, 800)
  const close = () => (geoIdentity().reflectY(true).scale(6).translate([-1300, 1500]) as GeoProjection)
  const plain = {fill: colourOf, fillOpacity: 1, strokeWidth: 1.5, label: (region: RegionInfo) => region.parent ? null : region.name.en}
  const steps: {name: string; out: number; same: boolean}[] = []
  const agree = (ctx: CanvasRenderingContext2D, other: CanvasRenderingContext2D, name: string, projection: () => GeoProjection, style: object) => {
    clear(ctx); clear(other)
    const drawn = drawRegions(ctx, projection(), layer, style)
    drawRegions(other, untoldPlane(projection()), {...layer}, style)
    steps.push({name, out: leftOut(drawn), same: same(ctx, other)})
  }
  agree(a, b, 'small canvas', close, plain)
  agree(big, reference, 'then a large one', close, plain)
  agree(a, b, 'the small one again', close, plain)
  // Longer labels under the same projection reach the canvas from regions that were left out.
  const shout = {...plain, font: '40px serif', label: (region: RegionInfo) => region.parent ? null : `${region.name.en} and a good deal more to read`}
  agree(a, b, 'longer labels', close, shout)
  // Every path on request, also after some were left out.
  clear(a)
  const every = drawRegions(a, close(), layer, {...plain, unculled: true})
  steps.push({name: 'every path on request', out: leftOut(every), same: leftOut(every) === 0})
  // Prepared for a view, then drawn on a larger canvas; prepared whole, then drawn.
  const other = () => (geoIdentity().reflectY(true).scale(7).translate([-2100, 1900]) as GeoProjection)
  const ready = await warmRegionPaths(other(), layer, {view: [0, 0, w, h], labels: true})
  agree(big, reference, `prepared for a view (${ready}), drawn on a larger canvas`, other, plain)
  const third = () => (geoIdentity().reflectY(true).scale(5).translate([-900, 1400]) as GeoProjection)
  const whole = await warmRegionPaths(third(), layer, {labels: true})
  agree(a, b, `prepared whole (${whole}), then drawn`, third, plain)
  // A shadow reaches further than is worked out, and some compositing paints all of the canvas: nothing is left out then.
  for (const [name, set] of [
    ['with a shadow', (ctx: CanvasRenderingContext2D) => {ctx.shadowColor = '#fff'; ctx.shadowBlur = 30; ctx.shadowOffsetX = 60}],
    ['with compositing that paints outside a shape', (ctx: CanvasRenderingContext2D) => {ctx.globalCompositeOperation = 'destination-atop'}],
  ] as [string, (ctx: CanvasRenderingContext2D) => void][]) {
    clear(a); clear(b)
    for (const ctx of [a, b]) {ctx.save(); set(ctx)}
    // Without labels: the last region drawn lies off the canvas, and what it paints there decides the picture.
    const bare = {...plain, label: undefined}
    const marked = drawRegions(a, close(), {...layer}, bare)
    drawRegions(b, untoldPlane(close()), {...layer}, bare)
    for (const ctx of [a, b]) ctx.restore()
    steps.push({name, out: leftOut(marked), same: same(a, b)})
  }
  return {views, regions: layer.regions.length, told, left, most, picks, labelsIn, failures, steps}
}
/** What leaving regions out saves under a plane frame, each frame under a view of its own. */
function planeCost(labelled = false) {
  const layer = refineRegionLayer(mesh(24, [-110, -55, 110, 55]), {maxSegment: 0.35, roughness: 0.25, seed: 'warm'}).layer as {id: string; regions: Cell[]} & import('../../src/content/types').RegionLayer
  // With labels, the label point of every region drawn has to be known as well.
  const style = {depth: 1, fill: colourOf, fillOpacity: 1, label: labelled ? (region: RegionInfo) => region.id : undefined}
  const ctx = canvasOf(W, H), reference = canvasOf(W, H)
  const view = (k: number, zoom: number) => {
    const projection = planeFrameProjection({extent: [-110, -55, 110, 55] as [number, number, number, number]}, [W, H], 8)
    const scale = projection.scale() * zoom, at: [number, number] = [12 + k * 0.4, 9 + k * 0.2]
    return projection.scale(scale).translate([W / 2 - at[0] * scale, H / 2 + at[1] * scale])
  }
  const run = (zoom: number) => {
    const times = {culled: [] as number[], all: [] as number[]}
    let seen = 0, identical = true
    for (let k = 0; k < 8; k++) {
      clear(ctx); clear(reference)
      let start = performance.now()
      const drawn = drawRegions(ctx, view(k, zoom), layer, style)
      ctx.getImageData(0, 0, 1, 1)
      times.culled.push(performance.now() - start)
      start = performance.now()
      drawRegions(reference, view(k, zoom), {...layer}, {...style, unculled: true})
      reference.getImageData(0, 0, 1, 1)
      times.all.push(performance.now() - start)
      const paths = new Set(drawn.map(item => item.path)).size
      seen = paths < drawn.length ? paths - 1 : paths
      identical &&= same(ctx, reference)
    }
    const median = (list: number[]) => Number(list.slice().sort((p, q) => p - q)[list.length >> 1].toFixed(1))
    return {zoom, seen, of: layer.regions.filter(region => region.parent).length, culledMs: median(times.culled), allMs: median(times.all), identical}
  }
  return [run(1), run(4), run(12), run(40)]
}

/**
 * The painter under a plane frame: a border, and an outline, that lie just outside the canvas
 * are drawn for the part of the pen that reaches in. Each is compared with the same drawing
 * moved a hundred pixels down a taller canvas, where the region is in view.
 */
function painterEdge() {
  const layer = {id: 'edge', title: {en: 'edge'}, claims: [], regions: [{id: 'above', name: {en: 'above'}, geometry: {type: 'Polygon' as const, coordinates: [[[10, 0], [90, 0], [90, 40], [10, 40], [10, 0]]]}}]}
  const painter = createRegionPainter(layer)
  // North up: the lower edge of the region lies half a pixel above the canvas.
  const projection = () => geoIdentity().reflectY(true).scale(2).translate([0, -0.5]) as GeoProjection
  const compare = (draw: (ctx: CanvasRenderingContext2D) => void) => {
    const small = canvasOf(200, 60), tall = canvasOf(200, 160)
    clear(small); clear(tall)
    draw(small)
    tall.save(); tall.translate(0, 100)
    draw(tall)
    tall.restore()
    const p = small.getImageData(0, 0, 200, 60).data, q = tall.getImageData(0, 100, 200, 60).data
    // A round corner cut by the edge of a canvas is smoothed a shade differently from one that is not: `most` is the largest difference of a channel.
    let lit = 0, differing = 0, most = 0
    for (let k = 0; k < p.length; k += 4) {
      if (q[k] || q[k + 1] || q[k + 2]) lit++
      const d = Math.max(Math.abs(p[k] - q[k]), Math.abs(p[k + 1] - q[k + 1]), Math.abs(p[k + 2] - q[k + 2]))
      if (d > most) most = d
      if (d > 24) differing++
    }
    small.canvas.remove(); tall.canvas.remove()
    return {lit, differing, most}
  }
  return {
    border: compare(ctx => {painter.draw(ctx, projection(), {fill: () => '#3a6', fillOpacity: 1, strokeWidth: 6, stroke: '#fff'})}),
    outline: compare(ctx => {painter.outline(ctx, projection(), ['above'], {strokeWidth: 6})}),
  }
}

/**
 * A map kept as a bitmap under a projection that clips at the edge of the canvas, as
 * `createProjection` does and as a site may ask of a plane frame. Nothing is drawn beyond that
 * edge, so a bitmap of such a view has nothing to show around the canvas: it may be shown moved or
 * reduced only where it holds a picture, and a moving view that has to be painted is painted with
 * room around the canvas, for the views that follow.
 */
function rasterClip() {
  const w = 420, h = 300
  const shown = canvasOf(w, h), fresh = canvasOf(w, h), whole = canvasOf(w, h)
  const outlined = {fill: colourOf, fillOpacity: 1, strokeWidth: 1, stroke: '#ffffff'}
  /**
   * Against a fresh drawing: pixels where it shows the map and the canvas shows nothing (`blank`),
   * pixels where the canvas shows something and it shows nothing (`stray`), and pixels that differ
   * visibly, anywhere and away from the edge of the canvas (the bitmap is painted on a canvas of
   * its own, which may smooth an edge by a few levels otherwise).
   */
  const compare = () => {
    const width = shown.canvas.width, height = shown.canvas.height, edge = 2 * width / w
    const p = shown.getImageData(0, 0, width, height).data, q = fresh.getImageData(0, 0, width, height).data
    let blank = 0, stray = 0, inside = 0, differing = 0
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const k = (y * width + x) * 4
      const shows = p[k] > 8 || p[k + 1] > 8 || p[k + 2] > 8, wants = q[k] > 8 || q[k + 1] > 8 || q[k + 2] > 8
      if (!shows && wants) blank++
      if (shows && !wants) stray++
      if (Math.abs(p[k] - q[k]) + Math.abs(p[k + 1] - q[k + 1]) + Math.abs(p[k + 2] - q[k + 2]) > 96) {
        differing++
        if (x >= edge && y >= edge && x < width - edge && y < height - edge) inside++
      }
    }
    // Against the map as it is without the cut at the canvas: no line along the edge anywhere.
    const r = whole.getImageData(0, 0, width, height).data
    let uncut = 0
    for (let k = 0; k < p.length; k += 4) if (Math.abs(p[k] - r[k]) + Math.abs(p[k + 1] - r[k + 1]) + Math.abs(p[k + 2] - r[k + 2]) > 96) uncut++
    return {blank, stray, inside, differing, uncut}
  }
  const run = (layer: import('../../src/content/types').RegionLayer, views: [string, GeoProjection, boolean][], ratio = 1, style: Record<string, unknown> = outlined) => {
    shown.canvas.width = fresh.canvas.width = whole.canvas.width = w * ratio; shown.canvas.height = fresh.canvas.height = whole.canvas.height = h * ratio
    const raster = createViewRaster()
    const steps: Record<string, ReturnType<typeof compare> & {result: ReturnType<typeof raster.draw>; widened: boolean; restored: boolean}> = {}
    for (const [name, projection, moving] of views) {
      const given = JSON.stringify(projection.clipExtent())
      let under = ''
      clear(shown); shown.setTransform(ratio, 0, 0, ratio, 0, 0)
      const result = raster.draw(shown, projection, target => {under = JSON.stringify(projection.clipExtent()); drawRegions(target, projection, layer, style)}, {moving, key: 'k'})
      clear(fresh); fresh.setTransform(ratio, 0, 0, ratio, 0, 0)
      drawRegions(fresh, projection, layer, style)
      // The same view cut far outside the canvas.
      const extent = projection.clipExtent()!
      projection.clipExtent([[-2000, -2000], [2000, 2000]])
      clear(whole); whole.setTransform(ratio, 0, 0, ratio, 0, 0)
      drawRegions(whole, projection, layer, style)
      projection.clipExtent(extent)
      // `under` is the clip rectangle the paint drew under, when it is not the one the projection was given.
      steps[name] = {result, ...compare(), widened: under !== '' && under !== given, restored: JSON.stringify(projection.clipExtent()) === given}
    }
    return steps
  }
  // A plane frame: k pixels to a unit, the point (cx, cy) at the centre of the canvas, clipped at its edge.
  const flat = (k: number, cx: number, cy: number) => geoIdentity().reflectY(true).scale(k).translate([w / 2 - cx * k, h / 2 + cy * k]).clipExtent([[0, 0], [w, h]]) as GeoProjection
  const flatLayer = mesh(18, [0, 0, 300, 300])
  const flatViews: [string, GeoProjection, boolean][] = [
    ['still', flat(4, 150, 150), false],
    // The picture moves by 40 and 24 pixels: the bitmap of the still view has nothing for the strips that come into view.
    ['dragged', flat(4, 160, 144), true],
    // On by the whole room to one side, 105 pixels: the edge of the bitmap comes to lie on the edge of the canvas.
    ['draggedEdge', flat(4, 186.25, 144), true],
    // By 60 and 20 pixels from where it was painted: the view painted while moving left room for this.
    ['draggedOn', flat(4, 175, 149), true],
    // Reduced to four fifths about a centre that has moved 60 pixels since the bitmap was painted: more than its room. Painted, with room again.
    ['reduced', flat(3.2, 175, 149), true],
    // Reduced further, to 0.81 of that painting: its room covers the canvas.
    ['reducedOn', flat(2.6, 175, 149), true],
    // To 0.59 of it: the bitmap no longer reaches the corners.
    ['reducedFar', flat(1.9, 175, 149), true],
    // The gesture ends where the last moving view was painted: the picture is that of a fresh drawing, edge included.
    ['settled', flat(1.9, 175, 149), false],
    ['again', flat(1.9, 175, 149), false],
    ['enlarged', flat(2.85, 175, 149), true],
  ]
  // A projection of a sphere, set up as createProjection does: a drag turns it, a zoom about the centre scales it.
  const round = (lon: number, lat: number, k: number) => geoEqualEarth().rotate([-lon, -lat, 0]).scale(k).translate([w / 2, h / 2]).precision(0.5).clipExtent([[0, 0], [w, h]]) as GeoProjection
  const roundLayer = mesh(18, [-70, -50, 70, 50])
  const roundViews: [string, GeoProjection, boolean][] = [
    ['still', round(0, 0, 400), false],
    // Turned: no bitmap can follow, and the views that follow will be turned too, so nothing is painted around the canvas.
    ['turned', round(3, -2, 400), true],
    ['turnedOn', round(6, -4, 400), true],
    ['enlarged', round(6, -4, 480), true],
    ['reduced', round(6, -4, 340), true],
    ['reducedOn', round(6, -4, 300), true],
    ['settled', round(6, -4, 300), false],
  ]
  const out = {flat: run(flatLayer, flatViews), dense: run(flatLayer, flatViews, 2), round: run(roundLayer, roundViews)}
  // A paint that throws leaves the projection as it was given.
  const thrown = flat(4, 160, 144), raster = createViewRaster()
  shown.canvas.width = w; shown.canvas.height = h
  raster.draw(shown, flat(4, 150, 150), target => {drawRegions(target, flat(4, 150, 150), flatLayer, outlined)}, {key: 'k'})
  let message = ''
  try {raster.draw(shown, thrown, () => {throw new Error('paint failed')}, {moving: true, key: 'k'})} catch (error) {message = (error as Error).message}
  const resultThrown = {message, restored: JSON.stringify(thrown.clipExtent()) === JSON.stringify([[0, 0], [w, h]])}
  // A long drag: 30 views, each 8 pixels on and 3 down.
  const drag = createViewRaster()
  shown.canvas.width = fresh.canvas.width = whole.canvas.width = w; shown.canvas.height = fresh.canvas.height = whole.canvas.height = h
  let dragPainted = 0, dragBlank = 0
  for (let n = 0; n <= 30; n++) {
    const projection = flat(4, 150 + n * 2, 150 + n * 0.75)
    clear(shown)
    if (drag.draw(shown, projection, target => {drawRegions(target, projection, flatLayer, outlined)}, {moving: n > 0, key: 'k'}) === 'painted' && n > 0) dragPainted++
    clear(fresh)
    drawRegions(fresh, projection, flatLayer, outlined)
    dragBlank += compare().blank
  }
  const resultDrag = {views: 30, painted: dragPainted, blank: dragBlank}
  // Zooming out to half the size in twenty views.
  const zoom = createViewRaster()
  let zoomPainted = 0, zoomBlank = 0
  for (let n = 0; n <= 20; n++) {
    const projection = flat(4 * 2 ** (-n / 20), 150, 150)
    clear(shown)
    if (zoom.draw(shown, projection, target => {drawRegions(target, projection, flatLayer, outlined)}, {moving: n > 0, key: 'k'}) === 'painted' && n > 0) zoomPainted++
    clear(fresh)
    drawRegions(fresh, projection, flatLayer, outlined)
    zoomBlank += compare().blank
  }
  const resultZoomout = {views: 20, painted: zoomPainted, blank: zoomBlank}
  // A clip rectangle inside the canvas (a map in a frame of its own): the bitmap is shown within it only.
  const framed = (k: number, cx: number) => geoIdentity().reflectY(true).scale(k).translate([w / 2 - cx * k, h / 2 + 150 * k]).clipExtent([[60, 40], [w - 60, h - 40]]) as GeoProjection
  // Without outlines: the pen that closes what a clip rectangle cuts draws half its width outside the rectangle.
  const resultFramed = run(flatLayer, [['still', framed(4, 150), false], ['dragged', framed(4, 160), true], ['enlarged', framed(5, 160), true], ['draggedOn', framed(5, 164), true], ['draggedFar', framed(5, 175), true]],
    1, {fill: colourOf, fillOpacity: 1, stroke: 'rgba(0,0,0,0)'})
  shown.canvas.remove(); fresh.canvas.remove(); whole.canvas.remove()
  return {...out,
    thrown: resultThrown,
    drag: resultDrag,
    zoomOut: resultZoomout,
    framed: resultFramed
  }
}

/**
 * What `drawRegions` leaves out on request: the fill of a region whose `fill` is null, and the
 * outlines when the pen has no width. The canvas comes with a wide red pen, which a line width of
 * zero would leave in place.
 */
function plainStyles() {
  const layer = {id: 'two', title: {en: 'two'}, claims: [], regions: [
    {id: 'left', name: {en: 'left'}, kind: 'land' as const, geometry: {type: 'Polygon' as const, coordinates: [[[10, 10], [90, 10], [90, 90], [10, 90], [10, 10]]]}},
    {id: 'right', name: {en: 'right'}, kind: 'water' as const, geometry: {type: 'Polygon' as const, coordinates: [[[110, 10], [190, 10], [190, 90], [110, 90], [110, 10]]]}},
  ]}
  const projection = () => geoIdentity() as GeoProjection
  const count = (style: Record<string, unknown>) => {
    const ctx = canvasOf(200, 100)
    clear(ctx)
    ctx.lineWidth = 9; ctx.strokeStyle = '#ff0000'
    drawRegions(ctx, projection(), layer, style)
    const p = ctx.getImageData(0, 0, 200, 100).data
    // Pixels of each colour: the fill asked for, the outline asked for, the default fills, and anything of the pen the canvas came with.
    const seen = {green: 0, white: 0, land: 0, water: 0, red: 0, lit: 0}
    for (let k = 0; k < p.length; k += 4) {
      const r = p[k], g = p[k + 1], b = p[k + 2]
      if (r || g || b) seen.lit++
      if (r === 0x33 && g === 0xaa && b === 0x66) seen.green++
      else if (r > 200 && g > 200 && b > 200) seen.white++
      else if (r === 0x6f && g === 0x8f && b === 0x6a) seen.land++
      else if (r === 0x28 && g === 0x50 && b === 0x6e) seen.water++
      else if (r > 120 && g < 60 && b < 60) seen.red++
    }
    ctx.canvas.remove()
    return seen
  }
  return {
    // Filled and outlined, as asked.
    both: count({fill: () => '#33aa66', fillOpacity: 1, stroke: '#ffffff', strokeWidth: 3}),
    // A pen without width draws no outline, for the selected region neither.
    noPen: count({fill: () => '#33aa66', fillOpacity: 1, stroke: '#ffffff', strokeWidth: 0, selected: 'left'}),
    // Null leaves a region unfilled; undefined gives it the colour of its kind.
    unfilled: count({fill: (region: {id: string}) => region.id === 'left' ? null : undefined, fillOpacity: 1, stroke: '#ffffff', strokeWidth: 3}),
    // Neither: nothing is drawn.
    neither: count({fill: () => null, fillOpacity: 1, strokeWidth: 0}),
    // No fill function at all: the colours of the kinds.
    kinds: count({fillOpacity: 1, strokeWidth: 0}),
  }
}

/**
 * A projection that does not resample joins the points it projects with straight lines on the
 * map, wherever the arcs between them run, so nothing is left out for what its clip rectangle
 * shows. A ring round the south pole with one long edge, on a Mercator map seen from the far
 * side of the pole: resampled, the arc of that edge passes south of the view and nothing is
 * drawn; drawn straight, the edge passes north of the view and the view is filled. The painter
 * and the paths made beforehand go by the same rule.
 */
function straight() {
  const w = 800, h = 500
  const layer = {id: 'straight', title: {en: 'straight'}, claims: [], regions: [
    {id: 'polar', name: {en: 'polar'}, geometry: {type: 'Polygon' as const, coordinates: [[[-20, -60], [10, -60], [40, -65], [70, -78], [-130, -82], [-90, -74], [-55, -64], [-20, -60]]]}},
    {id: 'near', name: {en: 'near'}, geometry: {type: 'Polygon' as const, coordinates: [circle(100.4, -80.1, 0.05, 24, true)]}},
  ]}
  const style = {fill: (region: {id: string}) => region.id === 'polar' ? '#cc3333' : '#33aa66', fillOpacity: 1, strokeWidth: 0}
  const a = canvasOf(w, h), b = canvasOf(w, h)
  const count = (ctx: CanvasRenderingContext2D) => {
    const p = ctx.getImageData(0, 0, w, h).data
    let red = 0, green = 0
    for (let k = 0; k < p.length; k += 4) if (p[k] > 150 && p[k + 1] < 90) red++; else if (p[k + 1] > 120 && p[k] < 90) green++
    return {red, green}
  }
  const runs = [0.5, 0].map(precision => {
    const build = () => geoMercator().rotate([-100, 0]).center([0, -80]).scale(20000).translate([w / 2, h / 2]).clipExtent([[0, 0], [w, h]]).precision(precision)
    clear(a); clear(b)
    const drawn = drawRegions(a, build(), layer, style)
    drawRegions(b, untold(build()), {...layer}, style)
    const direct = {...count(a), identical: same(a, b), paths: new Set(drawn.map(item => item.path)).size}
    // Paths made beforehand, for a layer object of its own.
    const warmed = {...layer}
    warmRegionPaths(build(), warmed)
    clear(a)
    drawRegions(a, build(), warmed, style)
    const warm = same(a, b)
    // The painter, against itself under a projection of which it is told nothing.
    clear(a); clear(b)
    const painter = createRegionPainter({...layer}, {detail: [0.02, 0.05]})
    const painted = painter.draw(a, build(), style)
    const all = painter.draw(b, untold(build()), style)
    return {precision, of: w * h, ...direct, warm, painter: {...count(a), identical: same(a, b), regions: [painted.regions, all.regions]}}
  })
  a.canvas.remove(); b.canvas.remove()
  return runs
}

declare global {
  interface Window {regionPainter: {plane: typeof plane; globe: typeof globe; warm: typeof warm; culled: typeof culled; painterCulled: typeof painterCulled; givenPoints: typeof givenPoints; culledCost: typeof culledCost; planeCulled: typeof planeCulled; planeCost: typeof planeCost; painterEdge: typeof painterEdge; rasterClip: typeof rasterClip; plainStyles: typeof plainStyles; straight: typeof straight}}
}
window.regionPainter = {plane, globe, warm, culled, painterCulled, givenPoints, culledCost, planeCulled, planeCost, painterEdge, rasterClip, plainStyles, straight}
document.body.dataset.ready = 'true'
