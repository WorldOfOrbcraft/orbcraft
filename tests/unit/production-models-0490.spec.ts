import {expect, test} from 'bun:test'
import {prepare} from '../../src/production'
import {readGlb} from '../../src/production/gltf'
import {gltfDisplacement} from '../../src/production/gltfDisplacement'
import {png} from '../../src/production/png'
import {gravitySnapshot, orbitalSnapshot, snapshotGlb} from '../../src/production/snapshot'
import {advanceGravity} from '../../src/simulation/gravity'

const floats = (glb: ReturnType<typeof readGlb>, accessor: number) => {
  const a = glb.json.accessors[accessor], v = glb.json.bufferViews[a.bufferView]
  const size = {VEC2: 2, VEC3: 3, VEC4: 4, SCALAR: 1}[a.type as string]!
  return new Float32Array(glb.bin.slice(v.byteOffset, v.byteOffset + 4*size*a.count).buffer)
}
const image = (glb: ReturnType<typeof readGlb>, index: number) => {
  const v = glb.json.bufferViews[glb.json.images[index].bufferView]
  return glb.bin.subarray(v.byteOffset, v.byteOffset + v.byteLength)
}

test('a displaced planet carries textures and a 16-bit height map with its mapping', () => {
  const scene = prepare({segments: 48, seed: 5, exaggeration: 20})
  const before = Array.from(scene.mesh.positions)
  const mesh = readGlb(gltfDisplacement(scene, {encode: png, encodeHeight: png, mode: 'mesh'}))
  const flat = gltfDisplacement(scene, {encode: png, encodeHeight: png, mode: 'texture'})
  const texture = readGlb(flat)
  expect(Array.from(scene.mesh.positions)).toEqual(before)
  expect(texture.json.images.map((i: {name: string}) => i.name)).toEqual(['albedo', 'normal', 'orm', 'height'])
  const height = image(texture, 3)
  expect(height[24]).toBe(16)
  expect(height[25]).toBe(0)
  const d = texture.json.materials[0].extras.displacement
  expect(d).toMatchObject({texture: 3, bits: 16, noData: 0, clampBelowM: 0})
  const h = texture.json.extras.heightTexture
  expect(d.scaleM).toBeCloseTo(20*(h.maxM - h.minM), 6)
  // Texture mode sits on the reference sphere; mesh mode is displaced by up to exaggeration × relief.
  const r = scene.settings.radiusM
  const radii = (glb: ReturnType<typeof readGlb>) => { const p = floats(glb, 0); return Array.from({length: p.length/3}, (_, i) => Math.hypot(p[3*i], p[3*i + 1], p[3*i + 2])) }
  for (const v of radii(texture)) expect(Math.abs(v - r)/r).toBeLessThan(1e-6)
  const lifted = radii(mesh)
  expect(Math.max(...lifted)).toBeGreaterThan(r*(1 + 1e-6))
  expect(Math.max(...lifted) - r).toBeLessThanOrEqual(d.biasM + d.scaleM + r*1e-6)
  expect(Buffer.from(gltfDisplacement(scene, {encode: png, encodeHeight: png, mode: 'texture'})).equals(Buffer.from(flat))).toBe(true)
})

test('a gravity snapshot rebases, scales and swaps axes into glTF', () => {
  const sunMu = 1.32712440018e20, au = 1.495978707e11
  const v = Math.sqrt(sunMu/au)
  const start = [{mu: sunMu, positionM: [0, 0, 0] as [number, number, number], velocityMps: [0, 0, 0] as [number, number, number]},
    {mu: 3.986004418e14, positionM: [au, 0, 0] as [number, number, number], velocityMps: [0, v, 0] as [number, number, number]}]
  const later = advanceGravity(start, 3600, 24)
  const snap = gravitySnapshot(later, {timeS: 86400, frame: 'heliocentric-ecliptic', data: 'illustrative', ids: ['sun', 'earth'],
    radiiM: [6.957e8, 6.371e6], colors: ['#ffcc33', '#3366cc'], source: 'two-body test'})
  expect(snap.bodies![0].massKg).toBe(sunMu/6.6743e-11)
  const glb = readGlb(snapshotGlb({...snap, trails: [{id: 'earth', pointsM: [start[1].positionM, later[1].positionM]}],
    particles: {positionsM: [au, 0, 1e9, -au, 0, 0], colors: [255, 0, 0, 0, 255, 0]}}, {origin: 'sun', unitM: 1e9}))
  expect(glb.json.extensionsUsed).toEqual(['KHR_materials_unlit'])
  expect(glb.json.extras).toMatchObject({timeS: 86400, frame: 'heliocentric-ecliptic', data: 'illustrative', unitM: 1e9, bodies: 2, particles: 2, trails: 1})
  const [sun, earth, particles, trail] = glb.json.nodes
  expect(sun.name).toBe('sun')
  expect(sun.translation).toEqual([0, 0, 0])
  expect(sun.scale[0]).toBeCloseTo(.6957, 6)
  // (x, y, z) → (x, z, −y)
  expect(earth.translation[0]).toBeCloseTo((later[1].positionM[0] - later[0].positionM[0])/1e9, 9)
  expect(earth.translation[1]).toBeCloseTo((later[1].positionM[2] - later[0].positionM[2])/1e9, 9)
  expect(earth.translation[2]).toBeCloseTo(-(later[1].positionM[1] - later[0].positionM[1])/1e9, 9)
  expect(glb.json.meshes[particles.mesh].primitives[0].mode).toBe(0)
  expect(glb.json.meshes[trail.mesh].primitives[0].mode).toBe(3)
  const p = floats(glb, glb.json.meshes[particles.mesh].primitives[0].attributes.POSITION)
  const o = later[0].positionM
  expect(p[0]).toBeCloseTo((au - o[0])/1e9, 4)
  expect(p[1]).toBeCloseTo((1e9 - o[2])/1e9, 4)
  expect(p[2]).toBeCloseTo(o[1]/1e9, 4)
  expect(snapshotGlb(snap, {origin: 'sun', unitM: 1e9})).toEqual(snapshotGlb(snap, {origin: 'sun', unitM: 1e9}))
})

test('collision bodies convert units and invalid snapshots fail clearly', () => {
  const snap = orbitalSnapshot([{id: 1, x: 1, y: 2, vx: 0, vy: 1, radius: .1, mass: 2}] as never, {timeS: 0, frame: 'sim', data: 'illustrative', metresPerUnit: 1000, kilogramsPerUnit: 5})
  expect(snap.bodies![0]).toMatchObject({id: '1', positionM: [1000, 2000, 0], radiusM: 100, massKg: 10})
  expect(() => snapshotGlb({timeS: 0, frame: 'x', data: 'illustrative'})).toThrow('bodies, particles or trails')
  expect(() => snapshotGlb({timeS: 0, frame: 'x', data: 'guess' as never, bodies: []})).toThrow('data class')
  expect(() => snapshotGlb({...snap, bodies: [...snap.bodies!, snap.bodies![0]]})).toThrow('unique')
  expect(() => snapshotGlb(snap, {origin: 'nowhere'})).toThrow('Unknown origin')
})
