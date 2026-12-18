import type {Production} from './scene'
import type {Shot} from './recipe'
import {glbMesh, packGlb} from './models'
import {cameraOf, frameCount, pathShot, shotAt, turntableShot} from './timeline'

/** Largest longitude plus latitude change between two keys of a built-in camera, so slerp follows the orbit. */
const STEP_DEG = 60
/** Camera distance and clip planes in scene units; the shot node keeps the planet inside radius 1. */
const CAMERA_Z = 4, ZNEAR = 1, ZFAR = 8

type Quat = [number, number, number, number]

/** Rotation Rx(latitude)·Ry(-longitude) as glTF [x, y, z, w]. Unwrapped angles give a continuous path. */
export function shotRotation(longitude: number, latitude: number): Quat {
  const a = latitude*Math.PI/360, b = -longitude*Math.PI/360
  const sa = Math.sin(a), ca = Math.cos(a), sb = Math.sin(b), cb = Math.cos(b)
  return [sa*cb, ca*sb, sa*sb, ca*cb]
}

/**
 * Animated binary glTF 2.0 of the production clip: the original vertex-coloured planet in metres, a shot
 * node with sampled rotation and scale tracks, and a fixed orthographic camera framing the video's
 * subject projection. One second of animation is one second of video.
 */
export function animatedGlb(scene: Production): {bytes: Uint8Array; details: Record<string,unknown>} {
  const r = scene.settings, count = frameCount(r), id = cameraOf(r)
  const plugin = scene.plugins?.get('camera',id)
  const builtin = !plugin || plugin.shot === turntableShot || plugin.shot === pathShot
  const orbit = builtin && (id === 'turntable' || (id === 'path' && !r.path))
  const motion = !builtin ? 'custom' : orbit ? 'turntable' : 'path'
  const evaluate = (frame: number): Shot => Number.isInteger(frame) && frame < count ? shotAt(r,frame,scene.plugins)
    : orbit ? turntableShot(r,frame,count) : pathShot(r,frame,count)

  // Frame samples, plus the turntable's closing pose at frame `count`; a path ends on its last frame.
  const frames: number[] = []
  const last = orbit ? count : count-1
  let previous: Shot | undefined
  for (let frame = 0; frame <= last; frame++) {
    const shot = evaluate(frame)
    if (previous && builtin && frame > 0) {
      const parts = Math.ceil((Math.abs(shot.longitude-previous.longitude)+Math.abs(shot.latitude-previous.latitude))/STEP_DEG)
      for (let k = 1; k < parts; k++) frames.push(frame-1+k/parts)
    }
    frames.push(frame)
    previous = shot
  }

  const n = frames.length
  const times = new Float32Array(n), rotations = new Float32Array(n*4), scales = new Float32Array(n*3)
  let prior: Quat | undefined, maxStepDeg = 0
  frames.forEach((frame,i) => {
    const shot = evaluate(frame)
    const q = shotRotation(shot.longitude,shot.latitude)
    if (prior) {
      let dot = q[0]*prior[0]+q[1]*prior[1]+q[2]*prior[2]+q[3]*prior[3]
      if (dot < 0) { for (let j = 0; j < 4; j++) q[j] = -q[j]; dot = -dot }
      maxStepDeg = Math.max(maxStepDeg,360/Math.PI*Math.acos(Math.min(1,dot)))
    }
    prior = q
    times[i] = frame/r.fps
    rotations.set(q,i*4)
    scales.fill(shot.fill,i*3,i*3+3)
    if (i > 0 && !(times[i] > times[i-1])) throw RangeError('Animation times are not strictly increasing')
  })

  const short = Math.min(r.width,r.height), xmag = r.width/short, ymag = r.height/short
  const unitsPerMetre = 1/scene.extentM
  const duration = times[n-1]
  const limits = [
    'Projection: orthographic, matching the video subject frame (size, centre, longitude, latitude, fill).',
    'Lighting, rim glow, glints, star field and background are renderer effects and are not exported; imported pixels will differ.',
    'Rotation and scale are linearly interpolated (slerp) between keys; built-in cameras are subdivided to at most '+STEP_DEG+' degrees per key.',
    'Frame k of the video is the pose at time k/fps.',
  ]
  const details: Record<string,unknown> = {
    format: 'glTF 2.0 binary', generator: 'Orbcraft', camera: id, motion,
    width: r.width, height: r.height, fps: r.fps, frames: count, keys: n, durationS: duration,
    closed: orbit, ...(orbit ? {turns: r.turns} : {}),
    rotation: 'Rx(latitude)·Ry(-longitude), Y north, Z at longitude zero',
    metresPerUnit: scene.extentM, unitsPerMetre, extentM: scene.extentM, radiusM: r.radiusM,
    orthographic: {xmag, ymag, znear: ZNEAR, zfar: ZFAR, distance: CAMERA_Z},
    maxStepDeg, source: scene.source, missingSamples: scene.missing, limits,
  }

  const mesh = glbMesh(scene)
  const base = mesh.accessors.length, first = mesh.blocks.length
  const json = {
    asset: {version: '2.0', generator: 'Orbcraft'}, scene: 0,
    scenes: [{name: 'Orbcraft shot', nodes: [0,3]}],
    nodes: [
      {name: 'Shot', rotation: [...rotations.subarray(0,4)], scale: [...scales.subarray(0,3)], children: [1]},
      {name: 'Units', scale: [unitsPerMetre,unitsPerMetre,unitsPerMetre], children: [2]},
      {name: 'Planet', mesh: 0, extras: {units: 'metres'}},
      {name: 'Camera', camera: 0, translation: [0,0,CAMERA_Z]},
    ],
    cameras: [{name: 'Video frame', type: 'orthographic', orthographic: {xmag, ymag, znear: ZNEAR, zfar: ZFAR}}],
    meshes: mesh.meshes, materials: mesh.materials,
    accessors: [...mesh.accessors,
      {bufferView: first, componentType: 5126, count: n, type: 'SCALAR', min: [times[0]], max: [duration]},
      {bufferView: first+1, componentType: 5126, count: n, type: 'VEC4'},
      {bufferView: first+2, componentType: 5126, count: n, type: 'VEC3'},
    ],
    animations: [{name: 'Shot', samplers: [
      {input: base, output: base+1, interpolation: 'LINEAR'},
      {input: base, output: base+2, interpolation: 'LINEAR'},
    ], channels: [
      {sampler: 0, target: {node: 0, path: 'rotation'}},
      {sampler: 1, target: {node: 0, path: 'scale'}},
    ]}],
    extras: {orbcraft: details},
  }
  const bytes = packGlb(json,[...mesh.blocks,{data: times},{data: rotations},{data: scales}])
  return {bytes, details}
}
