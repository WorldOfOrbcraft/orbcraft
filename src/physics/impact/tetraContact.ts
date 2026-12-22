import {add, cross, dot, len, scale, sub, type V} from '../math'
import type {SolidLaw} from './solidPath'
import {inspectTetra, type TetraState} from './tetra'

type Triangle<T> = [T, T, T]
type Face = {nodes: Triangle<number>; opposite: number}
type UV = [number, number]

function splitPairs(state: TetraState, source: readonly number[]): [Face, Face][] {
  const faces = new Map<string, Face | null>()
  const pairs: [Face, Face][] = []
  for (const element of state.elements) {
    for (const opposite of element.nodes) {
      const nodes = element.nodes.filter(node => node !== opposite) as Triangle<number>
      nodes.sort((a, b) => source[a] - source[b])
      const key = nodes.map(node => source[node]).join(',')
      const other = faces.get(key)
      if (other === null) throw RangeError('Nonmanifold original tetrahedral face')
      if (!other) {
        faces.set(key, {nodes, opposite})
        continue
      }
      faces.set(key, null)
      if (nodes.some((node, i) => node !== other.nodes[i])) pairs.push([other, {nodes, opposite}])
    }
  }
  return pairs
}

function outwardNormal(face: Triangle<V>, opposite: V): V {
  const normal = cross(sub(face[1], face[0]), sub(face[2], face[0]))
  const direction = dot(normal, sub(opposite, face[0])) > 0 ? -1 : 1
  return scale(normal, direction / len(normal))
}

function clip(polygon: UV[], signedDistance: (point: UV) => number): UV[] {
  const result: UV[] = []
  let previous = polygon[polygon.length - 1]
  let before = signedDistance(previous)
  for (const point of polygon) {
    const after = signedDistance(point)
    if ((before < 0) !== (after < 0)) {
      const t = before / (before - after)
      result.push([previous[0] + t * (point[0] - previous[0]), previous[1] + t * (point[1] - previous[1])])
    }
    if (after >= 0) result.push(point)
    previous = point
    before = after
  }
  return result
}

/** Separating axes for two tetrahedra: all face normals and all edge crosses. */
function volumesTouch(a: V[], b: V[], tolerance: number): boolean {
  function separates(axis: V): boolean {
    const axisLength = len(axis)
    if (axisLength === 0) return false
    const pa = a.map(point => dot(point, axis))
    const pb = b.map(point => dot(point, axis))
    const gap = Math.max(Math.min(...pb) - Math.max(...pa), Math.min(...pa) - Math.max(...pb))
    return gap > tolerance * axisLength
  }
  const edges = (tetra: V[]) => tetra.flatMap((p, i) => tetra.slice(i + 1).map(q => sub(q, p)))
  for (const tetra of [a, b]) {
    for (let i = 0; i < 4; i++) {
      const [p, q, r] = tetra.filter((_, j) => i !== j)
      if (separates(cross(sub(q, p), sub(r, p)))) return false
    }
  }
  const bEdges = edges(b)
  for (const edgeA of edges(a)) {
    for (const edgeB of bEdges) {
      if (separates(cross(edgeA, edgeB))) return false
    }
  }
  return true
}

function contactPatch(state: TetraState, a: Face, b: Face) {
  const origin = state.nodes[a.nodes[0]].positionM
  const position = (node: number) => sub(state.nodes[node].positionM, origin)
  const pa = a.nodes.map(position) as Triangle<V>
  const pb = b.nodes.map(position) as Triangle<V>
  const oa = position(a.opposite), ob = position(b.opposite)
  const na = outwardNormal(pa, oa), nb = outwardNormal(pb, ob)
  if (dot(na, nb) >= 0) return
  const normal = sub(na, nb)
  const n = scale(normal, 1 / len(normal))
  const a1 = pa[1], a2 = pa[2]
  const b1 = sub(pb[1], pb[0]), b2 = sub(pb[2], pb[0])
  const areaB = dot(n, cross(b1, b2))
  const tolerance = 1e-10 * Math.max(len(a1), len(a2), len(b1), len(b2))

  // Coordinates (u,v) parameterize A. B's barycentrics identify the point
  // on B lying on the same line parallel to n as the point on A.
  const pointA = ([u, v]: UV) => add(scale(a1, u), scale(a2, v))
  function weightsB(point: UV): Triangle<number> {
    const r = sub(pointA(point), pb[0])
    const u = dot(n, cross(r, b2)) / areaB
    const v = dot(n, cross(b1, r)) / areaB
    return [1 - u - v, u, v]
  }
  let polygon: UV[] = [[0, 0], [1, 0], [0, 1]]
  for (let i = 0; i < 3; i++) {
    polygon = clip(polygon, point => weightsB(point)[i])
    if (polygon.length < 3) return
  }
  polygon = clip(polygon, point => {
    const [, u, v] = weightsB(point)
    const onB = add(pb[0], add(scale(b1, u), scale(b2, v)))
    return tolerance - dot(n, sub(onB, pointA(point)))
  })
  if (polygon.length < 3) return
  const [u0, v0] = polygon[0]
  let area = 0, uSum = 0, vSum = 0
  for (let i = 1; i < polygon.length - 1; i++) {
    const [u1, v1] = polygon[i], [u2, v2] = polygon[i + 1]
    const doubleArea = (u1 - u0) * (v2 - v0) - (v1 - v0) * (u2 - u0)
    area += doubleArea
    uSum += doubleArea * (u0 + u1 + u2)
    vSum += doubleArea * (v0 + v1 + v2)
  }
  if (area <= 1e-12 || !volumesTouch([...pa, oa], [...pb, ob], tolerance)) return
  const u = uSum / (3 * area), v = vSum / (3 * area)
  return {normal: n, weightsA: [1 - u - v, u, v], weightsB: weightsB([u, v])}
}

/**
 * One discrete, frictionless impulse per overlapping split-face pair, applied
 * sequentially at the centroid of its projected penetrating patch. `source`
 * maps current node indices to original indices across all releases.
 *
 * This handles shallow recontact between opposing faces. It samples positions
 * at the supplied state and leaves penetration in place. Edge-only contact,
 * tunneling between steps and collisions between unrelated faces need a
 * separate collision model.
 */
export function resolveTetraContact(
  input: TetraState, laws: readonly SolidLaw[], source: readonly number[], restitution: number,
): {state: TetraState; contacts: number; dissipatedJ: number} {
  return prepareTetraContact(input,laws,source,restitution)(structuredClone(input))
}

/** Internal stepper only. Mutates velocities on the owned step result.
 * Reference masses and face connectivity stay fixed until the next split. */
export function prepareTetraContact(
  input:TetraState, laws:readonly SolidLaw[], source:readonly number[], restitution:number,
) {
  if (!(restitution >= 0 && restitution <= 1)) throw RangeError('restitution must be in [0,1]')
  if (source.length !== input.nodes.length || [...source].some(id => !Number.isSafeInteger(id) || id < 0)) {
    throw RangeError('Invalid tetrahedral source map')
  }
  const {massesKg} = inspectTetra(input, laws)
  const pairs = splitPairs(input,source)
  return (state:TetraState)=>applyImpulses(state,pairs,massesKg,restitution)
}

function applyImpulses(state:TetraState,pairs:[Face,Face][],massesKg:number[],restitution:number) {
  let contacts = 0, dissipatedJ = 0
  for (const [a, b] of pairs) {
    const patch = contactPatch(state, a, b)
    if (!patch) continue
    const {normal, weightsA, weightsB} = patch
    const weights = new Map<number, number>()
    a.nodes.forEach((node, i) => weights.set(node, -weightsA[i]))
    b.nodes.forEach((node, i) => weights.set(node, weightsB[i] + (weights.get(node) ?? 0)))
    let closing = 0, inverseMass = 0, speedScale = 0
    const baseVelocity = state.nodes[a.nodes[0]].velocityMs
    for (const [node, weight] of weights) {
      const term = weight * dot(sub(state.nodes[node].velocityMs, baseVelocity), normal)
      closing += term
      speedScale += Math.abs(term)
      inverseMass += weight * weight / massesKg[node]
    }
    if (closing >= -8 * Number.EPSILON * speedScale || inverseMass <= 0) continue

    // J uses the same barycentrics for both velocity sampling and impulse
    // distribution. The two weighted points differ only along the normal,
    // so equal and opposite impulses conserve angular as well as linear momentum.
    const magnitude = -(1 + restitution) * closing / inverseMass
    for (const [node, weight] of weights) {
      const vertex = state.nodes[node]
      vertex.velocityMs = add(vertex.velocityMs, scale(normal, magnitude * weight / massesKg[node]))
    }
    contacts++
    dissipatedJ += -.5 * (1 - restitution) * closing * magnitude
  }
  return {state, contacts, dissipatedJ}
}
