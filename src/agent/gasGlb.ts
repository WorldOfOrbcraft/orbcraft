import type {GasSurfaceParameters} from '../procedural/gasSurface'
import {packGlb, type GlbBlock} from '../production/models'

/** A unit sphere with a north-up equirectangular PNG, and an optional equatorial ring. */
export function gasGlb(params: GasSurfaceParameters, png: Uint8Array, segments: number): Uint8Array {
  if (!Number.isInteger(segments) || segments < 4 || segments > 1024) throw RangeError('segments must be an integer from 4 to 1024')
  const rows = Math.max(2, Math.floor(segments / 2)), width = segments + 1
  const count = width * (rows + 1)
  const positions = new Float32Array(count * 3), normals = new Float32Array(count * 3), uvs = new Float32Array(count * 2)
  for (let row = 0; row <= rows; row++) {
    const lat = Math.PI * (0.5 - row / rows), y = Math.sin(lat), r = Math.cos(lat)
    for (let col = 0; col <= segments; col++) {
      const lon = Math.PI * (2 * col / segments - 1), k = row * width + col
      positions.set([r * Math.cos(lon), y, -r * Math.sin(lon)], k * 3)
      normals.set(positions.subarray(k * 3, k * 3 + 3), k * 3)
      uvs.set([col / segments, row / rows], k * 2)
    }
  }
  const indices = new Uint32Array(6 * segments * (rows - 1))
  let at = 0
  for (let row = 0; row < rows; row++) for (let col = 0; col < segments; col++) {
    const a = row * width + col, b = a + 1, c = a + width, d = c + 1
    if (row > 0) { indices[at++] = a; indices[at++] = c; indices[at++] = b }
    if (row + 1 < rows) { indices[at++] = b; indices[at++] = c; indices[at++] = d }
  }
  const blocks: GlbBlock[] = [], accessors: Record<string, unknown>[] = []
  function add(data: ArrayBufferView, componentType: number, type: string, size: number, target: number, bounds?: {min: number[]; max: number[]}) {
    const bufferView = blocks.push({data, target}) - 1
    return accessors.push({bufferView, componentType, count: data.byteLength / size, type, ...bounds}) - 1
  }
  function bounds(data: Float32Array) {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
    for (let i = 0; i < data.length; i++) { min[i % 3] = Math.min(min[i % 3], data[i]); max[i % 3] = Math.max(max[i % 3], data[i]) }
    return {min, max}
  }
  const p = add(positions, 5126, 'VEC3', 12, 34962, bounds(positions))
  const n = add(normals, 5126, 'VEC3', 12, 34962)
  const uv = add(uvs, 5126, 'VEC2', 8, 34962)
  const idx = add(indices, 5125, 'SCALAR', 4, 34963)
  const primitives: Record<string, unknown>[] = [{attributes: {POSITION: p, NORMAL: n, TEXCOORD_0: uv}, indices: idx, material: 0}]
  const materials: Record<string, unknown>[] = [{name: 'gas surface', pbrMetallicRoughness: {baseColorTexture: {index: 0}, metallicFactor: 0, roughnessFactor: 1}}]
  if (params.gasRingsEnabled) {
    const inner = params.gasRingInner, outer = params.gasRingOuter
    if (!Number.isFinite(inner) || !Number.isFinite(outer) || inner <= 0 || outer <= inner) throw RangeError('Invalid gas ring radii')
    const rp = new Float32Array((segments + 1) * 6), rn = new Float32Array(rp.length), ri = new Uint32Array(segments * 6)
    for (let col = 0; col <= segments; col++) {
      const angle = 2 * Math.PI * col / segments, x = Math.cos(angle), z = -Math.sin(angle), k = col * 6
      rp.set([inner*x, 0, inner*z, outer*x, 0, outer*z], k)
      rn.set([0, 1, 0, 0, 1, 0], k)
      if (col < segments) ri.set([2*col, 2*col+1, 2*col+2, 2*col+1, 2*col+3, 2*col+2], col * 6)
    }
    const rpos = add(rp, 5126, 'VEC3', 12, 34962, bounds(rp))
    const rnorm = add(rn, 5126, 'VEC3', 12, 34962), ridx = add(ri, 5125, 'SCALAR', 4, 34963)
    primitives.push({attributes: {POSITION: rpos, NORMAL: rnorm}, indices: ridx, material: 1})
    const linear = (c: number) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    materials.push({name: 'gas rings', doubleSided: true, alphaMode: 'BLEND', pbrMetallicRoughness: {
      baseColorFactor: [...params.gasRingColor.map(linear), params.gasRingOpacity], metallicFactor: 0, roughnessFactor: 1,
    }})
  }
  const image = blocks.push({data: png}) - 1
  return packGlb({asset: {version: '2.0', generator: 'Orbcraft'}, scene: 0, scenes: [{nodes: [0]}], nodes: [{mesh: 0}],
    meshes: [{primitives}], materials, accessors, images: [{bufferView: image, mimeType: 'image/png'}],
    samplers: [{magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 33071}], textures: [{sampler: 0, source: 0}],
  }, blocks)
}
