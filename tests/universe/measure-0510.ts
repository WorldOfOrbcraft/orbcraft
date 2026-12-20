import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'

// 0.51 universe measurements (docs/guides/universe.md#测量). Each part runs in a fresh headless Chromium:
//   info     renderer string, extensions, the detected tier
//   jitter   GPU vertex error and jitter at planet-surface scale with the Sun at the origin and Earth at 1 au: the
//            vertex stage's clip positions are read back with transform feedback for four precision strategies and
//            compared with the float64 projection (1920 × 1080 px), over 200 camera steps of 1 mm
//   frames   frame time of `createUniverseRenderer` with stars, galaxy particles and the Earth LOD at eight scales
//            from 1 m above the ground to 1 Mpc; the detected tier's preset and the 'phone' preset on every device
//   memory   GPU bytes the renderer allocated, LOD patch bytes, catalogue bytes and the JS heap at each scale
//   three    the same Earth and stars through `three/universe` with a logarithmic and a reversed depth buffer
//   disc     `planetDiscForCamera` places a `createPlanetDiscs` disc where the LOD patches draw the planet
//
//   bun tests/universe/measure-0510.ts [--software] [--only frames] [--frames 60]
//
// Results go to .local/universe-0510/<hardware|swiftshader>/report.json.
const root = fileURLToPath(new URL('../../', import.meta.url)).replaceAll('\\', '/')
const arg = (name: string, fallback: string) => {const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : fallback}
const software = process.argv.includes('--software')
const only = arg('--only', '')
const frames = Number(arg('--frames', '60'))
const out = resolve(arg('--out', `${root}.local/universe-0510`), software ? 'swiftshader' : 'hardware')

async function bundle() {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-0510-'))
  try {
    const entry = join(work, 'entry.ts')
    writeFileSync(entry, `
import * as U from '${root}src/universe/index.ts'
import * as G from '${root}src/gpu/universe/index.ts'
import * as L from '${root}src/terrain/cubeSphere.ts'
import * as T from '${root}src/three/universe.ts'
import {createPlanetDiscs} from '${root}src/gpu/planetDiscs.ts'
import {EARTH_ATMOSPHERE} from '${root}src/gpu/atmosphereScattering.ts'
import * as THREE from '${root}node_modules/three/build/three.module.js'
;(window as any).OC = {U, G, L, T, THREE, createPlanetDiscs, EARTH_ATMOSPHERE}
`)
    const result = await Bun.build({entrypoints: [entry], target: 'browser', format: 'iife', minify: false})
    if (!result.success) throw Error(result.logs.join('\n'))
    return await result.outputs[0].text()
  } finally {rmSync(work, {recursive: true, force: true})}
}

/** Runs in the page. */
function harness() {
  const OC = (window as any).OC
  const {U, G, L, T, THREE} = OC
  const AU = U.AU_M, R = 6_371_000, PC = U.PARSEC_M
  const EARTH = [AU, 0, 0]
  const height = (lon: number, lat: number) => 1500 * Math.sin(lon * .31 + 1) * Math.cos(lat * .27) + 400 * Math.sin(lon * 3.1) * Math.sin(lat * 2.9)
  const canvas = (w: number, h: number) => {const c = document.createElement('canvas'); c.width = w; c.height = h; document.body.appendChild(c); return c}
  const surfacePoint = (lon: number, lat: number, altitude: number) => {
    const r = R + height(lon, lat) + altitude, a = lon * Math.PI / 180, b = lat * Math.PI / 180
    return [EARTH[0] + r * Math.cos(b) * Math.cos(a), EARTH[1] + r * Math.cos(b) * Math.sin(a), EARTH[2] + r * Math.sin(b)]
  }
  /** Camera for a named scale: 'surface-1m' … 'mpc'. */
  function place(camera: any, scale: string) {
    const up = (p: number[]) => [p[0] - EARTH[0], p[1] - EARTH[1], p[2] - EARTH[2]]
    const at = (alt: number) => {
      // On the day side: the Sun is at the origin, so 185° E faces it.
      const eye = surfacePoint(185, 20, alt)
      camera.position.set(eye)
      const target = alt < 2e3 ? surfacePoint(185.2 + alt / 1e6, 20.1, 0) : alt < 2e5 ? surfacePoint(195, 20, 0) : EARTH
      camera.lookAt(target, up(eye))
    }
    const galactic = (gc: number[]) => {const v = U.galacticToIcrs(U.galactocentricToGalactic(gc)); return [v[0] * PC, v[1] * PC, v[2] * PC]}
    switch (scale) {
      case 'surface-1m': at(1); return 1
      case 'surface-1km': at(1e3); return 1
      case 'orbit-100km': at(1e5); return 1
      case 'orbit-10000km': at(1e7); return 1
      case 'system-3au': camera.position.set([0, 0, 3 * AU]); camera.lookAt([0, 0, 0], [0, 1, 0]); return 1
      case 'stars-1pc': camera.position.set([0, PC, 0]); camera.lookAt([PC, PC, 0], [0, 0, 1]); return 1
      case 'galaxy-30kpc': camera.position.set(galactic([0, 0, 30_000])); camera.lookAt(galactic([0, 0, 0]), galactic([1, 0, 30_000]).map((x, i) => x - galactic([0, 0, 30_000])[i])); return 60
      case 'mpc': camera.position.set(galactic([0, 0, 1e6])); camera.lookAt(galactic([0, 0, 0]), galactic([1, 0, 1e6]).map((x, i) => x - galactic([0, 0, 1e6])[i])); return 300
    }
    throw Error(scale)
  }
  const SUN = [-1, 0, 0]
  const physical = (scale: string) => scale.startsWith('surface') || scale.startsWith('orbit') ? 'physical' : 'authored'
  const SCALES = ['surface-1m', 'surface-1km', 'orbit-100km', 'orbit-10000km', 'system-3au', 'stars-1pc', 'galaxy-30kpc', 'mpc']
  const quantile = (v: number[], q: number) => {const s = [...v].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]}
  const heap = () => (performance as any).memory?.usedJSHeapSize ?? null
  const sync = (gl: WebGL2RenderingContext) => {const px = new Uint8Array(4); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px)}

  function info() {
    const c = canvas(8, 8), gl = c.getContext('webgl2')!
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    const renderer = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)
    const detection = U.detectPerformanceTier(gl)
    return {renderer, detection, clipControl: !!gl.getExtension('EXT_clip_control'), floatBuffer: !!gl.getExtension('EXT_color_buffer_float'),
      timer: !!gl.getExtension('EXT_disjoint_timer_query_webgl2'), pointRange: [...gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)]}
  }

  // GPU jitter by transform feedback.
  function jitter() {
    const c = canvas(4, 4), gl = c.getContext('webgl2')!
    const vs = `#version 300 es
precision highp float;
in vec3 aPos; in vec3 aHigh; in vec3 aLow;
uniform int uMode;
uniform mat4 uModelView, uView, uProj;
uniform vec3 ocEyeHigh, ocEyeLow, uOffset;
out vec4 vClip;
void main() {
  vec4 c;
  if (uMode == 0) c = uProj * (uModelView * vec4(aPos, 1.));
  else if (uMode == 1) {vec3 h = aHigh - ocEyeHigh; vec3 l = aLow - ocEyeLow; c = uProj * (uView * vec4(h + l, 1.));}
  else c = uProj * (uView * vec4(aPos + uOffset, 1.));
  vClip = c; gl_Position = c;
}`
    const fs = `#version 300 es
precision highp float; out vec4 o; void main() {o = vec4(1.);}`
    const program = gl.createProgram()!
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(program, s)}
    gl.transformFeedbackVaryings(program, ['vClip'], gl.SEPARATE_ATTRIBS)
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program)!)
    gl.useProgram(program)
    const u = (n: string) => gl.getUniformLocation(program, n)
    // 25 ground points 10–30 m ahead of the eye, 1 m below it; Earth at 1 au, the Sun at the origin.
    const ground = surfacePoint(10, 20, 0)
    const n = [ground[0] - EARTH[0], ground[1] - EARTH[1], ground[2] - EARTH[2]].map(x => x / Math.hypot(ground[0] - EARTH[0], ground[1] - EARTH[1], ground[2] - EARTH[2]))
    const east = [-Math.sin(10 * Math.PI / 180), Math.cos(10 * Math.PI / 180), 0]
    const north = [n[1] * east[2] - n[2] * east[1], n[2] * east[0] - n[0] * east[2], n[0] * east[1] - n[1] * east[0]]
    const points: number[][] = []
    for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) points.push([0, 1, 2].map(k => ground[k] + north[k] * (10 + 5 * j) + east[k] * (i - 2) * 2))
    const camera = new U.UniverseCamera({fovY: Math.PI / 3, aspect: 16 / 9})
    const move = (s: number) => {
      const eye = [0, 1, 2].map(k => ground[k] + n[k] * 1 + east[k] * s * 1e-3)
      camera.position.set(eye)
      camera.lookAt([0, 1, 2].map(k => ground[k] + north[k] * 20 + east[k] * s * 1e-3), n)
    }
    const buffer = (data: Float32Array, name: string, size: number) => {
      const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW)
      const at = gl.getAttribLocation(program, name)
      if (at >= 0) {gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, size, gl.FLOAT, false, 0, 0)}
      return b
    }
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao)
    const flat = new Float64Array(points.flat())
    const {high, low} = U.encodeHighLow(flat)
    const posBuffer = buffer(new Float32Array(flat.length), 'aPos', 3)
    buffer(high, 'aHigh', 3); buffer(low, 'aLow', 3)
    const tf = gl.createBuffer(); gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, tf); gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER, points.length * 16, gl.DYNAMIC_READ)
    const feedback = gl.createTransformFeedback()
    gl.enable(gl.RASTERIZER_DISCARD)
    const W = 1920, H = 1080
    const results: any = {}
    for (const strategy of ['absolute', 'floating-origin', 'relative-to-eye', 'object-offset']) {
      let maxError = 0, sum = 0, count = 0, lost = 0, samples = 0
      const previous: (number[] | undefined)[] = points.map(() => undefined)
      for (let s = 0; s < 200; s++) {
        move(s)
        const eye = camera.position
        const view = camera.viewRotation(new Float64Array(16))
        const proj = U.perspective({fovY: camera.fovY, aspect: camera.aspect, near: .5, far: 1e7})
        let origin = [0, 0, 0], mode = 0
        const pos = new Float32Array(flat.length)
        if (strategy === 'absolute' || strategy === 'floating-origin') {
          if (strategy === 'floating-origin') origin = [0, 1, 2].map(k => Math.round(eye[k] / 1e4) * 1e4)
          for (let i = 0; i < flat.length; i++) pos[i] = flat[i] - origin[i % 3]
          const mv = new Float64Array(view)
          const e = [0, 1, 2].map(k => eye[k] - origin[k])
          for (let i = 0; i < 3; i++) mv[12 + i] = -(view[i] * e[0] + view[4 + i] * e[1] + view[8 + i] * e[2])
          gl.uniformMatrix4fv(u('uModelView'), false, new Float32Array(mv))
        } else if (strategy === 'relative-to-eye') {
          mode = 1
          const e6 = U.eyeHighLow(eye)
          gl.uniform3f(u('ocEyeHigh'), e6[0], e6[1], e6[2]); gl.uniform3f(u('ocEyeLow'), e6[3], e6[4], e6[5])
        } else {
          mode = 2
          const centre = [EARTH[0] + R * n[0], EARTH[1] + R * n[1], EARTH[2] + R * n[2]]
          for (let i = 0; i < flat.length; i++) pos[i] = flat[i] - centre[i % 3]
          gl.uniform3f(u('uOffset'), centre[0] - eye[0], centre[1] - eye[1], centre[2] - eye[2])
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, posBuffer); gl.bufferSubData(gl.ARRAY_BUFFER, 0, pos)
        gl.uniform1i(u('uMode'), mode)
        gl.uniformMatrix4fv(u('uView'), false, new Float32Array(view))
        gl.uniformMatrix4fv(u('uProj'), false, new Float32Array(proj))
        gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, feedback)
        gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, tf)
        gl.beginTransformFeedback(gl.POINTS); gl.drawArrays(gl.POINTS, 0, points.length); gl.endTransformFeedback()
        gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null)
        const clip = new Float32Array(points.length * 4)
        gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, tf); gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER, 0, clip)
        points.forEach((p, i) => {
          const exact = camera.project(p, W, H)
          if (!exact) return
          samples++
          const w = clip[i * 4 + 3]
          if (!(w > 0)) {lost++; maxError = Infinity; previous[i] = undefined; return}
          const x = (clip[i * 4] / w + 1) / 2 * W, y = (1 - clip[i * 4 + 1] / w) / 2 * H
          const ex = x - exact.x, ey = y - exact.y
          maxError = Math.max(maxError, Math.hypot(ex, ey))
          const last = previous[i]
          if (last) {sum += (ex - last[0]) ** 2 + (ey - last[1]) ** 2; count++}
          previous[i] = [ex, ey]
        })
      }
      // The CPU float32 emulation of the same strategy, for comparison.
      const cpu = U.measureJitter(strategy, {camera: new U.UniverseCamera({fovY: Math.PI / 3, aspect: 16 / 9}), width: W, height: H,
        objectCentre: [EARTH[0] + R * n[0], EARTH[1] + R * n[1], EARTH[2] + R * n[2]]}, points, 200, (cam: any, s: number) => {move(s); cam.position.set(camera.position); cam.orientation.set(camera.orientation)})
      results[strategy] = {maxErrorPx: maxError === Infinity ? 'inf' : maxError, jitterPx: count ? Math.sqrt(sum / count) : 0, lost, samples,
        cpuMaxErrorPx: cpu.maxErrorPx === Infinity ? 'inf' : cpu.maxErrorPx, cpuJitterPx: cpu.jitterPx, cpuLost: cpu.lost}
    }
    return results
  }

  // Frame time and memory at each scale.
  async function frameTimes(presetName: string, count: number) {
    const c = canvas(1280, 720), gl = c.getContext('webgl2', {alpha: false, antialias: false, depth: false})!
    const detection = U.detectPerformanceTier(gl)
    const preset = U.resolveUniversePreset(presetName === 'detected' ? detection : detection, presetName === 'detected' ? {} : {tier: presetName})
    const renderer = G.createUniverseRenderer(c, {gl, depth: preset.depth})
    const heap0 = heap()
    const t0 = performance.now()
    const galaxy = U.sampleGalaxy(U.MILKY_WAY_LIKE, 1, preset.galaxyParticles)
    const field = preset.starfieldRadiusPc > 0 ? U.sampleStarfield(U.MILKY_WAY_LIKE, 1, [0, 0, 0], {radiusPc: preset.starfieldRadiusPc, maxStars: preset.maxStars}) : U.emptyCatalog(0, 'procedural', '')
    const setupMs = performance.now() - t0
    renderer.setStars('galaxy', galaxy)
    renderer.setStars('field', field)
    const lod = new L.CubeSphereLod({radiusM: R, segments: preset.lodSegments, maxTiles: preset.lodMaxTiles, maxScreenError: preset.lodMaxScreenError,
      heightRange: [-2000, 2000], height})
    const planet = {centre: EARTH, radiusM: R, albedo: [.25, .3, .22], air: preset.air ? OC.EARTH_ATMOSPHERE : undefined}
    const camera = new U.UniverseCamera({fovY: 50 * Math.PI / 180, aspect: 1280 / 720})
    const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2') as any
    const rows: any = {}
    for (const scale of SCALES) {
      const exposure = place(camera, scale)
      const blend = G.planetLodBlend(camera.nearest([{centre: EARTH, radiusM: R}]).altitudeM, R)
      const times: number[] = [], cpu: number[] = [], lodMs: number[] = [], gpu: number[] = []
      let stats: any, lodFrame: any, lit = 0
      for (let f = 0; f < count + 10; f++) {
        const start = performance.now()
        const eyeBody = [camera.position[0] - EARTH[0], camera.position[1] - EARTH[1], camera.position[2] - EARTH[2]]
        lodFrame = blend.mesh > 0 ? lod.update({position: eyeBody, viewportHeight: 720, fovY: camera.fovY}) : undefined
        const afterLod = performance.now()
        const query = timer && f >= 10 ? gl.createQuery() : null
        if (query) gl.beginQuery(timer.TIME_ELAPSED_EXT, query)
        stats = renderer.render({camera, exposure, sunDirection: SUN, starPhotometry: physical(scale),
          planets: lodFrame ? [{id: 'earth', planet, patches: lodFrame.patches, opacity: blend.mesh}] : [], bodies: [{centre: EARTH, radiusM: R}],
          stars: {glare: preset.glare ? .04 : 0, maxRadiusPx: preset.maxSpriteRadiusPx}})
        if (query) gl.endQuery(timer.TIME_ELAPSED_EXT)
        const afterSubmit = performance.now()
        sync(gl)
        const end = performance.now()
        if (f === count + 9) {
          // Read before yielding: the drawing buffer is cleared once presented.
          const px = new Uint8Array(1280 * 720 * 4)
          gl.readPixels(0, 0, 1280, 720, gl.RGBA, gl.UNSIGNED_BYTE, px)
          lit = 0
          for (let i = 0; i < px.length; i += 4) if (px[i] + px[i + 1] + px[i + 2] > 6) lit++
        }
        if (query) {
          await new Promise(r => setTimeout(r, 0))
          for (let k = 0; k < 50 && !gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE); k++) await new Promise(r => setTimeout(r, 1))
          if (gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE) && !gl.getParameter(timer.GPU_DISJOINT_EXT)) gpu.push(gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6)
          gl.deleteQuery(query)
        }
        if (f >= 10) {times.push(end - start); cpu.push(afterSubmit - start); lodMs.push(afterLod - start)}
      }
      rows[scale] = {
        frameMs: {p50: quantile(times, .5), p95: quantile(times, .95)}, cpuMs: quantile(cpu, .5), lodMs: quantile(lodMs, .5),
        gpuMs: gpu.length ? quantile(gpu, .5) : null, stars: stats.stars, patches: stats.patches,
        maxLevel: lodFrame ? Math.max(0, ...lodFrame.patches.map((p: any) => p.tile.level)) : null, blend, litFraction: +(lit / (1280 * 720)).toFixed(4),
        memory: {...renderer.memory(), lodBytes: lodFrame?.bytes ?? 0, jsHeap: heap()},
      }
    }
    renderer.dispose()
    return {preset, detection, setupMs, starBytes: U.catalogBytes(field) + galaxy.positionsPc.byteLength + galaxy.absoluteMagnitude.byteLength * 2 + galaxy.component.byteLength,
      heapBefore: heap0, rows, depth: renderer.depth, hdr: renderer.hdr}
  }

  // The same scene through three.js.
  function three(depthMode: string) {
    const c = canvas(1280, 720)
    const renderer = new THREE.WebGLRenderer({canvas: c, logarithmicDepthBuffer: depthMode === 'logarithmic', reversedDepthBuffer: depthMode === 'reversed'})
    renderer.setSize(1280, 720, false)
    const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera()
    const stars = T.createThreeStarField(U.sampleGalaxy(U.MILKY_WAY_LIKE, 1, 20_000), {exposure: 1})
    scene.add(stars.object)
    const lod = new L.CubeSphereLod({radiusM: R, segments: 16, maxTiles: 128, heightRange: [-2000, 2000], height})
    const planet = T.createThreePlanetLod({centre: EARTH, radiusM: R, albedo: [.25, .3, .22], air: OC.EARTH_ATMOSPHERE})
    scene.add(planet.group)
    const camera = new U.UniverseCamera({fovY: 50 * Math.PI / 180, aspect: 1280 / 720})
    const rows: any = {}
    for (const scale of ['surface-1m', 'orbit-10000km', 'galaxy-30kpc']) {
      place(camera, scale)
      const times: number[] = []
      for (let f = 0; f < 30; f++) {
        const start = performance.now()
        T.applyUniverseCamera(cam, camera, [{centre: EARTH, radiusM: R}], depthMode)
        const frame = lod.update({position: [camera.position[0] - EARTH[0], camera.position[1] - EARTH[1], camera.position[2] - EARTH[2]], viewportHeight: 720, fovY: camera.fovY})
        planet.update(camera, frame.patches, SUN, 1)
        stars.update(camera)
        renderer.render(scene, cam)
        sync(renderer.getContext())
        if (f >= 5) times.push(performance.now() - start)
      }
      const gl = renderer.getContext(), px = new Uint8Array(1280 * 720 * 4)
      gl.readPixels(0, 0, 1280, 720, gl.RGBA, gl.UNSIGNED_BYTE, px)
      let lit = 0
      for (let i = 0; i < px.length; i += 4) if (px[i] + px[i + 1] + px[i + 2] > 6) lit++
      rows[scale] = {frameMs: quantile(times, .5), litFraction: +(lit / (1280 * 720)).toFixed(4), programs: renderer.info.programs?.length}
    }
    const reversed = renderer.capabilities.reversedDepthBuffer
    renderer.dispose()
    return {depthMode, reversedActive: reversed, rows}
  }

  // Disc path at 2 R: the disc's centroid against the LOD planet's.
  async function disc() {
    const camera = new U.UniverseCamera({fovY: 50 * Math.PI / 180, aspect: 1})
    camera.position.set([EARTH[0] + 3 * R, EARTH[1] + R, EARTH[2] + .5 * R]); camera.lookAt([EARTH[0] + .2 * R, EARTH[1], EARTH[2]], [0, 0, 1])
    const W = 512
    const centroid = (px: Uint8Array, flip: boolean) => {
      let sx = 0, sy = 0, n = 0
      for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {const i = (y * W + x) * 4; if (px[i + 3] > 0 && px[i] + px[i + 1] + px[i + 2] > 30) {sx += x; sy += flip ? W - 1 - y : y; n++}}
      return {x: sx / n, y: sy / n, n}
    }
    // Lit from the eye's side, so both pictures show the whole lit disc.
    const toEye = [0, 1, 2].map(k => camera.position[k] - EARTH[k]), l = Math.hypot(...toEye)
    for (let k = 0; k < 3; k++) toEye[k] /= l
    const c1 = canvas(W, W)
    const renderer = G.createUniverseRenderer(c1)
    const lod = new L.CubeSphereLod({radiusM: R, segments: 16, maxTiles: 128})
    const frame = lod.update({position: [camera.position[0] - EARTH[0], camera.position[1] - EARTH[1], camera.position[2] - EARTH[2]], viewportHeight: W, fovY: camera.fovY})
    renderer.render({camera, planets: [{id: 'e', planet: {centre: EARTH, radiusM: R, albedo: [.5, .5, .5]}, patches: frame.patches}], sunDirection: toEye})
    const gl1 = renderer.gl, p1 = new Uint8Array(W * W * 4)
    gl1.readPixels(0, 0, W, W, gl1.RGBA, gl1.UNSIGNED_BYTE, p1)
    const lodCentroid = centroid(p1, true)
    const c2 = canvas(W, W)
    const discs = OC.createPlanetDiscs(c2)
    const placed = G.planetDiscForCamera(camera, {centre: EARTH, radiusM: R}, W, W)
    const body = {...placed, x: placed.x, y: placed.y, radius: placed.radius, lens: placed.lens, seed: 1, angle: 0, biome: 'desert', color: '#808080', accent: '#808080', shadow: '#808080', light: placed.lens ? (() => {const v = camera.toCamera([camera.position[0] + toEye[0], camera.position[1] + toEye[1], camera.position[2] + toEye[2]]); return [v[0], v[1], v[2]]})() : [0, 0, 1]}
    let drawn = false
    for (let i = 0; i < 400 && !drawn; i++) {drawn = discs.render([body], 0); if (!drawn) await new Promise(r => setTimeout(r, 20))}
    const gl2 = c2.getContext('webgl2')!, p2 = new Uint8Array(W * W * 4)
    discs.render([body], 0)
    gl2.readPixels(0, 0, W, W, gl2.RGBA, gl2.UNSIGNED_BYTE, p2)
    const discCentroid = centroid(p2, true)
    const exact = camera.project(EARTH, W, W)
    discs.dispose(); renderer.dispose()
    return {drawn, exact, lod: lodCentroid, disc: discCentroid, placed: {x: placed.x, y: placed.y, radius: placed.radius},
      offsetPx: Math.hypot(lodCentroid.x - discCentroid.x, lodCentroid.y - discCentroid.y), areaRatio: discCentroid.n / lodCentroid.n}
  }

  // A picture of each scale (debugging and the guide), as PNG data URLs.
  function snapshots() {
    const c = canvas(640, 360)
    const renderer = G.createUniverseRenderer(c)
    renderer.setStars('galaxy', U.sampleGalaxy(U.MILKY_WAY_LIKE, 1, 100_000))
    renderer.setStars('field', U.sampleStarfield(U.MILKY_WAY_LIKE, 1, [0, 0, 0], {radiusPc: 30}))
    const lod = new L.CubeSphereLod({radiusM: R, segments: 16, maxTiles: 192, heightRange: [-2000, 2000], height})
    const camera = new U.UniverseCamera({fovY: 50 * Math.PI / 180, aspect: 640 / 360})
    const out: any = {}
    for (const scale of SCALES) {
      const exposure = place(camera, scale)
      const blend = G.planetLodBlend(camera.nearest([{centre: EARTH, radiusM: R}]).altitudeM, R)
      const frame = lod.update({position: [camera.position[0] - EARTH[0], camera.position[1] - EARTH[1], camera.position[2] - EARTH[2]], viewportHeight: 360, fovY: camera.fovY})
      renderer.render({camera, exposure, sunDirection: SUN, starPhotometry: physical(scale), bodies: [{centre: EARTH, radiusM: R}],
        planets: [{id: 'earth', planet: {centre: EARTH, radiusM: R, albedo: [.25, .3, .22], air: OC.EARTH_ATMOSPHERE}, patches: frame.patches, opacity: 1}]})
      const gl = renderer.gl, px = new Uint8Array(640 * 360 * 4)
      gl.readPixels(0, 0, 640, 360, gl.RGBA, gl.UNSIGNED_BYTE, px)
      const c2 = document.createElement('canvas'); c2.width = 640; c2.height = 360
      const ctx = c2.getContext('2d')!, image = ctx.createImageData(640, 360)
      for (let y = 0; y < 360; y++) image.data.set(px.subarray((359 - y) * 640 * 4, (360 - y) * 640 * 4), y * 640 * 4)
      ctx.putImageData(image, 0, 0)
      out[scale] = c2.toDataURL('image/png')
    }
    renderer.dispose()
    return out
  }

  ;(window as any).audit = {info, jitter, frameTimes, three, disc, snapshots}
}

async function page(code: string) {
  const args = software
    ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-precise-memory-info']
    : ['--enable-gpu', '--ignore-gpu-blocklist', '--enable-precise-memory-info', ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : [])]
  const browser = await chromium.launch({headless: true, args})
  const p = await browser.newPage({viewport: {width: 1400, height: 900}})
  await p.route('http://audit.local/**', route => route.fulfill({contentType: 'text/html', body: '<!doctype html><body style="margin:0;background:#000"></body>'}))
  p.on('pageerror', error => console.error('page error:', error.message))
  p.on('console', m => {if (m.type() === 'error') console.error('console:', m.text())})
  await p.goto('http://audit.local/')
  await p.addScriptTag({content: code})
  await p.addScriptTag({content: `(${harness.toString()})()`})
  return {page: p, close: () => browser.close()}
}

async function main() {
  mkdirSync(out, {recursive: true})
  const code = await bundle()
  // Parts run separately (--only) merge into the same report.
  const file = join(out, 'report.json')
  const report: Record<string, any> = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
  Object.assign(report, {software, frames})
  const run = async (name: string, fn: (p: any) => Promise<any>) => {
    if (only && only !== name) return
    const {page: p, close} = await page(code)
    try {report[name] = await fn(p); console.log(name, JSON.stringify(report[name]))}
    catch (error) {report[name] = {error: String(error)}; console.error(name, error)}
    finally {await close()}
  }
  await run('info', p => p.evaluate(() => (window as any).audit.info()))
  await run('jitter', p => p.evaluate(() => (window as any).audit.jitter()))
  await run('frames', async p => ({
    detected: await p.evaluate((n: number) => (window as any).audit.frameTimes('detected', n), frames),
    phone: await p.evaluate((n: number) => (window as any).audit.frameTimes('phone', n), frames),
  }))
  await run('three', async p => ({
    logarithmic: await p.evaluate(() => (window as any).audit.three('logarithmic')),
    reversed: await p.evaluate(() => (window as any).audit.three('reversed')),
  }))
  await run('disc', p => p.evaluate(() => (window as any).audit.disc()))
  if (only === 'snapshots') {
    const {page: p, close} = await page(code)
    const shots: Record<string, string> = await p.evaluate(() => (window as any).audit.snapshots())
    for (const [scale, url] of Object.entries(shots)) writeFileSync(join(out, `${scale}.png`), Buffer.from(url.split(',')[1], 'base64'))
    console.log('snapshots', Object.keys(shots).join(' '))
    await close()
  }
  writeFileSync(file, JSON.stringify(report, null, 2))
  console.log('report', file)
}

await main()
