import {parseHex} from '../production/color'
import {packGlb, type GlbBlock} from '../production/models'
import {activeAt} from './systemMotion'
import type {SystemScene} from './systemTypes'

function unitSphere(segments: number) {
  const rows = Math.max(2, Math.ceil(segments/2))
  const count = 2 + segments*(rows - 1)
  const positions = new Float32Array(count*3)
  const indices = count <= 0xffff ? new Uint16Array(6*(count - 2)) : new Uint32Array(6*(count - 2))
  const south = count - 1
  positions[1] = 1
  positions[south*3 + 1] = -1

  for (let row = 1; row < rows; row++) {
    const latitude = Math.PI*row/rows
    const y = Math.cos(latitude), horizontal = Math.sin(latitude)
    for (let col = 0; col < segments; col++) {
      const longitude = 2*Math.PI*col/segments
      const offset = (1 + (row - 1)*segments + col)*3
      positions[offset] = horizontal*Math.sin(longitude)
      positions[offset + 1] = y
      positions[offset + 2] = horizontal*Math.cos(longitude)
    }
  }

  let index = 0
  const triangle = (a: number, b: number, c: number) => {
    indices[index++] = a
    indices[index++] = b
    indices[index++] = c
  }
  for (let col = 0; col < segments; col++) {
    const next = (col + 1)%segments
    triangle(0, 1 + col, 1 + next)
    for (let row = 0; row < rows - 2; row++) {
      const upper = 1 + row*segments, lower = upper + segments
      triangle(upper + col, lower + col, upper + next)
      triangle(upper + next, lower + col, lower + next)
    }
    const last = south - segments
    triangle(last + col, south, last + next)
  }

  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < positions.length; i++) {
    const axis = i%3
    min[axis] = Math.min(min[axis], positions[i])
    max[axis] = Math.max(max[axis], positions[i])
  }
  return {positions, indices, count, min, max}
}

function linearColor(color: string) {
  return [...parseHex(color).map(byte => {
    const channel = byte/255
    return channel <= .04045 ? channel/12.92 : ((channel + .055)/1.055)**2.4
  }), 1]
}

type Node = {name: string; mesh?: number; camera?: number; translation: number[]; scale?: number[]}

/**
 * Export body nodes in right-handed glTF coordinates (+Y up), with one unit per metre.
 * The orthographic camera looks down -Z and frames the origin with a vertical span in metres.
 * Motion uses seconds and constant velocities in metres per second. The source background is
 * metadata for viewers because glTF has no core scene background property.
 */
export function systemGlb(scene: SystemScene, animated: boolean): Uint8Array {
  const {width, height, span, segments, bodies} = scene
  const finiteFloat = (value: number) => Number.isFinite(Math.fround(value))
  const positiveFloat = (value: number) => finiteFloat(value) && Math.fround(value) > 0
  const ymag = span/2, xmag = ymag*(width/height)
  if (![width, height, xmag, ymag].every(positiveFloat)) throw RangeError('Invalid system camera dimensions')
  if (!Number.isInteger(segments) || segments < 3 || segments > 1024) throw RangeError('System segments must be an integer from 3 to 1024')
  if (!bodies.length) throw RangeError('A system GLB needs at least one body')
  const duration = animated ? scene.duration : 0
  if (animated && !positiveFloat(duration)) throw RangeError('Invalid system animation duration')

  const sphere = unitSphere(segments)
  const blocks: GlbBlock[] = [{data: sphere.positions, target: 34962}, {data: sphere.indices, target: 34963}]
  const accessors: Record<string, unknown>[] = [
    {bufferView: 0, componentType: 5126, count: sphere.count, type: 'VEC3', min: sphere.min, max: sphere.max},
    {bufferView: 1, componentType: sphere.indices.BYTES_PER_ELEMENT === 2 ? 5123 : 5125, count: sphere.indices.length, type: 'SCALAR'},
  ]
  const materials: Record<string, unknown>[] = [], meshes: Record<string, unknown>[] = []
  const meshByColor = new Map<string, number>()
  const nodes: Node[] = []
  const channels: {sampler: number; target: {node: number; path: 'translation' | 'scale'}}[] = []
  const samplers: {input: number; output: number; interpolation: 'LINEAR' | 'STEP'}[] = []

  const timeAccessor = accessors.length
  if (animated && bodies.some(b=>!b.track)) {
    const times = Float32Array.of(0, duration)
    const bufferView = blocks.push({data: times}) - 1
    accessors.push({bufferView, componentType: 5126, count: times.length, type: 'SCALAR', min: [times[0]], max: [times[1]]})
  }

  let back = 0, front = 0
  for (const body of bodies) {
    const visible = activeAt(body, 0)
    if (!animated && !visible) continue
    const {name, radius, x, y, z, vx, vy, vz, startS = 0, endS} = body
    const start = [x, y, z]
    const end = animated ? [x + vx*duration, y + vy*duration, z + vz*duration] : start
    if (!positiveFloat(radius) || !start.every(finiteFloat) || !end.every(finiteFloat))
      throw RangeError('Invalid system body transform for ' + name)
    const color = body.color.toLowerCase()
    let mesh = meshByColor.get(color)
    if (mesh === undefined) {
      const material = materials.push({name: color, pbrMetallicRoughness: {
        baseColorFactor: linearColor(color), metallicFactor: 0, roughnessFactor: .9,
      }}) - 1
      mesh = meshes.push({name: 'Unit sphere ' + color, primitives: [{attributes: {POSITION: 0, NORMAL: 0}, indices: 1, material}]}) - 1
      meshByColor.set(color, mesh)
    }
    const initialScale = visible ? radius : 0
    const node = nodes.push({name, mesh, translation: start, scale: [initialScale, initialScale, initialScale]}) - 1
    back = Math.min(back, Math.min(z, end[2]) - radius)
    front = Math.max(front, Math.max(z, end[2]) + radius)
    if (animated) {
      let input=timeAccessor
      const translations=body.track ? new Float32Array(body.track.length*3) : Float32Array.of(...start,...end)
      if (body.track) {
        const times=new Float32Array(body.track.length)
        body.track.forEach(([t,px,py,pz],i)=>{
          times[i]=t
          translations.set([px,py,pz],3*i)
          back=Math.min(back,pz-radius)
          front=Math.max(front,pz+radius)
        })
        const bufferView=blocks.push({data:times})-1
        input=accessors.push({bufferView,componentType:5126,count:times.length,type:'SCALAR',min:[times[0]],max:[times[times.length-1]]})-1
      }
      const bufferView = blocks.push({data:translations}) - 1
      const output = accessors.push({bufferView, componentType: 5126, count: translations.length/3, type: 'VEC3'}) - 1
      const sampler = samplers.push({input, output, interpolation: 'LINEAR'}) - 1
      channels.push({sampler, target: {node, path: 'translation'}})

      if (startS > 0 || endS !== undefined) {
        const times = [0]
        const scales = [initialScale, initialScale, initialScale]
        const lastTime = Math.fround(duration)
        if (startS > 0) {
          // A positive start must leave the body hidden at the initial key even if it underflows.
          times.push(Math.max(2**-149, Math.fround(startS)))
          scales.push(radius, radius, radius)
        }
        if (endS !== undefined) {
          times.push(Math.fround(endS))
          scales.push(0, 0, 0)
        }
        if (times.some((time, i) => i > 0 && !(time > times[i - 1] && time <= lastTime)))
          throw RangeError('Invalid system body lifetime key times for ' + name)
        if (times[times.length - 1] < lastTime) {
          times.push(lastTime)
          const finalScale = endS === undefined ? radius : 0
          scales.push(finalScale, finalScale, finalScale)
        }
        const timesView = blocks.push({data: Float32Array.from(times)}) - 1
        const scaleInput = accessors.push({bufferView: timesView, componentType: 5126, count: times.length,
          type: 'SCALAR', min: [0], max: [lastTime]}) - 1
        const scalesView = blocks.push({data: Float32Array.from(scales)}) - 1
        const scaleOutput = accessors.push({bufferView: scalesView, componentType: 5126, count: times.length, type: 'VEC3'}) - 1
        const scaleSampler = samplers.push({input: scaleInput, output: scaleOutput, interpolation: 'STEP'}) - 1
        channels.push({sampler: scaleSampler, target: {node, path: 'scale'}})
      }
    }
  }

  const depth = front - back
  // Keep headroom relative to the swept depth even for sub-metre scenes.
  const padding = Math.max(2**-148, depth*.01)
  const cameraZ = front + padding, znear = padding/2, zfar = depth + 2*padding
  if (![cameraZ, znear, zfar].every(positiveFloat)) throw RangeError('System depth exceeds the GLB camera range')
  nodes.push({name: 'System camera', camera: 0, translation: [0, 0, cameraZ]})

  return packGlb({
    asset: {version: '2.0', generator: 'Orbcraft'},
    scene: 0, scenes: [{name: 'Orbcraft system', nodes: nodes.map((_, i) => i)}],
    nodes, ...(meshes.length ? {meshes, materials} : {}), accessors,
    cameras: [{name: 'System camera', type: 'orthographic', orthographic: {xmag, ymag, znear, zfar}}],
    ...(animated ? {animations: [{name: 'Body motion', channels, samplers}]} : {}),
    extras: {orbcraft: {metresPerUnit: 1, axes: 'right-handed, +Y up, camera looks down -Z',
      background: scene.background, width, height, fps: scene.fps}},
  }, blocks)
}
