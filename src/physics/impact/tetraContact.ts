import {add, cross, dot, len, scale, sub, type V} from '../math'
import type {SolidLaw} from './solidPath'
import {inspectTetra, type TetraState} from './tetra'

type Triangle<T> = [T, T, T]
type Face = {nodes: Triangle<number>; opposite: number; cell: number}
type FacePair = [Face, Face]
type ContactScope = 'paired' | 'all'
type UV = [number, number]

function contactFaces(state: TetraState, source: readonly number[], scope: ContactScope) {
  const faces = new Map<string, Face | null>()
  const pairs: FacePair[] = []
  const exterior = new Map<number, Face[]>()
  function addExterior(face: Face) {
    const list = exterior.get(face.cell)
    if (list) list.push(face)
    else exterior.set(face.cell, [face])
  }
  for (const [cell, element] of state.elements.entries()) {
    for (const opposite of element.nodes) {
      const nodes = element.nodes.filter(node => node !== opposite) as Triangle<number>
      nodes.sort((a, b) => source[a] - source[b])
      const key = nodes.map(node => source[node]).join(',')
      const other = faces.get(key)
      const face = {nodes, opposite, cell}
      if (other === null) throw RangeError('Nonmanifold original tetrahedral face')
      if (!other) {
        faces.set(key, face)
        continue
      }
      faces.set(key, null)
      if (nodes.some((node, i) => node !== other.nodes[i])) {
        pairs.push([other, face])
        if (scope === 'all') {
          addExterior(other)
          addExterior(face)
        }
      }
    }
  }
  if (scope === 'all') {
    for (const face of faces.values()) {
      if (face) addExterior(face)
    }
  }
  return {pairs, exterior}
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

function contactPatch(state: TetraState, a: Face, b: Face, exterior=false) {
  const origin = state.nodes[a.nodes[0]].positionM
  const position = (node: number) => sub(state.nodes[node].positionM, origin)
  const pa = a.nodes.map(position) as Triangle<V>
  const pb = b.nodes.map(position) as Triangle<V>
  const oa = position(a.opposite), ob = position(b.opposite)
  const na = outwardNormal(pa, oa), nb = outwardNormal(pb, ob)
  const opposition = -dot(na, nb)
  if (opposition <= 0) return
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
  if (exterior) {
    // Overlap of projected back faces can occur even for cells that meet
    // only at a corner. The patch midpoint must lie inside both volumes.
    const [, s, t] = weightsB([u,v])
    const mid = scale(add(pointA([u,v]),add(pb[0],add(scale(b1,s),scale(b2,t)))),.5)
    for (const [face, opposite] of [[pa,oa],[pb,ob]] as const) {
      for (let i=0;i<3;i++) {
        const p=face[i], axis=cross(sub(face[(i+1)%3],p),sub(opposite,p))
        if (Math.sign(dot(axis,sub(face[(i+2)%3],p))) * dot(axis,sub(mid,p)) < -tolerance*len(axis)) return
      }
    }
  }
  const projectedArea = area * Math.abs(dot(n, cross(a1, a2))) / 2
  return {normal: n, weightsA: [1 - u - v, u, v], weightsB: weightsB([u, v]), opposition, projectedArea}
}

const cellPairKey = (a: number, b: number) => a < b ? `${a},${b}` : `${b},${a}`

function* contactPatches(state: TetraState, pairs: FacePair[], exterior: Map<number, Face[]>) {
  const paired = new Set<string>()
  for (const [a, b] of pairs) {
    const patch = contactPatch(state, a, b)
    if (!patch) continue
    if (exterior.size) paired.add(cellPairKey(a.cell, b.cell))
    yield {a, b, patch}
  }

  // Use cell bounds so parallel faces may already have passed each other's
  // planes. Refresh bounds every step because prepared connectivity is reused.
  const bounds = [...exterior].map(([cell, faces]) => {
    const nodes = state.elements[cell].nodes
    const positions = nodes.map(node => state.nodes[node].positionM)
    const min = [0, 1, 2].map(axis => Math.min(...positions.map(p => p[axis])))
    const max = [0, 1, 2].map(axis => Math.max(...positions.map(p => p[axis])))
    const padding = 1e-10 * Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2])
    return {cell, faces, nodes, min: min.map(x => x - padding), max: max.map(x => x + padding)}
  }).sort((a, b) => a.min[0] - b.min[0] || a.cell - b.cell)

  for (const [i, first] of bounds.entries()) {
    for (let j = i + 1; j < bounds.length; j++) {
      const second = bounds[j]
      if (second.min[0] > first.max[0]) break
      if ([1, 2].some(axis => second.min[axis] > first.max[axis] || first.min[axis] > second.max[axis])) continue
      if (first.nodes.some(node => second.nodes.includes(node)) || paired.has(cellPairKey(first.cell, second.cell))) continue

      // A cell pair receives one additional impulse. Prefer faces whose
      // normals are most opposed, then the larger projected patch.
      let best: {a: Face; b: Face; patch: NonNullable<ReturnType<typeof contactPatch>>} | undefined
      for (const a of first.faces) {
        for (const b of second.faces) {
          const patch = contactPatch(state, a, b, true)
          if (!patch) continue
          if (!best || patch.opposition > best.patch.opposition ||
              (patch.opposition === best.patch.opposition && patch.projectedArea > best.patch.projectedArea)) {
            best = {a, b, patch}
          }
        }
      }
      if (best) yield best
    }
  }
}

function frictionWeights(state: TetraState, a: Face, b: Face, weightsA: number[], weightsB: number[]) {
  const origin = state.nodes[a.nodes[0]].positionM
  const position = (node: number) => sub(state.nodes[node].positionM, origin)
  // Reproduce the same spatial point in both cells to avoid a frictional
  // couple across the penetration gap. This can extrapolate outside a cell.
  let midpoint: V = [0, 0, 0]
  for (let i = 0; i < 3; i++) {
    midpoint = add(midpoint, scale(position(a.nodes[i]), .5 * weightsA[i]))
    midpoint = add(midpoint, scale(position(b.nodes[i]), .5 * weightsB[i]))
  }
  const weights = new Map<number, number>()
  function accumulate(face: Face, sign: number) {
    const [p, q, r] = face.nodes.map(position)
    const e1 = sub(q, p), e2 = sub(r, p), e3 = sub(position(face.opposite), p)
    const offset = sub(midpoint, p)
    const area = cross(e1, e2)
    const volume = dot(area, e3)
    if (volume === 0) return false
    const u = dot(offset, cross(e2, e3)) / volume
    const v = dot(offset, cross(e3, e1)) / volume
    const w = dot(offset, area) / volume
    const coordinates = [1 - u - v - w, u, v, w]
    const nodes = [...face.nodes, face.opposite]
    nodes.forEach((node, i) => {
      weights.set(node, (weights.get(node) ?? 0) + sign * coordinates[i])
    })
    return true
  }
  if (accumulate(a, -1) && accumulate(b, 1)) return weights
}

function applyFriction(
  state: TetraState, weights: Map<number, number>, massesKg: number[], base: number, normal: V, limit: number,
) {
  let relative: V = [0, 0, 0]
  let inverseMass = 0
  const baseVelocity = state.nodes[base].velocityMs
  for (const [node, weight] of weights) {
    relative = add(relative, scale(sub(state.nodes[node].velocityMs, baseVelocity), weight))
    inverseMass += weight * weight / massesKg[node]
  }
  const tangent = sub(relative, scale(normal, dot(relative, normal)))
  const speed = len(tangent)
  if (!(inverseMass > 0 && Number.isFinite(inverseMass) && speed > 8 * Number.EPSILON * len(relative))) return 0
  const magnitude = Math.min(speed / inverseMass, limit)
  const impulse = scale(tangent, -magnitude / speed)
  for (const [node, weight] of weights) {
    const vertex = state.nodes[node]
    vertex.velocityMs = add(vertex.velocityMs, scale(impulse, weight / massesKg[node]))
  }
  return magnitude * (speed - .5 * magnitude * inverseMass)
}

/**
 * One discrete normal impulse per overlapping split-face pair, applied
 * sequentially at the centroid of its projected penetrating patch. `source`
 * maps current node indices to original indices across all releases.
 *
 * Friction is capped by the normal impulse. The all scope also considers
 * opposing exterior faces of cells with disjoint current nodes. The model
 * resolves shallow face patches, leaves penetration in place and samples
 * only the supplied state, so it can miss edge-only contacts and tunneling.
 */
export function resolveTetraContact(
  input: TetraState, laws: readonly SolidLaw[], source: readonly number[], restitution: number,
  friction = 0, scope: ContactScope = 'paired',
): {state: TetraState; contacts: number; dissipatedJ: number} {
  return prepareTetraContact(input,laws,source,restitution,friction,scope)(structuredClone(input))
}

/** Internal stepper only. Mutates velocities on the owned step result.
 * Reference masses and face connectivity stay fixed until the next split. */
export function prepareTetraContact(
  input:TetraState, laws:readonly SolidLaw[], source:readonly number[], restitution:number,
  friction = 0, scope: ContactScope = 'paired',
) {
  if (!(restitution >= 0 && restitution <= 1)) throw RangeError('restitution must be in [0,1]')
  if (!Number.isFinite(friction) || friction < 0 || friction > 1) throw RangeError('friction must be finite and in [0,1]')
  if (scope !== 'paired' && scope !== 'all') throw RangeError('Invalid tetrahedral contact scope')
  if (source.length !== input.nodes.length || [...source].some(id => !Number.isSafeInteger(id) || id < 0)) {
    throw RangeError('Invalid tetrahedral source map')
  }
  const {massesKg} = inspectTetra(input, laws)
  const {pairs, exterior} = contactFaces(input,source,scope)
  return (state:TetraState)=>applyImpulses(state,pairs,exterior,massesKg,restitution,friction)
}

function applyImpulses(
  state: TetraState, pairs: FacePair[], exterior: Map<number, Face[]>, massesKg: number[],
  restitution: number, friction: number,
) {
  let contacts = 0, dissipatedJ = 0
  for (const {a, b, patch} of contactPatches(state, pairs, exterior)) {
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
    if (friction > 0) {
      const tangentWeights = frictionWeights(state, a, b, weightsA, weightsB)
      if (tangentWeights) dissipatedJ += applyFriction(state, tangentWeights, massesKg, a.nodes[0], normal, friction * magnitude)
    }
  }
  return {state, contacts, dissipatedJ}
}
