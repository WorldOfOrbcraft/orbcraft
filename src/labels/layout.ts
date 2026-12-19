// One collision set for every label of a map: region, point, line and graticule labels, each with candidate positions
// in order of cost, placed by category and priority. Pixels throughout (the canvas's CSS pixels); nothing here knows
// a projection, a planet or a data set.

/** A rectangle in pixels: left, top, right, bottom (the same as `MapKeepOut` of /overlays and `GraticuleLabelBox` of /guides). */
export type LabelBox = readonly [left: number, top: number, right: number, bottom: number]

/**
 * Candidate positions of a label, flat in threes: the centre of its box across, down, and the cost of putting it there
 * (lower is better; `Infinity` never). `[x0, y0, cost0, x1, y1, cost1, ...]`. A plain array or a Float64Array.
 */
export type LabelCandidates = ArrayLike<number>

/** A label that wants a place: its size, where it may go and how it ranks. */
export interface LabelRequest<T = unknown> {
  /** Its category, such as `region`, `point`, `line`, `graticule` or one of the page's own; see `order`. */
  kind?: string
  /** Within its category, higher goes first (default 0); equals keep the order of the requests. */
  priority?: number
  /** Size of its box in pixels. */
  width: number
  height: number
  candidates: LabelCandidates
  /** Whatever the page wants back with the label (its text, its feature). */
  data?: T
  /**
   * Least gap between this label's box and every label placed before it, in pixels, in place of the layout's `gap`
   * (0.18.0): a number, or `[across, down]` (`minSpacingPx` of `graticuleLabelRequests`, #16).
   */
  gap?: number | readonly [x: number, y: number]
  /**
   * The boxes a candidate covers, when one box does not fit it (0.18.0): `[left, top, right, bottom, ...]` in pixels, for
   * candidate `c`. Each box must stay on the canvas and clear of the others' as a label's box must, and each is kept
   * as placed; `width` and `height` are then only the label's size for the page. Text along a curve or turned is such a
   * label: a box round each glyph (`curvedLabelCandidates`). The index sees only upright boxes, so any index serves.
   */
  parts?: (candidate: number) => ArrayLike<number>
}

/** A label that found a place. */
export interface PlacedLabel<T = unknown> {
  request: LabelRequest<T>
  /** Index of the request in the array given. */
  index: number
  /** Which candidate was taken (its index, not its offset in the flat array). */
  candidate: number
  /** Centre of the box. */
  x: number
  y: number
  /** The box itself; with `parts`, the box round them. */
  box: LabelBox
}

/**
 * Where boxes are kept and looked up. `insert` stores a box; `hits` is true when the box given overlaps (with area:
 * boxes that only touch do not) one stored. Layout inserts the boxes of keep-out rectangles and placed labels, and
 * asks `hits` with candidate boxes grown by `gap`.
 */
export interface LabelIndex {
  insert(left: number, top: number, right: number, bottom: number): void
  hits(left: number, top: number, right: number, bottom: number): boolean
}
/** Makes an empty index for a layout; `width` and `height` are the layout's when it has them. */
export type LabelIndexFactory = (width: number | undefined, height: number | undefined) => LabelIndex

/**
 * Ranks a candidate: the cost it carries comes first as `cost`. Return a number (lower is better) or `Infinity` to
 * pass it over. `hits` asks the index as layout does, so a cost may weigh crowding.
 */
export type LabelCost<T = unknown> = (x: number, y: number, cost: number, request: LabelRequest<T>, hits: LabelIndex['hits'],
  markers: LabelMarkerCount) => number

/**
 * How many of the layout's markers (`LabelLayoutOptions.markers`) a box covers, a disc counting when it meets the box
 * with area (0.25.0). Without markers it is always 0.
 */
export type LabelMarkerCount = (left: number, top: number, right: number, bottom: number) => number

/**
 * Point markers that labels should keep off (0.25.0, lovecraft), made by `labelMarkers` (./labels/markers) or one's
 * own: a candidate whose box (or its `parts`) meets `n` of them costs `n × cost` more; `Infinity` makes them as hard
 * as `keepOut`. The gap does not apply.
 */
export interface LabelMarkers {
  /** Added per marker covered. */
  cost: number
  count: LabelMarkerCount
  /** Markers met by any of the boxes `[left, top, right, bottom, ...]`, each counted once. */
  countParts(boxes: ArrayLike<number>): number
  /** Optional fast paths for hard obstacles. Custom marker providers may supply counts alone. */
  hits?(left: number, top: number, right: number, bottom: number): boolean
  hitsParts?(boxes: ArrayLike<number>): boolean
}

export function markerHit(markers: LabelMarkers, parts: ArrayLike<number> | null, l: number, t: number, r: number, b: number): boolean {
  if (parts) return markers.hitsParts ? markers.hitsParts(parts) : markers.countParts(parts) > 0
  return markers.hits ? markers.hits(l, t, r, b) : markers.count(l, t, r, b) > 0
}

export interface LabelLayoutOptions<T = unknown> {
  /** Size of the canvas. With it, a candidate whose box leaves the canvas less `padding` is passed over. */
  width?: number
  height?: number
  /** Margin kept from the canvas's edges (default 2). */
  padding?: number
  /** Least gap between two labels' boxes (default 2); boxes that are exactly this far apart fit. */
  gap?: number
  /** Rectangles no label may overlap (controls, labels placed by others). The gap does not apply to them. */
  keepOut?: readonly LabelBox[]
  /**
   * Categories in the order they claim room, such as `REGIONS_FIRST` or `POINTS_FIRST`. Categories not named come
   * after, in the order they first appear. Without it, categories do not matter: priority alone decides.
   */
  order?: readonly string[]
  /** Replaces `order` and `priority`: requests sorted by this; equals keep their order. */
  compare?: (a: LabelRequest<T>, b: LabelRequest<T>) => number
  /** Re-ranks candidates (see `LabelCost`). Without it each candidate's own cost decides. */
  cost?: LabelCost<T>
  /** The index to use (default `gridLabelIndex()`). */
  index?: LabelIndexFactory
  /** Markers labels keep off, or pay to cover (0.25.0): `labelMarkers(discs)`. The `cost` hook can count them too. */
  markers?: LabelMarkers
}

/** Region labels claim room before point labels, then lines, then the graticule (#76, #110, #113). */
export const REGIONS_FIRST: readonly string[] = ['region', 'point', 'line', 'graticule']
/** Point labels before region labels, then lines, then the graticule. */
export const POINTS_FIRST: readonly string[] = ['point', 'region', 'line', 'graticule']

/**
 * Index of boxes in a uniform grid of `cell`-pixel squares (default 48): lookups touch only the cells a box covers,
 * so a layout of n labels takes about n lookups of a few cells each, not n²/2 comparisons.
 */
export function gridLabelIndex(cell = 48): LabelIndexFactory {
  if (!(cell > 0)) throw new RangeError('gridLabelIndex: cell must be positive')
  return (width, height) => {
    let boxes = new Float64Array(256), count = 0
    const cells = new Map<number, number[]>(), large: number[] = []
    // Cells clamp to the canvas and one cell round it (to ±2^15 without a canvas): a box off the canvas shares the
    // edge cells, so a huge keep-out rectangle costs no more than the canvas.
    const ax = width === undefined ? 32767 : Math.ceil(width / cell), ay = height === undefined ? 32767 : Math.ceil(height / cell)
    const bx = width === undefined ? -32768 : -1, by = height === undefined ? -32768 : -1
    const atX = (v: number) => {const c = Math.floor(v / cell); return c < bx ? bx : c > ax ? ax : c}
    const atY = (v: number) => {const c = Math.floor(v / cell); return c < by ? by : c > ay ? ay : c}
    return {
      insert(left, top, right, bottom) {
        if (4 * count + 4 > boxes.length) {const grown = new Float64Array(boxes.length * 2); grown.set(boxes); boxes = grown}
        const id = count++
        boxes[4 * id] = left; boxes[4 * id + 1] = top; boxes[4 * id + 2] = right; boxes[4 * id + 3] = bottom
        const cx0 = atX(Math.min(left, right)), cx1 = atX(Math.max(left, right)), cy0 = atY(Math.min(top, bottom)), cy1 = atY(Math.max(top, bottom))
        // A box over more than 4096 cells is looked at by every lookup instead.
        if ((cx1 - cx0 + 1) * (cy1 - cy0 + 1) > 4096) {large.push(id); return}
        for (let cx = cx0; cx <= cx1; cx++) for (let cy = cy0; cy <= cy1; cy++) {
          const key = (cx + 32768) * 65536 + cy + 32768, list = cells.get(key)
          if (list) list.push(id)
          else cells.set(key, [id])
        }
      },
      hits(left, top, right, bottom) {
        if (!count) return false
        for (let k = 0; k < large.length; k++) {
          const o = 4 * large[k]
          if (left < boxes[o + 2] && right > boxes[o] && top < boxes[o + 3] && bottom > boxes[o + 1]) return true
        }
        const cx0 = atX(left), cx1 = atX(right), cy0 = atY(top), cy1 = atY(bottom)
        for (let cx = cx0; cx <= cx1; cx++) for (let cy = cy0; cy <= cy1; cy++) {
          const list = cells.get((cx + 32768) * 65536 + cy + 32768)
          if (!list) continue
          for (let k = 0; k < list.length; k++) {
            const o = 4 * list[k]
            if (left < boxes[o + 2] && right > boxes[o] && top < boxes[o + 3] && bottom > boxes[o + 1]) return true
          }
        }
        return false
      },
    }
  }
}

/** Index that compares with every box stored: the reference for tests, and fast enough for a few dozen labels. */
export function listLabelIndex(): LabelIndexFactory {
  return () => {
    const boxes: number[] = []
    return {
      insert(left, top, right, bottom) {boxes.push(left, top, right, bottom)},
      hits(left, top, right, bottom) {
        for (let o = 0; o < boxes.length; o += 4) if (left < boxes[o + 2] && right > boxes[o] && top < boxes[o + 3] && bottom > boxes[o + 1]) return true
        return false
      },
    }
  }
}

let costs = new Float64Array(64), order = new Int32Array(64)

/**
 * Places labels: requests in order of category (`order`), then priority (higher first), then as given; each takes
 * the cheapest of its candidates whose box stays on the canvas (`width`, `height`, `padding`), overlaps no keep-out
 * rectangle and lies at least `gap` from every label placed before; a request with none is left out. Returns the
 * labels placed, in the order they were placed. Inputs are not changed.
 */
export function layoutLabels<T>(requests: readonly LabelRequest<T>[], options: LabelLayoutOptions<T> = {}): PlacedLabel<T>[] {
  const {width, height, keepOut, cost, compare} = options
  const padding = options.padding ?? 2, gap = options.gap ?? 2
  const index = (options.index ?? gridLabelIndex())(width, height)
  // A keep-out rectangle is stored shrunk by the gap that candidates are grown by, so the gap does not apply to it.
  if (keepOut) for (const [l, t, r, b] of keepOut) index.insert(l + gap, t + gap, r - gap, b - gap)
  const hits = index.hits.bind(index)
  const markers = options.markers, covered = markers ? markers.count : noMarkers
  const n = requests.length, ranked = new Int32Array(n)
  for (let i = 0; i < n; i++) ranked[i] = i
  if (compare) {
    const sorted = Array.from(ranked).sort((a, b) => compare(requests[a], requests[b]) || a - b)
    ranked.set(sorted)
  } else {
    const kinds = new Map<string | undefined, number>()
    if (options.order) options.order.forEach((kind, k) => kinds.set(kind, k))
    const keyKind = new Float64Array(n), keyPriority = new Float64Array(n)
    for (let i = 0; i < n; i++) {
      const request = requests[i]
      if (options.order) {
        let k = kinds.get(request.kind)
        if (k === undefined) kinds.set(request.kind, k = kinds.size)
        keyKind[i] = k
      }
      keyPriority[i] = -(request.priority ?? 0)
    }
    const sorted = Array.from(ranked).sort((a, b) => keyKind[a] - keyKind[b] || keyPriority[a] - keyPriority[b] || a - b)
    ranked.set(sorted)
  }
  const placed: PlacedLabel<T>[] = []
  const right = width === undefined ? Infinity : width - padding, bottom = height === undefined ? Infinity : height - padding
  const left = width === undefined ? -Infinity : padding, top = height === undefined ? -Infinity : padding
  for (let r = 0; r < n; r++) {
    const i = ranked[r], request = requests[i], list = request.candidates, parts = request.parts
    const w = request.width / 2, h = request.height / 2, own = request.gap ?? gap
    const gx = typeof own === 'number' ? own : own[0], gy = typeof own === 'number' ? own : own[1]
    const m = Math.floor(list.length / 3)
    // The collision set stays fixed until a winner is inserted. Reject blocked rectangles
    // before counting soft markers, preserving callback order for custom cost functions.
    const precheck = markers && markers.cost !== Infinity && !cost && !parts
    // 0.35: with neither markers nor a cost function nothing is called per candidate, so whether a candidate's box
    // stays on the canvas is asked only of those tried, in order of cost (a stable sort keeps the order of the ones on
    // it): the same label wins, and the fallbacks of `withFallbacks` (ten variants of every candidate) are not built
    // until their turn.
    const late = !markers && !cost
    if (m > costs.length) {costs = new Float64Array(m * 2); order = new Int32Array(m * 2)}
    // Candidates by cost, cheapest first (insertion sort: lists are short and mostly in order already).
    let k = 0
    for (let c = 0; c < m; c++) {
      let value = list[3 * c + 2]
      if (late) {
        if (!(value < Infinity)) continue
        let j = k++
        while (j > 0 && costs[j - 1] > value) {costs[j] = costs[j - 1]; order[j] = order[j - 1]; j--}
        costs[j] = value; order[j] = c
        continue
      }
      const x = list[3 * c], y = list[3 * c + 1]
      const boxes = parts ? parts(c) : null
      if (boxes ? !within(boxes, left, top, right, bottom) : !(x - w >= left && x + w <= right && y - h >= top && y + h <= bottom)) continue
      if (markers?.cost === Infinity) {
        if (markerHit(markers, boxes, x - w, y - h, x + w, y + h) || !(value < Infinity)) continue
      } else if (markers) {
        if (precheck && index.hits(x - w - gx, y - h - gy, x + w + gx, y + h + gy)) continue
        const count = boxes ? markers.countParts(boxes) : covered(x - w, y - h, x + w, y + h)
        if (count) value += count * markers.cost
        if (!(value < Infinity)) continue
      }
      if (cost) value = cost(x, y, value, request, hits, covered)
      if (!(value < Infinity)) continue
      let j = k++
      while (j > 0 && costs[j - 1] > value) {costs[j] = costs[j - 1]; order[j] = order[j - 1]; j--}
      costs[j] = value; order[j] = c
    }
    for (let j = 0; j < k; j++) {
      const c = order[j], x = list[3 * c], y = list[3 * c + 1]
      // A label of parts: each part is tested and kept in its place.
      const boxes = parts ? parts(c) : null
      if (late && (boxes ? !within(boxes, left, top, right, bottom) : !(x - w >= left && x + w <= right && y - h >= top && y + h <= bottom))) continue
      if (!precheck && (boxes ? hitsAny(index, boxes, gx, gy) : index.hits(x - w - gx, y - h - gy, x + w + gx, y + h + gy))) continue
      let box: LabelBox = [x - w, y - h, x + w, y + h]
      if (boxes) {
        let l = Infinity, t = Infinity, rr = -Infinity, b = -Infinity
        for (let o = 0; o + 3 < boxes.length; o += 4) {
          index.insert(boxes[o], boxes[o + 1], boxes[o + 2], boxes[o + 3])
          l = Math.min(l, boxes[o]); t = Math.min(t, boxes[o + 1]); rr = Math.max(rr, boxes[o + 2]); b = Math.max(b, boxes[o + 3])
        }
        box = [l, t, rr, b]
      } else index.insert(x - w, y - h, x + w, y + h)
      placed.push({request, index: i, candidate: c, x, y, box})
      break
    }
  }
  return placed
}

const noMarkers: LabelMarkerCount = () => 0

/** True when every box lies within the canvas less its padding. */
function within(boxes: ArrayLike<number>, left: number, top: number, right: number, bottom: number): boolean {
  for (let o = 0; o + 3 < boxes.length; o += 4) if (!(boxes[o] >= left && boxes[o + 2] <= right && boxes[o + 1] >= top && boxes[o + 3] <= bottom)) return false
  return true
}
/** True when any box, grown by the gap, overlaps one in the index. */
function hitsAny(index: LabelIndex, boxes: ArrayLike<number>, gx: number, gy: number): boolean {
  for (let o = 0; o + 3 < boxes.length; o += 4) if (index.hits(boxes[o] - gx, boxes[o + 1] - gy, boxes[o + 2] + gx, boxes[o + 3] + gy)) return true
  return false
}

/** The boxes of placed labels grown by `gap`, for other layouts to keep clear of (`keepOut`, `labelKeepOut`, `avoid`). */
export function placedLabelBoxes(placed: readonly PlacedLabel[], gap = 0): LabelBox[] {
  return placed.map(({box: [l, t, r, b]}) => [l - gap, t - gap, r + gap, b + gap] as const)
}
