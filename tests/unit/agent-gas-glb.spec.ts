import {expect, test} from 'bun:test'
import {gasGlb} from '../../src/agent/gasGlb'
import type {GasSurfaceParameters} from '../../src/procedural/gasSurface'
import {readGlb} from '../../src/production/gltf'

const params = {gasRingsEnabled: false, gasRingInner: 1.2, gasRingOuter: 2, gasRingOpacity: 0.4, gasRingColor: [0.5, 0.25, 1]} as GasSurfaceParameters
const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1])
function data(g: ReturnType<typeof readGlb>, index: number) {
  const a = g.json.accessors[index], v = g.json.bufferViews[a.bufferView]
  return a.componentType === 5125 ? new Uint32Array(g.bin.slice(v.byteOffset, v.byteOffset + v.byteLength).buffer)
    : new Float32Array(g.bin.slice(v.byteOffset, v.byteOffset + v.byteLength).buffer)
}

test('embeds the PNG and maps a north-up equirectangular texture onto an outward sphere', () => {
  const g = readGlb(gasGlb(params, png, 8)), primitive = g.json.meshes[0].primitives[0]
  const image = g.json.bufferViews[g.json.images[0].bufferView]
  expect(g.bin.slice(image.byteOffset, image.byteOffset + image.byteLength)).toEqual(png)
  expect(g.json.samplers[0]).toMatchObject({wrapS: 10497, wrapT: 33071})
  const p = data(g, primitive.attributes.POSITION), n = data(g, primitive.attributes.NORMAL), uv = data(g, primitive.attributes.TEXCOORD_0)
  const vertex = (row: number, col: number) => (row * 9 + col)
  const north = vertex(0, 4), zero = vertex(2, 4), east = vertex(2, 6), seam = vertex(2, 0)
  expect(p[north*3+1]).toBe(1)
  expect(p[zero*3]).toBeCloseTo(1); expect(p[east*3+2]).toBeCloseTo(-1)
  expect(uv[zero*2]).toBe(0.5); expect(uv[zero*2+1]).toBe(0.5)
  expect(uv[seam*2]).toBe(0); expect(uv[(seam+8)*2]).toBe(1)
  expect(p[seam*3]).toBeCloseTo(p[(seam+8)*3]); expect(n).toEqual(p)
  const indices = data(g, primitive.indices), a = indices[3], b = indices[4], c = indices[5]
  const sub = (i: number, j: number) => [0,1,2].map(k => p[3*i+k]-p[3*j+k])
  const ab = sub(b,a), ac = sub(c,a), cross = [ab[1]*ac[2]-ab[2]*ac[1], ab[2]*ac[0]-ab[0]*ac[2], ab[0]*ac[1]-ab[1]*ac[0]]
  expect(cross.reduce((s, v, k) => s + v*p[3*a+k], 0)).toBeGreaterThan(0)
  expect(g.json.meshes[0].primitives).toHaveLength(1)
})

test('adds a double-sided translucent annulus with linearized sRGB color', () => {
  const g = readGlb(gasGlb({...params, gasRingsEnabled: true}, png, 8)), ring = g.json.meshes[0].primitives[1]
  const p = data(g, ring.attributes.POSITION), n = data(g, ring.attributes.NORMAL)
  expect(p[0]).toBeCloseTo(1.2); expect(p[3]).toBe(2); expect(n[1]).toBe(1)
  const material = g.json.materials[ring.material]
  expect(material).toMatchObject({doubleSided: true, alphaMode: 'BLEND'})
  expect(material.pbrMetallicRoughness.baseColorFactor[0]).toBeCloseTo(0.214041)
  expect(material.pbrMetallicRoughness.baseColorFactor[3]).toBe(0.4)
  expect(() => gasGlb({...params, gasRingsEnabled: true, gasRingOuter: 1}, png, 8)).toThrow()
})
