// Orbit-to-ground planet level of detail (0.51, docs/guides/universe.md#行星细节层次): a quadtree on each face of a
// cube projected onto the sphere, refined by screen-space error, with skirts under each patch's edges so that
// neighbours of different levels never show a crack. Heights come from the 0.49 `TerrainStreamer` (its loaded and
// fallback tiles), a function, or both; nothing here draws: `GPU` and `three` adapters upload the patches.
//
// Faces are equi-angular (Ronchi, Iacono & Paolucci 1996, J. Comput. Phys. 124, 93): a face coordinate s ∈ [−1, 1]
// maps to tan(s·π/4), which keeps cell areas within a factor 1.41 of each other instead of 5.2 for the plain cube.
// Directions are body-fixed: +X at 0° E on the equator, +Y at 90° E, +Z north (`core/sphere` surfacePosition).
// Screen-space error is that of `selectTiles` (Cesium's ρ = ε·h / (2·d·tan(θ/2))).
import {DEG} from '../core/angles'
import type {Bounds} from '../core/types'
import type {TerrainFrame, TerrainStreamer} from './streaming'

export interface CubeTile {readonly face: number; readonly level: number; readonly x: number; readonly y: number}

// Face normal, u axis, v axis.
const FACES: readonly (readonly [readonly number[], readonly number[], readonly number[]])[] = [
  [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  [[0, 1, 0], [-1, 0, 0], [0, 0, 1]],
  [[-1, 0, 0], [0, -1, 0], [0, 0, 1]],
  [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
  [[0, 0, 1], [0, 1, 0], [-1, 0, 0]],
  [[0, 0, -1], [0, 1, 0], [1, 0, 0]],
]

export function cubeTileKey(tile: CubeTile): string {return `${tile.face}/${tile.level}/${tile.x}/${tile.y}`}

export function cubeTileChildren(tile: CubeTile): CubeTile[] {
  const level = tile.level + 1, x = tile.x * 2, y = tile.y * 2, face = tile.face
  return [{face, level, x, y}, {face, level, x: x + 1, y}, {face, level, x, y: y + 1}, {face, level, x: x + 1, y: y + 1}]
}

export function cubeTileParent(tile: CubeTile): CubeTile | undefined {
  return tile.level ? {face: tile.face, level: tile.level - 1, x: tile.x >> 1, y: tile.y >> 1} : undefined
}

/** Unit direction of face coordinates (u, v) ∈ [0, 1]² (equi-angular). */
export function cubeFaceDirection(face: number, u: number, v: number, out = new Float64Array(3)) {
  const [n, U, V] = FACES[face]
  const a = Math.tan((2 * u - 1) * Math.PI / 4), b = Math.tan((2 * v - 1) * Math.PI / 4)
  const x = n[0] + a * U[0] + b * V[0], y = n[1] + a * U[1] + b * V[1], z = n[2] + a * U[2] + b * V[2]
  const l = Math.hypot(x, y, z)
  out[0] = x / l; out[1] = y / l; out[2] = z / l
  return out
}

/** Face and face coordinates of a direction (the inverse of `cubeFaceDirection`). */
export function cubeFaceOf(direction: ArrayLike<number>): {face: number; u: number; v: number} {
  const x = direction[0], y = direction[1], z = direction[2], ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z)
  const face = ax >= ay && ax >= az ? (x > 0 ? 0 : 2) : ay >= az ? (y > 0 ? 1 : 3) : (z > 0 ? 4 : 5)
  const [n, U, V] = FACES[face]
  const d = x * n[0] + y * n[1] + z * n[2]
  const a = (x * U[0] + y * U[1] + z * U[2]) / d, b = (x * V[0] + y * V[1] + z * V[2]) / d
  return {face, u: (Math.atan(a) * 4 / Math.PI + 1) / 2, v: (Math.atan(b) * 4 / Math.PI + 1) / 2}
}

/** The tile of a level holding a direction. */
export function cubeTileAt(direction: ArrayLike<number>, level: number): CubeTile {
  const {face, u, v} = cubeFaceOf(direction), n = 2 ** level
  return {face, level, x: Math.min(n - 1, Math.floor(u * n)), y: Math.min(n - 1, Math.floor(v * n))}
}

export interface CubeTileShape {
  /** Unit direction of the tile's centre. */
  readonly centre: Float64Array
  /** Largest angle from the centre direction to a corner or edge midpoint, radians. */
  readonly angularRadius: number
  /** `[west, south, east, north]` degrees; west > east when the tile crosses the antimeridian; a polar tile spans all longitudes. */
  readonly bounds: Bounds
}

const shapes = new Map<string, CubeTileShape>()
/** Centre, angular radius and longitude–latitude bounds of a tile (cached by key, up to 65 536 tiles). */
export function cubeTileShape(tile: CubeTile): CubeTileShape {
  const key = cubeTileKey(tile)
  const known = shapes.get(key)
  if (known) return known
  const n = 2 ** tile.level, u0 = tile.x / n, v0 = tile.y / n, s = 1 / n
  const centre = cubeFaceDirection(tile.face, u0 + s / 2, v0 + s / 2)
  let angularRadius = 0
  let south = 90, north = -90
  const lons: number[] = []
  const d = new Float64Array(3)
  const border = 8
  for (let i = 0; i <= border; i++) for (const [u, v] of [[i / border, 0], [i / border, 1], [0, i / border], [1, i / border]]) {
    cubeFaceDirection(tile.face, u0 + u * s, v0 + v * s, d)
    angularRadius = Math.max(angularRadius, Math.acos(Math.min(1, d[0] * centre[0] + d[1] * centre[1] + d[2] * centre[2])))
    const lat = Math.asin(Math.max(-1, Math.min(1, d[2]))) * DEG
    south = Math.min(south, lat); north = Math.max(north, lat)
    lons.push(Math.atan2(d[1], d[0]) * DEG)
  }
  // A pole inside the tile: every longitude.
  const poleN = tile.face === 4 && u0 <= .5 && u0 + s >= .5 && v0 <= .5 && v0 + s >= .5
  const poleS = tile.face === 5 && u0 <= .5 && u0 + s >= .5 && v0 <= .5 && v0 + s >= .5
  let bounds: Bounds
  if (poleN || poleS) bounds = [-180, poleS ? -90 : south, 180, poleN ? 90 : north]
  else {
    // Smallest arc holding every border longitude, measured from the centre's longitude.
    const c = Math.atan2(centre[1], centre[0]) * DEG
    let lo = 0, hi = 0
    for (const lon of lons) {const r = ((lon - c + 540) % 360) - 180; lo = Math.min(lo, r); hi = Math.max(hi, r)}
    const wrap = (x: number) => ((x + 540) % 360) - 180
    bounds = hi - lo >= 359.999 ? [-180, south, 180, north] : [wrap(c + lo), south, wrap(c + hi), north]
  }
  const shape = {centre, angularRadius: angularRadius * 1.0001, bounds}
  if (shapes.size >= 65_536) shapes.clear()
  shapes.set(key, shape)
  return shape
}

/** True when two `[west, south, east, north]` boxes overlap (either may cross the antimeridian). */
export function boundsOverlap(a: Bounds, b: Bounds): boolean {
  if (a[1] > b[3] || b[1] > a[3]) return false
  const spans = (box: Bounds): [number, number][] => box[0] <= box[2] ? [[box[0], box[2]]] : [[box[0], 180], [-180, box[2]]]
  for (const [a0, a1] of spans(a)) for (const [b0, b1] of spans(b)) if (a0 <= b1 && b0 <= a1) return true
  return false
}

export interface CubeSphereView {
  /** Eye in body-fixed metres (float64). */
  readonly position: ArrayLike<number>
  readonly viewportHeight: number
  /** Vertical field of view, radians. */
  readonly fovY: number
  /** True when a bounding sphere (body-fixed centre, radius, metres) is outside the view frustum. */
  readonly cull?: (centre: Float64Array, radiusM: number) => boolean
}

export interface CubeSelectionOptions {
  readonly radiusM: number
  /** Grid segments along a patch edge (default 32): sets the default geometric error. */
  readonly segments?: number
  /** Pixels of error tolerated before refining (default 2). */
  readonly maxScreenError?: number
  /** Deepest level (default 22: about 2 m between vertices on Earth at 32 segments). */
  readonly maxLevel?: number
  /** Soft cap on selected patches (default 256). */
  readonly maxTiles?: number
  /** Body's lowest and highest heights, metres (default [0, 0]). */
  readonly heightRange?: readonly [number, number]
  /** Geometric error of a level, metres (default 0.25 × the vertex spacing). */
  readonly geometricError?: (level: number) => number
  /** Skip patches behind the horizon (default true). */
  readonly horizonCulling?: boolean
}

export interface SelectedCubeTile {
  readonly tile: CubeTile
  readonly key: string
  readonly screenError: number
  readonly distanceM: number
}

export interface CubeSelection {
  readonly tiles: SelectedCubeTile[]
  readonly visited: number
  readonly culled: number
  readonly budgetLimited: boolean
}

/** Default geometric error: a quarter of the vertex spacing of a level (as the Cesium height-map default). */
export function cubeGeometricError(radiusM: number, segments = 32) {
  return (level: number) => .25 * (Math.PI / 2) * radiusM / (2 ** level * segments)
}

/** Selects the patches to draw for a view: refined while the screen-space error exceeds `maxScreenError`. */
export function selectCubeSphereTiles(view: CubeSphereView, options: CubeSelectionOptions): CubeSelection {
  const R = options.radiusM, maxError = options.maxScreenError ?? 2, maxLevel = options.maxLevel ?? 22, maxTiles = options.maxTiles ?? 256
  const [hMin, hMax] = options.heightRange ?? [0, 0]
  const error = options.geometricError ?? cubeGeometricError(R, options.segments ?? 32)
  const e = view.position, D = Math.hypot(e[0], e[1], e[2])
  const eyeDir = [e[0] / D, e[1] / D, e[2] / D]
  const k = view.viewportHeight / (2 * Math.tan(view.fovY / 2))
  const rMin = R + Math.min(0, hMin), rMax = R + Math.max(0, hMax)
  // Horizon: a point of radius r is visible from D when its angle from the eye's direction is below acos(rMin/D) + acos(rMin/r).
  const horizon = options.horizonCulling !== false && D > rMin ? Math.acos(rMin / D) + Math.acos(Math.min(1, rMin / rMax)) : Math.PI
  let visited = 0, culled = 0
  const centre = new Float64Array(3)
  const score = (tile: CubeTile): SelectedCubeTile | undefined => {
    visited++
    const shape = cubeTileShape(tile)
    const angle = Math.acos(Math.max(-1, Math.min(1, shape.centre[0] * eyeDir[0] + shape.centre[1] * eyeDir[1] + shape.centre[2] * eyeDir[2])))
    if (angle - shape.angularRadius > horizon) {culled++; return undefined}
    // Bounding sphere: centre at the mid radius, radius covering the cap and the relief.
    const mid = (rMin + rMax) / 2
    centre[0] = shape.centre[0] * mid; centre[1] = shape.centre[1] * mid; centre[2] = shape.centre[2] * mid
    const chord = 2 * rMax * Math.sin(Math.min(Math.PI / 2, shape.angularRadius) / 2)
    const radius = Math.hypot(chord, (rMax - rMin) / 2 + rMax * (1 - Math.cos(Math.min(Math.PI / 2, shape.angularRadius))))
    if (view.cull?.(centre, radius)) {culled++; return undefined}
    const distance = Math.max(1e-3, Math.hypot(e[0] - centre[0], e[1] - centre[1], e[2] - centre[2]) - radius)
    return {tile, key: cubeTileKey(tile), screenError: error(tile.level) * k / distance, distanceM: distance}
  }
  const leaves: SelectedCubeTile[] = []
  for (let face = 0; face < 6; face++) {const s = score({face, level: 0, x: 0, y: 0}); if (s) leaves.push(s)}
  let budgetLimited = false
  for (;;) {
    let best = -1, worst = maxError
    for (let i = 0; i < leaves.length; i++) if (leaves[i].screenError > worst && leaves[i].tile.level < maxLevel) {worst = leaves[i].screenError; best = i}
    if (best < 0) break
    const children = cubeTileChildren(leaves[best].tile).map(score).filter((s): s is SelectedCubeTile => !!s)
    if (leaves.length - 1 + children.length > maxTiles) {budgetLimited = true; break}
    leaves.splice(best, 1, ...children)
  }
  return {tiles: leaves, visited, culled, budgetLimited}
}

export interface CubePatch {
  readonly tile: CubeTile
  readonly key: string
  /** Patch origin in body-fixed metres (float64): its centre direction on the reference sphere. */
  readonly centre: Float64Array
  /** Vertex positions relative to `centre`, metres, xyz. Skirt vertices follow the grid ones. */
  readonly positions: Float32Array
  /** Unit normals (body-fixed), xyz. */
  readonly normals: Float32Array
  /** Equirectangular texture coordinates, unwrapped around the patch's longitude (u may leave [0, 1]; use REPEAT). */
  readonly uvs: Float32Array
  /** Height above the reference sphere, metres (skirts carry their top's height). */
  readonly heights: Float32Array
  readonly indices: Uint16Array | Uint32Array
  /** Grid vertices ((segments + 1)²), before the skirt ones. */
  readonly gridVertices: number
  readonly minHeightM: number
  readonly maxHeightM: number
  /** Streamed tiles that gave this patch's heights (keys), empty without a streamer. */
  readonly sources: readonly string[]
}

export type HeightFunction = (longitude: number, latitude: number) => number

export interface CubePatchOptions {
  readonly radiusM: number
  /** Grid segments along an edge (default 32). */
  readonly segments?: number
  /** Height above the reference sphere at (lon, lat) degrees (default 0). */
  readonly height?: HeightFunction
  /** Skirt depth, metres (default 5 × the level's geometric error). */
  readonly skirtM?: number
  readonly sources?: readonly string[]
}

/** Builds one patch: a (segments + 1)² grid with normals from a one-vertex ring around it, and four skirts. */
export function buildCubePatch(tile: CubeTile, options: CubePatchOptions): CubePatch {
  const R = options.radiusM, n = options.segments ?? 32, height = options.height ?? (() => 0)
  const scale = 2 ** tile.level, u0 = tile.x / scale, v0 = tile.y / scale, step = 1 / (scale * n)
  const shape = cubeTileShape(tile)
  const centre = new Float64Array([shape.centre[0] * R, shape.centre[1] * R, shape.centre[2] * R])
  const centreLon = Math.atan2(shape.centre[1], shape.centre[0]) * DEG
  // Extended grid (one ring outside) in float64 for normals across patch edges.
  const m = n + 3
  const ext = new Float64Array(m * m * 3), extH = new Float64Array(m * m), extLon = new Float64Array(m * m), extLat = new Float64Array(m * m)
  const d = new Float64Array(3)
  let minH = Number.POSITIVE_INFINITY, maxH = Number.NEGATIVE_INFINITY
  for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) {
    const k = j * m + i
    // Face coordinates may step outside [0, 1] on the ring: the equi-angular map extends smoothly there.
    cubeFaceDirection(tile.face, u0 + (i - 1) * step, v0 + (j - 1) * step, d)
    const lon = Math.atan2(d[1], d[0]) * DEG, lat = Math.asin(Math.max(-1, Math.min(1, d[2]))) * DEG
    const h = height(lon, lat)
    const r = R + (Number.isFinite(h) ? h : 0)
    ext[k * 3] = d[0] * r; ext[k * 3 + 1] = d[1] * r; ext[k * 3 + 2] = d[2] * r
    extH[k] = Number.isFinite(h) ? h : 0; extLon[k] = lon; extLat[k] = lat
    if (i > 0 && j > 0 && i < m - 1 && j < m - 1) {minH = Math.min(minH, extH[k]); maxH = Math.max(maxH, extH[k])}
  }
  const grid = (n + 1) * (n + 1), skirt = 4 * (n + 1), total = grid + skirt
  const positions = new Float32Array(total * 3), normals = new Float32Array(total * 3), uvs = new Float32Array(total * 2), heights = new Float32Array(total)
  const geometric = .25 * (Math.PI / 2) * R / (scale * n)
  const skirtM = options.skirtM ?? Math.max(5 * geometric, (maxH - minH) * .05 + 1)
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
    const k = (j + 1) * m + (i + 1), v = j * (n + 1) + i
    positions[v * 3] = ext[k * 3] - centre[0]; positions[v * 3 + 1] = ext[k * 3 + 1] - centre[1]; positions[v * 3 + 2] = ext[k * 3 + 2] - centre[2]
    // Central differences on the extended grid; the cross product's sign is fixed against the outward direction.
    const l = k - 1, r = k + 1, b = k - m, t = k + m
    const ax = ext[r * 3] - ext[l * 3], ay = ext[r * 3 + 1] - ext[l * 3 + 1], az = ext[r * 3 + 2] - ext[l * 3 + 2]
    const bx = ext[t * 3] - ext[b * 3], by = ext[t * 3 + 1] - ext[b * 3 + 1], bz = ext[t * 3 + 2] - ext[b * 3 + 2]
    let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx
    if (nx * ext[k * 3] + ny * ext[k * 3 + 1] + nz * ext[k * 3 + 2] < 0) {nx = -nx; ny = -ny; nz = -nz}
    const nl = Math.hypot(nx, ny, nz) || 1
    normals[v * 3] = nx / nl; normals[v * 3 + 1] = ny / nl; normals[v * 3 + 2] = nz / nl
    let lon = extLon[k]
    lon = centreLon + (((lon - centreLon + 540) % 360) - 180)
    uvs[v * 2] = lon / 360 + .5; uvs[v * 2 + 1] = .5 - extLat[k] / 180
    heights[v] = extH[k]
  }
  // Skirts: each edge vertex again, moved down by skirtM along its direction.
  const edge: number[] = []
  for (let i = 0; i <= n; i++) edge.push(i)                       // v = 0
  for (let i = 0; i <= n; i++) edge.push(n * (n + 1) + i)         // v = 1
  for (let j = 0; j <= n; j++) edge.push(j * (n + 1))             // u = 0
  for (let j = 0; j <= n; j++) edge.push(j * (n + 1) + n)         // u = 1
  edge.forEach((g, s) => {
    const v = grid + s
    const px = positions[g * 3] + centre[0], py = positions[g * 3 + 1] + centre[1], pz = positions[g * 3 + 2] + centre[2]
    const l = Math.hypot(px, py, pz), k = (l - skirtM) / l
    positions[v * 3] = px * k - centre[0]; positions[v * 3 + 1] = py * k - centre[1]; positions[v * 3 + 2] = pz * k - centre[2]
    normals.copyWithin(v * 3, g * 3, g * 3 + 3); uvs.copyWithin(v * 2, g * 2, g * 2 + 2); heights[v] = heights[g]
  })
  const quads = n * n + 4 * n
  const indices = total < 65_536 ? new Uint16Array(quads * 6) : new Uint32Array(quads * 6)
  let o = 0
  const quad = (a: number, b: number, c: number, e: number) => {
    // a b / c e, wound counter-clockwise seen from outside for the grid; skirts are drawn double-sided by culling off.
    indices[o++] = a; indices[o++] = b; indices[o++] = e; indices[o++] = a; indices[o++] = e; indices[o++] = c
  }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {const a = j * (n + 1) + i; quad(a, a + 1, a + n + 1, a + n + 2)}
  for (let side = 0; side < 4; side++) for (let i = 0; i < n; i++) {
    const top0 = edge[side * (n + 1) + i], top1 = edge[side * (n + 1) + i + 1]
    const low0 = grid + side * (n + 1) + i, low1 = low0 + 1
    quad(top0, top1, low0, low1)
  }
  return {tile, key: cubeTileKey(tile), centre, positions, normals, uvs, heights, indices, gridVertices: grid,
    minHeightM: minH, maxHeightM: maxH, sources: options.sources ?? []}
}

/** Bytes a patch holds (its arrays). */
export function cubePatchBytes(patch: CubePatch): number {
  return patch.positions.byteLength + patch.normals.byteLength + patch.uvs.byteLength + patch.heights.byteLength + patch.indices.byteLength + 24
}

/** Bilinear height in a regular grid that covers `bounds` (north row first), or undefined outside it. */
export function gridTileHeight(data: {readonly width: number; readonly height: number; readonly values: ArrayLike<number>}, bounds: Bounds,
  longitude: number, latitude: number): number | undefined {
  const [w, s, e, n] = bounds
  let lon = longitude
  if (w > e) {if (lon < w) lon += 360} // crossing tile
  const east = w > e ? e + 360 : e
  if (lon < w || lon > east || latitude < s || latitude > n) return undefined
  const x = (lon - w) / (east - w) * (data.width - 1), y = (n - latitude) / (n - s) * (data.height - 1)
  const x0 = Math.min(data.width - 2, Math.floor(x)), y0 = Math.min(data.height - 2, Math.floor(y)), fx = x - x0, fy = y - y0
  const at = (i: number, j: number) => data.values[j * data.width + i]
  const top = at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx, bottom = at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx
  return top * (1 - fy) + bottom * fy
}

export interface StreamedHeights {
  /** Height at (lon, lat) from the finest streamed tile holding it, else `fallback`. */
  readonly height: HeightFunction
  /** Keys of the streamed tiles overlapping `bounds`, finest first (a patch's signature). */
  sourcesFor(bounds: Bounds): string[]
}

/**
 * Heights from a streamer frame: the finest drawn tile (loaded or fallback ancestor) that holds a point answers;
 * `sample` reads the host's tile data. `fallback` (default 0) covers what no tile holds.
 */
export function streamedHeights<T>(frame: TerrainFrame<T>, sample: (data: T, bounds: Bounds, longitude: number, latitude: number) => number | undefined,
  fallback: HeightFunction = () => 0): StreamedHeights {
  // Finest first: the first tile that holds a point and answers is the finest one there.
  const tiles = [...frame.tiles].sort((a, b) => b.tile.level - a.tile.level)
  return {
    height(longitude, latitude) {
      for (const t of tiles) {
        if (!contains(t.bounds, longitude, latitude)) continue
        const h = sample(t.data, t.bounds, longitude, latitude)
        if (h !== undefined) return h
      }
      return fallback(longitude, latitude)
    },
    sourcesFor(bounds) {return tiles.filter(t => boundsOverlap(t.bounds, bounds)).map(t => t.key)},
  }
}

function contains(b: Bounds, lon: number, lat: number) {
  if (lat < b[1] || lat > b[3]) return false
  return b[0] <= b[2] ? lon >= b[0] && lon <= b[2] : lon >= b[0] || lon <= b[2]
}

export interface CubeSphereLodOptions<T = unknown> extends CubeSelectionOptions {
  /** Height function used where no streamed tile answers (or alone, without a streamer). */
  readonly height?: HeightFunction
  /** The 0.49 terrain streamer; its `update` is called with the same view. */
  readonly streamer?: TerrainStreamer<T>
  /** Reads a height from the streamer's tile data (`gridTileHeight` for regular grids). */
  readonly sampleTile?: (data: T, bounds: Bounds, longitude: number, latitude: number) => number | undefined
  /** Patches kept built beyond the selected ones (default 512). */
  readonly cacheTiles?: number
  /** Patches rebuilt per update when their streamed sources changed (default 16); new patches are always built. */
  readonly rebuildsPerUpdate?: number
}

export interface CubeSphereFrame<T = unknown> {
  readonly patches: CubePatch[]
  readonly selection: CubeSelection
  readonly streamed?: TerrainFrame<T>
  /** Patches built (new or rebuilt) in this update. */
  readonly built: number
  /** Patches whose sources changed but wait for a later update. */
  readonly stale: number
  readonly buildMs: number
  /** Bytes held by built patches. */
  readonly bytes: number
}

/**
 * The selection, the streamer and the patch cache together: `update(view)` once per frame returns the patches to
 * draw, built from the freshest heights. A patch is rebuilt when the set of streamed tiles under it changes.
 */
export class CubeSphereLod<T = unknown> {
  private readonly cache = new Map<string, CubePatch>()
  private bytes = 0
  constructor(readonly options: CubeSphereLodOptions<T>) {
    if (!(options.radiusM > 0)) throw new RangeError('CubeSphereLod needs the radius in metres')
    if (options.streamer && !options.sampleTile) throw new RangeError('A streamer needs sampleTile to read heights')
  }

  update(view: CubeSphereView): CubeSphereFrame<T> {
    const started = performance.now()
    const o = this.options
    const streamed = o.streamer?.update({position: [view.position[0], view.position[1], view.position[2]], viewportHeight: view.viewportHeight, fovY: view.fovY})
    const heights = streamed ? streamedHeights(streamed, o.sampleTile!, o.height) : undefined
    const selection = selectCubeSphereTiles(view, o)
    const patches: CubePatch[] = []
    let built = 0, stale = 0, rebuilds = o.rebuildsPerUpdate ?? 16
    for (const item of selection.tiles) {
      const sources = heights ? heights.sourcesFor(cubeTileShape(item.tile).bounds) : []
      const known = this.cache.get(item.key)
      const same = known && known.sources.length === sources.length && known.sources.every((s, i) => s === sources[i])
      let patch = known
      if (!known || (!same && rebuilds-- > 0)) {
        patch = buildCubePatch(item.tile, {radiusM: o.radiusM, segments: o.segments, height: heights?.height ?? o.height, sources})
        if (known) this.bytes -= cubePatchBytes(known)
        this.bytes += cubePatchBytes(patch)
        built++
      } else if (!same) stale++
      // Refresh recency.
      this.cache.delete(item.key)
      this.cache.set(item.key, patch!)
      patches.push(patch!)
    }
    const keep = selection.tiles.length + (o.cacheTiles ?? 512)
    for (const [key, patch] of this.cache) {
      if (this.cache.size <= keep) break
      this.cache.delete(key); this.bytes -= cubePatchBytes(patch)
    }
    return {patches, selection, streamed, built, stale, buildMs: performance.now() - started, bytes: this.bytes}
  }

  /** Drops every built patch (after the height source changed wholesale). */
  clear() {this.cache.clear(); this.bytes = 0}
}
