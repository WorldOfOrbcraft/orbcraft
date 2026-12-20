import {packGlb, type GlbBlock} from './models'
import type {DataClass} from './plugins'
import type {GravityBody} from '../simulation/gravity'
import type {OrbitalBody} from '../simulation/collisions'

/**
 * One instant of a simulation as binary glTF: bodies as nodes sharing an icosphere (translation and scale per node),
 * particles as one POINTS primitive, trails as LINE_STRIP primitives. Positions are rebased on an origin and divided by
 * `unitM` before they become float32, so a planetary system keeps metre-level detail near the origin; the origin, unit,
 * time, frame and data class travel in `extras`. Input axes are right-handed with +Z up by default (ecliptic or
 * equatorial frames); glTF is +Y up, so (x, y, z) becomes (x, z, −y).
 */
export type Vec3 = readonly [number, number, number]
export interface SnapshotBody {
  id: string
  positionM: Vec3
  radiusM: number
  /** #rrggbb, default #b0b8c0. */
  color?: string
  velocityMps?: Vec3
  massKg?: number
}
export interface SimulationSnapshot {
  timeS: number
  /** Name of the reference frame, e.g. `barycentric-ecliptic` or `body-fixed`. */
  frame: string
  /** scientific, authored or illustrative: never blurred in the file. */
  data: DataClass
  /** Citation or model description. */
  source?: string
  label?: string
  bodies?: readonly SnapshotBody[]
  /** Flat x, y, z triples in metres. */
  particles?: {positionsM: ArrayLike<number>; colors?: ArrayLike<number>}
  trails?: readonly {id: string; pointsM: readonly Vec3[]; color?: string}[]
}
export interface SnapshotOptions {
  /** `centroid` of bodies (default), a body id, or explicit metres. */
  origin?: 'centroid' | string | Vec3
  /** Metres per glTF unit. Default 1 (glTF's metre); use e.g. 1e6 for a planetary system. */
  unitM?: number
  /** Up axis of the input. Default z. */
  up?: 'z' | 'y'
  /** Icosphere subdivisions for bodies, 0 to 4. Default 2 (162 vertices). */
  detail?: number
}

function icosphere(detail: number) {
  const t = (1 + Math.sqrt(5))/2
  let points: number[][] = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]]
  let faces = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]]
  const unit = (p: number[]) => { const l = Math.hypot(p[0], p[1], p[2]); return p.map(v => v/l) }
  points = points.map(unit)
  for (let d = 0; d < detail; d++) {
    const cache = new Map<string, number>(), next: number[][] = []
    const mid = (a: number, b: number) => {
      const key = a < b ? a + ',' + b : b + ',' + a
      let i = cache.get(key)
      if (i === undefined) { i = points.push(unit(points[a].map((v, k) => v + points[b][k]))) - 1; cache.set(key, i) }
      return i
    }
    for (const [a, b, c] of faces) { const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a); next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]) }
    faces = next
  }
  return {positions: Float32Array.from(points.flat()), indices: Uint16Array.from(faces.flat())}
}

const linear = (c: number) => { const v = c/255; return v <= .04045 ? v/12.92 : ((v + .055)/1.055)**2.4 }
function colour(hex: string | undefined, fallback = '#b0b8c0') {
  const h = hex ?? fallback
  if (!/^#[0-9a-f]{6}$/i.test(h)) throw RangeError('Colours must be #rrggbb')
  return [1, 3, 5].map(i => linear(parseInt(h.slice(i, i + 2), 16)))
}
const finite3 = (v: Vec3 | undefined, field: string) => {
  if (!v || v.length !== 3 || !v.every(Number.isFinite)) throw RangeError('Invalid ' + field)
  return v
}

export function snapshotGlb(snapshot: SimulationSnapshot, options: SnapshotOptions = {}) {
  if (!Number.isFinite(snapshot.timeS) || typeof snapshot.frame !== 'string' || !['scientific', 'authored', 'illustrative'].includes(snapshot.data))
    throw RangeError('A snapshot needs timeS, frame and a data class')
  const bodies = snapshot.bodies ?? [], unitM = options.unitM ?? 1
  if (!(unitM > 0 && Number.isFinite(unitM))) throw RangeError('Invalid unitM')
  const ids = new Set<string>()
  for (const b of bodies) {
    if (typeof b.id !== 'string' || !b.id || ids.has(b.id)) throw RangeError('Body ids must be unique strings')
    ids.add(b.id)
    finite3(b.positionM, b.id + ' position')
    if (!(b.radiusM > 0 && Number.isFinite(b.radiusM))) throw RangeError('Invalid radius of ' + b.id)
  }
  let origin: Vec3 = [0, 0, 0]
  const o = options.origin ?? 'centroid'
  if (Array.isArray(o)) origin = finite3(o as Vec3, 'origin')
  else if (o === 'centroid') {
    if (bodies.length) origin = [0, 1, 2].map(k => bodies.reduce((s, b) => s + b.positionM[k], 0)/bodies.length) as unknown as Vec3
  } else {
    const body = bodies.find(b => b.id === o)
    if (!body) throw RangeError('Unknown origin body ' + o)
    origin = body.positionM
  }
  const zUp = (options.up ?? 'z') === 'z'
  const axes = (x: number, y: number, z: number): [number, number, number] => zUp ? [x, z, -y] : [x, y, z]
  const local = (p: ArrayLike<number>, i = 0) => axes((p[i] - origin[0])/unitM, (p[i + 1] - origin[1])/unitM, (p[i + 2] - origin[2])/unitM)

  const blocks: GlbBlock[] = [], accessors: Record<string, unknown>[] = [], meshes: Record<string, unknown>[] = [], nodes: Record<string, unknown>[] = []
  const materials: Record<string, unknown>[] = [], materialOf = new Map<string, number>()
  const view = (data: ArrayBufferView, target?: number) => blocks.push({data, target}) - 1
  const material = (hex: string | undefined, unlit = false) => {
    const key = (hex ?? '') + (unlit ? ':unlit' : '')
    let i = materialOf.get(key)
    if (i === undefined) {
      i = materials.push({name: key || 'body', pbrMetallicRoughness: {baseColorFactor: [...colour(hex), 1], metallicFactor: 0, roughnessFactor: .9},
        ...unlit && {extensions: {KHR_materials_unlit: {}}}}) - 1
      materialOf.set(key, i)
    }
    return i
  }
  const bounds = (data: Float32Array) => {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
    for (let i = 0; i < data.length; i++) { min[i%3] = Math.min(min[i%3], data[i]); max[i%3] = Math.max(max[i%3], data[i]) }
    return {min, max}
  }
  let unlitUsed = false
  const detail = options.detail ?? 2
  if (!Number.isInteger(detail) || detail < 0 || detail > 4) throw RangeError('detail must be 0 to 4')
  if (bodies.length) {
    const sphere = icosphere(detail)
    const p = accessors.push({bufferView: view(sphere.positions, 34962), componentType: 5126, count: sphere.positions.length/3, type: 'VEC3', ...bounds(sphere.positions)}) - 1
    const nrm = accessors.push({bufferView: view(sphere.positions, 34962), componentType: 5126, count: sphere.positions.length/3, type: 'VEC3'}) - 1
    const idx = accessors.push({bufferView: view(sphere.indices, 34963), componentType: 5123, count: sphere.indices.length, type: 'SCALAR'}) - 1
    const meshFor = new Map<number, number>()
    for (const b of bodies) {
      const m = material(b.color)
      let mesh = meshFor.get(m)
      if (mesh === undefined) { mesh = meshes.push({name: 'body-' + m, primitives: [{attributes: {POSITION: p, NORMAL: nrm}, indices: idx, material: m}]}) - 1; meshFor.set(m, mesh) }
      const s = b.radiusM/unitM
      nodes.push({name: b.id, mesh, translation: local(b.positionM), scale: [s, s, s],
        extras: {radiusM: b.radiusM, ...b.velocityMps && {velocityMps: [...finite3(b.velocityMps, b.id + ' velocity')]}, ...b.massKg !== undefined && {massKg: b.massKg}}})
    }
  }
  if (snapshot.particles) {
    const src = snapshot.particles.positionsM, count = src.length/3
    if (!Number.isInteger(count) || !count) throw RangeError('Particles need x, y, z triples')
    const positions = new Float32Array(src.length)
    for (let i = 0; i < count; i++) {
      const q = local(src, 3*i)
      if (!q.every(Number.isFinite)) throw RangeError('Invalid particle ' + i)
      positions.set(q, 3*i)
    }
    const attributes: Record<string, number> = {POSITION: accessors.push({bufferView: view(positions, 34962), componentType: 5126, count, type: 'VEC3', ...bounds(positions)}) - 1}
    if (snapshot.particles.colors) {
      const c = snapshot.particles.colors
      if (c.length !== 3*count) throw RangeError('Particle colours need r, g, b bytes per particle')
      const rgba = new Uint8Array(4*count)
      for (let i = 0; i < count; i++) { rgba[4*i] = c[3*i]; rgba[4*i + 1] = c[3*i + 1]; rgba[4*i + 2] = c[3*i + 2]; rgba[4*i + 3] = 255 }
      attributes.COLOR_0 = accessors.push({bufferView: view(rgba, 34962), componentType: 5121, normalized: true, count, type: 'VEC4'}) - 1
    }
    unlitUsed = true
    nodes.push({name: 'particles', mesh: meshes.push({name: 'particles', primitives: [{attributes, mode: 0, material: material('#ffffff', true)}]}) - 1})
  }
  for (const trail of snapshot.trails ?? []) {
    if (trail.pointsM.length < 2) throw RangeError('Trail ' + trail.id + ' needs two points')
    const positions = new Float32Array(3*trail.pointsM.length)
    trail.pointsM.forEach((point, i) => positions.set(local(finite3(point, trail.id + ' point')), 3*i))
    unlitUsed = true
    const a = accessors.push({bufferView: view(positions, 34962), componentType: 5126, count: trail.pointsM.length, type: 'VEC3', ...bounds(positions)}) - 1
    nodes.push({name: 'trail-' + trail.id, mesh: meshes.push({name: 'trail-' + trail.id, primitives: [{attributes: {POSITION: a}, mode: 3, material: material(trail.color ?? '#ffd166', true)}]}) - 1})
  }
  if (!nodes.length) throw RangeError('A snapshot needs bodies, particles or trails')
  return packGlb({
    asset: {version: '2.0', generator: 'Orbcraft'}, ...unlitUsed && {extensionsUsed: ['KHR_materials_unlit']},
    scene: 0, scenes: [{name: snapshot.label ?? 'snapshot', nodes: nodes.map((_, i) => i)}], nodes, meshes, accessors, materials,
    extras: {timeS: snapshot.timeS, frame: snapshot.frame, data: snapshot.data, ...snapshot.source && {source: snapshot.source},
      originM: [...origin], unitM, axes: zUp ? 'input +Z up mapped to glTF +Y; glTF = (x, z, -y)' : 'input +Y up', bodies: bodies.length,
      particles: snapshot.particles ? snapshot.particles.positionsM.length/3 : 0, trails: snapshot.trails?.length ?? 0},
  }, blocks)
}

/**
 * Bodies of `advanceGravity` (metres): ids and radii come from the caller since gravity bodies carry only G m. Mass is
 * G m / G with G = 6.6743e-11 m³ kg⁻¹ s⁻² (CODATA 2018).
 */
export function gravitySnapshot(bodies: readonly GravityBody[], meta: {timeS: number; frame: string; data: SimulationSnapshot['data']; source?: string;
  ids?: readonly string[]; radiiM: readonly number[]; colors?: readonly string[]}): SimulationSnapshot {
  if (meta.radiiM.length !== bodies.length) throw RangeError('One radius per body')
  return {timeS: meta.timeS, frame: meta.frame, data: meta.data, source: meta.source,
    bodies: bodies.map((b, i) => ({id: meta.ids?.[i] ?? 'body-' + i, positionM: b.positionM, velocityMps: b.velocityMps, radiusM: meta.radiiM[i],
      ...meta.colors?.[i] && {color: meta.colors[i]}, ...b.mu > 0 && {massKg: b.mu/6.6743e-11}}))}
}

/**
 * Bodies of the collision simulator, in caller units scaled to metres by `metresPerUnit` (velocities assume caller time
 * in seconds). Mass is reported only when `kilogramsPerUnit` converts it.
 */
export function orbitalSnapshot(bodies: readonly OrbitalBody[], meta: {timeS: number; frame: string; data: SimulationSnapshot['data']; source?: string;
  metresPerUnit: number; kilogramsPerUnit?: number}): SimulationSnapshot {
  const k = meta.metresPerUnit
  return {timeS: meta.timeS, frame: meta.frame, data: meta.data, source: meta.source,
    bodies: bodies.map(b => ({id: String(b.id), positionM: [b.x*k, b.y*k, (b.z ?? 0)*k], velocityMps: [b.vx*k, b.vy*k, (b.vz ?? 0)*k],
      radiusM: b.radius*k, ...meta.kilogramsPerUnit !== undefined && {massKg: b.mass*meta.kilogramsPerUnit}}))}
}
