import type {Production} from '../production/scene'
import {stl} from '../production/stl'
import {AgentFault, type AgentData} from './contracts'

const stlHeaderBytes = 84
const stlTriangleBytes = 50

interface Measure {
  min: [number, number, number]
  max: [number, number, number]
  dimensions: [number, number, number]
  longest: number
  vertices: number
  faces: number
}

/** Validates the mesh and returns its body-fixed axis-aligned bounds in the source metres. */
function measure(scene: Production): Measure {
  const {positions, indices} = scene.mesh
  if (positions.length % 3 || positions.length < 9) throw new AgentFault('invalid_input', 'Model needs whole 3D vertices')
  if (indices.length % 3 || indices.length < 3) throw new AgentFault('invalid_input', 'Model needs whole triangles')
  const vertices = positions.length/3, faces = indices.length/3
  const min: [number, number, number] = [Infinity, Infinity, Infinity], max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < positions.length; i++) {
    const value = positions[i]
    if (!Number.isFinite(value)) throw new AgentFault('invalid_input', 'Model has a non-finite vertex')
    const axis = i % 3
    if (value < min[axis]) min[axis] = value
    if (value > max[axis]) max[axis] = value
  }
  for (let i = 0; i < indices.length; i++) {
    if (indices[i] >= vertices) throw new AgentFault('invalid_input', 'Model index ' + indices[i] + ' is out of range')
  }
  const dimensions: [number, number, number] = [max[0]-min[0], max[1]-min[1], max[2]-min[2]]
  return {min, max, dimensions, longest: Math.max(...dimensions), vertices, faces}
}

/** Describes the source mesh in metres without changing the scene. Bounds use body-fixed coordinates. */
export function modelSummary(scene: Production): Record<string,unknown> {
  const {min, max, dimensions, longest, vertices, faces} = measure(scene)
  return {
    sourceUnit: 'm',
    minM: min,
    maxM: max,
    dimensionsM: dimensions,
    longestM: longest,
    vertices,
    faces,
    stlBytes: stlHeaderBytes + faces*stlTriangleBytes,
  }
}

/**
 * Binary STL scaled so the longest dimension of the body equals `sizeMm`. The coordinate origin is the
 * body-fixed origin, unshifted; the source scene is read only. Triangles keep their index winding.
 */
export function printStl(scene: Production, sizeMm: number): {bytes: Uint8Array, details: Record<string,unknown>} {
  if (typeof sizeMm !== 'number' || !Number.isFinite(sizeMm) || sizeMm < 1 || sizeMm > 2000) {
    throw new AgentFault('invalid_input', 'sizeMm must be a finite number from 1 to 2000')
  }
  const {dimensions, longest, faces} = measure(scene)
  if (!dimensions.every(d => d > 0) || !(longest > 0)) throw new AgentFault('invalid_input', 'Model has a degenerate size')
  const {positions, indices} = scene.mesh
  for (let i = 0; i < indices.length; i += 3) {
    const a = 3*indices[i], b = 3*indices[i+1], c = 3*indices[i+2]
    const u = positions[b]-positions[a], v = positions[b+1]-positions[a+1], w = positions[b+2]-positions[a+2]
    const l = positions[c]-positions[a], m = positions[c+1]-positions[a+1], k = positions[c+2]-positions[a+2]
    const area = Math.hypot(v*k-w*m, w*l-u*k, u*m-v*l)
    if (!(area > 0)) throw new AgentFault('invalid_input', 'Model has a degenerate triangle ' + i/3)
  }
  const unitsPerMetre = sizeMm/longest
  if (!Number.isFinite(unitsPerMetre) || unitsPerMetre <= 0) throw new AgentFault('invalid_input', 'Model scale is out of range')
  const bytes = stl(scene, unitsPerMetre)
  const details: AgentData = {
    unit: 'mm',
    sizeMm,
    dimensionsMm: dimensions.map(d => d*unitsPerMetre),
    unitsPerMetre,
    triangles: faces,
    bytes: bytes.length,
    origin: 'body-fixed origin, unshifted',
  }
  return {bytes, details}
}
