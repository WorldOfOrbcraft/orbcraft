import type {Feature, FeatureCollection, GeoJsonProperties, Geometry, MultiLineString, Position} from '../core/geojson'

/**
 * TopoJSON (specification 1.0) to GeoJSON without dependencies. Shared arcs are decoded once per call; quantized
 * topologies (with a `transform`) have delta-encoded arcs and absolute quantized positions. The input is not mutated.
 */
export interface TopoTransform {scale: [number, number]; translate: [number, number]}
export type TopoGeometry =
  | {type: 'Point'; coordinates: number[]; id?: string | number; properties?: GeoJsonProperties; bbox?: number[]}
  | {type: 'MultiPoint'; coordinates: number[][]; id?: string | number; properties?: GeoJsonProperties; bbox?: number[]}
  | {type: 'LineString'; arcs: number[]; id?: string | number; properties?: GeoJsonProperties; bbox?: number[]}
  | {type: 'MultiLineString'; arcs: number[][]; id?: string | number; properties?: GeoJsonProperties; bbox?: number[]}
  | {type: 'Polygon'; arcs: number[][]; id?: string | number; properties?: GeoJsonProperties; bbox?: number[]}
  | {type: 'MultiPolygon'; arcs: number[][][]; id?: string | number; properties?: GeoJsonProperties; bbox?: number[]}
  | {type: 'GeometryCollection'; geometries: TopoGeometry[]; id?: string | number; properties?: GeoJsonProperties; bbox?: number[]}
  | {type: null; id?: string | number; properties?: GeoJsonProperties; bbox?: number[]}
export interface Topology {
  type: 'Topology'
  arcs: number[][][]
  objects: Record<string, TopoGeometry>
  transform?: TopoTransform
  bbox?: number[]
}
export class TopoJsonError extends Error {override name = 'TopoJsonError'}

function checkTopology(topology: Topology) {
  if (!topology || topology.type !== 'Topology' || !Array.isArray(topology.arcs) || typeof topology.objects !== 'object' || !topology.objects) throw new TopoJsonError('Not a TopoJSON topology')
  const t = topology.transform
  if (t && !(t.scale?.length === 2 && t.translate?.length === 2 && [...t.scale, ...t.translate].every(Number.isFinite))) throw new TopoJsonError('Invalid transform')
}

function objectOf(topology: Topology, object: string | TopoGeometry): TopoGeometry {
  checkTopology(topology)
  const found = typeof object === 'string' ? topology.objects[object] : object
  if (!found) throw new TopoJsonError(`No object ${String(object)} in topology`)
  return found
}

function decoder(topology: Topology) {
  const t = topology.transform, kx = t?.scale[0] ?? 1, ky = t?.scale[1] ?? 1, tx = t?.translate[0] ?? 0, ty = t?.translate[1] ?? 0
  const cache = new Map<number, Position[]>()
  const point = (p: readonly number[]): Position => {
    if (p.length < 2 || !p.every(Number.isFinite)) throw new TopoJsonError('Invalid position')
    return t ? [p[0] * kx + tx, p[1] * ky + ty, ...p.slice(2)] : p.slice()
  }
  const arc = (index: number): Position[] => {
    let points = cache.get(index)
    if (!points) {
      const raw = topology.arcs[index]
      if (!Array.isArray(raw) || !raw.length) throw new TopoJsonError(`Arc ${index} does not exist`)
      let x = 0, y = 0
      points = raw.map(p => {
        if (p.length < 2 || !p.every(Number.isFinite)) throw new TopoJsonError(`Invalid position in arc ${index}`)
        if (!t) return p.slice()
        return [(x += p[0]) * kx + tx, (y += p[1]) * ky + ty, ...p.slice(2)]
      })
      cache.set(index, points)
    }
    return points
  }
  /** Points of a chain of arcs; a negative index ~i walks arc i backwards; joints are not repeated. */
  const line = (arcs: readonly number[]): Position[] => {
    if (!arcs.length) throw new TopoJsonError('Line without arcs')
    const out: Position[] = []
    for (const index of arcs) {
      if (!Number.isInteger(index)) throw new TopoJsonError('Arc index is not an integer')
      const points = arc(index < 0 ? ~index : index), start = out.length ? 1 : 0
      if (index < 0) for (let i = points.length - 1 - start; i >= 0; i--) out.push(points[i].slice())
      else for (let i = start; i < points.length; i++) out.push(points[i].slice())
    }
    if (out.length < 2) out.push(out[0].slice())
    return out
  }
  const ring = (arcs: readonly number[]): Position[] => {
    const out = line(arcs)
    while (out.length < 4) out.push(out[0].slice())
    return out
  }
  const geometry = (o: TopoGeometry): Geometry | null => {
    switch (o.type) {
      case 'GeometryCollection': return {type: 'GeometryCollection', geometries: o.geometries.map(geometry).filter((g): g is Geometry => g !== null)}
      case 'Point': return {type: 'Point', coordinates: point(o.coordinates)}
      case 'MultiPoint': return {type: 'MultiPoint', coordinates: o.coordinates.map(point)}
      case 'LineString': return {type: 'LineString', coordinates: line(o.arcs)}
      case 'MultiLineString': return {type: 'MultiLineString', coordinates: o.arcs.map(line)}
      case 'Polygon': return {type: 'Polygon', coordinates: o.arcs.map(ring)}
      case 'MultiPolygon': return {type: 'MultiPolygon', coordinates: o.arcs.map(p => p.map(ring))}
      case null: return null
      default: throw new TopoJsonError(`Unknown geometry type ${(o as {type: unknown}).type}`)
    }
  }
  return {arc, geometry}
}

function toFeature(o: TopoGeometry, geometry: (o: TopoGeometry) => Geometry | null): Feature {
  const feature: Feature = {type: 'Feature', properties: o.properties ?? {}, geometry: geometry(o)!}
  if (o.id !== undefined) feature.id = o.id
  if (o.bbox) feature.bbox = o.bbox as Feature['bbox']
  return feature
}

/**
 * The GeoJSON of an object of a topology: a FeatureCollection for a GeometryCollection (one feature for each member),
 * a Feature otherwise. Members without geometry (`type: null`) become features with a null geometry.
 */
export function topoFeature(topology: Topology, object: string | TopoGeometry): Feature | FeatureCollection {
  const o = objectOf(topology, object), {geometry} = decoder(topology)
  if (o.type === 'GeometryCollection') return {type: 'FeatureCollection', features: o.geometries.map(member => toFeature(member, geometry))}
  return toFeature(o, geometry)
}

/** Which arcs of an object a mesh keeps: `a` and `b` are the geometries on the two sides; `a === b` for an edge. */
export type MeshFilter = (a: TopoGeometry, b: TopoGeometry) => boolean

/**
 * The boundary mesh of an object: every arc of its lines and rings once, kept where `filter` holds, joined into
 * lines where kept arcs meet end to start. `(a, b) => a !== b` keeps the borders between geometries; `a === b` the
 * outer edge. Without an object, the mesh of every arc of the topology.
 */
export function topoMesh(topology: Topology, object?: string | TopoGeometry, filter?: MeshFilter): MultiLineString {
  checkTopology(topology)
  const {arc} = decoder(topology)
  let kept: number[]
  if (object === undefined) kept = topology.arcs.map((_, index) => index)
  else {
    const o = objectOf(topology, object), uses = new Map<number, TopoGeometry[]>()
    // Geometry that owns an arc: the member of the collection, as in topojson-client.
    const visit = (g: TopoGeometry, owner: TopoGeometry) => {
      const add = (index: number) => {const i = index < 0 ? ~index : index; const list = uses.get(i); if (list) list.push(owner); else uses.set(i, [owner])}
      switch (g.type) {
        case 'GeometryCollection': for (const member of g.geometries) visit(member, member); break
        case 'LineString': g.arcs.forEach(add); break
        case 'MultiLineString': case 'Polygon': g.arcs.forEach(chain => chain.forEach(add)); break
        case 'MultiPolygon': g.arcs.forEach(p => p.forEach(chain => chain.forEach(add))); break
      }
    }
    visit(o, o)
    kept = []
    for (const [index, owners] of [...uses].sort((p, q) => p[0] - q[0])) {
      if (!filter || filter(owners[0], owners[owners.length - 1])) kept.push(index)
    }
  }
  return {type: 'MultiLineString', coordinates: stitch(kept.map(index => arc(index)))}
}

/** Join arcs that meet end to start, in either direction, into the fewest simple chains found greedily. */
function stitch(arcs: Position[][]): Position[][] {
  const key = (p: Position) => `${p[0]},${p[1]}`
  const byEnd = new Map<string, number[]>()
  arcs.forEach((points, i) => {
    for (const p of [points[0], points[points.length - 1]]) {const k = key(p); const list = byEnd.get(k); if (list) list.push(i); else byEnd.set(k, [i])}
  })
  const used = new Uint8Array(arcs.length), lines: Position[][] = []
  const take = (at: Position, skip: number) => (byEnd.get(key(at)) ?? []).find(i => i !== skip && !used[i])
  for (let i = 0; i < arcs.length; i++) {
    if (used[i]) continue
    used[i] = 1
    let line = arcs[i].map(p => p.slice())
    for (let grown = true; grown;) {
      grown = false
      const next = take(line[line.length - 1], i)
      if (next !== undefined) {
        used[next] = 1; grown = true
        const points = arcs[next], forward = key(points[0]) === key(line[line.length - 1])
        const ordered = forward ? points : points.slice().reverse()
        for (let k = 1; k < ordered.length; k++) line.push(ordered[k].slice())
      }
      const previous = take(line[0], i)
      if (previous !== undefined) {
        used[previous] = 1; grown = true
        const points = arcs[previous], backward = key(points[points.length - 1]) === key(line[0])
        const ordered = backward ? points : points.slice().reverse()
        line = [...ordered.slice(0, -1).map(p => p.slice()), ...line]
      }
    }
    lines.push(line)
  }
  return lines
}
