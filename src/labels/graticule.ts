// Graticule labels as layout requests (#108, #112): on a globe only where the graticule is drawn, on any map where its
// lines leave the canvas, and on plane charts (a plate carrée chart, a polar chart) drawn by any function of
// longitude and latitude, not only by a d3 projection.
import type {GraticuleLine} from '../guides/graticule'
import {graticuleText} from '../guides/graticule'
import {GRATICULE_SEAM_NUDGE as SEAM_NUDGE, graticuleMultiple as multiple, graticuleRank as rank} from '../guides/graticuleRank'
import {RAD as RADIANS, shorterTurn, wrapLongitude} from '../core/angles'
import type {LabelProjection} from './candidates'
import {labelLineRuns, labelProjector} from './candidates'
import {longitudeInExtent, viewExtent, type ViewExtent} from '../view/extent'
import type {LabelRequest} from './layout'

/** What a graticule label request carries back: the line's kind and value, its text, and each candidate's position. */
export interface GraticuleLabelData {
  kind: 'meridian' | 'parallel'
  value: number
  text: string
  /** Longitude, latitude of each candidate, in turn (`[lon0, lat0, lon1, lat1, ...]`). */
  positions: Float64Array
  /** Where each candidate stands: 0 on the line, 1–4 at the canvas's bottom, top, left, right edge, 5 at the line's rim (0.26.0, `rim`). */
  edges: Uint8Array
  /**
   * Under `seamLabels: 'both'` (0.18.0), on each of the two requests of a meridian the map shows at two edges (its
   * seam): which of the two this is, by where its candidates lie (`left` the one further left). A page runs the text
   * inwards from that edge.
   */
  side?: 'left' | 'right'
}

/** How a kind of line is labelled at its rim (0.26.0): not at all, besides the other places, or nowhere else on the line. */
export type GraticuleRimMode = false | 'also' | 'only'

export interface GraticuleRequestOptions {
  /** Size of a label's text in pixels (`[width, height]`), measured by the page. */
  measure: (text: string, line: GraticuleLine) => readonly [width: number, height: number]
  /**
   * The text of a label (0.26.0, orions-arm): called with the line's kind and value and the library's text
   * (`graticuleText`: `30°E`, `60°N`, `0°`), and the line. The result is measured (`measure`), carried as
   * `GraticuleLabelData.text` and drawn by the page; the lines themselves keep their longitudes. A sky seen from inside
   * runs its longitudes the other way: `format: (kind, value) => graticuleText(kind, kind === 'meridian' ? -value : value)`;
   * a chart in hours, or another script, formats here instead of re-measuring its own text. Default the library's text.
   */
  format?: (kind: 'meridian' | 'parallel', value: number, text: string, line: GraticuleLine) => string
  /**
   * Labels at the rim (0.26.0, ochre #6): where a line's drawn part ends because the projection draws no more of it
   * (the clip angle of a globe or a polar azimuthal view, the edge of a lobe), a candidate stands just inside that end,
   * on the line, costing `rimCost` (default 0, before the canvas's edges), `edges` code 5. `also` adds it to the others;
   * `only` leaves a line no other place on it (candidates at the canvas's edges stay: see `edges`), so that on a polar
   * view the meridians are labelled round the rim and not beside the parallels' labels near the pole. A mode for both
   * kinds, or `{meridian, parallel}`. Default false: as 0.25.0. The end must lie on the canvas, and the `limb`
   * test does not apply to it.
   */
  rim?: GraticuleRimMode | {readonly meridian?: GraticuleRimMode; readonly parallel?: GraticuleRimMode}
  /** Cost of a candidate at the rim (default 0). */
  rimCost?: number
  /**
   * The canvas, `[[x0, y0], [x1, y1]]` in the projection's pixels. With it, a line that leaves the canvas gets a
   * candidate just inside each edge it crosses (meridians at the bottom first, then top; parallels at the left first,
   * then right), and candidates on the line must lie inside it.
   */
  extent?: readonly [readonly [number, number], readonly [number, number]]
  /** Gap between an edge and a label there, in pixels (default 2). */
  inset?: number
  /** Meridians' labels on the line are cheapest nearest this latitude; without it, lowest on the canvas first. */
  meridianLatitude?: number
  /** Parallels' labels on the line are cheapest nearest this longitude; without it, leftmost on the canvas first. */
  parallelLongitude?: number
  /** Label only meridians that are multiples of the first (degrees) and parallels that are multiples of the second. */
  step?: readonly [longitude: number, latitude: number]
  /** At most this many candidates on each line, besides those at the edges (default 16). */
  samples?: number
  /** Category of the requests (default `graticule`). */
  kind?: string
  /** Added to each request's priority, which is higher for rounder values (90° before 30° before 10°...). */
  priority?: number
  /** Edge candidates cost 0–0.5 and those on the line 1–2; this replaces the 1 (default 1): 0 lets the line win. */
  lineCost?: number
  /**
   * `both` (0.18.0): a meridian that the map shows at two places, on either side of its seam (±180° of an unrotated
   * world map, the meridian opposite the centre of a turned one, ±180° at both ends of a linear plane chart), gets a
   * request for each side, so the edge without one does not end at an orphan 150°E. A meridian is on the seam when
   * moving it a millionth of a degree east and west puts its positions more than half a pixel apart. Each of the two
   * carries `side`, and its candidates stand beside the line on that side (moved in by half the label and `inset`), so
   * that a seam on the canvas's edge is labelled too. Default `one`: one request per line, as in 0.17.0.
   */
  seamLabels?: 'one' | 'both'
  /**
   * Least gap between a graticule label's box and every label placed before it, in pixels, or `[across, down]`
   * (0.18.0, #16): the requests' `gap`, in place of the layout's.
   */
  minSpacingPx?: number | readonly [x: number, y: number]
  /**
   * The canvas edges each kind of line may be labelled at, in order of preference (0.19.0, #145): `split` keeps
   * meridians to the bottom and top and parallels to the left and right, so that one edge does not mix 70°W with
   * 30°N; or `{meridian, parallel}` lists of `bottom`, `top`, `left`, `right`. Edges not listed get no candidate. Default
   * `any`: every edge, meridians bottom, top, then the sides; parallels left, right, then top and bottom (0.17.0).
   */
  edges?: 'any' | 'split' | {readonly meridian?: readonly GraticuleEdge[]; readonly parallel?: readonly GraticuleEdge[]}
  /**
   * Where meridians converge (the poles of Mollweide, of a polar chart, of a globe), a label on a meridian sits where
   * its neighbours almost meet it and reads as theirs (0.19.0, #140). A candidate on a meridian is refused when a
   * neighbouring meridian (the next labelled one, by `step` or by the spacing of the lines given) passes nearer it on
   * the canvas, at that latitude, than this many times the label's width (default 1). 0 or `false`: no test, as 0.17.0.
   */
  convergence?: number | false
  /**
   * Keep labels off the limb of a globe (0.19.0, #151), where the lines crowd together: a candidate whose position lies
   * more than the clip angle less `limb` degrees from the centre of the view is refused. The clip angle and the centre
   * come from a d3 projection (`clipAngle()`, `rotate()`); a projection without a clip angle is not affected. Or give
   * them: `{centre: [lon, lat], radius, margin}` in degrees, for a globe drawn by a plain function. Default 15; 0 or
   * `false`: no test, as 0.17.0.
   */
  limb?: number | false | {readonly centre: readonly [number, number]; readonly radius: number; readonly margin: number}
  /**
   * Keep labels off the rim of a globe by its size on the canvas (0.27.0, hyborian: the degrees of `limb` leave labels
   * on the rim, where a label's own width is what reaches over it): a label on a line is refused where its position
   * lies farther from the visible disc's centre than this fraction of the disc's radius, read from the projection's
   * clip angle and rotation. 0.88 keeps a globe's rim clear. A projection without a clip angle is not affected; labels
   * at the canvas edge (`rim`) are not either. Default: no test.
   */
  disc?: number | false
  /**
   * Keeps the lines as projected from call to call (0.19.0, #122): with the same `lines` and a d3 projection that
   * changed only its `translate` (a plane map dragged), the pixels of last time are moved instead of projected again.
   * Made by `graticuleProjectionCache()`, one per map.
   */
  cache?: GraticuleProjectionCache
  /**
   * Which positions of a line are projected (0.20.0, #162). `auto` (default): about 32 along each line, evenly by index;
   * a stretch between two of them whose ends differ (one on the canvas and one off, one drawn and one not; both on it
   * but farther apart than a quarter of the canvas's width and height, as across a seam; or both off
   * the canvas, not beyond the same edge, with the middle on it or the three round a corner) is halved until the two
   * positions on either side of each crossing are found, so edge candidates are those every position gives unless a
   * line leaves the canvas and comes back between two positions on it, or comes onto it and goes back between two
   * beyond the same edge. Candidates on the line are taken from the 32. A number: every
   * that-many-th, refined alike. 1: every position, as 0.19.0 (results to the bit). A number: every that-many-th. 1: every position, as 0.19.0 (results to the bit).
   */
  stride?: 'auto' | number
  /**
   * Lines to look at (0.20.0, #178): only meridians whose longitude, and parallels whose latitude, lies in this
   * longitude-latitude rectangle (`viewExtent` of ./view). `auto` (default): `viewExtent(project, extent)` when
   * `extent` is given and the projection has an `invert`; `false` every line, as 0.19.0.
   */
  within?: ViewExtent | 'auto' | false
  /**
   * With `extent` (0.20.0, #170): positions that only the projection's clip rectangle cuts away (a projection made for a
   * viewport clips to the canvas) are still projected, off the canvas, so a line is seen leaving it and gets its edge
   * candidates (`labelProjector`'s `offCanvas`). Default true with `extent`; false as 0.19.0.
   */
  offCanvas?: boolean
}

/**
 * Projected graticule lines kept between calls of `graticuleLabelRequests` (its `cache`). They are reused while the
 * lines are the same array and the projection's `signature` is unchanged; by default that is a d3 projection's scale,
 * rotate, center, clip angle, precision, angle and reflections, with no clip extent (a clip extent cuts differently
 * once the map moves). A projection with other parameters (a conic's parallels, an interrupted map's lobes) gives its
 * own `signature`, or the page calls `clear()` when it changes them. Any other function is projected every call.
 */
export interface GraticuleProjectionCache {
  clear(): void
  /** Calls that moved kept pixels, and calls that projected. */
  readonly reused: number
  readonly projected: number
}

interface CacheState extends GraticuleProjectionCache {
  signatureOf: (project: LabelProjection, offCanvas?: boolean) => unknown
  lines: readonly GraticuleLine[] | null
  signature: unknown
  tx: number
  ty: number
  store: Map<string, {xs: Float64Array; ys: Float64Array; done: Uint8Array}>
  reused: number
  projected: number
}

/** The default signature of a projection for `graticuleProjectionCache`, or null when it cannot be reused. */
function d3Signature(project: LabelProjection, offCanvas = false): unknown {
  const d = project as unknown as Record<string, ((...args: unknown[]) => unknown) | undefined>
  if (typeof d.translate !== 'function' || typeof d.scale !== 'function') return null
  // Off the canvas (0.20.0) the clip rectangle is not used, so it does not stop the pixels being moved.
  if (!offCanvas && typeof d.clipExtent === 'function' && d.clipExtent() != null) return null
  const read = (name: string) => typeof d[name] === 'function' ? d[name]!() : undefined
  return JSON.stringify([read('scale'), read('rotate'), read('center'), read('clipAngle'), read('precision'), read('angle'), read('reflectX'), read('reflectY')])
}

/**
 * A cache of projected graticule lines for `graticuleLabelRequests` (`cache`). `signature` says what of a projection
 * other than its `translate` must stay the same for the pixels to be reused (default: see `GraticuleProjectionCache`);
 * null means never reuse.
 */
export function graticuleProjectionCache(options: {signature?: (project: LabelProjection) => unknown} = {}): GraticuleProjectionCache {
  const state: CacheState = {
    signatureOf: options.signature ?? d3Signature, lines: null, signature: null, tx: 0, ty: 0, store: new Map(), reused: 0, projected: 0,
    clear() {state.store.clear(); state.lines = null; state.signature = null},
  }
  return state
}

/** An edge of the canvas. */
export type GraticuleEdge = 'bottom' | 'top' | 'left' | 'right'

const BOTTOM = 1, TOP = 2, LEFT = 3, RIGHT = 4, RIM = 5
/** A longitude a step past the seam brought back, keeping ±180 as given. */
const wrapLon = (lon: number) => wrapLongitude(lon, 'east')
const EDGE_CODE: Record<GraticuleEdge, number> = {bottom: BOTTOM, top: TOP, left: LEFT, right: RIGHT}
/** Positions projected along each line before any stretch is filled in (`stride: 'auto'`). */
const COARSE = 32
let scratchX = new Float64Array(1024), scratchY = new Float64Array(1024), scratchDone = new Uint32Array(1024), generation = 0
/** Cost of each edge (index by code), or -1 where it is not used. */
function edgeCosts(list: readonly GraticuleEdge[]): Float64Array {
  const out = new Float64Array(5).fill(-1)
  list.forEach((edge, k) => {
    const code = EDGE_CODE[edge]
    if (!code) throw new RangeError(`graticuleLabelRequests: unknown edge ${String(edge)}`)
    if (out[code] < 0) out[code] = Math.min(0.75, k * 0.25)
  })
  return out
}

/**
 * One layout request for each line of a graticule (`graticule()` of /guides), with candidates only where the line is
 * drawn: a position the projection puts nowhere, or a d3 projection clips away (the far hemisphere of a globe), has
 * none (#108: the defaults of `graticuleLabels` label positions there). `project` is a d3 projection or any function
 * of longitude and latitude to pixels, such as a polar chart's (#108) or a plate carrée chart's (#112). Lines with no
 * candidate get no request. Inputs are not changed.
 */
export function graticuleLabelRequests(lines: readonly GraticuleLine[], project: LabelProjection, options: GraticuleRequestOptions):
  LabelRequest<GraticuleLabelData>[] {
  const extent = options.extent, offCanvas = !!extent && options.offCanvas !== false
  const to = labelProjector(project, {offCanvas}), inset = options.inset ?? 2, steps = options.step
  const stride = options.stride === undefined || options.stride === 'auto' ? 'auto' : Math.max(1, Math.floor(options.stride))
  if (stride !== 'auto' && !(stride >= 1)) throw new RangeError('graticuleLabelRequests: stride must be at least 1')
  // The lines near the view (#178): from the canvas taken back to the map.
  const withinOption = options.within ?? 'auto'
  const within = withinOption === 'auto'
    ? extent && typeof (project as {invert?: unknown}).invert === 'function' ? viewExtent(project as Parameters<typeof viewExtent>[0], extent, {samples: 8}) : null
    : withinOption || null
  // A plane chart's lines (a projection without `rotate`): no wrap of longitude.
  const planar = typeof (project as {rotate?: unknown}).rotate !== 'function' && !!within && within[0][0] <= within[1][0]
  const samples = Math.max(1, options.samples ?? 16), kind = options.kind ?? 'graticule', bonus = options.priority ?? 0
  const lineCost = options.lineCost ?? 1, seams = options.seamLabels === 'both', spacing = options.minSpacingPx
  const rimOption = options.rim ?? false, rimCost = options.rimCost ?? 0
  const rimModes: readonly [GraticuleRimMode, GraticuleRimMode] = typeof rimOption === 'object' ? [rimOption.meridian ?? false, rimOption.parallel ?? false] : [rimOption, rimOption]
  if (steps && !(steps[0] > 0 && steps[1] > 0)) throw new RangeError('graticuleLabelRequests: steps must be positive')
  // Edges by kind (#145): costs 0, 0.25, 0.5 in order of preference; -1 not used.
  const edges = options.edges ?? 'any'
  const meridianEdges = edgeCosts(edges === 'any' ? ['bottom', 'top', 'left', 'right'] : edges === 'split' ? ['bottom', 'top'] : edges.meridian ?? ['bottom', 'top', 'left', 'right'])
  const parallelEdges = edgeCosts(edges === 'any' ? ['left', 'right', 'top', 'bottom'] : edges === 'split' ? ['left', 'right'] : edges.parallel ?? ['left', 'right', 'top', 'bottom'])
  if (edges === 'any') {meridianEdges[RIGHT] = 0.5; parallelEdges[BOTTOM] = 0.5}
  // Convergence (#140): the spacing of neighbouring meridians, from `step` or the lines.
  const convergence = options.convergence === false ? 0 : options.convergence ?? 1
  let neighbour = steps ? steps[0] : Infinity
  if (!steps && convergence > 0) {
    const values = [...new Set(lines.filter(line => line.properties.kind === 'meridian').map(line => line.properties.value))].sort((a, b) => a - b)
    for (let k = 1; k < values.length; k++) if (values[k] - values[k - 1] > 1e-9) neighbour = Math.min(neighbour, values[k] - values[k - 1])
  }
  // The limb (#151): centre and angle of the visible cap, less the margin; cos of it, or 2 (no test).
  const limbOption = options.limb ?? 15
  let limbCos = 2, centreLon = 0, centreLat = 0
  if (limbOption !== false) {
    if (typeof limbOption === 'object') {
      centreLon = limbOption.centre[0]; centreLat = limbOption.centre[1]
      const angle = limbOption.radius - limbOption.margin
      limbCos = angle > 0 ? Math.cos(Math.min(180, angle) * RADIANS) : 2
    } else if (limbOption > 0) {
      const d3 = project as unknown as {clipAngle?: () => number | null; rotate?: () => number[]}
      const clip = typeof d3.clipAngle === 'function' ? d3.clipAngle() : null
      if (clip && typeof d3.rotate === 'function') {
        const rotate = d3.rotate()
        centreLon = -rotate[0]; centreLat = -rotate[1]
        const angle = clip - limbOption
        limbCos = angle > 0 ? Math.cos(angle * RADIANS) : 2
      }
    }
  }
  // The rim (0.27.0): the disc's centre and radius in pixels, from the clip angle and the view's centre.
  let rimX = 0, rimY = 0, rimR = Infinity
  if (options.disc && options.disc > 0) {
    const d3 = project as unknown as {clipAngle?: () => number | null; rotate?: () => number[]} & ((point: [number, number]) => [number, number] | null)
    const clip = typeof d3.clipAngle === 'function' ? d3.clipAngle() : null
    if (clip && typeof d3.rotate === 'function' && typeof d3 === 'function') {
      const rotate = d3.rotate(), centre: [number, number] = [-rotate[0], -rotate[1]]
      const from = d3(centre), north = centre[1] + Math.min(clip, 179.9)
      // Due north from the centre by the clip angle: over the pole the point comes down the far side of the globe.
      const edge = d3(north > 90 ? [centre[0] + 180, 180 - north] : [centre[0], north])
      if (from && edge) {rimX = from[0]; rimY = from[1]; rimR = Math.hypot(edge[0] - from[0], edge[1] - from[1]) * options.disc}
    }
  }
  const offRim = (x: number, y: number) => rimR < Infinity && Math.hypot(x - rimX, y - rimY) > rimR
  // Projected lines kept from the last call (#122): moved by the change of translate when nothing else changed.
  const cache = options.cache as CacheState | undefined
  let reuse = false, offsetX = 0, offsetY = 0
  if (cache) {
    const signature = cache.signatureOf(project, offCanvas), translate = (project as unknown as {translate?: () => [number, number]}).translate
    const t = signature !== null && typeof translate === 'function' ? translate() : null
    if (t && cache.lines === lines && cache.signature === signature) {reuse = true; offsetX = t[0] - cache.tx; offsetY = t[1] - cache.ty; cache.reused++}
    else {
      cache.store.clear(); cache.lines = t ? lines : null; cache.signature = t ? signature : null
      if (t) {cache.tx = t[0]; cache.ty = t[1]}
      cache.projected++
    }
  }
  const keep = cache && cache.lines === lines ? cache.store : null
  const sinC = Math.sin(centreLat * RADIANS), cosC = Math.cos(centreLat * RADIANS)
  const offLimb = (lon: number, lat: number) => limbCos <= 1 &&
    sinC * Math.sin(lat * RADIANS) + cosC * Math.cos(lat * RADIANS) * Math.cos((lon - centreLon) * RADIANS) < limbCos
  const [x0, y0] = extent ? extent[0] : [-Infinity, -Infinity], [x1, y1] = extent ? extent[1] : [Infinity, Infinity]
  const inside = (x: number, y: number) => x > x0 + 0.5 && x < x1 - 0.5 && y > y0 + 0.5 && y < y1 - 0.5
  const requests: LabelRequest<GraticuleLabelData>[] = []
  for (let l = 0; l < lines.length; l++) {
    const line = lines[l], {kind: lineKind, value} = line.properties, meridian = lineKind === 'meridian'
    if (steps && !multiple(value, steps[meridian ? 0 : 1])) continue
    if (within && (meridian ? planar ? value < within[0][0] || value > within[1][0] : !longitudeInExtent(within, value) : value < within[0][1] || value > within[1][1])) continue
    const plain = graticuleText(lineKind, value), text = options.format ? options.format(lineKind, value, plain, line) : plain
    const [width, height] = options.measure(text, line)
    const w = width / 2, h = height / 2, edgeCost = meridian ? meridianEdges : parallelEdges
    const rimMode = meridian ? rimModes[0] : rimModes[1]
    // A candidate on a meridian whose neighbour passes nearer than the label's width times `convergence`.
    const crowded = (lon: number, lat: number, x: number, y: number) => {
      if (!meridian || !(convergence > 0) || !(neighbour < Infinity)) return false
      const least = convergence * width
      for (const side of [-1, 1]) {
        const at = to([wrapLon(lon + side * neighbour), lat])
        if (at && Math.hypot(at[0] - x, at[1] - y) < least) return true
      }
      return false
    }
    // One request from the line's positions as given, or (on a seam) one from each side.
    const build = (coords: readonly number[][], tag: string, side?: 'left' | 'right'): void => {
      // A side of a seam: the line moved in from the seam by half the label and the inset, so the label stands beside it.
      const n = coords.length, shift = side ? (side === 'left' ? 1 : -1) * (w + inset) : 0
      // Scratch arrays shared by every line and call (no allocation per line); a position is projected when its stamp is this line's.
      if (scratchX.length < n) {scratchX = new Float64Array(2 * n); scratchY = new Float64Array(2 * n); scratchDone = new Uint32Array(2 * n)}
      const xs = scratchX, ys = scratchY, done = scratchDone, stamp = ++generation
      if (generation >= 0xfffffff0) {scratchDone.fill(0); generation = 1}
      // Pixels kept from the last call are moved, not projected again; the positions used are those this call needs.
      const found = reuse ? keep!.get(l + tag) : undefined, kept = found && found.xs.length === n ? found : undefined
      const store = keep ? kept ?? {xs: new Float64Array(n).fill(NaN), ys: new Float64Array(n), done: new Uint8Array(n)} : undefined
      // Positions are projected when needed (0.20.0, #162): every `step`-th, then all of a stretch only where the line
      // may cross the canvas's edge or come into view between two of them.
      const at = (i: number) => {
        if (done[i] === stamp) return
        done[i] = stamp
        if (kept && kept.done[i]) {xs[i] = kept.xs[i] + offsetX; ys[i] = kept.ys[i] + offsetY; return}
        const p = to(coords[i] as [number, number])
        xs[i] = p ? p[0] : NaN; ys[i] = p ? p[1] : NaN
        // Kept as at the translate the cache was started with.
        if (store) {store.xs[i] = xs[i] - offsetX; store.ys[i] = ys[i] - offsetY; store.done[i] = 1}
      }
      const step = stride === 'auto' ? Math.max(1, Math.ceil((n - 1) / COARSE)) : stride
      const coarse: number[] = []
      for (let i = 0; i < n; i += step) coarse.push(i)
      if (n && coarse[coarse.length - 1] !== n - 1) coarse.push(n - 1)
      for (const i of coarse) at(i)
      // 0 not drawn, 1 drawn off the canvas, 2 drawn on it (anywhere, without `extent`).
      const status = (i: number) => xs[i] !== xs[i] ? 0 : !extent || inside(xs[i] + shift, ys[i]) ? 2 : 1
      // A stretch between two projected positions: halved where its ends differ (a crossing of the canvas's edge or of
      // what is drawn lies in one half or both), so the positions on either side of each crossing end up projected.
      const longChord = extent ? (x1 - x0 + y1 - y0) / 8 : Infinity
      const refine = (a: number, b: number): void => {
        if (b - a < 2) return
        const sa = status(a), sb = status(b)
        // Both on the canvas: done, unless the stretch is long on it (a jump across a seam hides where the line left).
        if (sa === 2 && sb === 2 && (!extent || Math.abs(xs[a] - xs[b]) + Math.abs(ys[a] - ys[b]) < longChord)) return
        // Both beyond the same edge of the canvas: the stretch is taken to stay there (no projection of its middle).
        if (sa === 1 && sb === 1) {
          const ax = xs[a] + shift, bx = xs[b] + shift
          if (ax < x0 && bx < x0 || ax > x1 && bx > x1 || ys[a] < y0 && ys[b] < y0 || ys[a] > y1 && ys[b] > y1) return
        }
        const m = (a + b) >> 1
        at(m)
        if (sa === sb) {
          const sm = status(m)
          // Off the canvas at both ends and the middle: only a stretch round a corner of the canvas may cross it.
          if (sm === sa && (sa === 0 || !(Math.max(xs[a], xs[b], xs[m]) + shift >= x0 && Math.min(xs[a], xs[b], xs[m]) + shift <= x1 &&
            Math.max(ys[a], ys[b], ys[m]) >= y0 && Math.min(ys[a], ys[b], ys[m]) <= y1))) return
        }
        refine(a, m); refine(m, b)
      }
      if (step > 1) for (let k = 1; k < coarse.length; k++) refine(coarse[k - 1], coarse[k])
      if (keep && store && !kept) keep.set(l + tag, store)
      if (shift) for (let i = 0; i < n; i++) xs[i] += shift
      const cand: number[] = [], pos: number[] = [], edge: number[] = []
      const push = (x: number, y: number, cost: number, lon: number, lat: number, side: number) => {
        cand.push(x, y, cost); pos.push(lon, lat); edge.push(side)
      }
      // Where the line crosses the canvas's edge: a candidate just inside it.
      let prev = -1
      if (extent) for (let i = 0; i < n; i++) {
        if (done[i] !== stamp) continue
        const before = prev
        prev = i
        if (before < 0) continue
        const ax = xs[before], ay = ys[before], bx = xs[i], by = ys[i]
        if (!(ax === ax && bx === bx)) continue
        const a = inside(ax, ay), b = inside(bx, by)
        if (a === b) continue
        // The crossing: the inside end moved out along the segment to the first edge it meets.
        const [ix, iy, ox, oy] = a ? [ax, ay, bx, by] : [bx, by, ax, ay]
        let t = Infinity, side = 0
        const dx = ox - ix, dy = oy - iy
        if (dy > 0 && (y1 - iy) / dy < t) {t = (y1 - iy) / dy; side = BOTTOM}
        if (dy < 0 && (y0 - iy) / dy < t) {t = (y0 - iy) / dy; side = TOP}
        if (dx < 0 && (x0 - ix) / dx < t) {t = (x0 - ix) / dx; side = LEFT}
        if (dx > 0 && (x1 - ix) / dx < t) {t = (x1 - ix) / dx; side = RIGHT}
        if (!side || t > 1 + 1e-9) continue
        const cx = ix + dx * t, cy = iy + dy * t
        const [lonA, latA] = coords[a ? before : i], [lonB, latB] = coords[a ? i : before]
        const lon = lonA + (lonB - lonA) * t, lat = latA + (latB - latA) * t
        const clampX = (x: number) => Math.min(Math.max(x, x0 + inset + w), x1 - inset - w)
        const clampY = (y: number) => Math.min(Math.max(y, y0 + inset + h), y1 - inset - h)
        const preferred = edgeCost[side]
        if (preferred < 0 || offLimb(lon, lat)) continue
        if (side === BOTTOM) push(clampX(cx), y1 - inset - h, preferred, lon, lat, side)
        else if (side === TOP) push(clampX(cx), y0 + inset + h, preferred, lon, lat, side)
        else if (side === LEFT) push(x0 + inset + w, clampY(cy), preferred, lon, lat, side)
        else push(x1 - inset - w, clampY(cy), preferred, lon, lat, side)
      }
      // At the rim (0.26.0): where the drawn part of the line ends because the projection draws no more (the position
      // next to it, as far as the line was projected, is nowhere), a candidate just inside the end, the box's far
      // corner `inset` from it, turned along the line's last stretch.
      if (rimMode) {
        const seen: number[] = []
        for (let i = 0; i < n; i++) if (done[i] === stamp) seen.push(i)
        for (let k = 0; k < seen.length; k++) {
          const i = seen[k], drawn = xs[i] === xs[i]
          if (!drawn) continue
          for (const dir of [-1, 1]) {
            const beyond = seen[k + dir], inward = seen[k - dir]
            // An end: the neighbour on one side is nowhere, and the line goes on drawn on the other side.
            if (beyond === undefined || xs[beyond] === xs[beyond] || inward === undefined || xs[inward] !== xs[inward]) continue
            let dx = xs[i] - xs[inward], dy = ys[i] - ys[inward]
            const length = Math.hypot(dx, dy)
            if (!(length > 0)) continue
            dx /= length; dy /= length
            const reach = w * Math.abs(dx) + h * Math.abs(dy) + inset, cx = xs[i] - dx * reach, cy = ys[i] - dy * reach
            if (!(inside(cx - w, cy - h) && inside(cx + w, cy + h))) continue
            const [lon, lat] = coords[i]
            push(cx, cy, rimCost, lon, lat, RIM)
          }
        }
      }
      // On the line: at most `samples` of its drawn positions on the canvas, cheapest nearest the preferred one.
      let shown = 0
      if (rimMode !== 'only') for (const i of coarse) if (xs[i] === xs[i] && inside(xs[i] - w, ys[i] - h) && inside(xs[i] + w, ys[i] + h)) shown++
      if (shown) {
        const stride = Math.max(1, Math.ceil(shown / samples)), span = extent ? [x1 - x0, y1 - y0] : null
        let lowY = -Infinity, leftX = Infinity, highY = Infinity, rightX = -Infinity
        if (!span) for (const i of coarse) if (xs[i] === xs[i]) {
          lowY = Math.max(lowY, ys[i]); highY = Math.min(highY, ys[i]); leftX = Math.min(leftX, xs[i]); rightX = Math.max(rightX, xs[i])
        }
        let seen = 0
        for (const i of coarse) {
          const x = xs[i], y = ys[i]
          if (!(x === x && inside(x - w, y - h) && inside(x + w, y + h))) continue
          if (seen++ % stride) continue
          const [lon, lat] = coords[i]
          if (offLimb(lon, lat) || offRim(x - shift, y) || crowded(lon, lat, x - shift, y)) continue
          let away: number
          if (meridian && options.meridianLatitude !== undefined) away = Math.abs(lat - options.meridianLatitude) / 180
          else if (!meridian && options.parallelLongitude !== undefined) away = Math.abs(shorterTurn(options.parallelLongitude, lon)) / 180
          else if (meridian) away = span ? (y1 - y) / span[1] : lowY > highY ? (lowY - y) / (lowY - highY) : 0
          else away = span ? (x - x0) / span[0] : rightX > leftX ? (x - leftX) / (rightX - leftX) : 0
          push(x, y, lineCost + Math.min(1, Math.max(0, away)), lon, lat, 0)
        }
      }
      if (!cand.length) return
      const request: LabelRequest<GraticuleLabelData> = {kind, priority: bonus - rank(value), width, height, candidates: Float64Array.from(cand),
        data: {kind: lineKind, value, text, positions: Float64Array.from(pos), edges: Uint8Array.from(edge)}}
      if (side) request.data!.side = side
      if (spacing !== undefined) request.gap = spacing
      requests.push(request)
    }
    const coords = line.geometry.coordinates
    if (seams && meridian) {
      // The line a millionth of a degree west and east of itself: on the seam, the map puts the two far apart.
      const west = coords.map(p => [wrapLon(p[0] - SEAM_NUDGE), p[1]]), east = coords.map(p => [wrapLon(p[0] + SEAM_NUDGE), p[1]])
      let split = 0, westX = 0, eastX = 0
      for (let i = 0; !split && i < coords.length; i++) {
        if (Math.abs(coords[i][1]) > 89) continue
        const a = to(west[i] as [number, number]), b = to(east[i] as [number, number])
        if (a && b) {split = Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.5 ? 1 : -1; westX = a[0]; eastX = b[0]}
      }
      if (split > 0) {
        // Each side as the map puts it: the line just west of the seam stands right of the one just east, unless mirrored.
        build(west, 'w', westX > eastX ? 'right' : 'left'); build(east, 'e', westX > eastX ? 'left' : 'right')
        continue
      }
    }
    build(coords, '')
  }
  return requests
}

/**
 * The lines of a graticule as drawn by `project` on the canvas, for a chart that has no d3 projection to draw them
 * with (a polar chart, a plate carrée chart of a frame): each line's runs of pixels `[x0, y0, x1, y1, ...]`, broken
 * where the projection puts a position nowhere or a d3 projection clips it away. A page strokes each run
 * (`moveTo` the first pixel, `lineTo` the rest). Lines are dense already (`precision` of `graticule()`).
 */
export function graticuleRuns(lines: readonly GraticuleLine[], project: LabelProjection): {line: GraticuleLine; runs: Float64Array[]}[] {
  const to = labelProjector(project), out: {line: GraticuleLine; runs: Float64Array[]}[] = []
  for (const line of lines) {
    const runs = labelLineRuns(line.geometry.coordinates, to)
    if (runs.length) out.push({line, runs})
  }
  return out
}
