import {expect, test} from 'bun:test'
import {systemGlb} from '../../src/agent/systemGlb'
import type {SystemBody, SystemScene} from '../../src/agent/systemTypes'
import {readGlb} from '../../src/production/gltf'

const body: SystemBody = {name: 'Legacy', color: '#80a020', radius: 2, x: 1, y: 2, z: 3, vx: 1, vy: 0, vz: 0}
const scene: SystemScene = {
  width: 120, height: 80, span: 30, segments: 4, background: '#010203', duration: 2, fps: 24,
  bodies: [
    body,
    {...body, name: 'Parent', endS: 0.75},
    {...body, name: 'Fragment', startS: 0.75, endS: 1.1, track: [[0, 1, 2, 3], [0.75, 5, 6, 7], [2, 8, 9, 10]]},
    {...body, name: 'Survivor', startS: 1.1},
    {...body, name: 'Expires at end', endS: 2},
  ],
}

test('animated GLB switches scale at lifetime boundaries independently of translation', () => {
  const {json, bin} = readGlb(systemGlb(scene, true))
  const data = new DataView(bin.buffer, bin.byteOffset, bin.byteLength)
  const {channels, samplers} = json.animations[0]
  const values = (index: number, type: 'SCALAR' | 'VEC3') => {
    const accessor = json.accessors[index]
    expect(accessor).toMatchObject({type, componentType: 5126})
    const view = json.bufferViews[accessor.bufferView]
    const offset = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0)
    return Array.from({length: accessor.count*(type === 'VEC3' ? 3 : 1)}, (_, i) => data.getFloat32(offset + 4*i, true))
  }
  const samplerFor = (node: number, path: string) => {
    const channel = channels.find((entry: {target: {node: number; path: string}}) => entry.target.node === node && entry.target.path === path)
    expect(channel).toBeDefined()
    return samplers[channel.sampler]
  }
  const expected = [
    {times: [0, 0.75, 2], scales: [2, 0, 0]},
    {times: [0, 0.75, Math.fround(1.1), 2], scales: [0, 2, 0, 0]},
    {times: [0, Math.fround(1.1), 2], scales: [0, 2, 2]},
    {times: [0, 2], scales: [2, 0]},
  ]
  expect(channels).toHaveLength(scene.bodies.length + expected.length)
  expect(channels.filter((channel: {target: {node: number}}) => channel.target.node === 0)).toEqual([
    {sampler: 0, target: {node: 0, path: 'translation'}},
  ])
  expected.forEach(({times, scales}, index) => {
    const node = index + 1
    const sampler = samplerFor(node, 'scale')
    const uniformScale = (value: number) => [value, value, value]
    expect(sampler.interpolation).toBe('STEP')
    expect(json.accessors[sampler.input]).toMatchObject({min: [0], max: [scene.duration]})
    expect(values(sampler.input, 'SCALAR')).toEqual(times)
    expect(values(sampler.output, 'VEC3')).toEqual(scales.flatMap(uniformScale))
    expect(json.nodes[node].scale).toEqual(uniformScale(scales[0]))
  })
  const translation = samplerFor(2, 'translation')
  expect(translation.interpolation).toBe('LINEAR')
  expect(values(translation.input, 'SCALAR')).toEqual([0, 0.75, 2])
  expect(values(translation.output, 'VEC3')).toEqual([1, 2, 3, 5, 6, 7, 8, 9, 10])
})

test('static GLB drops future bodies and keeps the camera when all bodies are inactive', () => {
  const {json} = readGlb(systemGlb(scene, false))
  expect(json.nodes.map((node: {name: string}) => node.name)).toEqual(['Legacy', 'Parent', 'Expires at end', 'System camera'])
  expect(json.animations).toBeUndefined()

  const future = {...scene, bodies: [{...body, startS: 1}]}
  const empty = readGlb(systemGlb(future, false)).json
  expect(empty.scenes[empty.scene].nodes).toEqual([0])
  expect(empty.nodes).toEqual([expect.objectContaining({name: 'System camera', camera: 0})])
  expect(empty.meshes).toBeUndefined()
  expect(empty.materials).toBeUndefined()
})

test('explicitly starting at zero without an end produces the legacy GLB', () => {
  const legacy = {...scene, bodies: [body]}
  const explicit = {...scene, bodies: [{...body, startS: 0}]}
  for (const animated of [false, true]) {
    expect(systemGlb(explicit, animated)).toEqual(systemGlb(legacy, animated))
  }
})
