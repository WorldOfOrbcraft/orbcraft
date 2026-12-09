import earcut from 'earcut'
import type {Position} from 'geojson'
import type {ContentRef, Region, RegionAssignment, RegionLayer} from './types'
import {EdgeTable, groupBy, indexRings, openLength, openRing, openRingArea, polygonsOf, SegmentGrid, VertexTable, type Ring, type RingIndex} from './kernel'

/**
 * Region partitions: seamless polygons with shared edges. Topology is checked in the frame's
 * own coordinates (lon/lat or plane units) as a planar graph, so regions must not cross the
 * antimeridian; split them there. Inputs are never modified.
 */

export interface TopologyOptions {
  /** Vertices closer than this (frame units) are the same vertex. Default 1e-9. */
  tolerance?: number
}

/** Index of the first region with the same id, for every region. */
function canonicalRegions(regions: readonly Region[]): Int32Array {
  const first = new Map<string, number>()
  const out = new Int32Array(regions.length)
  for (let i = 0; i < regions.length; i++) {
    const known = first.get(regions[i].id)
    if (known === undefined) first.set(regions[i].id, i)
    out[i] = known ?? i
  }
  return out
}
/** Ring of every ring vertex. */
function ringOfVertex(index: RingIndex): Int32Array {
  const out = new Int32Array(index.vertex.length)
  for (let r = 0; r < index.rings; r++) out.fill(r, index.start[r], index.start[r + 1])
  return out
}

/**
 * Uses of every edge by rings with at least three vertices, oriented so exteriors run
 * counter-clockwise and holes clockwise: `region` is the canonical region index of a use and
 * `along` tells whether the oriented ring runs from the edge's lower vertex id to the higher.
 * @internal
 */
export function edgeUses(layer: RegionLayer, index: RingIndex, canon = canonicalRegions(layer.regions)) {
  const {start, vertex, edge, table, ringRegion, ringHole} = index
  const total = vertex.length
  const keys = new Int32Array(total), flip = new Uint8Array(index.rings)
  let r = 0
  for (const region of layer.regions) for (const polygon of polygonsOf(region)) for (const raw of polygon) {
    const n = start[r + 1] - start[r]
    if (n < 3) keys.fill(-1, start[r], start[r + 1])
    else {
      const ccw = openRingArea(raw, n) > 0
      flip[r] = (ringHole[r] === 0 ? !ccw : ccw) ? 1 : 0
      for (let o = start[r]; o < start[r + 1]; o++) keys[o] = edge[o]
    }
    r++
  }
  const grouped = groupBy(keys, total, table.count)
  const region = new Int32Array(grouped.items.length), along = new Uint8Array(grouped.items.length)
  const ringOf = ringOfVertex(index)
  for (let k = 0; k < grouped.items.length; k++) {
    const o = grouped.items[k], ring = ringOf[o]
    region[k] = canon[ringRegion[ring]]
    along[k] = (vertex[o] === table.lo[edge[o]]) !== (flip[ring] === 1) ? 1 : 0
  }
  return {start: grouped.start, region, along}
}

function adjacencyOf(layer: RegionLayer, uses: ReturnType<typeof edgeUses>, canon: Int32Array): Map<string, string[]> {
  const regions = layer.regions
  const sets: (Set<number> | undefined)[] = new Array(regions.length)
  const link = (a: number, b: number) => {(sets[a] ??= new Set()).add(b); (sets[b] ??= new Set()).add(a)}
  let lastA = -1, lastB = -1
  for (let e = 0, edges = uses.start.length - 1; e < edges; e++) {
    const from = uses.start[e], to = uses.start[e + 1]
    if (to - from === 2) {
      // Borders are long runs of edges between the same two regions.
      const a = uses.region[from], b = uses.region[from + 1]
      if (a === b || (a === lastA && b === lastB)) continue
      lastA = a; lastB = b
      link(a, b)
    } else for (let i = from; i < to; i++) for (let j = i + 1; j < to; j++) if (uses.region[i] !== uses.region[j]) link(uses.region[i], uses.region[j])
  }
  const out = new Map<string, string[]>()
  for (let i = 0; i < regions.length; i++) if (canon[i] === i) out.set(regions[i].id, sets[i] ? Array.from(sets[i]!, k => regions[k].id).sort() : [])
  return out
}

/** Neighbours from shared edges (at least one common segment, not just a point). */
export function regionAdjacency(layer: RegionLayer, options: TopologyOptions = {}): Map<string, string[]> {
  const canon = canonicalRegions(layer.regions)
  return adjacencyOf(layer, edgeUses(layer, indexRings([layer], options.tolerance ?? 1e-9), canon), canon)
}

function cross(o: Position, a: Position, b: Position) {return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])}
function pointInRings(p: Position, rings: Ring[]): boolean {
  let inside = false
  for (const ring of rings) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j]
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) inside = !inside
  }
  return inside
}
/** A point strictly inside a polygon: centroid of its largest triangle. */
export function interiorPoint(polygon: Ring[]): Position | null {
  const flat: number[] = [], holes: number[] = []
  for (const raw of polygon) {
    const ring = openRing(raw)
    if (flat.length) holes.push(flat.length / 2)
    for (const p of ring) flat.push(p[0], p[1])
  }
  const tris = earcut(flat, holes)
  let best: Position | null = null, area = 0
  for (let i = 0; i < tris.length; i += 3) {
    const [a, b, c] = [tris[i], tris[i + 1], tris[i + 2]].map(k => [flat[2 * k], flat[2 * k + 1]])
    const s = Math.abs(cross(a, b, c))
    if (s > area) {area = s; best = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3]}
  }
  return best
}
/**
 * A point strictly inside a polygon in linear time: the middle of the widest span of a
 * horizontal line that passes between two vertex heights near the middle of the polygon.
 * @internal
 */
export function scanPoint(polygon: Ring[]): Position | null {
  const outer = polygon[0]
  if (!outer || openLength(outer) < 3) return null
  let lo = Infinity, hi = -Infinity
  for (const p of outer) {if (p[1] < lo) lo = p[1]; if (p[1] > hi) hi = p[1]}
  const mid = (lo + hi) / 2
  let below = -Infinity, above = Infinity
  for (const ring of polygon) for (const p of ring) {
    if (p[1] <= mid) {if (p[1] > below) below = p[1]} else if (p[1] < above) above = p[1]
  }
  const y = (below + above) / 2
  if (!(y > below && y < above)) return null
  const xs: number[] = []
  for (const ring of polygon) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const yi = ring[i][1], yj = ring[j][1]
    if ((yi > y) !== (yj > y)) xs.push((ring[j][0] - ring[i][0]) * (y - yi) / (yj - yi) + ring[i][0])
  }
  xs.sort((a, b) => a - b)
  let best = -1, width = 0
  for (let k = 0; k + 1 < xs.length; k += 2) if (xs[k + 1] - xs[k] > width) {width = xs[k + 1] - xs[k]; best = k}
  return best < 0 ? null : [(xs[best] + xs[best + 1]) / 2, y]
}

export interface TopologyProblem {region: string; other?: string; kind: 'degenerate' | 'self-intersection' | 'overlap' | 't-junction' | 'adjacency' | 'parent' | 'duplicate'; message: string}
/**
 * Checks a partition: rings with at least three distinct vertices, no self-intersections,
 * no crossings or overlaps between regions, shared boundaries that use the same vertices on
 * both sides (no T-junctions), known parents without cycles, and declared adjacency that
 * matches the shared edges. Gaps (sea, unclaimed land) are allowed.
 *
 * Problems are listed in region order. Each distinct edge and vertex is tested once, so the
 * cost grows with the number of distinct vertices, not with how many regions share them.
 */
export function checkRegionTopology(layer: RegionLayer, options: TopologyOptions = {}): TopologyProblem[] {
  const tolerance = options.tolerance ?? 1e-9
  const problems: TopologyProblem[] = []
  const regions = layer.regions
  const ids = new Set<string>()
  for (const region of regions) {
    if (ids.has(region.id)) problems.push({region: region.id, kind: 'duplicate', message: 'duplicate region id'})
    ids.add(region.id)
  }
  const byId = new Map(regions.map(r => [r.id, r]))
  const index = indexRings([layer], tolerance)
  const {vertices, table, start, vertex, edge, ringRegion} = index
  let ring = 0
  for (const region of regions) {
    if (region.parent !== undefined && !ids.has(region.parent)) problems.push({region: region.id, kind: 'parent', message: `unknown parent ${region.parent}`})
    if (region.parent) {
      const seen = new Set<string>()
      for (let at: Region | undefined = region; at?.parent; at = byId.get(at.parent)) {
        if (seen.has(at.id)) {problems.push({region: region.id, kind: 'parent', message: 'parent cycle'}); break}
        seen.add(at.id)
      }
    }
    for (const polygon of polygonsOf(region)) for (const raw of polygon) {
      let a = -1, b = -1, distinct = 0
      for (let o = start[ring]; o < start[ring + 1] && distinct < 3; o++) {
        const v = vertex[o]
        if (v === a || v === b) continue
        if (distinct === 0) a = v; else if (distinct === 1) b = v
        distinct++
      }
      if (distinct < 3 || Math.abs(openRingArea(raw, start[ring + 1] - start[ring])) <= tolerance * tolerance)
        problems.push({region: region.id, kind: 'degenerate', message: 'ring has fewer than three distinct vertices or no area'})
      ring++
    }
  }

  // Sub-regions are compared only with regions of the same depth: a parent and its children overlap by design.
  const level = new Int32Array(regions.length)
  for (let i = 0; i < regions.length; i++) {
    let d = 0
    for (let at = regions[i]; at.parent && d < 64; d++) at = byId.get(at.parent) ?? at
    level[i] = d
  }
  const levels = new Map(regions.map((r, i) => [r.id, level[i]]))
  const canon = canonicalRegions(regions)
  const reported = new Set<string>()
  const keyOf = (p: TopologyProblem) => `${p.kind}|${[p.region, p.other ?? ''].sort().join('|')}`
  const report = (p: TopologyProblem) => {
    const k = keyOf(p)
    if (!reported.has(k)) {reported.add(k); problems.push(p)}
  }

  // Distinct edges in a uniform grid: crossings between edges, and vertices on the interior of an edge.
  const edges = table.count, total = vertex.length
  if (edges) {
    const coords = new Float64Array(edges * 4)
    const hasEdge = new Uint8Array(vertices.count)
    for (let e = 0, at = 0; e < edges; e++, at += 4) {
      const u = table.lo[e], v = table.hi[e]
      coords[at] = vertices.x[u]; coords[at + 1] = vertices.y[u]; coords[at + 2] = vertices.x[v]; coords[at + 3] = vertices.y[v]
      hasEdge[u] = hasEdge[v] = 1
    }
    const grid = new SegmentGrid(coords, edges, tolerance)
    const {items} = grid
    const eps = tolerance * tolerance
    // A finding is expanded to the regions that use the edges; per pair of regions the first one in ring order is kept.
    const found = new Map<string, {first: number; second: number; rank: number; problem: TopologyProblem}>()
    const note = (first: number, second: number, rank: number, problem: TopologyProblem) => {
      const k = keyOf(problem), prior = found.get(k)
      if (!prior || first < prior.first || (first === prior.first && (second < prior.second || (second === prior.second && rank < prior.rank)))) found.set(k, {first, second, rank, problem})
    }
    let ringOf: Int32Array | undefined, edgeRings: ReturnType<typeof groupBy> | undefined, vertexRings: ReturnType<typeof groupBy> | undefined
    const regionAt = (o: number) => ringRegion[(ringOf ??= ringOfVertex(index))[o]]
    const crossed = new Set<number>()
    const crossing = (s: number, t: number) => {
      const code = s < t ? s * edges + t : t * edges + s
      if (crossed.has(code)) return
      crossed.add(code)
      edgeRings ??= groupBy(edge, total, edges)
      for (let i = edgeRings.start[s]; i < edgeRings.start[s + 1]; i++) for (let j = edgeRings.start[t]; j < edgeRings.start[t + 1]; j++) {
        const o1 = Math.min(edgeRings.items[i], edgeRings.items[j]), o2 = Math.max(edgeRings.items[i], edgeRings.items[j])
        const g1 = regionAt(o1), g2 = regionAt(o2), same = canon[g1] === canon[g2]
        if (level[g1] !== level[g2] && !same) continue
        note(o1, o2, 0, same ? {region: regions[g1].id, kind: 'self-intersection', message: 'edges cross'} : {region: regions[g1].id, other: regions[g2].id, kind: 'overlap', message: 'boundaries cross'})
      }
    }
    const touching = (v: number, t: number) => {
      edgeRings ??= groupBy(edge, total, edges)
      vertexRings ??= groupBy(vertex, total, vertices.count)
      for (let i = vertexRings.start[v]; i < vertexRings.start[v + 1]; i++) for (let j = edgeRings.start[t]; j < edgeRings.start[t + 1]; j++) {
        const o1 = vertexRings.items[i], o2 = edgeRings.items[j]
        const g1 = regionAt(o1), g2 = regionAt(o2)
        if (canon[g1] === canon[g2] || level[g1] !== level[g2]) continue
        note(Math.min(o1, o2), Math.max(o1, o2), 1, {region: regions[g1].id, other: regions[g2].id, kind: 't-junction', message: `vertex lies on a boundary edge of ${regions[g2].id} without a matching vertex`})
      }
    }
    for (let c = 0, cells = grid.nx * grid.ny; c < cells; c++) {
      const from = grid.start[c], to = grid.start[c + 1]
      for (let i = from; i < to; i++) {
        const s = items[i], sa = s * 4, ax = coords[sa], ay = coords[sa + 1], bx = coords[sa + 2], by = coords[sa + 3]
        const su = table.lo[s], sv = table.hi[s]
        for (let j = i + 1; j < to; j++) {
          const t = items[j]
          // Edges that share a vertex cannot cross properly.
          if (table.lo[t] === su || table.lo[t] === sv || table.hi[t] === su || table.hi[t] === sv) continue
          const ta = t * 4, cx = coords[ta], cy = coords[ta + 1], dx = coords[ta + 2], dy = coords[ta + 3]
          const d1 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx), d2 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx)
          if (!((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps))) continue
          const d3 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax), d4 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax)
          if ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps)) crossing(s, t)
        }
      }
    }
    for (let v = 0; v < vertices.count; v++) {
      if (!hasEdge[v]) continue
      const px = vertices.x[v], py = vertices.y[v], c = grid.cellOf(px, py)
      for (let j = grid.start[c], to = grid.start[c + 1]; j < to; j++) {
        const t = items[j]
        if (table.lo[t] === v || table.hi[t] === v) continue
        const ta = t * 4, ax = coords[ta], ay = coords[ta + 1], ex = coords[ta + 2] - ax, ey = coords[ta + 3] - ay
        const side = ex * (py - ay) - ey * (px - ax), square = ex * ex + ey * ey
        if ((side < 0 ? -side : side) > tolerance * Math.sqrt(square)) continue
        const along = ((px - ax) * ex + (py - ay) * ey) / square
        if (along > 1e-9 && along < 1 - 1e-9) touching(v, t)
      }
    }
    for (const {problem} of [...found.values()].sort((p, q) => p.first - q.first || p.second - q.second || p.rank - q.rank)) {
      reported.add(keyOf(problem)); problems.push(problem)
    }
  }

  // Shared edges traversed in the same direction mean the regions lie on the same side: overlap.
  const uses = edgeUses(layer, index, canon)
  for (let e = 0; e < edges; e++) {
    const from = uses.start[e], to = uses.start[e + 1]
    if (to - from === 2 && uses.along[from] !== uses.along[from + 1]) continue
    for (let i = from; i < to; i++) for (let j = i + 1; j < to; j++) {
      const a = regions[uses.region[i]].id, b = regions[uses.region[j]].id
      if (uses.region[i] !== uses.region[j] && uses.along[i] === uses.along[j] && levels.get(a) === levels.get(b)) report({region: a, other: b, kind: 'overlap', message: 'regions lie on the same side of a shared edge'})
    }
  }

  // Containment without crossing edges: an interior point of one region inside another of the same depth.
  const boxes = new Float64Array(regions.length * 4)
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (let i = 0; i < regions.length; i++) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const polygon of polygonsOf(regions[i])) for (const p of polygon[0] ?? []) {
      if (p[0] < x0) x0 = p[0]
      if (p[0] > x1) x1 = p[0]
      if (p[1] < y0) y0 = p[1]
      if (p[1] > y1) y1 = p[1]
    }
    boxes[i * 4] = x0; boxes[i * 4 + 1] = y0; boxes[i * 4 + 2] = x1; boxes[i * 4 + 3] = y1
    if (x0 <= x1 && y0 <= y1) {
      if (x0 < minX) minX = x0
      if (x1 > maxX) maxX = x1
      if (y0 < minY) minY = y0
      if (y1 > maxY) maxY = y1
    }
  }
  if (minX <= maxX) {
    const side = Math.max(1, Math.min(1024, Math.ceil(Math.sqrt(regions.length))))
    const invW = maxX > minX ? side / (maxX - minX) : 0, invH = maxY > minY ? side / (maxY - minY) : 0
    const column = (x: number) => Math.min(side - 1, Math.max(0, Math.floor((x - minX) * invW)))
    const row = (y: number) => Math.min(side - 1, Math.max(0, Math.floor((y - minY) * invH)))
    const counts = new Int32Array(side * side + 1)
    const each = (visit: (cell: number, region: number) => void) => {
      for (let i = 0; i < regions.length; i++) {
        if (!(boxes[i * 4] <= boxes[i * 4 + 2] && boxes[i * 4 + 1] <= boxes[i * 4 + 3])) continue
        for (let c = column(boxes[i * 4]), c1 = column(boxes[i * 4 + 2]); c <= c1; c++) for (let r = row(boxes[i * 4 + 1]), r1 = row(boxes[i * 4 + 3]); r <= r1; r++) visit(c * side + r, i)
      }
    }
    each(cell => {counts[cell + 1]++})
    for (let c = 0; c < side * side; c++) counts[c + 1] += counts[c]
    const members = new Int32Array(counts[side * side]), next = counts.slice(0, side * side)
    each((cell, region) => {members[next[cell]++] = region})
    const candidates: number[] = []
    for (let i = 0; i < regions.length; i++) for (const polygon of polygonsOf(regions[i])) {
      const p = scanPoint(polygon)
      if (!p) continue
      const cell = column(p[0]) * side + row(p[1])
      candidates.length = 0
      for (let k = counts[cell]; k < counts[cell + 1]; k++) {
        const b = members[k]
        if (canon[b] === canon[i] || level[b] !== level[i] || boxes[b * 4] > p[0] || p[0] > boxes[b * 4 + 2] || p[1] < boxes[b * 4 + 1] || p[1] > boxes[b * 4 + 3]) continue
        candidates.push(b)
      }
      if (candidates.length > 1) candidates.sort((a, b) => boxes[a * 4] - boxes[b * 4] || a - b)
      for (const b of candidates) if (polygonsOf(regions[b]).some(other => pointInRings(p, other))) report({region: regions[i].id, other: regions[b].id, kind: 'overlap', message: `lies inside ${regions[b].id}`})
    }
  }

  if (layer.adjacency) {
    const actual = adjacencyOf(layer, uses, canon)
    for (const [region, declared] of Object.entries(layer.adjacency)) {
      const found = new Set(actual.get(region) ?? [])
      for (const n of declared) if (!found.has(n) && levels.get(n) === levels.get(region)) problems.push({region, other: n, kind: 'adjacency', message: `declared neighbour ${n} shares no edge`})
      for (const n of found) if (!declared.includes(n) && !(layer.adjacency[n] ?? []).includes(region)) problems.push({region, other: n, kind: 'adjacency', message: `shares an edge with ${n} but is not declared adjacent`})
    }
  }
  return problems
}

/**
 * Returns a copy whose vertices within `tolerance` of a vertex of another region are moved onto
 * it, and whose edges gain a vertex wherever another region's vertex lies on them, so shared
 * boundaries match exactly. The input layer is not modified.
 */
export function snapRegionLayer(layer: RegionLayer, tolerance: number): RegionLayer {
  // Representatives in cells four tolerances wide; a vertex joins the first one within the tolerance.
  const cell = tolerance * 4
  const cells = new VertexTable(1)
  const lists: number[][] = []
  const sx: number[] = [], sy: number[] = []
  const snap = (px: number, py: number): number => {
    const cx = Math.floor(px / cell), cy = Math.floor(py / cell)
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const id = cells.find(cx + dx, cy + dy)
      if (id < 0) continue
      const list = lists[id]
      for (let k = 0; k < list.length; k++) {
        const ex = sx[list[k]] - px, ey = sy[list[k]] - py
        if (Math.sqrt(ex * ex + ey * ey) <= tolerance) return list[k]
      }
    }
    const id = cells.add(cx, cy)
    ;(lists[id] ??= []).push(sx.length)
    sx.push(px); sy.push(py)
    return sx.length - 1
  }
  let total = 0
  for (const region of layer.regions) for (const polygon of polygonsOf(region)) for (const ring of polygon) {
    const n = openLength(ring)
    total += n
    for (let i = 0; i < n; i++) snap(ring[i][0], ring[i][1])
  }
  // Every ring vertex as its representative; a later, closer cell may now answer first, as it always did.
  const rep = new Int32Array(total)
  let at = 0
  for (const region of layer.regions) for (const polygon of polygonsOf(region)) for (const ring of polygon) for (let i = 0, n = openLength(ring); i < n; i++) rep[at++] = snap(ring[i][0], ring[i][1])

  // Distinct segments in a grid; each representative is offered to the segments of its cell.
  const table = new EdgeTable(Math.max(256, total >> 1))
  at = 0
  for (const region of layer.regions) for (const polygon of polygonsOf(region)) for (const ring of polygon) {
    const n = openLength(ring)
    for (let i = 0; i < n; i++) {
      const a = rep[at + i], b = rep[at + (i + 1 === n ? 0 : i + 1)]
      if (a !== b) table.add(a, b)
    }
    at += n
  }
  const near = new Map<number, number[]>()
  if (table.count) {
    const coords = new Float64Array(table.count * 4)
    for (let e = 0, k = 0; e < table.count; e++, k += 4) {
      coords[k] = sx[table.lo[e]]; coords[k + 1] = sy[table.lo[e]]; coords[k + 2] = sx[table.hi[e]]; coords[k + 3] = sy[table.hi[e]]
    }
    const grid = new SegmentGrid(coords, table.count, tolerance * 2)
    for (let p = 0; p < sx.length; p++) {
      const px = sx[p], py = sy[p], c = grid.cellOf(px, py)
      for (let j = grid.start[c], to = grid.start[c + 1]; j < to; j++) {
        const e = grid.items[j]
        if (table.lo[e] === p || table.hi[e] === p) continue
        const k = e * 4, ax = coords[k], ay = coords[k + 1], ex = coords[k + 2] - ax, ey = coords[k + 3] - ay
        const side = ex * (py - ay) - ey * (px - ax), square = ex * ex + ey * ey
        if ((side < 0 ? -side : side) > 2 * tolerance * Math.sqrt(square) + Number.MIN_VALUE) continue
        const along = ((px - ax) * ex + (py - ay) * ey) / square
        if (!(along > -0.01 && along < 1.01)) continue
        const list = near.get(e)
        if (list) list.push(p); else near.set(e, [p])
      }
    }
  }
  at = 0
  const splitRing = (ring: Ring): Ring => {
    const n = openLength(ring)
    if (!n) return []
    const out: Ring = []
    for (let i = 0; i < n; i++) {
      const a = rep[at + i], b = rep[at + (i + 1 === n ? 0 : i + 1)]
      const ax = sx[a], ay = sy[a], bx = sx[b], by = sy[b]
      out.push([ax, ay])
      const offered = a === b ? undefined : near.get(table.find(a, b))
      if (!offered) continue
      const inner: {p: number; t: number}[] = []
      for (const p of offered) {
        const px = sx[p], py = sy[p]
        const side = (bx - ax) * (py - ay) - (by - ay) * (px - ax)
        if (Math.abs(side) > tolerance * Math.sqrt((bx - ax) * (bx - ax) + (by - ay) * (by - ay))) continue
        const t = ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / ((bx - ax) * (bx - ax) + (by - ay) * (by - ay))
        if (t > 1e-9 && t < 1 - 1e-9) inner.push({p, t})
      }
      inner.sort((x, y) => x.t - y.t)
      for (const {p} of inner) out.push([sx[p], sy[p]])
    }
    at += n
    out.push([out[0][0], out[0][1]])
    return out
  }
  return {...layer, regions: layer.regions.map(region => ({...region, geometry: region.geometry.type === 'Polygon'
    ? {type: 'Polygon', coordinates: region.geometry.coordinates.map(splitRing)}
    : {type: 'MultiPolygon', coordinates: region.geometry.coordinates.map(p => p.map(splitRing))}}))}
}

/** Assignments in force at an age, grouped by region (several holders can share a region). */
export function regionHoldersAt(assignments: readonly RegionAssignment[], bp: number, layer?: string): Map<string, RegionAssignment[]> {
  const out = new Map<string, RegionAssignment[]>()
  for (const a of assignments) {
    if (layer && a.layer !== layer) continue
    if (!(bp <= a.time.older && bp >= a.time.younger)) continue
    const list = out.get(a.region)
    if (list) list.push(a); else out.set(a.region, [a])
  }
  return out
}
/** Regions held by one holder at an age. */
export function holdingsAt(assignments: readonly RegionAssignment[], holder: ContentRef, bp: number): string[] {
  return assignments.filter(a => a.holder === holder && bp <= a.time.older && bp >= a.time.younger).map(a => a.region)
}
/** The partition in force at an age, when a world keeps one layer per period. */
export function layerAt(layers: readonly RegionLayer[], bp: number): RegionLayer | undefined {
  const timed = layers.filter(l => l.time && bp <= l.time.older && bp >= l.time.younger)
  return timed.sort((a, b) => (a.time!.older - a.time!.younger) - (b.time!.older - b.time!.younger))[0] ?? layers.find(l => !l.time)
}
/** Child regions of a parent (for drill-down from continent to zone). */
export function regionChildren(layer: RegionLayer, parent: string | null): Region[] {
  return layer.regions.filter(r => (r.parent ?? null) === parent)
}
