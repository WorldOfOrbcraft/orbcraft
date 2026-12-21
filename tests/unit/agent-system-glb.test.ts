import {expect, test} from 'bun:test'
import {systemGlb} from '../../src/agent/systemGlb'
import type {SystemScene} from '../../src/agent/systemTypes'
import {readGlb} from '../../src/production/gltf'

const scene: SystemScene = {
  width: 600, height: 300, span: 120, segments: 12, background: '#010203', duration: 2.25, fps: 24,
  bodies: [
    {name: 'Planet', x: -12, y: 5, z: 40, radius: 6, color: '#80a020', vx: 4, vy: -2, vz: -50},
    {name: 'Moon', x: 16, y: -7, z: -34, radius: 2, color: '#80A020', vx: -1, vy: 3, vz: 100},
    {name: 'Star', x: 0, y: -40, z: 5, radius: 11, color: '#ff0000', vx: 0, vy: 0, vz: 0},
  ],
}

function decode(bytes: Uint8Array) {
  const {json, bin} = readGlb(bytes)
  const data = new DataView(bin.buffer, bin.byteOffset, bin.byteLength)
  function values(index: number) {
    const accessor = json.accessors[index]
    const view = json.bufferViews[accessor.bufferView]
    const components = accessor.type === 'VEC3' ? 3 : 1
    const size = accessor.componentType === 5123 ? 2 : 4
    return Array.from({length: accessor.count*components}, (_, i) => {
      const offset = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0) + i*size
      if (accessor.componentType === 5123) return data.getUint16(offset, true)
      if (accessor.componentType === 5125) return data.getUint32(offset, true)
      return data.getFloat32(offset, true)
    })
  }
  return {json, bin, values}
}

test('sampled GLB tracks keep intermediate depths and independent key times alongside linear bodies', () => {
  const tracked = {...scene.bodies[0],vx:0,vy:0,vz:0,track:[[0,-12,5,40],[0.25,1,2,400],[2.25,0,0,-450]] as [number,number,number,number][]}
  for (const bodies of [[tracked],[tracked,scene.bodies[1]]]) {
    const {json,values}=decode(systemGlb({...scene,bodies},true))
    const samplers=json.animations[0].samplers
    expect(values(samplers[0].input)).toEqual([0,0.25,2.25])
    expect(values(samplers[0].output)).toEqual([-12,5,40,1,2,400,0,0,-450])
    expect(json.cameras[0].orthographic.zfar).toBeGreaterThan(850)
    if (bodies.length>1) expect(values(samplers[1].input)).toEqual([0,2.25])
  }
})

test('static GLB keeps metre transforms, names, materials and a shared sphere', () => {
  const bytes = systemGlb(scene, false)
  const {json, bin, values} = decode(bytes)
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const jsonLength = header.getUint32(12, true)
  expect(jsonLength%4).toBe(0)
  expect(header.getUint32(16, true)).toBe(0x4e4f534a)
  expect(header.getUint32(20 + jsonLength, true)).toBe(bin.byteLength)
  expect(header.getUint32(24 + jsonLength, true)).toBe(0x004e4942)
  expect(json.buffers).toEqual([{byteLength: bin.byteLength}])
  expect(json.bufferViews.every((view: {byteOffset: number}) => view.byteOffset%4 === 0)).toBe(true)
  expect(json.animations).toBeUndefined()
  expect(json.scenes[json.scene].nodes).toEqual([0, 1, 2, 3])
  expect(json.nodes.slice(0, 3)).toEqual([
    {name: 'Planet', mesh: 0, translation: [-12, 5, 40], scale: [6, 6, 6]},
    {name: 'Moon', mesh: 0, translation: [16, -7, -34], scale: [2, 2, 2]},
    {name: 'Star', mesh: 1, translation: [0, -40, 5], scale: [11, 11, 11]},
  ])
  expect(json.meshes).toHaveLength(2)
  expect(json.meshes[0].name).toBe('Unit sphere #80a020')
  const first = json.meshes[0].primitives[0], second = json.meshes[1].primitives[0]
  expect(first.attributes).toEqual(second.attributes)
  expect(first.indices).toBe(second.indices)
  expect(json.materials[first.material].pbrMetallicRoughness.baseColorFactor[0]).toBeCloseTo(.21586, 5)
  expect(json.materials[second.material].pbrMetallicRoughness.baseColorFactor).toEqual([1, 0, 0, 1])
  expect(json.nodes[3]).toMatchObject({name: 'System camera', camera: 0})
  expect(json.nodes[3].translation.slice(0, 2)).toEqual([0, 0])
  expect(json.cameras[0]).toMatchObject({type: 'orthographic', orthographic: {xmag: 120, ymag: 60}})
  expect(json.extras.orbcraft).toMatchObject({metresPerUnit: 1, background: scene.background})
  const vertices = values(first.attributes.POSITION)
  const indices = values(first.indices)
  expect(vertices).toHaveLength(62*3)
  expect(indices).toHaveLength(120*3)
  expect(values(first.attributes.NORMAL)).toEqual(vertices)
  const vertex = (i: number) => vertices.slice(3*i, 3*i + 3)
  for (let i = 0; i < vertices.length/3; i++) expect(Math.hypot(...vertex(i))).toBeCloseTo(1, 6)
  for (let i = 0; i < indices.length; i += 3) {
    const a = vertex(indices[i])
    const [u, v, w] = vertex(indices[i + 1]).map((component, axis) => component - a[axis])
    const [x, y, z] = vertex(indices[i + 2]).map((component, axis) => component - a[axis])
    expect((v*z - w*y)*a[0] + (w*x - u*z)*a[1] + (u*y - v*x)*a[2]).toBeGreaterThan(0)
  }
})

test('animated GLB uses two shared time keys with per-body LINEAR translation and depth coverage', () => {
  const {json, values} = decode(systemGlb(scene, true))
  const {samplers, channels} = json.animations[0]
  expect(channels).toHaveLength(scene.bodies.length)
  const time = samplers[0].input
  expect(values(time)).toEqual([0, scene.duration])
  expect(json.accessors[time]).toMatchObject({min: [0], max: [scene.duration]})
  const {znear, zfar} = json.cameras[0].orthographic
  const [, , cameraZ] = json.nodes[scene.bodies.length].translation
  expect(znear).toBeGreaterThan(0)
  scene.bodies.forEach((body, i) => {
    const channel = channels[i], sampler = samplers[channel.sampler]
    expect(channel.target).toEqual({node: i, path: 'translation'})
    expect(sampler).toMatchObject({input: time, interpolation: 'LINEAR'})
    const start = [body.x, body.y, body.z]
    const end = start.map((value, axis) => value + [body.vx, body.vy, body.vz][axis]*scene.duration)
    expect(values(sampler.output)).toEqual([...start, ...end])
    expect(cameraZ - Math.max(start[2], end[2]) - body.radius).toBeGreaterThan(znear)
    expect(cameraZ - Math.min(start[2], end[2]) + body.radius).toBeLessThan(zfar)
  })
})

test('high tessellation uses 32-bit indices without wraparound', () => {
  const {json, values} = decode(systemGlb({...scene, segments: 384}, false))
  const primitive = json.meshes[0].primitives[0]
  const count = json.accessors[primitive.attributes.POSITION].count
  expect(json.accessors[primitive.indices].componentType).toBe(5125)
  expect(values(primitive.indices)).toContain(count - 1)
})
