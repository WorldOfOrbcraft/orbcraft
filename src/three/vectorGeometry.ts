import {centralAngle, greatCircleInterpolator, interpolateGreatCircle} from '../core/sphereMath'
import type {LonLat} from '../core/types'
import type {Position} from '../core/geojson'
import type {Vector3} from 'three'

// A half turn has no unique short arc. Match the navigation convention and
// choose a stable plane even at the poles. Near-coincident edges need no via.
function via(a: Position): LonLat {return Math.abs(a[1]) < 45 ? [0, 90] : [0, 0]}

export function sampleVectorLine(points: Position[], project: (p: Position) => Vector3) {
  const positions: Vector3[] = []
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i]
    positions.push(project(a))
    const steps = Math.ceil(centralAngle(a, b) / .025)
    if (steps <= 1) continue
    const at = greatCircleInterpolator(a, b, via(a))
    for (let j = 1; j < steps; j++) positions.push(project(at(j / steps)))
  }
  if (points.length) positions.push(project(points[points.length - 1]))
  return positions
}

// Compile the two subdivision levels once. Fifteen unique surface samples
// produce the original 48 non-indexed vertices in the same triangle order.
function subdivision() {
  const edges: [number, number][] = [], order: number[] = []
  function mid(a: number, b: number) {
    const index = edges.findIndex(([u,v]) => (u === a && v === b) || (u === b && v === a))
    return index < 0 ? edges.push([a,b]) + 2 : index + 3
  }
  function split(a: number, b: number, c: number, level: number) {
    if (!level) {order.push(a,b,c); return}
    const ab = mid(a,b), bc = mid(b,c), ca = mid(c,a)
    split(a,ab,ca,level-1); split(ab,b,bc,level-1)
    split(ca,bc,c,level-1); split(ab,bc,ca,level-1)
  }
  split(0,1,2,2)
  return {edges, order}
}
const {edges, order} = subdivision()

export function sampleVectorTriangles(xy: number[], triangles: number[], project: (p: Position) => Vector3) {
  const vertices = new Float32Array(triangles.length * order.length)
  const points: LonLat[] = [], samples: Vector3[] = []
  let cursor = 0
  for (let i = 0; i < triangles.length; i += 3) {
    for (let j = 0; j < 3; j++) {
      const k = 2 * triangles[i + j]
      points[j] = [xy[k], xy[k + 1]]
    }
    for (let j = 0; j < edges.length; j++) {
      const [u,v] = edges[j], a = points[u], b = points[v]
      const p = interpolateGreatCircle(a,b,.5)
      points[j + 3] = Number.isFinite(p[0]) ? p :
        centralAngle(a,b) < 1e-15 ? a : greatCircleInterpolator(a,b,via(a))(.5)
    }
    for (let j = 0; j < points.length; j++) samples[j] = project(points[j])
    for (const k of order) {
      const v = samples[k]
      vertices[cursor++] = v.x; vertices[cursor++] = v.y; vertices[cursor++] = v.z
    }
  }
  return vertices
}
