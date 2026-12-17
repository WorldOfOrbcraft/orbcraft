import {gridHigh, gridLow, screenGrid} from '../core/screenGrid'
import type {PointCloudView} from './cloud'

export interface CloudIndex<T> {
  /** Number of visible, finite point centres in this snapshot. */
  readonly size: number
  /** Nearest centre in CSS pixels. The highest source index wins ties, as in PointCloud.pick. */
  pick(pixel: readonly [number, number], tolerance?: number): {item: T; index: number; distance: number; kind: 'point'} | null
  /** Source indices inside a closed screen rectangle, sorted by source order. */
  select(left: number, top: number, right: number, bottom: number): number[]
}

/**
 * Index one projected frame for repeated hover, touch and selection queries. Coordinates and
 * visibility are copied, items are retained by reference. Build again after the view changes.
 * A single pick can use the cloud's own linear scan without building this index.
 */
export function createCloudIndex<T>(cloud: PointCloudView<T>, cell = 16): CloudIndex<T> {
  if (!(cell > 0)) throw new RangeError('createCloudIndex: cell must be positive')
  const {screen, visible, items} = cloud
  const xy = new Float32Array(2 * visible.length), source = new Uint32Array(visible.length), order = new Uint32Array(visible.length)
  let size = 0
  for (const i of visible) {
    const x = screen[2 * i], y = screen[2 * i + 1]
    if (i >= items.length || !Number.isFinite(x) || !Number.isFinite(y)) continue
    xy[2 * size] = x; xy[2 * size + 1] = y
    source[size] = i; order[size] = size
    size++
  }
  const grid = size ? screenGrid(xy, 2, order.subarray(0, size), cell) : undefined
  function visit(l: number, t: number, r: number, b: number, take: (id: number, x: number, y: number) => void) {
    if (!grid || !(l <= r && t <= b)) return
    const {x0, y0, step, cols, rows, start, ids} = grid
    const xMin = gridLow(l, x0, step, cols), xMax = gridHigh(r, x0, step, cols)
    if (xMin > xMax) return
    const yMin = gridLow(t, y0, step, rows), yMax = gridHigh(b, y0, step, rows)
    for (let row = yMin; row <= yMax; row++) {
      const end = start[row * cols + xMax + 1]
      for (let j = start[row * cols + xMin]; j < end; j++) {
        const local = ids[j]
        take(source[local], xy[local * 2], xy[local * 2 + 1])
      }
    }
  }
  return {
    size,
    pick([x, y], tolerance = 8) {
      if (!(tolerance >= 0)) return null
      let best = -1, min = tolerance * tolerance
      visit(x - tolerance, y - tolerance, x + tolerance, y + tolerance, (i, px, py) => {
        const dx = px - x, dy = py - y, d = dx * dx + dy * dy
        if (d < min || (d === min && i > best)) {min = d; best = i}
      })
      return best < 0 ? null : {item: items[best], index: best, distance: Math.sqrt(min), kind: 'point'}
    },
    select(l, t, r, b) {
      const result: number[] = []
      visit(l, t, r, b, (i, x, y) => {if (l <= x && x <= r && t <= y && y <= b) result.push(i)})
      return result.sort((a, b) => a - b)
    },
  }
}
