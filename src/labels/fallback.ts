// Fallbacks of a label (0.19.0, #118): when none of its candidates has room, try them moved a little, then smaller,
// before giving the label up. A fallback is a variant of every candidate (offset and scale) at a cost after all of the
// request's own; `layoutLabels` places it as any label of parts, so the layout itself is unchanged.
import type {LabelRequest, PlacedLabel} from './layout'

/** A variant of every candidate of a label: moved by `dx`, `dy` pixels, its box scaled by `scale` about its centre. */
export interface LabelVariant {
  dx: number
  dy: number
  scale: number
}

export interface LabelFallbackOptions {
  /** Distance of each move in pixels (default half the label's height, at least 3); 0 or less: no moves. */
  shift?: number
  /** Directions of the moves (default 8: E, W, N, S, then the diagonals; 4: E, W, N, S). */
  directions?: 4 | 8
  /** Scales tried after the moves, largest first (default `[0.85, 0.7]`). */
  scales?: readonly number[]
  /** Also try each smaller box moved (default false). */
  shiftScaled?: boolean
}

const DIRECTIONS = [[1, 0], [-1, 0], [0, -1], [0, 1], [1, -1], [-1, -1], [1, 1], [-1, 1]] as const

/**
 * The variants of `shrinkOrShift`: the label moved by `shift` pixels in each direction at full size, then each scale
 * at its own place (and, with `shiftScaled`, moved). A page may write its own list: any `LabelVariant[]` serves.
 */
export function shrinkOrShift(height: number, options: LabelFallbackOptions = {}): LabelVariant[] {
  const shift = options.shift ?? Math.max(3, height / 2), scales = options.scales ?? [0.85, 0.7]
  const directions = DIRECTIONS.slice(0, options.directions ?? 8), out: LabelVariant[] = []
  if (shift > 0) for (const [x, y] of directions) out.push({dx: x * shift, dy: y * shift, scale: 1})
  for (const scale of scales) {
    if (!(scale > 0)) throw new RangeError('shrinkOrShift: scales must be positive')
    out.push({dx: 0, dy: 0, scale})
    if (options.shiftScaled && shift > 0) for (const [x, y] of directions) out.push({dx: x * shift * scale, dy: y * shift * scale, scale})
  }
  return out
}

const variantsOf = new WeakMap<object, {count: number; variants: readonly LabelVariant[]}>()

/**
 * The request with its fallbacks: its own candidates first, as they were, then every candidate under each variant in
 * turn (the variants in order, the candidates in their order of cost within each), all costing more than any of its
 * own; so the layout tries them only when none of its own has room. Each candidate's box (`parts`) is the variant's:
 * a request with `parts` (curved text) has every part moved and scaled with it. `variants` is `shrinkOrShift(...)`
 * or the page's own. The request is not changed; `labelVariant` tells which was taken.
 */
export function withFallbacks<T>(request: LabelRequest<T>, variants: readonly LabelVariant[]): LabelRequest<T> {
  const list = request.candidates, m = Math.floor(list.length / 3), v = variants.length
  if (!v || !m) return request
  let low = Infinity, high = -Infinity
  for (let c = 0; c < m; c++) {
    const cost = list[3 * c + 2]
    if (cost < Infinity) {low = Math.min(low, cost); high = Math.max(high, cost)}
  }
  if (!(low < Infinity)) return request
  const spread = high - low + 1, out = new Float64Array(3 * m * (v + 1))
  for (let o = 0; o < 3 * m; o++) out[o] = list[o]
  for (let k = 0; k < v; k++) {
    const {dx, dy} = variants[k]
    for (let c = 0; c < m; c++) {
      const o = 3 * ((k + 1) * m + c), cost = list[3 * c + 2]
      out[o] = list[3 * c] + dx; out[o + 1] = list[3 * c + 1] + dy
      out[o + 2] = cost < Infinity ? high + 1 + k * spread + (cost - low) : Infinity
    }
  }
  const own = request.parts, w = request.width / 2, h = request.height / 2
  // One box, reused: the layout reads a candidate's boxes before it asks for the next.
  const box = new Float64Array(4)
  const parts = (candidate: number): ArrayLike<number> => {
    const base = candidate % m, k = (candidate - base) / m
    const variant = k ? variants[k - 1] : null, scale = variant ? variant.scale : 1, dx = variant ? variant.dx : 0, dy = variant ? variant.dy : 0
    if (own) {
      const boxes = own(base)
      if (!variant) return boxes
      const x = list[3 * base], y = list[3 * base + 1], moved = new Float64Array(boxes.length - boxes.length % 4)
      for (let o = 0; o < moved.length; o += 2) {
        moved[o] = x + dx + (boxes[o] - x) * scale
        moved[o + 1] = y + dy + (boxes[o + 1] - y) * scale
      }
      return moved
    }
    const x = out[3 * candidate], y = out[3 * candidate + 1]
    box[0] = x - w * scale; box[1] = y - h * scale; box[2] = x + w * scale; box[3] = y + h * scale
    return box
  }
  const next: LabelRequest<T> = {...request, candidates: out, parts}
  variantsOf.set(next, {count: m, variants})
  return next
}

/**
 * Which of its own candidates a placed label took and under which variant: `variant` -1 and scale 1 for one of its
 * own. For a label from `withFallbacks`; any other is one of its own.
 */
export function labelVariant(label: PlacedLabel): {candidate: number; variant: number; dx: number; dy: number; scale: number} {
  const known = variantsOf.get(label.request)
  if (!known) return {candidate: label.candidate, variant: -1, dx: 0, dy: 0, scale: 1}
  const base = label.candidate % known.count, k = (label.candidate - base) / known.count
  if (!k) return {candidate: base, variant: -1, dx: 0, dy: 0, scale: 1}
  const {dx, dy, scale} = known.variants[k - 1]
  return {candidate: base, variant: k - 1, dx, dy, scale}
}
