import {expect, test} from 'bun:test'
import {AgentFault} from '../../src/agent/contracts'
import {modelSummary, printStl} from '../../src/agent/modelScale'
import {prepare, type Production} from '../../src/production/scene'

const planet = prepare({segments: 32, radiusM: 1000})

function clone(scene: Production): Production {
  return {...scene, settings: {...scene.settings}, mesh: {
    positions: scene.mesh.positions.slice(), normals: scene.mesh.normals.slice(),
    colors: scene.mesh.colors.slice(), indices: scene.mesh.indices.slice(),
  }}
}

function flat(positions: number[], indices: number[], base: Production = planet): Production {
  return {...base, mesh: {
    positions: Float32Array.from(positions), normals: new Float32Array(positions.length),
    colors: new Uint8Array(positions.length), indices: Uint32Array.from(indices),
  }}
}

function decode(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const count = view.getUint32(80, true)
  const triangles = Array.from({length: count}, (_, t) => {
    const at = 84 + t*50
    const f = (k: number) => view.getFloat32(at + 4*k, true)
    return {
      normal: [f(0), f(1), f(2)],
      vertices: [[f(3), f(4), f(5)], [f(6), f(7), f(8)], [f(9), f(10), f(11)]],
    }
  })
  return {count, triangles}
}

const fault = (fn: () => unknown, pattern: RegExp) => {
  try { fn() } catch (error) {
    expect(error).toBeInstanceOf(AgentFault)
    expect((error as AgentFault).code).toBe('invalid_input')
    expect((error as Error).message).toMatch(pattern)
    return
  }
  throw Error('Expected a fault for ' + pattern)
}

test('summary reports the source bounds, counts and binary size in metres', () => {
  const summary = modelSummary(planet)
  const p = planet.mesh.positions
  const min = [0, 1, 2].map(a => Math.min(...Array.from({length: p.length/3}, (_, v) => p[v*3 + a])))
  const max = [0, 1, 2].map(a => Math.max(...Array.from({length: p.length/3}, (_, v) => p[v*3 + a])))
  expect(summary.sourceUnit).toBe('m')
  expect(summary.minM).toEqual(min)
  expect(summary.maxM).toEqual(max)
  const dims = max.map((m, a) => m - min[a])
  expect(summary.dimensionsM).toEqual(dims)
  expect(summary.longestM).toBe(Math.max(...dims))
  expect(summary.vertices).toBe(p.length/3)
  expect(summary.faces).toBe(planet.mesh.indices.length/3)
  expect(summary.stlBytes).toBe(84 + 50*(planet.mesh.indices.length/3))
  expect(JSON.parse(JSON.stringify(summary))).toEqual(summary)
})

test('binary STL has the exact header, triangle count, zero attributes and length', () => {
  const {bytes, details} = printStl(planet, 40)
  const faces = planet.mesh.indices.length/3
  expect(bytes.length).toBe(84 + 50*faces)
  expect(details.bytes).toBe(bytes.length)
  expect(details.triangles).toBe(faces)
  expect([...bytes.subarray(0, 80)].every(b => b === 0)).toBe(true)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  expect(view.getUint32(80, true)).toBe(faces)
  for (let t = 0; t < faces; t++) expect(view.getUint16(84 + 50*t + 48, true)).toBe(0)
})

test('scaled coordinates are the source metres times unitsPerMetre, in index order', () => {
  const {bytes, details} = printStl(planet, 40)
  const k = details.unitsPerMetre as number
  const {triangles} = decode(bytes)
  triangles.forEach((tri, t) => tri.vertices.forEach((vertex, corner) => {
    const v = planet.mesh.indices[3*t + corner]*3
    for (let axis = 0; axis < 3; axis++) {
      expect(vertex[axis]).toBe(Math.fround(planet.mesh.positions[v + axis]*k))
    }
  }))
})

test('longest dimension equals the requested millimetres and metadata matches the bytes', () => {
  for (const sizeMm of [1, 40, 2000]) {
    const {bytes, details} = printStl(planet, sizeMm)
    const {triangles} = decode(bytes)
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
    for (const tri of triangles) for (const vertex of tri.vertices) for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a], vertex[a]); hi[a] = Math.max(hi[a], vertex[a])
    }
    const decoded = hi.map((h, a) => h - lo[a])
    expect(Math.abs(Math.max(...decoded) - sizeMm)/sizeMm).toBeLessThan(1e-6)
    expect(details.unit).toBe('mm')
    expect(details.sizeMm).toBe(sizeMm)
    expect(details.unitsPerMetre).toBe(sizeMm/(modelSummary(planet).longestM as number))
    const dimensionsMm = details.dimensionsMm as number[]
    dimensionsMm.forEach((d, a) => expect(Math.abs(d - decoded[a])).toBeLessThan(1e-4))
  }
})

test('stored normals are unit length and agree with the triangle winding', () => {
  const {bytes} = printStl(planet, 100)
  for (const {normal, vertices} of decode(bytes).triangles) {
    expect(Math.abs(Math.hypot(...normal) - 1)).toBeLessThan(1e-5)
    const [a, b, c] = vertices
    const u = [b[0]-a[0], b[1]-a[1], b[2]-a[2]], v = [c[0]-a[0], c[1]-a[1], c[2]-a[2]]
    const cross = [u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0]]
    const length = Math.hypot(...cross)
    for (let axis = 0; axis < 3; axis++) expect(Math.abs(normal[axis] - cross[axis]/length)).toBeLessThan(1e-4)
  }
})

test('printing is deterministic and scales linearly with sizeMm', () => {
  const first = printStl(planet, 10), second = printStl(planet, 10)
  expect(second.bytes).toEqual(first.bytes)
  const doubled = decode(printStl(planet, 20).bytes).triangles[0].vertices[0]
  const base = decode(first.bytes).triangles[0].vertices[0]
  for (let a = 0; a < 3; a++) expect(Math.abs(doubled[a] - 2*base[a])).toBeLessThan(1e-4)
})

test('invalid sizeMm values are rejected as invalid_input faults', () => {
  for (const bad of [0, 0.999, 2000.001, -1, NaN, Infinity, -Infinity, '10', null, undefined]) {
    fault(() => printStl(planet, bad as number), /sizeMm/)
  }
  expect(printStl(planet, 1).details.sizeMm).toBe(1)
  expect(printStl(planet, 2000).details.sizeMm).toBe(2000)
})

test('a flat mesh is summarised but refused for printing as a degenerate size', () => {
  const flatPlane = flat([0, 0, 0, 1, 0, 0, 0, 1, 0], [0, 1, 2])
  const summary = modelSummary(flatPlane)
  expect(summary.dimensionsM).toEqual([1, 1, 0])
  fault(() => printStl(flatPlane, 10), /degenerate size/)
})

test('degenerate triangles and bad indices are rejected', () => {
  const tetra = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]
  fault(() => printStl(flat(tetra, [0, 1, 1]), 10), /degenerate triangle 0/)
  fault(() => printStl(flat(tetra, [0, 1, 2, 0, 1, 9]), 10), /out of range/)
  fault(() => modelSummary(flat(tetra, [0, 1, 9])), /out of range/)
  fault(() => printStl(flat(tetra, []), 10), /whole triangles/)
  fault(() => modelSummary(flat(tetra.slice(0, 10), [0, 1, 2])), /whole 3D vertices/)
  fault(() => modelSummary(flat([0, 0, 0, 1, NaN, 0, 0, 1, 0], [0, 1, 2])), /non-finite/)
  fault(() => printStl(flat([0, 0, 0, 1, Infinity, 0, 0, 1, 0], [0, 1, 2]), 10), /non-finite/)
})

test('the source scene and its arrays are not mutated', () => {
  const scene = clone(planet)
  const before = clone(scene)
  const summary = modelSummary(scene)
  const {bytes} = printStl(scene, 25)
  expect(scene.mesh.positions).toEqual(before.mesh.positions)
  expect(scene.mesh.normals).toEqual(before.mesh.normals)
  expect(scene.mesh.colors).toEqual(before.mesh.colors)
  expect(scene.mesh.indices).toEqual(before.mesh.indices)
  expect(scene.settings).toEqual(before.settings)
  expect(bytes.buffer).not.toBe(scene.mesh.positions.buffer)
  expect(JSON.stringify(summary)).toBe(JSON.stringify(modelSummary(scene)))
})
