// A label layout that remembers its last result (0.19.0, #122, #148): while the map pans, labels that only moved with
// it keep their places and only the labels that entered, left or changed are laid out again; while a gesture runs,
// cheaper modes (keep each label's candidate, leave out whole categories, lay out every n-th frame). Built on
// `layoutLabels`, whose placement it does not change.
import type {LabelBox, LabelIndex, LabelIndexFactory, LabelLayoutOptions, LabelMarkers, LabelRequest, PlacedLabel} from './layout'
import {gridLabelIndex, layoutLabels} from './layout'

/**
 * How a layout of the cache runs.
 * - `full`: `layoutLabels` over every request, as without a cache.
 * - `incremental`: when every request that is in both frames moved by one offset (a pan), the labels placed last time
 *   that are still on the canvas keep their candidates; the requests that changed, came, lost their place, or whose
 *   candidates reach room that came free (a label left, the canvas uncovered a strip) are laid out round them, in
 *   their order. Nothing overlaps; the result may differ from a full layout (a kept label is not displaced by a
 *   higher-ranked newcomer), which is what keeps labels still during a pan. Without one offset it is a full layout.
 * - `sticky`: every label placed last time takes the same candidate (by its index) if it is still on the canvas and
 *   clear of those placed before it; nothing else is placed. The cheapest: one lookup per label, for any change of
 *   view (a globe's rotation included). The next `incremental` layout tries again the labels it left out.
 */
export type LabelLayoutMode = 'full' | 'incremental' | 'sticky'

/** What a layout does while the map is in a gesture (`interacting: true`). */
export interface LabelInteraction {
  /** Default `incremental`. */
  mode?: LabelLayoutMode
  /**
   * Categories (`LabelRequest.kind`) left out while interacting, such as `['graticule']`: their requests are dropped,
   * and `skips(kind, true)` tells the page not to build them at all.
   */
  skip?: readonly string[]
  /** With `mode: 'sticky'`: every n-th frame of a gesture is an `incremental` layout instead (default 0: never). */
  every?: number
}

export interface LabelLayoutCacheOptions<T = unknown> {
  /**
   * Who a request is from frame to frame (its feature's id, its text and kind): equal keys are the same label. Keys
   * are compared as `Map` keys. Two requests of one frame with one key: the later is laid out as new.
   */
  key: (request: LabelRequest<T>, index: number) => unknown
  /** What a layout does while interacting (default `{mode: 'incremental'}`). */
  interaction?: LabelInteraction
  /** What a layout does when not interacting (default `full`, so that a still map is laid out as without the cache). */
  idle?: LabelLayoutMode
  /** Pixels within which a candidate counts as moved by the common offset (default 0.01). */
  tolerance?: number
}

export interface LabelLayoutCacheCall<T = unknown> extends LabelLayoutOptions<T> {
  /** True during a gesture: the `interaction` mode and skips apply. */
  interacting?: boolean
  /** This call's mode, in place of `interaction.mode` or `idle`. */
  mode?: LabelLayoutMode
}

/** What the last layout did. */
export interface LabelLayoutCacheStats {
  mode: LabelLayoutMode
  /** The offset found between the frames (`incremental`), or null. */
  shift: readonly [number, number] | null
  /** Requests given, and those left out by `skip`. */
  requests: number
  skipped: number
  /** Labels that kept their place without a search. */
  kept: number
  /** Requests given to `layoutLabels`. */
  laidOut: number
  /** Labels placed in all. */
  placed: number
}

export interface LabelLayoutCache<T = unknown> {
  /** Lays out the requests (see `LabelLayoutMode`) and remembers the result for the next call. */
  layout(requests: readonly LabelRequest<T>[], options?: LabelLayoutCacheCall<T>): PlacedLabel<T>[]
  /** True when a category is left out (`interaction.skip`) while interacting: the page need not build its requests. */
  skips(kind: string | undefined, interacting?: boolean): boolean
  /** What the last layout did. */
  readonly stats: LabelLayoutCacheStats
  /** Forgets the last result: the next layout is `full`. */
  reset(): void
}

interface Entry {
  /** Offset of its candidates in the pool, and how many triples; -1 when not kept (no candidate on the canvas). */
  at: number
  count: number
  width: number
  height: number
  kind: string | undefined
  priority: number
  gx: number
  gy: number
  /** Candidate taken, or -1. */
  candidate: number
  /** Box of the label placed (round its parts), last frame. */
  l: number; t: number; r: number; b: number
  /** False when the last layout did not try all of its candidates (sticky). */
  tried: boolean
  /** Where it came in the last layout's result. */
  rank: number
  /** The call that last found it (duplicates of a key in one call, and entries no call found, are told by it). */
  mark: number
}

/** True when a candidate's box (`w`, `h` its half size) lies within the bounds. */
function onCanvas(list: ArrayLike<number>, m: number, w: number, h: number, left: number, top: number, right: number, bottom: number): boolean {
  for (let o = 0; o < 3 * m; o += 3) {
    const x = list[o], y = list[o + 1]
    if (x - w >= left && x + w <= right && y - h >= top && y + h <= bottom) return true
  }
  return false
}

/** The markers a label may never cover (`markers` without a finite cost), or null. */
const hardMarkers = (call: {markers?: LabelMarkers}) => call.markers && !(call.markers.cost < Infinity) ? call.markers : null

const sameOrder = (a: readonly string[] | undefined, b: readonly string[] | undefined) =>
  a === b || (!!a && !!b && a.length === b.length && a.every((kind, k) => kind === b[k]))

/**
 * A label layout that keeps its last result, for maps that lay out labels every frame of a gesture. Give each frame's
 * requests, as to `layoutLabels`, and say whether a gesture runs:
 *
 * ```ts
 * const labels = createLabelLayoutCache({key: r => r.data.id, interaction: {skip: ['graticule']}})
 * // each frame
 * if (!labels.skips('graticule', camera.interacting)) requests.push(...graticuleLabelRequests(...))
 * for (const label of labels.layout(requests, {width, height, order: POINTS_FIRST, interacting: camera.interacting})) draw(label)
 * ```
 *
 * Still frames are laid out in full (`idle`), so the map at rest is the one `layoutLabels` gives. Extension points:
 * `key` (who a label is), the mode per call, and every option of `layoutLabels` (index, cost, order) passed through.
 * Inputs are not changed.
 */
export function createLabelLayoutCache<T = unknown>(options: LabelLayoutCacheOptions<T>): LabelLayoutCache<T> {
  const key = options.key, interaction = options.interaction ?? {}, tolerance = options.tolerance ?? 0.01
  const skip = new Set(interaction.skip ?? [])
  let entries = new Map<unknown, Entry>()
  let pool = new Float64Array(1024), next = new Float64Array(1024)
  let tick = 0, frame = 0, has = false
  let last: {width?: number; height?: number; padding: number; gap: number; order?: readonly string[]; compare?: unknown; cost?: unknown; index?: unknown;
    keepOut: number[]} | null = null
  const stats: LabelLayoutCacheStats = {mode: 'full', shift: null, requests: 0, skipped: 0, kept: 0, laidOut: 0, placed: 0}

  // Remembers a frame's requests and placements for the next call.
  const remember = (requests: readonly LabelRequest<T>[], keys: unknown[], found: (Entry | undefined)[], placed: readonly PlacedLabel<T>[], tried: boolean,
    call: LabelLayoutCacheCall<T>, far?: Uint8Array) => {
    const n = requests.length, placedOf = new Int32Array(n).fill(-1), rankOf = new Int32Array(n)
    for (let r = 0; r < placed.length; r++) {placedOf[placed[r].index] = placed[r].candidate; rankOf[placed[r].index] = r}
    // Candidates are kept only of requests with one on the canvas: the others are passed over next time unless one
    // comes onto it, and then they are laid out.
    const padding = call.padding ?? 2
    const left = call.width === undefined ? -Infinity : padding, right = call.width === undefined ? Infinity : call.width - padding
    const top = call.height === undefined ? -Infinity : padding, bottom = call.height === undefined ? Infinity : call.height - padding
    const near = new Uint8Array(n)
    let total = 0
    for (let i = 0; i < n; i++) {
      const request = requests[i], list = request.candidates, m = Math.floor(list.length / 3)
      if (placedOf[i] >= 0 || request.parts || (!(far && far[i]) && onCanvas(list, m, request.width / 2, request.height / 2, left, top, right, bottom))) {near[i] = 1; total += 3 * m}
    }
    if (next.length < total) next = new Float64Array(Math.max(total, next.length * 2))
    let at = 0, live = 0
    for (let i = 0; i < n; i++) {
      const request = requests[i], list = request.candidates, m = near[i] ? Math.floor(list.length / 3) : -1
      let entry = found[i]
      if (entry && m < 0 && entry.count < 0 && entry.candidate < 0) {live++; entry.tried = tried; continue}
      if (!entry) {
        // New, or a second request of a key in this call: the later one holds the key from now on.
        entry = {at: 0, count: 0, width: 0, height: 0, kind: undefined, priority: 0, gx: 0, gy: 0, candidate: -1, l: 0, t: 0, r: 0, b: 0, tried: false, rank: 0, mark: tick}
        entries.set(keys[i], entry)
      }
      live++
      const own = request.gap ?? call.gap ?? 2
      entry.at = at; entry.count = m; entry.width = request.width; entry.height = request.height
      entry.kind = request.kind; entry.priority = request.priority ?? 0
      entry.gx = typeof own === 'number' ? own : own[0]; entry.gy = typeof own === 'number' ? own : own[1]
      if (m > 0) {
        if (list instanceof Float64Array) next.set(list.length === 3 * m ? list : list.subarray(0, 3 * m), at)
        else for (let o = 0; o < 3 * m; o++) next[at + o] = list[o]
        at += 3 * m
      }
      entry.candidate = placedOf[i]
      entry.tried = tried
      if (placedOf[i] >= 0) {
        const box = placed[rankOf[i]].box
        entry.l = box[0]; entry.t = box[1]; entry.r = box[2]; entry.b = box[3]; entry.rank = rankOf[i]
      }
    }
    if (entries.size > live) for (const [k, entry] of entries) if (entry.mark !== tick) entries.delete(k)
    const swap = pool; pool = next; next = swap
    const keepOut: number[] = []
    for (const box of call.keepOut ?? []) keepOut.push(box[0], box[1], box[2], box[3])
    last = {width: call.width, height: call.height, padding: call.padding ?? 2, gap: call.gap ?? 2, order: call.order, compare: call.compare,
      cost: call.cost, index: call.index, keepOut}
    has = true
  }

  // Requests with the categories of `order` extended by every category in their order of first appearance, so that a
  // subset is ranked as the whole set would be.
  const fullOrder = (requests: readonly LabelRequest<T>[], order: readonly string[] | undefined): readonly string[] | undefined => {
    if (!order) return undefined
    const kinds = new Set<string | undefined>(order)
    const out: (string | undefined)[] = [...order]
    let previous: string | undefined = order[0]
    for (const request of requests) {
      const kind = request.kind
      if (kind === previous || kinds.has(kind)) {previous = kind; continue}
      kinds.add(kind); out.push(kind); previous = kind
    }
    return out as string[]
  }

  const full = (requests: readonly LabelRequest<T>[], keys: unknown[], found: (Entry | undefined)[], call: LabelLayoutCacheCall<T>, skipped: number): PlacedLabel<T>[] => {
    const placed = layoutLabels(requests, call), n = requests.length
    remember(requests, keys, found, placed, true, call)
    Object.assign(stats, {mode: 'full', shift: null, requests: n, skipped, kept: 0, laidOut: n, placed: placed.length})
    return placed
  }

  const within = (l: number, t: number, r: number, b: number, call: LabelLayoutCacheCall<T>) => {
    const padding = call.padding ?? 2
    return (call.width === undefined || (l >= padding && r <= call.width - padding)) && (call.height === undefined || (t >= padding && b <= call.height - padding))
  }

  const sticky = (requests: readonly LabelRequest<T>[], keys: unknown[], found: (Entry | undefined)[], call: LabelLayoutCacheCall<T>, skipped: number): PlacedLabel<T>[] => {
    const n = requests.length, gap = call.gap ?? 2
    const index = (call.index ?? gridLabelIndex())(call.width, call.height)
    if (call.keepOut) for (const [l, t, r, b] of call.keepOut) index.insert(l + gap, t + gap, r - gap, b - gap)
    const covers = hardMarkers(call)
    // Last frame's labels in the order they were placed then.
    const ranked: number[] = [], rank = new Float64Array(n)
    for (let i = 0; i < n; i++) {
      const entry = found[i]
      if (!entry || entry.candidate < 0) continue
      ranked.push(i); rank[i] = entry.rank
    }
    ranked.sort((a, b) => rank[a] - rank[b] || a - b)
    const placed: PlacedLabel<T>[] = []
    for (const i of ranked) {
      const request = requests[i], c = found[i]!.candidate, list = request.candidates
      if (3 * c + 2 >= list.length) continue
      const x = list[3 * c], y = list[3 * c + 1]
      if (!(list[3 * c + 2] < Infinity)) continue
      if (covers && (request.parts ? covers.countParts(request.parts(c)) : covers.count(x - request.width / 2, y - request.height / 2, x + request.width / 2, y + request.height / 2))) continue
      const label = tryPlace(request, i, c, x, y, index, call, gap)
      if (!label) continue
      placed.push(label)
    }
    remember(requests, keys, found, placed, false, call)
    Object.assign(stats, {mode: 'sticky', shift: null, requests: n, skipped, kept: placed.length, laidOut: 0, placed: placed.length})
    return placed
  }

  // Places one candidate if it fits: on the canvas, clear of the index grown by the request's gap.
  const tryPlace = (request: LabelRequest<T>, i: number, c: number, x: number, y: number, index: LabelIndex, call: LabelLayoutCacheCall<T>, gap: number):
    PlacedLabel<T> | null => {
    const own = request.gap ?? gap, gx = typeof own === 'number' ? own : own[0], gy = typeof own === 'number' ? own : own[1]
    if (request.parts) {
      const parts = request.parts(c)
      let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity
      for (let o = 0; o + 3 < parts.length; o += 4) {
        if (!within(parts[o], parts[o + 1], parts[o + 2], parts[o + 3], call)) return null
        if (index.hits(parts[o] - gx, parts[o + 1] - gy, parts[o + 2] + gx, parts[o + 3] + gy)) return null
        l = Math.min(l, parts[o]); t = Math.min(t, parts[o + 1]); r = Math.max(r, parts[o + 2]); b = Math.max(b, parts[o + 3])
      }
      for (let o = 0; o + 3 < parts.length; o += 4) index.insert(parts[o], parts[o + 1], parts[o + 2], parts[o + 3])
      return {request, index: i, candidate: c, x, y, box: [l, t, r, b]}
    }
    const w = request.width / 2, h = request.height / 2
    if (!within(x - w, y - h, x + w, y + h, call)) return null
    if (index.hits(x - w - gx, y - h - gy, x + w + gx, y + h + gy)) return null
    index.insert(x - w, y - h, x + w, y + h)
    return {request, index: i, candidate: c, x, y, box: [x - w, y - h, x + w, y + h]}
  }

  const incremental = (requests: readonly LabelRequest<T>[], keys: unknown[], found: (Entry | undefined)[], call: LabelLayoutCacheCall<T>, skipped: number): PlacedLabel<T>[] => {
    const n = requests.length, prev = last!
    if (prev.width !== call.width || prev.height !== call.height || prev.padding !== (call.padding ?? 2) || prev.gap !== (call.gap ?? 2) ||
      !sameOrder(prev.order, call.order) || prev.compare !== call.compare || prev.cost !== call.cost || prev.index !== call.index)
      return full(requests, keys, found, call, skipped)
    // Found with as many candidates as before.
    const matched: (Entry | undefined)[] = new Array(n)
    for (let i = 0; i < n; i++) {
      const entry = found[i]
      if (entry && entry.count === Math.floor(requests[i].candidates.length / 3) && entry.count > 0) matched[i] = entry
    }
    // The common offset: the one most of a sample of matched requests agree on.
    const sample: number[] = []
    const stride = Math.max(1, Math.floor(n / 64))
    for (let i = 0; i < n && sample.length < 128; i += stride) {
      const entry = matched[i]
      if (entry) sample.push(requests[i].candidates[0] - pool[entry.at], requests[i].candidates[1] - pool[entry.at + 1])
    }
    let dx = NaN, dy = NaN, votes = 0
    for (let a = 0; a < sample.length; a += 2) {
      let count = 0
      for (let b = 0; b < sample.length; b += 2) if (Math.abs(sample[a] - sample[b]) <= tolerance && Math.abs(sample[a + 1] - sample[b + 1]) <= tolerance) count++
      if (count > votes) {votes = count; dx = sample[a]; dy = sample[a + 1]}
    }
    if (!(votes * 2 > sample.length / 2)) return full(requests, keys, found, call, skipped)
    const gap = call.gap ?? 2, padding = call.padding ?? 2
    // Whether a request only moved by the offset: the same size, rank and gap, every candidate moved by it.
    const stable = (i: number): boolean => {
      const entry = matched[i]!, request = requests[i]
      if (entry.width !== request.width || entry.height !== request.height || entry.kind !== request.kind || entry.priority !== (request.priority ?? 0)) return false
      const own = request.gap ?? gap
      if (entry.gx !== (typeof own === 'number' ? own : own[0]) || entry.gy !== (typeof own === 'number' ? own : own[1])) return false
      const list = request.candidates, at = entry.at
      for (let o = 0; o < 3 * entry.count; o += 3) {
        const ex = list[o] - pool[at + o] - dx, ey = list[o + 1] - pool[at + o + 1] - dy, ec = list[o + 2] - pool[at + o + 2]
        if (ex > tolerance || ex < -tolerance || ey > tolerance || ey < -tolerance || (ec !== 0 && !(ec <= 1e-12 && ec >= -1e-12) && list[o + 2] !== pool[at + o + 2])) return false
      }
      return true
    }
    // Room that came free: boxes of labels not kept, keep-out rectangles where they were (they stay on the canvas while
    // the labels move), and strips of canvas that were off it.
    const freed = gridLabelIndex()(call.width, call.height)
    let anyFreed = false
    const free = (l: number, t: number, r: number, b: number) => {freed.insert(l, t, r, b); anyFreed = true}
    const keepOut = call.keepOut ?? []
    const hitsKeepOut = (l: number, t: number, r: number, b: number) => {
      for (const box of keepOut) if (l < box[2] && r > box[0] && t < box[3] && b > box[1]) return true
      return false
    }
    const keptIdx: number[] = []
    const covers = hardMarkers(call)
    let keptLabels = 0, seen = 0
    for (let i = 0; i < n; i++) {
      const entry = found[i]
      if (!entry) continue
      seen++
      if (entry.candidate < 0) continue
      const l = entry.l + dx, t = entry.t + dy, r = entry.r + dx, b = entry.b + dy
      if (matched[i] && within(l, t, r, b, call) && !hitsKeepOut(l, t, r, b) && stable(i) &&
        !(covers && (requests[i].parts ? covers.countParts(requests[i].parts!(entry.candidate)) : covers.count(l, t, r, b)))) {keptIdx.push(i); keptLabels++}
      else free(l, t, r, b)
    }
    // Labels of the last frame that this one does not have.
    if (entries.size > seen) for (const entry of entries.values()) if (entry.mark !== tick && entry.candidate >= 0) free(entry.l + dx, entry.t + dy, entry.r + dx, entry.b + dy)
    const old = prev.keepOut
    if (dx !== 0 || dy !== 0 || old.length !== 4 * keepOut.length || keepOut.some((box, k) => box.some((v, j) => v !== old[4 * k + j])))
      for (let o = 0; o < old.length; o += 4) free(old[o] + dx, old[o + 1] + dy, old[o + 2] + dx, old[o + 3] + dy)
    if (call.width !== undefined) {
      const top = call.height === undefined ? -1e9 : padding, bottom = call.height === undefined ? 1e9 : call.height - padding
      if (dx > 0) free(padding, top, padding + dx, bottom)
      if (dx < 0) free(call.width - padding + dx, top, call.width - padding, bottom)
    }
    if (call.height !== undefined) {
      const left = call.width === undefined ? -1e9 : padding, right = call.width === undefined ? 1e9 : call.width - padding
      if (dy > 0) free(left, padding, right, padding + dy)
      if (dy < 0) free(left, call.height - padding + dy, right, call.height - padding)
    }
    // Requests to lay out: all but the kept and those that cannot or need not be placed. A request not placed last
    // time is passed over when no candidate is on the canvas (as the layout would), or when it only moved, was tried
    // with all of its candidates, and none reaches room that came free (what kept it out is still there).
    const kept = new Uint8Array(n)
    for (const i of keptIdx) kept[i] = 1
    const subset: LabelRequest<T>[] = [], subsetIndex: number[] = [], far = new Uint8Array(n)
    const left = call.width === undefined ? -Infinity : padding, right = call.width === undefined ? Infinity : call.width - padding
    const top = call.height === undefined ? -Infinity : padding, bottom = call.height === undefined ? Infinity : call.height - padding
    for (let i = 0; i < n; i++) {
      if (kept[i]) continue
      const entry = found[i], request = requests[i]
      if (entry && entry.candidate < 0) {
        const list = request.candidates, m = Math.floor(list.length / 3), w = request.width / 2, h = request.height / 2
        if (!request.parts && !onCanvas(list, m, w, h, left, top, right, bottom)) {far[i] = 1; continue}
        if (matched[i] && entry.tried && stable(i)) {
          if (!anyFreed) continue
          const own = request.gap ?? gap
          const gx = typeof own === 'number' ? own : own[0], gy = typeof own === 'number' ? own : own[1]
          let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity
          if (request.parts) {
            for (let c = 0; c < m; c++) {
              const parts = request.parts(c)
              for (let o = 0; o + 3 < parts.length; o += 4) {
                l = Math.min(l, parts[o]); t = Math.min(t, parts[o + 1]); r = Math.max(r, parts[o + 2]); b = Math.max(b, parts[o + 3])
              }
            }
          } else for (let o = 0; o < 3 * m; o += 3) {
            const x = list[o], y = list[o + 1]
            if (x - w < l) l = x - w
            if (x + w > r) r = x + w
            if (y - h < t) t = y - h
            if (y + h > b) b = y + h
          }
          if (!freed.hits(l - gx, t - gy, r + gx, b + gy)) continue
        }
      }
      subset.push(request); subsetIndex.push(i)
    }
    // Kept labels go into the index first; the subset is laid out round them as the whole set would rank it.
    const base: LabelIndexFactory = call.index ?? gridLabelIndex()
    const out: PlacedLabel<T>[] = []
    const seeded: LabelIndexFactory = (width, height) => {
      const index = base(width, height)
      for (const i of keptIdx) {
        const request = requests[i], entry = matched[i]!, c = entry.candidate, list = request.candidates
        const x = list[3 * c], y = list[3 * c + 1]
        let box: LabelBox
        if (request.parts) {
          const parts = request.parts(c)
          for (let o = 0; o + 3 < parts.length; o += 4) index.insert(parts[o], parts[o + 1], parts[o + 2], parts[o + 3])
          box = [entry.l + dx, entry.t + dy, entry.r + dx, entry.b + dy]
        } else {
          const w = request.width / 2, h = request.height / 2
          index.insert(x - w, y - h, x + w, y + h)
          box = [x - w, y - h, x + w, y + h]
        }
        out.push({request, index: i, candidate: c, x, y, box})
      }
      return index
    }
    // (layoutLabels makes its index once, so the kept labels are put in `out` once.)
    const laid = layoutLabels(subset, {...call, order: fullOrder(requests, call.order), index: seeded})
    for (const label of laid) out.push({...label, index: subsetIndex[label.index]})
    // Every request was tried: laid out, kept, or passed over because what kept it out is still there.
    remember(requests, keys, found, out, true, call, far)
    Object.assign(stats, {mode: 'incremental', shift: [dx, dy], requests: n, skipped, kept: keptLabels, laidOut: subset.length, placed: out.length})
    return out
  }

  return {
    get stats() {return stats},
    skips: (kind, interacting = false) => interacting && kind !== undefined && skip.has(kind),
    reset() {entries = new Map(); has = false; last = null},
    layout(requests, call = {}) {
      const interacting = call.interacting ?? false
      let mode = call.mode ?? (interacting ? interaction.mode ?? 'incremental' : options.idle ?? 'full')
      let list = requests, skipped = 0
      if (interacting && skip.size) {
        list = requests.filter(request => !(request.kind !== undefined && skip.has(request.kind)))
        skipped = requests.length - list.length
      }
      if (interacting) {
        frame++
        if (mode === 'sticky' && interaction.every && frame % interaction.every === 0) mode = 'incremental'
      } else frame = 0
      // Each request's entry of the last call, found once; a key's second request in one call is new.
      tick++
      const n = list.length, keys = new Array(n), found: (Entry | undefined)[] = new Array(n)
      for (let i = 0; i < n; i++) {
        const k = keys[i] = key(list[i], i), entry = entries.get(k)
        if (entry && entry.mark !== tick) {entry.mark = tick; found[i] = entry}
      }
      if (!has || mode === 'full') return full(list, keys, found, call, skipped)
      return mode === 'sticky' ? sticky(list, keys, found, call, skipped) : incremental(list, keys, found, call, skipped)
    },
  }
}
