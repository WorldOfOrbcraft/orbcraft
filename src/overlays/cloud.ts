export {createCloudIndex, type CloudIndex} from './cloudIndex'
export {pointCatalogStream, type PointCatalogStreamLevel, type PointCatalogStreamOptions} from './pointCatalog'
export {encodePointCatalog, decodePointCatalog, pointCatalogLevels, type PointCatalog, type PointCatalogLevel, type PointCatalogEncodeOptions} from './pointCatalog'

/** A retained screen buffer for catalogue points. Coordinates are CSS pixels.
 * Project in paint order, keep indices in source order for labels and ties. */
export interface CloudFrame<T> {
  width: number
  height: number
  padding?: number
  order?: readonly number[]
  project: (item: T, index: number) => ArrayLike<number> | null | undefined
  /** Draw immediately for heterogeneous styles, opacity or overlapping points. */
  paint?: (item: T, x: number, y: number, index: number) => void
}

/** How `fillCloudClasses` batches dots by class (0.25.0): one fill style per class. */
export interface CloudFillClasses<T, K = unknown> {
  /** The class of a point (a colour, a bin of a continuous value): equal classes (`Map` keys) share a path. */
  by: (item: T, index: number) => K
  /** The fill of a class (a colour, gradient or pattern); default the class itself. */
  style?: (key: K) => string | CanvasGradient | CanvasPattern
  /** The radius of a class's dots (default the `radius` given). */
  radius?: (key: K) => number
  /** Classes drawn first to last; classes not named come after, in their first point's paint order (default that order). */
  order?: readonly K[]
  /**
   * How a class's dots are filled: `dots` (default) a fill per dot, `path` one compound path per class, `square` a
   * `fillRect` per dot (2 × radius wide: the same to the eye below a radius of 2 px). In headless Chromium at ÷4 CPU,
   * 8555 dots in 8 classes took 30 ms as `dots`, 47 ms as `path` and 18 ms as `square`, against 33 ms with a style
   * set per dot (docs/labels-0250.md): one compound path is not faster there. Measure on the target device.
   */
  batch?: 'dots' | 'path' | 'square'
  /**
   * Paint order over class order (0.26.0, traveller): one pass over the visible dots in the cloud's paint order, the fill
   * style (and radius) set whenever the class changes from one dot to the next, so where classes interleave the source
   * order decides which dot is on top, as a style per dot does, at a style change per run instead of per dot. Costs
   * as much as classes interleave: a cloud whose classes alternate dot by dot sets the style for every dot. `order`
   * is not used; with `batch: 'path'` each run is one path. Default false: class after class (0.25.0).
   */
  keepOrder?: boolean
}

/** A group of visible points within one cell of `cloudClusters` (0.25.0): its centre, count and members. */
export interface CloudCluster<T> {
  /** Mean of the members' screen positions, CSS pixels. */
  x: number
  y: number
  count: number
  /** Source indices of the members, ascending. */
  indices: Uint32Array
  /** The members themselves, in the order of `indices`. */
  members: T[]
}

export function createPointCloud<T>() {
  let points: readonly T[] = []
  let xy = new Float32Array(0), indices = new Uint32Array(0), seen = new Uint8Array(0), count = 0
  function update(items: readonly T[], frame: CloudFrame<T>) {
    const {width, height, padding = 0, order, project, paint} = frame
    if (order) {
      if (seen.length < items.length) seen = new Uint8Array(items.length)
      else seen.fill(0, 0, items.length)
      // Check the whole order before changing the displayed buffer or calling paint.
      for (let k = 0; k < order.length; k++) {
        const i = order[k]
        if (!Number.isInteger(i) || i < 0 || i >= items.length || seen[i]) throw new RangeError('Invalid point order')
        seen[i] = 1
      }
    }
    points = items
    count = 0
    if (xy.length !== items.length * 2) {
      xy = new Float32Array(items.length * 2)
      indices = new Uint32Array(items.length)
    }
    xy.fill(NaN)
    for (let k = 0, n = order?.length ?? items.length; k < n; k++) {
      const i = order ? order[k] : k
      const p = project(items[i], i)
      if (!p) continue
      const x = p[0], y = p[1]
      if (!(x >= -padding && x <= width + padding && y >= -padding && y <= height + padding)) continue
      xy[2*i] = x
      xy[2*i+1] = y
      indices[count++] = i
      paint?.(items[i], x, y, i)
    }
    return xy
  }
  /** One compound path for opaque dots with a common fill (by class: `fillCloudClasses`). */
  function fill(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, radius: number) {
    if (!count) return
    ctx.beginPath()
    for (let k = 0; k < count; k++) {
      const i = 2 * indices[k], x = xy[i], y = xy[i+1]
      ctx.moveTo(x + radius, y)
      ctx.arc(x, y, radius, 0, 2 * Math.PI)
    }
    ctx.fill()
  }
  /** Nearest visible centre, higher source index on equal distance (pickPoint order). */
  function pick([x,y]: readonly [number,number], tolerance = 8) {
    if (!(tolerance >= 0)) return null
    let best = -1, min = tolerance * tolerance
    for (let k = 0; k < count; k++) {
      const i = indices[k], dx = xy[2*i] - x, dy = xy[2*i+1] - y
      const d = dx * dx + dy * dy
      if (d < min || (d === min && i > best)) {min = d; best = i}
    }
    return best < 0 ? null : {item: points[best], index: best, distance: Math.sqrt(min), kind: 'point' as const}
  }
  return {update, fill, pick, get visibleCount() {return count}, get screen() {return xy},
    /** Source indices of the visible points in paint order (0.25.0): a view, valid until the next `update`. */
    get visible() {return indices.subarray(0, count)},
    /** The items of the last `update` (0.25.0). */
    get items() {return points}}
}
/** What the cloud functions read of a point cloud: its items, screen buffer and visible points. */
export interface PointCloudView<T> {
  readonly items: readonly T[]
  readonly screen: Float32Array
  readonly visible: Uint32Array
}

/**
 * Fills a cloud's visible dots by class (0.25.0, orions-arm): the fill style set once per class, the classes in their
 * order (dots of a class keep their paint order within it), each dot filled as `batch` says. Where dots of two classes overlap, the later class is on top,
 * whatever the paint order; for continuous colours, bin them (`by: s => Math.round(s.bv * 8)`).
 */
export function fillCloudClasses<T, K>(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, cloud: PointCloudView<T>, radius: number, classes: CloudFillClasses<T, K>): void {
  const visible = cloud.visible, xy = cloud.screen, items = cloud.items, count = visible.length
  if (!count) return
  if (classes.keepOrder) {fillCloudRuns(ctx, cloud, radius, classes); return}
  // Points by class, in paint order, chained through `link` (no array per class).
  const keys = new Map<K, number>(), heads: number[] = [], tails: number[] = [], classKeys: K[] = [], link = new Int32Array(count)
  const add = (key: K) => {const c = heads.length; keys.set(key, c); heads.push(-1); tails.push(-1); classKeys.push(key); return c}
  for (const key of classes.order ?? []) if (!keys.has(key)) add(key)
  for (let k = 0; k < count; k++) {
    const i = visible[k], key = classes.by(items[i], i), c = keys.get(key) ?? add(key)
    link[k] = -1
    if (tails[c] < 0) heads[c] = k
    else link[tails[c]] = k
    tails[c] = k
  }
  const batch = classes.batch ?? 'dots', turn = 2 * Math.PI
  for (let c = 0; c < heads.length; c++) {
    if (heads[c] < 0) continue
    const key = classKeys[c], r = classes.radius ? classes.radius(key) : radius
    ctx.fillStyle = classes.style ? classes.style(key) : key as unknown as string
    if (batch === 'path') ctx.beginPath()
    for (let k = heads[c]; k >= 0; k = link[k]) {
      const i = 2 * visible[k], x = xy[i], y = xy[i + 1]
      if (batch === 'square') {ctx.fillRect(x - r, y - r, 2 * r, 2 * r); continue}
      if (batch === 'dots') ctx.beginPath()
      else ctx.moveTo(x + r, y)
      ctx.arc(x, y, r, 0, turn)
      if (batch === 'dots') ctx.fill()
    }
    if (batch === 'path') ctx.fill()
  }
}

/** `fillCloudClasses` with `keepOrder`: runs of equal class in paint order. */
function fillCloudRuns<T, K>(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, cloud: PointCloudView<T>, radius: number, classes: CloudFillClasses<T, K>): void {
  const visible = cloud.visible, xy = cloud.screen, items = cloud.items, count = visible.length, batch = classes.batch ?? 'dots', turn = 2 * Math.PI
  let key: K | undefined, r = radius, open = false, first = true
  for (let k = 0; k < count; k++) {
    const i = visible[k], next = classes.by(items[i], i)
    if (first || !Object.is(next, key)) {
      if (open && batch === 'path') ctx.fill()
      key = next; first = false
      r = classes.radius ? classes.radius(next) : radius
      ctx.fillStyle = classes.style ? classes.style(next) : next as unknown as string
      if (batch === 'path') {ctx.beginPath(); open = true}
    }
    const x = xy[2 * i], y = xy[2 * i + 1]
    if (batch === 'square') {ctx.fillRect(x - r, y - r, 2 * r, 2 * r); continue}
    if (batch === 'dots') ctx.beginPath()
    else ctx.moveTo(x + r, y)
    ctx.arc(x, y, r, 0, turn)
    if (batch === 'dots') ctx.fill()
  }
  if (open && batch === 'path') ctx.fill()
}

/**
 * A cloud's visible points grouped by square cells of `cellSize` CSS pixels (0.25.0, scp, homo, evo): a cell with at
 * least `minPoints` points (default 2) is a cluster with its members; the others' points come back alone in `points`
 * (source indices, ascending). Members are source indices, so a tap on a cluster lists exactly what it gathers.
 * Points for which `exclude` is true (the selected one) are never clustered.
 */
export function cloudClusters<T>(cloud: PointCloudView<T>, cellSize: number, options: {minPoints?: number; exclude?: (item: T, index: number) => boolean} = {}):
  {clusters: CloudCluster<T>[]; points: number[]} {
  const visible = cloud.visible, xy = cloud.screen, items = cloud.items
  const minPoints = Math.max(1, options.minPoints ?? 2), cells = new Map<number | string, number[]>(), alone: number[] = []
  if (!(cellSize > 0) || !Number.isFinite(cellSize)) return {clusters: [], points: Array.from(visible).sort((a, b) => a - b)}
  for (const i of visible) {
    if (options.exclude?.(items[i], i)) {alone.push(i); continue}
    const cx = Math.floor(xy[2 * i] / cellSize), cy = Math.floor(xy[2 * i + 1] / cellSize)
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) {alone.push(i); continue}
    const key = cx >= -32768 && cx < 32768 && cy >= -32768 && cy < 32768
      ? (cx + 32768) * 65536 + cy + 32768 : String(cx) + ',' + String(cy)
    const list = cells.get(key)
    if (list) list.push(i)
    else cells.set(key, [i])
  }
  const out: CloudCluster<T>[] = []
  for (const list of cells.values()) {
    if (list.length < minPoints) {alone.push(...list); continue}
    list.sort((a, b) => a - b)
    let sx = 0, sy = 0
    for (const i of list) {sx += xy[2 * i]; sy += xy[2 * i + 1]}
    out.push({x: sx / list.length, y: sy / list.length, count: list.length, indices: Uint32Array.from(list), members: list.map(i => items[i])})
  }
  out.sort((a, b) => a.indices[0] - b.indices[0])
  return {clusters: out, points: alone.sort((a, b) => a - b)}
}

