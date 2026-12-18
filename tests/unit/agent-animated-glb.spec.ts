import {expect, test} from 'bun:test'
import {animatedGlb} from '../../src/production/animatedGlb'
import {glb} from '../../src/production/models'
import {render} from '../../src/production/render'
import {prepare, type Production} from '../../src/production/scene'
import {frameCount, shotAt} from '../../src/production/timeline'
import {createRegistry} from '../../src/production/plugins'

// Independent GLB reader: header, JSON chunk, BIN chunk and typed accessor views.
function parse(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  expect(view.getUint32(0, true)).toBe(0x46546c67)
  expect(view.getUint32(4, true)).toBe(2)
  expect(view.getUint32(8, true)).toBe(bytes.length)
  const jsonLength = view.getUint32(12, true)
  expect(view.getUint32(16, true)).toBe(0x4e4f534a)
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength)))
  const binLength = view.getUint32(20 + jsonLength, true)
  expect(view.getUint32(24 + jsonLength, true)).toBe(0x004e4942)
  const bin = bytes.subarray(28 + jsonLength, 28 + jsonLength + binLength)
  expect(json.buffers).toEqual([{byteLength: binLength}])
  const viewBytes = (i: number) => {
    const v = json.bufferViews[i]
    expect(v.byteOffset % 4).toBe(0)
    return bin.slice(v.byteOffset, v.byteOffset + v.byteLength)
  }
  const floats = (accessor: number) => {
    const a = json.accessors[accessor]
    expect(a.componentType).toBe(5126)
    const width = {SCALAR: 1, VEC3: 3, VEC4: 4}[a.type as string]!
    const data = viewBytes(a.bufferView)
    return new Float32Array(data.buffer, data.byteOffset, a.count * width)
  }
  return {json, viewBytes, floats}
}

function tracks(bytes: Uint8Array) {
  const g = parse(bytes)
  const [animation] = g.json.animations
  const sampler = (path: string) => animation.samplers[animation.channels.find((c: any) => c.target.path === path).sampler]
  const rotation = sampler('rotation'), scale = sampler('scale')
  expect(rotation.input).toBe(scale.input)
  return {...g, times: g.floats(rotation.input), rotations: g.floats(rotation.output), scales: g.floats(scale.output)}
}

const rotate = (q: ArrayLike<number>, v: number[]) => {
  const [x, y, z, w] = [q[0], q[1], q[2], q[3]]
  const t = [2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])]
  return [v[0] + w * t[0] + y * t[2] - z * t[1], v[1] + w * t[1] + z * t[0] - x * t[2], v[2] + w * t[2] + x * t[1] - y * t[0]]
}

/** Pixel position of a metre-space vertex through the GLB nodes and orthographic camera at one key. */
function glbPixel(g: ReturnType<typeof tracks>, key: number, p: number[], width: number, height: number) {
  const [shot, units, planet, camera] = g.json.nodes
  expect(shot.children).toEqual([1])
  expect(units.children).toEqual([2])
  expect(planet.mesh).toBe(0)
  const u = units.scale[0], s = g.scales[key * 3]
  const world = rotate(g.rotations.subarray(key * 4, key * 4 + 4), p.map(c => c * u * s))
  const {xmag, ymag} = g.json.cameras[camera.camera].orthographic
  const eye = world.map((c, i) => c - camera.translation[i])
  return [width / 2 + eye[0] / xmag * width / 2, height / 2 - eye[1] / ymag * height / 2, -eye[2]]
}

/** The Rust raster's projection, rewritten from native/compute/raster.rs. */
function rasterPixel(scene: Production, frame: number, p: number[]) {
  const {width, height} = scene.settings, shot = shotAt(scene.settings, frame, scene.plugins)
  const lon = shot.longitude * Math.PI / 180, lat = shot.latitude * Math.PI / 180
  const a = Math.cos(lon), b = Math.sin(lon), c = Math.cos(lat), d = Math.sin(lat)
  const scale = Math.min(width, height) * shot.fill / 2 / scene.extentM
  const z = b * p[0] + a * p[2]
  return [width / 2 + scale * (a * p[0] - b * p[2]), height / 2 - scale * (c * p[1] - d * z), scale * (d * p[1] + c * z)]
}

const small = {width: 120, height: 80, segments: 32, fps: 6, seconds: 1}

test('carries the original glb mesh unchanged next to the camera and tracks', () => {
  const scene = prepare({...small, palette: 'ice'})
  const plain = parse(glb(scene)), animated = parse(animatedGlb(scene).bytes)
  expect(animated.json.meshes).toEqual(plain.json.meshes)
  expect(animated.json.materials).toEqual(plain.json.materials)
  expect(animated.json.accessors.slice(0, 4)).toEqual(plain.json.accessors)
  for (let i = 0; i < 4; i++) expect(animated.viewBytes(i)).toEqual(plain.viewBytes(i))
  expect(animated.json.asset.version).toBe('2.0')
  expect(animated.json.scenes[0].nodes).toEqual([0, 3])
  expect(animated.json.cameras).toHaveLength(1)
  expect(animated.json.cameras[0].type).toBe('orthographic')
  expect(animated.json.cameras[0].orthographic).toMatchObject({xmag: 1.5, ymag: 1})
  const {znear, zfar} = animated.json.cameras[0].orthographic
  expect(zfar).toBeGreaterThan(znear)
  expect(animated.json.nodes[3].translation[2] - znear).toBeGreaterThan(1)
  expect(animated.json.nodes[3].translation[2] - zfar).toBeLessThan(-1)
})

test('matches the raster projection and the rendered silhouette at every frame', () => {
  const scene = prepare({...small, background: 'transparent', longitude: 137, latitude: -34, fill: .7,
    path: [{at: 0, longitude: 137, latitude: -34, fill: .7}, {at: .5, longitude: 260, latitude: 50, fill: .4, easing: 'smooth'},
      {at: 1, longitude: 410, latitude: 12, fill: .9}]})
  const {width, height} = scene.settings, out = animatedGlb(scene), g = tracks(out.bytes)
  const p = scene.mesh.positions, count = frameCount(scene.settings)
  expect(out.details).toMatchObject({motion: 'path', closed: false, frames: count, width, height})
  for (let frame = 0; frame < count; frame++) {
    const key = [...g.times].findIndex(t => Math.abs(t - frame / scene.settings.fps) < 1e-6)
    expect(key).toBeGreaterThanOrEqual(0)
    const box = [Infinity, Infinity, -Infinity, -Infinity]
    for (let i = 0; i < p.length; i += 3) {
      const v = [p[i], p[i + 1], p[i + 2]]
      const a = glbPixel(g, key, v, width, height), b = rasterPixel(scene, frame, v)
      expect(Math.abs(a[0] - b[0])).toBeLessThan(2e-3)
      expect(Math.abs(a[1] - b[1])).toBeLessThan(2e-3)
      // Camera depth increases away from the viewer; raster depth increases towards it.
      expect(Math.abs((g.json.nodes[3].translation[2] - a[2]) - b[2] * g.json.cameras[0].orthographic.ymag * 2 / height)).toBeLessThan(1e-4)
      box[0] = Math.min(box[0], a[0]); box[1] = Math.min(box[1], a[1]); box[2] = Math.max(box[2], a[0]); box[3] = Math.max(box[3], a[1])
    }
    const pixels = render(scene, frame), lit = [Infinity, Infinity, -Infinity, -Infinity]
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (pixels[(y * width + x) * 4 + 3] === 255) {
      lit[0] = Math.min(lit[0], x); lit[1] = Math.min(lit[1], y); lit[2] = Math.max(lit[2], x); lit[3] = Math.max(lit[3], y)
    }
    for (let i = 0; i < 4; i++) expect(Math.abs(lit[i] - box[i])).toBeLessThan(1.6)
  }
})

test('closes a full turntable on the clip duration without a duplicate first frame', () => {
  const scene = prepare({...small, fps: 12, seconds: 2, turns: 1, longitude: -30, latitude: 25})
  const out = animatedGlb(scene), g = tracks(out.bytes), n = g.times.length
  expect(out.details).toMatchObject({motion: 'turntable', closed: true, frames: 24, keys: 25, durationS: 2, turns: 1})
  expect(g.times[0]).toBe(0)
  expect(g.times[n - 1]).toBe(2)
  expect(g.json.accessors[g.json.animations[0].samplers[0].input]).toMatchObject({min: [0], max: [2]})
  // A full turn ends on the same pose with the opposite quaternion sign: continuous, not a jump back.
  for (let j = 0; j < 4; j++) expect(g.rotations[(n - 1) * 4 + j]).toBeCloseTo(-g.rotations[j], 6)
  for (let i = 1; i < n; i++) {
    expect(g.times[i]).toBeGreaterThan(g.times[i - 1])
    let dot = 0
    for (let j = 0; j < 4; j++) dot += g.rotations[i * 4 + j] * g.rotations[(i - 1) * 4 + j]
    expect(dot).toBeGreaterThan(Math.cos(Math.PI / 12))
  }
  expect([...g.scales].every(s => Math.abs(s - .82) < 1e-6)).toBe(true)
  expect(g.json.nodes[0].rotation).toEqual([...g.rotations.subarray(0, 4)])
})

test('subdivides coarse orbits and keeps single-frame clips valid', () => {
  const coarse = animatedGlb(prepare({...small, fps: 1, seconds: 2, turns: 2}))
  const g = tracks(coarse.bytes)
  expect(coarse.details.frames).toBe(2)
  expect(coarse.details.maxStepDeg as number).toBeLessThanOrEqual(60 + 1e-6)
  expect(g.times[g.times.length - 1]).toBe(2)
  expect([...g.times].filter(t => Number.isInteger(t))).toEqual([0, 1, 2])
  for (let j = 0; j < 4; j++) expect(g.rotations[(g.times.length - 1) * 4 + j]).toBeCloseTo(g.rotations[j], 6)

  const still = animatedGlb(prepare({...small, fps: 1, seconds: .4, turns: 0,
    path: [{at: 0, longitude: 10, latitude: 5, fill: .5}, {at: 1, longitude: 90, latitude: 5, fill: .5}]}))
  const s = tracks(still.bytes)
  expect(still.details).toMatchObject({frames: 1, keys: 1, durationS: 0, motion: 'path'})
  expect([...s.times]).toEqual([0])
  expect(s.json.accessors[s.json.animations[0].samplers[0].input]).toMatchObject({count: 1, min: [0], max: [0]})

  const spin = animatedGlb(prepare({...small, fps: 1, seconds: .4, turns: 1}))
  expect(spin.details).toMatchObject({frames: 1, closed: true, durationS: 1})
  expect(tracks(spin.bytes).times[0]).toBe(0)
})

test('ends a keyframe path on its last key and keeps custom cameras sign-continuous', () => {
  const scene = prepare({...small, path: [{at: 0, longitude: 0, latitude: 0, fill: .5}, {at: 1, longitude: 540, latitude: 60, fill: 1}]})
  const g = tracks(animatedGlb(scene).bytes), n = g.times.length, count = frameCount(scene.settings)
  expect(g.times[n - 1]).toBeCloseTo((count - 1) / scene.settings.fps, 6)
  const end = rasterPixel(scene, count - 1, [0, 0, 3.2e6]), got = glbPixel(g, n - 1, [0, 0, 3.2e6], 120, 80)
  expect(Math.abs(end[0] - got[0]) + Math.abs(end[1] - got[1])).toBeLessThan(2e-3)
  expect(g.scales[(n - 1) * 3]).toBeCloseTo(1, 6)

  // Wrapped longitudes from a plugin would flip quaternion signs; the writer keeps neighbours aligned.
  const plugins = createRegistry([{kind: 'camera', id: 'wrap', shot: (_r, frame, total) =>
    ({longitude: ((frame / total) * 720 + 170) % 360 - 180, latitude: 0, fill: .6})}])
  const custom = animatedGlb(prepare({...small, fps: 24, camera: 'wrap'}, undefined, {plugins}))
  expect(custom.details).toMatchObject({motion: 'custom', closed: false, keys: 24})
  const c = tracks(custom.bytes)
  for (let i = 1; i < c.times.length; i++) {
    let dot = 0
    for (let j = 0; j < 4; j++) dot += c.rotations[i * 4 + j] * c.rotations[(i - 1) * 4 + j]
    expect(dot).toBeGreaterThan(0)
  }
})

test('leaves the scene untouched and is deterministic', () => {
  const scene = prepare({...small, turns: -1.5})
  const before = {positions: scene.mesh.positions.slice(), normals: scene.mesh.normals.slice(), colors: scene.mesh.colors.slice(),
    indices: scene.mesh.indices.slice(), settings: structuredClone(scene.settings), extentM: scene.extentM}
  const a = animatedGlb(scene), b = animatedGlb(scene)
  expect(a.bytes).toEqual(b.bytes)
  expect(scene.mesh.positions).toEqual(before.positions)
  expect(scene.mesh.normals).toEqual(before.normals)
  expect(scene.mesh.colors).toEqual(before.colors)
  expect(scene.mesh.indices).toEqual(before.indices)
  expect(scene.settings).toEqual(before.settings)
  expect(scene.extentM).toBe(before.extentM)
  expect(a.details).toMatchObject({metresPerUnit: scene.extentM, unitsPerMetre: 1 / scene.extentM, closed: true, turns: -1.5})
  expect(parse(a.bytes).json.extras.orbcraft).toEqual(JSON.parse(JSON.stringify(a.details)))
  expect((a.details.limits as string[]).join(' ')).toContain('not exported')
})
