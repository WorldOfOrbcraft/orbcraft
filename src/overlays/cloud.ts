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

export function createPointCloud<T>() {
  let points: readonly T[] = []
  let xy = new Float32Array(0), indices = new Uint32Array(0), count = 0
  function update(items: readonly T[], frame: CloudFrame<T>) {
    points = items
    count = 0
    if (xy.length !== items.length * 2) {
      xy = new Float32Array(items.length * 2)
      indices = new Uint32Array(items.length)
    }
    xy.fill(NaN)
    const {width, height, padding = 0, order, project, paint} = frame
    for (let k = 0, n = order?.length ?? items.length; k < n; k++) {
      const i = order ? order[k] : k
      if (!Number.isInteger(i) || i < 0 || i >= items.length || !Number.isNaN(xy[2*i])) throw new RangeError('Invalid point order')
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
  /** One compound path for opaque dots with a common fill. */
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
  return {update, fill, pick, get visibleCount() {return count}, get screen() {return xy}}
}
