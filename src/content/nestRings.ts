import type {MultiPolygon, Polygon, Position} from 'geojson'
import {pointInRing, ringArea2, ringBox, scanlinePoint} from '../geometry/planar'

/**
 * Ring assembly (#130, 0.23.0): the one place where rings become polygons. `linkDirectedEdges` walks directed edges
 * into rings, `nestRings` groups rings into polygons at any depth (land, lake, island, pond, islet…). Contours,
 * shapefiles, region repair and drainage basins all assemble their rings here.
 */
export interface NestRingsOptions {
  /**
   * `containment` (default): a ring inside an even number of the other rings is an exterior, inside an odd number a
   * hole of the smallest ring round it; the way rings run is ignored. `orientation`: counter-clockwise rings are
   * exteriors and clockwise rings holes, each hole of the smallest exterior round it (at any depth: a pond is a hole
   * of its island, not of the land round the lake); the rings keep the way they run. Use it where the source states
   * which rings are holes (a shapefile, rings traced with the inside on the left).
   */
  trust?: 'containment' | 'orientation'
  /**
   * With `orientation`: what becomes of a hole that no exterior holds (a ring stored the wrong way round). `drop`
   * (default) leaves it out; `exterior` turns it round into an exterior of its own, which may hold smaller holes.
   */
  orphans?: 'drop' | 'exterior'
  /** Called with each hole no exterior holds, as given (with `orientation`). */
  onOrphan?: (ring: readonly Position[]) => void
  /**
   * Order of the polygons and of the holes in each: `area` (default, largest first) or `input` (the order of the
   * rings given; with `orphans: 'exterior'`, turned orphans after the other exteriors).
   */
  order?: 'area' | 'input'
}

interface Item {ring: Position[]; area: number; sign: number; index: number; box: number[]; polygon: number; depth: number}

/**
 * Rings regrouped into polygons (see `NestRingsOptions.trust`). Exteriors come back counter-clockwise and holes
 * clockwise, closed, with their vertices as given (new ring arrays that share the input's positions; the input is not
 * modified). Rings with fewer than three distinct vertices or no area are dropped. Rings must not cross one another
 * (they may touch at points), as the rings of a partition, of `unionRegions` or of a contour level do. Planar in the
 * coordinates given. Null when no polygon is left.
 */
export function nestRings(geometry: Polygon | MultiPolygon | readonly (readonly Position[])[], options: NestRingsOptions = {}): Polygon | MultiPolygon | null {
  const source: readonly (readonly Position[])[] = Array.isArray(geometry) ? geometry as readonly (readonly Position[])[]
    : (geometry as Polygon | MultiPolygon).type === 'Polygon' ? (geometry as Polygon).coordinates : (geometry as MultiPolygon).coordinates.flat()
  const oriented = options.trust === 'orientation', items: Item[] = []
  source.forEach((input, index) => {
    let n = input.length
    while (n > 1 && input[n - 1][0] === input[0][0] && input[n - 1][1] === input[0][1]) n--
    const ring = input.slice(0, n) as Position[], s = n < 3 ? 0 : ringArea2(ring)
    if (!s) return
    if (s < 0 && !oriented) ring.reverse()
    items.push({ring, area: Math.abs(s), sign: s, index, box: ringBox(ring), polygon: -1, depth: 0})
  })
  items.sort((a, b) => b.area - a.area)
  const polygons: Item[][] = []
  for (let i = 0; i < items.length; i++) {
    const r = items[i]
    let o: Item | undefined
    if (!oriented || r.sign < 0) {
      // The smallest larger ring (exterior, with `orientation`) round a point inside this one: a smaller ring inside
      // this one may hold the point too.
      const p = scanlinePoint([r.ring]) ?? r.ring[0]
      for (let j = i - 1; j >= 0 && !o; j--) {
        const c = items[j], b = c.box
        if ((!oriented || c.polygon >= 0) && c.area > r.area && p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3] && pointInRing(c.ring, p[0], p[1])) o = c
      }
    }
    r.depth = o ? o.depth + 1 : 0
    if (oriented ? r.sign > 0 : r.depth % 2 === 0) {r.polygon = polygons.length; polygons.push([r])}
    else if (o) {if (!oriented) r.ring.reverse(); polygons[o.polygon].push(r)}
    else {
      options.onOrphan?.(source[r.index])
      if (options.orphans !== 'exterior') continue
      r.ring = [r.ring[0], ...r.ring.slice(1).reverse()]
      r.index += source.length
      r.polygon = polygons.length; polygons.push([r])
    }
  }
  if (!polygons.length) return null
  if (options.order === 'input') {
    polygons.sort((a, b) => a[0].index - b[0].index)
    for (const p of polygons) {const first = p[0]; p.sort((a, b) => a === first ? -1 : b === first ? 1 : a.index - b.index)}
  }
  const coordinates = polygons.map(p => p.map(r => (r.ring.push(r.ring[0]), r.ring)))
  return coordinates.length === 1 ? {type: 'Polygon', coordinates: coordinates[0]} : {type: 'MultiPolygon', coordinates}
}

/** Ids of exactly equal positions (−0 is 0), in first-seen order, and how many there are: a hash on the bits of x and y. @internal */
export function vertexIds(points: readonly Position[]): {ids: Int32Array; count: number} {
  const n = points.length, ids = new Int32Array(n), first = new Int32Array(n), bits = new Float64Array(2), words = new Uint32Array(bits.buffer)
  let size = 16
  while (size < 2 * n) size *= 2
  const slots = new Int32Array(size).fill(-1), mask = size - 1
  let count = 0
  for (let i = 0; i < n; i++) {
    const x = points[i][0] + 0, y = points[i][1] + 0
    bits[0] = x; bits[1] = y
    let h = Math.imul(words[0] ^ Math.imul(words[1], 0x9e3779b1), 0x85ebca6b) ^ Math.imul(words[2] ^ Math.imul(words[3], 0xc2b2ae35), 0x27d4eb2f)
    h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12
    for (let slot = h & mask; ; slot = (slot + 1) & mask) {
      const id = slots[slot]
      if (id < 0) {first[count] = i; ids[i] = slots[slot] = count++; break}
      const q = points[first[id]]
      if (q[0] === x && q[1] === y) {ids[i] = id; break}
    }
  }
  return {ids, count}
}

/**
 * Rings from directed edges (inside on the left): from each unused edge, the walk takes at every vertex the first edge
 * clockwise from the way back, so outlines that touch at a vertex come apart there. A walk that passes a vertex twice
 * is cut into loops that do not. With `closedOnly` a walk that does not come back to its first edge is dropped;
 * otherwise what it walked is kept (contours of a grid's edge). Rings are open (the first vertex is not repeated),
 * have three vertices or more and an area other than zero; their sign (`ringArea2`) tells exteriors from holes.
 * Vertices are the same where their coordinates are exactly equal.
 */
export function linkDirectedEdges(edges: readonly (readonly [Position, Position])[], options: {closedOnly?: boolean} = {}): Position[][] {
  const m = edges.length, ends: Position[] = new Array(2 * m)
  for (let i = 0; i < m; i++) {ends[2 * i] = edges[i][0] as Position; ends[2 * i + 1] = edges[i][1] as Position}
  const {ids, count} = vertexIds(ends)
  // The edges leaving each vertex, in edge order.
  const start = new Int32Array(count + 1), leaving = new Int32Array(m)
  for (let i = 0; i < m; i++) start[ids[2 * i] + 1]++
  for (let v = 0; v < count; v++) start[v + 1] += start[v]
  const fill = start.slice(0, count)
  for (let i = 0; i < m; i++) leaving[fill[ids[2 * i]]++] = i
  const used = new Uint8Array(m), out: Position[][] = [], loops = loopCutter(count)
  const walk: Position[] = [], walkIds: number[] = []
  for (let seed = 0; seed < m; seed++) {
    if (used[seed]) continue
    used[seed] = 1
    walk.length = walkIds.length = 0
    walk.push(ends[2 * seed]); walkIds.push(ids[2 * seed])
    let current = seed, closed = false
    for (;;) {
      const p = ends[2 * current], q = ends[2 * current + 1], v = ids[2 * current + 1]
      let next = -1, best = Infinity
      const back = Math.atan2(p[1] - q[1], p[0] - q[0])
      for (let k = start[v]; k < start[v + 1]; k++) {
        const c = leaving[k]
        if (used[c] && c !== seed) continue
        const r = ends[2 * c + 1]
        let turn = back - Math.atan2(r[1] - q[1], r[0] - q[0])
        while (turn <= 0) turn += 2 * Math.PI
        while (turn > 2 * Math.PI) turn -= 2 * Math.PI
        if (turn < best) {best = turn; next = c}
      }
      if (next < 0) break
      if (next === seed) {closed = true; break}
      used[next] = 1
      walk.push(ends[2 * next]); walkIds.push(ids[2 * next])
      current = next
    }
    if (options.closedOnly && !closed) continue
    for (const loop of loops(walk, walkIds)) if (loop.length >= 3 && ringArea2(loop) !== 0) out.push(loop)
  }
  return out
}
/** A cutter of walks into loops over vertex ids below `count`, its marks reused from walk to walk. */
function loopCutter(count: number): (ring: readonly Position[], ids: ArrayLike<number>) => Position[][] {
  const at = new Int32Array(count), seen = new Int32Array(count)
  let walk = 0
  return (ring, ids) => {
    walk++
    const loops: Position[][] = [], stack: Position[] = [], stackIds: number[] = []
    for (let i = 0; i < ring.length; i++) {
      const v = ids[i], top = stackIds.length
      if (top && stackIds[top - 1] === v) continue
      if (seen[v] === walk) {
        const j = at[v]
        loops.push(stack.slice(j))
        for (let k = j + 1; k < top; k++) seen[stackIds[k]] = 0
        stack.length = stackIds.length = j + 1
      } else {seen[v] = walk; at[v] = top; stack.push(ring[i]); stackIds.push(v)}
    }
    if (stack.length > 1 && stackIds[0] === stackIds[stackIds.length - 1]) stack.pop()
    loops.push(stack)
    return loops
  }
}
/** A walk cut into loops that pass no vertex twice (consecutive repeats and a closing repeat dropped). */
export function loopsOf(ring: readonly Position[]): Position[][] {
  const {ids, count} = vertexIds(ring)
  return loopCutter(count)(ring, ids)
}
