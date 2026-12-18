import {existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {extname, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'

// 0.30 render audit (docs/render-0300.md). The harness of tests/realism/audit-0290.ts: each scene is drawn from the
// same view at the same instant through the Three globe, the natural disc program and the Canvas fallback; PNGs, the
// item's acceptance numbers and per-frame GPU time are saved. Read-only on the data packs.
//
//   bun tests/realism/audit-0300.ts --label after [--src path/to/src] [--software] [--only name]
//
// --src bundles another copy of src (the base commit unpacked under .local/base) for the "before" images. New options
// are passed through namespace imports and plain fields, so the base bundle ignores them and draws its own output.
// With the current source every scene is drawn a second time with its new option off (`<scene>-off.png`), which
// must equal the "before" image (docs/render-0300.md, "Defaults").
const root = fileURLToPath(new URL('../../', import.meta.url)).replaceAll('\\', '/')
const arg = (name: string, fallback: string) => {
  const at = process.argv.indexOf(name)
  return at > 0 ? process.argv[at + 1] : fallback
}
const software = process.argv.includes('--software')
const label = arg('--label', 'current')
const src = resolve(arg('--src', `${root}src`)).replaceAll('\\', '/')
const base = resolve(`${root}.local/base/src`).replaceAll('\\', '/')
const packs = resolve(arg('--packs', 'D:/repo/orbcraft/public/packs')).replaceAll('\\', '/')
const out = resolve(arg('--out', `${root}.local/render-0300`), label, software ? 'swiftshader' : 'hardware')
const only = arg('--only', '')

async function bundle() {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-0300-'))
  try {
    const entry = join(work, 'entry.ts')
    writeFileSync(entry, `
import * as THREE from '${root}node_modules/three/build/three.module.js'
import * as Discs from '${src}/gpu/planetDiscs.ts'
import * as Planet from '${src}/three/PlanetObject.ts'
import * as Eclipse from '${src}/gpu/eclipse.ts'
import * as Rings from '${src}/solar/rings.ts'
import * as Air from '${src}/gpu/atmosphereScattering.ts'
import * as BaseAir from '${base}/gpu/atmosphereScattering.ts'
;(window as any).OC = {THREE, Discs, Planet, Eclipse, Rings, Air, BaseAir, current: ${JSON.stringify(src === `${root}src`)}}
`)
    const result = await Bun.build({
      entrypoints: [entry], target: 'browser', format: 'iife', minify: false,
      plugins: [{name: 'one-three', setup(build) {
        build.onResolve({filter: /^three$/}, () => ({path: `${root}node_modules/three/build/three.module.js`}))
      }}],
    })
    if (!result.success) throw Error(result.logs.join('\n'))
    return await result.outputs[0].text()
  } finally {rmSync(work, {recursive: true, force: true})}
}

const SCENES = [
  'tear-disc', 'tear-canvas', 'tide-disc', 'tide-canvas',
  'fireball-air-three', 'fireball-air-disc', 'fireball-air-canvas', 'fireball-rings-three', 'fireball-rings-disc',
  'eclipse-ms-ground', 'eclipse-ms-space', 'tonemap-objects', 'table-build',
] as const

/** Runs in the page. */
function harness() {
  const OC = (window as any).OC
  const {THREE} = OC
  const W = 768, H = 768
  const images: Record<string, ImageBitmap> = {}
  const masks: Record<string, {width: number; height: number; data: Uint8Array}> = {}
  async function image(url: string) {return images[url] ??= await createImageBitmap(await (await fetch(url)).blob())}
  async function mask(url: string, width: number) {
    if (masks[url]) return masks[url]
    const raw = await new Response((await fetch(url)).body!.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
    return masks[url] = {width, height: width / 2, data: new Uint8Array(raw)}
  }
  const timerOf = (gl: WebGL2RenderingContext) => gl.getExtension('EXT_disjoint_timer_query_webgl2') as null | {TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number}
  async function timeFrames(gl: WebGL2RenderingContext, draw: (i: number) => void, frames: number) {
    const timer = timerOf(gl), cpu: number[] = [], wall: number[] = [], gpu: number[] = []
    const pixel = new Uint8Array(4)
    for (let i = 0; i < frames; i++) {
      const query = timer ? gl.createQuery()! : null
      const start = performance.now()
      if (query) gl.beginQuery(timer!.TIME_ELAPSED_EXT, query)
      draw(i)
      if (query) gl.endQuery(timer!.TIME_ELAPSED_EXT)
      cpu.push(performance.now() - start)
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
      wall.push(performance.now() - start)
      if (query) {
        for (let k = 0; k < 200 && !gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE); k++) await new Promise(r => setTimeout(r, 2))
        if (gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE) && !gl.getParameter(timer!.GPU_DISJOINT_EXT))
          gpu.push(gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6)
        gl.deleteQuery(query)
      }
    }
    const med = (v: number[]) => v.length ? +[...v].sort((a, b) => a - b)[v.length >> 1].toFixed(4) : null
    return {frames, cpuMs: med(cpu), wallMs: med(wall), gpuMs: med(gpu)}
  }
  function readGl(gl: WebGL2RenderingContext) {
    const raw = new Uint8Array(W * H * 4)
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, raw)
    const flipped = new Uint8Array(W * H * 4)
    for (let y = 0; y < H; y++) flipped.set(raw.subarray((H - 1 - y) * W * 4, (H - y) * W * 4), y * W * 4)
    return flipped
  }
  function png(pixels: Uint8Array | Uint8ClampedArray) {
    const c = document.createElement('canvas'); c.width = W; c.height = H
    const ctx = c.getContext('2d')!, img = ctx.createImageData(W, H)
    img.data.set(pixels); ctx.putImageData(img, 0, 0)
    return c.toDataURL('image/png')
  }
  const luma = (p: Uint8Array | Uint8ClampedArray, i: number) => .2126 * p[i] + .7152 * p[i + 1] + .0722 * p[i + 2]
  /** Mean luma over pixels for which `keep(x, y)` holds. */
  function meanLuma(px: Uint8Array | Uint8ClampedArray, keep: (x: number, y: number) => boolean) {
    let sum = 0, n = 0
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (keep(x, y)) {sum += luma(px, 4 * (x + W * y)); n++}
    return +(sum / Math.max(1, n)).toFixed(2)
  }
  function maxDiff(a: Uint8Array | Uint8ClampedArray, b: Uint8Array | Uint8ClampedArray) {
    let max = 0, moved = 0
    for (let i = 0; i < a.length; i++) {const d = Math.abs(a[i] - b[i]); if (d > max) max = d; if (d > 1) moved++}
    return {max, moved}
  }

  // ---------------------------------------------------------------- Three
  let three: any
  function renderer() {
    if (!three) {
      const canvas = document.createElement('canvas')
      const r = new THREE.WebGLRenderer({canvas, antialias: true, preserveDrawingBuffer: true})
      r.setPixelRatio(1); r.setSize(W, H, false)
      three = {renderer: r, canvas}
    }
    return three.renderer
  }
  function aces(exposure = 1) {
    const r = renderer()
    r.toneMapping = THREE.ACESFilmicToneMapping
    r.toneMappingExposure = exposure
    return r
  }
  function sceneOf(...objects: any[]) {
    const scene = new THREE.Scene()
    scene.background = new THREE.Color('#000000')
    for (const o of objects) scene.add(o)
    scene.updateMatrixWorld(true)
    return scene
  }
  async function earth(options: {air?: any; water?: boolean; clouds?: boolean} = {}) {
    const planet = new OC.Planet.PlanetObject({id: 'earth', name: 'Earth', radiusM: 6378137, coordinates: 'body-fixed-east-north-degrees'})
    planet.setStyle(0, 0, true)
    planet.setPhotometry('solar')
    planet.setSurfaceImage(await image('/packs/solar/surfaces/earth/2048.webp'))
    if (options.clouds !== false) planet.setCloudImage(await image('/packs/solar/surfaces/earth/clouds-2048.jpg'))
    if (options.water !== false) planet.setWaterMask(await mask('/packs/solar/surfaces/earth/water-2048.u8.gz', 2048))
    if (options.air !== null) planet.setAtmosphere(options.air)
    return planet
  }
  async function timeThree(scene: any, camera: any, frames: number) {
    const r = renderer(), gl = r.getContext() as WebGL2RenderingContext
    const start = performance.now()
    r.render(scene, camera); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
    const compileMs = +(performance.now() - start).toFixed(1)
    for (let i = 0; i < 3; i++) r.render(scene, camera)
    const timing = await timeFrames(gl, () => r.render(scene, camera), frames)
    r.render(scene, camera)
    return {...timing, compileMs}
  }
  const unit = ([lon, lat]: number[]) => {const r = Math.PI / 180; return new THREE.Vector3(Math.cos(lat * r) * Math.sin(lon * r), Math.sin(lat * r), Math.cos(lat * r) * Math.cos(lon * r))}
  function subsolar(jd: number) {
    const n = jd - 2451545, d = Math.PI / 180
    const L = (280.46 + .9856474 * n) % 360, g = (357.528 + .9856003 * n) % 360
    const lambda = L + 1.915 * Math.sin(g * d) + .02 * Math.sin(2 * g * d), eps = 23.439 - 4e-7 * n
    const ra = Math.atan2(Math.cos(eps * d) * Math.sin(lambda * d), Math.cos(lambda * d)) / d
    const dec = Math.asin(Math.sin(eps * d) * Math.sin(lambda * d)) / d
    const gmst = (280.46061837 + 360.98564736629 * n) % 360
    return [((ra - gmst) % 360 + 540) % 360 - 180, dec]
  }

  // ---------------------------------------------------------------- discs and Canvas
  const discCanvas = document.createElement('canvas')
  discCanvas.width = W; discCanvas.height = H
  let discs: any
  async function discFrame(bodies: any[], frames: number) {
    discs ??= OC.Discs.createPlanetDiscs(discCanvas, {deferCompile: false})
    const gl = discCanvas.getContext('webgl2')!
    const start = performance.now()
    discs.render(bodies, 1)
    for (let i = 0; i < 4000 && discs.pending(); i++) {await new Promise(r => setTimeout(r, 10)); discs.render(bodies, 1)}
    const compileMs = +(performance.now() - start).toFixed(1)
    for (let i = 0; i < 3; i++) discs.render(bodies, 1)
    const timing = frames ? await timeFrames(gl, () => discs.render(bodies, 1), frames) : {}
    discs.render(bodies, 1)
    return {px: readGl(gl), timing: {...timing, compileMs}}
  }
  function canvasFrame(body: any, frames: number, options: any = {}) {
    const c = document.createElement('canvas'); c.width = W; c.height = H
    const ctx = c.getContext('2d')!
    const times: number[] = []
    for (let i = 0; i < Math.min(frames, 5) + 1; i++) {
      ctx.clearRect(0, 0, W, H)
      const start = performance.now(); OC.Discs.drawPlanetCanvas(ctx, body, options); ctx.getImageData(0, 0, 1, 1); times.push(performance.now() - start)
    }
    times.shift()
    // Composite over black, as the GPU frames are read.
    const px = ctx.getImageData(0, 0, W, H).data
    for (let i = 0; i < px.length; i += 4) {const a = px[i + 3] / 255; px[i] *= a; px[i + 1] *= a; px[i + 2] *= a; px[i + 3] = 255}
    return {px, alpha: ctx.getImageData(0, 0, W, H).data, timing: {cpuMs: +times.sort((a, b) => a - b)[times.length >> 1].toFixed(2)}}
  }

  // ---------------------------------------------------------------- 1. Tidal tear and tidal figure
  // The Moon at the fluid Roche limit of an equal-mass primary: (a − c)/R = 3.75/2.455³ = 0.2534, long axis 60° to the
  // left of the line of sight (the tide-three view of the 0.29 audit), lit from the right.
  const rocheAxis = [-Math.sin(Math.PI / 3), 0, Math.cos(Math.PI / 3)]
  const tideLight = (() => {const v = [.8, .25, .55], l = Math.hypot(...v); return v.map(c => c / l)})()
  async function moonDisc() {
    return {x: W / 2, y: H / 2, radius: W * .36, light: tideLight, natural: true, seed: 11, angle: 0, pitch: 0,
      biome: 'desert', color: '#8f8a82', accent: '#c9c3b8', shadow: '#3b3833', atmosphere: 0,
      surfaceImage: await image('/packs/solar/surfaces/moon/2048.webp'), opaqueSurface: true}
  }
  // Two ends along one axis, here nearly across the line of sight so both caps face the eye: progress 0.3 opens a cap
  // of chord 1.17 radii around each end. The Roche frame tears along the tide's own long axis.
  const sideAxis = [-.97, .0, .243]
  const tear = (on: boolean, axis = sideAxis) => ({direction: axis, progress: .3, ...(on ? {ends: 2} : {})})
  /** Opened share of the disc on the side of +axis and of −axis (screen x of the axis is negative). */
  function opened(px: Uint8Array | Uint8ClampedArray, intact: Uint8Array | Uint8ClampedArray, alpha?: Uint8ClampedArray, intactAlpha?: Uint8ClampedArray) {
    let plus = 0, minus = 0, nPlus = 0, nMinus = 0
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = 4 * (x + W * y)
      const a0 = intactAlpha ? intactAlpha[i + 3] : luma(intact, i) > 0 ? 255 : 0
      if (a0 < 250) continue
      const gone = alpha ? alpha[i + 3] < .5 * a0 : luma(px, i) < .5 * luma(intact, i) - 4
      if (x < W / 2) {nPlus++; if (gone) plus++} else {nMinus++; if (gone) minus++}
    }
    return {openedNearEnd: +(plus / Math.max(1, nPlus)).toFixed(4), openedFarEnd: +(minus / Math.max(1, nMinus)).toFixed(4)}
  }
  async function tearDisc(frames: number, on: boolean) {
    const body = await moonDisc()
    const intact = (await discFrame([body], 0)).px
    const {px, timing} = await discFrame([{...body, fracture: tear(on)}], frames)
    return {px, timing, metrics: opened(px, intact)}
  }
  async function tearCanvas(frames: number, on: boolean) {
    const body = await moonDisc()
    const intact = canvasFrame(body, 1)
    const options = on ? {fracture: true} : {}
    const {px, alpha, timing} = canvasFrame({...body, fracture: tear(true)}, frames, options)
    return {px, timing, metrics: opened(px, intact.px, alpha, intact.alpha)}
  }
  function outline(px: Uint8Array | Uint8ClampedArray) {
    let left = W, right = 0, topRow = H, bottom = 0
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = 4 * (x + W * y); if (px[i] + px[i + 1] + px[i + 2] < 6) continue
      left = Math.min(left, x); right = Math.max(right, x); topRow = Math.min(topRow, y); bottom = Math.max(bottom, y)
    }
    return {width: right - left + 1, height: bottom - topRow + 1}
  }
  const elongation = 3.75 / 2.455 ** 3
  // Even lighting shows the whole outline (the night limb is black otherwise).
  const flatLit = (body: any) => ({...body, light: [0, 0, 1]})
  async function tideDisc(frames: number, on: boolean) {
    const body = {...await moonDisc(), ...(on ? {tide: {axis: rocheAxis, elongation}} : {})}
    const {px, timing} = await discFrame([body], frames)
    const shape = outline((await discFrame([flatLit(body)], 0)).px)
    const torn = (await discFrame([{...body, fracture: tear(true, rocheAxis)}], 0)).px
    return {px, timing, extra: {'roche.png': png(torn)}, metrics: {...shape, elongation: on ? +elongation.toFixed(4) : 0}}
  }
  async function tideCanvas(frames: number, on: boolean) {
    const body = {...await moonDisc(), ...(on ? {tide: {axis: rocheAxis, elongation}} : {})}
    const {px, timing} = canvasFrame(body, frames)
    const shape = outline(canvasFrame(flatLit(body), 1).px)
    const torn = canvasFrame({...body, fracture: tear(true, rocheAxis)}, 1, on ? {fracture: true} : {}).px
    return {px, timing, extra: {'roche.png': png(torn)}, metrics: {...shape, elongation: on ? +elongation.toFixed(4) : 0}}
  }

  // ---------------------------------------------------------------- 2. Fireball light on clouds, air and rings
  // Earth's night side at crescent phase; a 3000 K, 300 km fireball 0.17 radii above the surface, near the lower-left limb.
  const crescent = new THREE.Vector3(.82, .12, -.56).normalize()
  const ball = {x: -.62, y: -.3, z: .95, radius: .047}
  const fireballSource = (R: number) => [{x: ball.x * R, y: ball.y * R, z: ball.z * R, radius: ball.radius * R, temperatureK: 3000}]
  const towardBall = (() => {const l = Math.hypot(ball.x, ball.y); return [ball.x / l, -ball.y / l]})()  // screen, y down
  /** Lit window on the globe below the fireball, and the air just outside the limb toward it (radius in pixels). */
  function airMetrics(px: Uint8Array | Uint8ClampedArray, radius: number, cx = W / 2, cy = H / 2) {
    const ground = meanLuma(px, (x, y) => {
      const dx = (x - cx) / radius, dy = (y - cy) / radius, r = Math.hypot(dx, dy)
      return r < .95 && (dx * towardBall[0] + dy * towardBall[1]) / Math.max(r, 1e-6) > .9 && r > .55
    })
    const limb = meanLuma(px, (x, y) => {
      const dx = (x - cx) / radius, dy = (y - cy) / radius, r = Math.hypot(dx, dy)
      return r > 1.004 && r < 1.03 && (dx * towardBall[0] + dy * towardBall[1]) / r > .94
    })
    return {groundBelowFireball: ground, limbAirTowardFireball: limb}
  }
  const projectRadius = (camera: any) => {
    // Screen radius of the unit sphere at the origin for a camera on +z at distance d, vertical fov.
    const d = camera.position.length(), half = camera.fov * Math.PI / 360
    return H / 2 * Math.tan(Math.asin(1 / d)) / Math.tan(half)
  }
  async function fireballAirThree(frames: number, on: boolean) {
    aces()
    const planet = await earth({air: OC.Planet.EARTH_ATMOSPHERE})
    planet.setLightDirection(crescent)
    planet.setPointLights(OC.Planet.createPointLights(6378137, fireballSource(6378137), 1, {layers: on}))
    const camera = new THREE.PerspectiveCamera(30, 1, .01, 100)
    camera.position.set(0, 0, 4.6); camera.lookAt(0, 0, 0)
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(ball.radius, 24, 12), new THREE.MeshBasicMaterial({color: '#ffd8a0'}))
    mesh.position.set(ball.x, ball.y, ball.z)
    const scene = sceneOf(planet, mesh), r = renderer(), gl = r.getContext()
    const timing = await timeThree(scene, camera, frames)
    r.render(scene, camera); const px = readGl(gl)
    planet.dispose(); mesh.geometry.dispose(); mesh.material.dispose()
    return {px, timing, metrics: airMetrics(px, projectRadius(camera))}
  }
  async function earthDisc() {
    return {x: W / 2, y: H / 2, radius: W * .36, light: [crescent.x, crescent.y, crescent.z], natural: true, seed: 3, angle: 0, pitch: .12,
      biome: 'ocean', color: '#2776b5', accent: '#9cd7e2', shadow: '#183e75', atmosphere: .48,
      surfaceImage: await image('/packs/solar/surfaces/earth/2048.webp'), opaqueSurface: true,
      cloudImage: await image('/packs/solar/surfaces/earth/clouds-2048.jpg')}
  }
  const discLights = (on: boolean) => OC.Discs.createPointLights(1, [{...ball, temperatureK: 3000}], 1, {layers: on})
  async function fireballAirDisc(frames: number, on: boolean) {
    const {px, timing} = await discFrame([{...await earthDisc(), pointLights: discLights(on)}], frames)
    return {px, timing, metrics: airMetrics(px, W * .36)}
  }
  async function fireballAirCanvas(frames: number, on: boolean) {
    const {px, timing} = canvasFrame({...await earthDisc(), pointLights: discLights(on)}, frames)
    return {px, timing, metrics: airMetrics(px, W * .36)}
  }
  // A Saturn-like ringed globe on its night side, the rings tilted 20° toward the eye, a fireball beside the rings.
  const ringBall = {x: -1.75, y: -.05, z: .55, radius: .06}
  const ringSun = new THREE.Vector3(.45, .25, -.86).normalize()
  /** Mean luma of the ring on the fireball's side, outside the globe (screen radius in pixels). */
  function ringMetric(px: Uint8Array | Uint8ClampedArray, radius: number) {
    return {ringNearFireball: meanLuma(px, (x, y) => {
      const dx = (x - W / 2) / radius, dy = (y - H / 2) / radius
      return dx < -1.25 && dx > -2.2 && Math.abs(dy) < .5 && luma(px, 4 * (x + W * y)) > 0
    })}
  }
  async function fireballRingsThree(frames: number, on: boolean) {
    aces()
    const R = 58232e3
    const planet = new OC.Planet.PlanetObject({id: 'saturn', name: 'Saturn', radiusM: R, coordinates: 'body-fixed-east-north-degrees'})
    planet.setStyle(0, 0, true); planet.setPhotometry('solar')
    planet.setSurfaceImage(await image('/packs/solar/surfaces/saturn/1800.webp'))
    planet.setLightDirection(ringSun)
    planet.setPointLights(OC.Planet.createPointLights(1, [{...ringBall, temperatureK: 3000}], 1, {layers: on}))
    const rings = OC.Planet.createPlanetRings(OC.Rings.saturnRingProfile())
    rings.mesh.rotation.x = -Math.PI / 2
    const tilt = new THREE.Group(); tilt.rotation.x = .35
    tilt.add(planet, rings.mesh)
    tilt.updateMatrixWorld(true)
    rings.castOn(planet)
    rings.setSun(ringSun.clone().applyQuaternion(planet.getWorldQuaternion(new THREE.Quaternion())))
    const camera = new THREE.PerspectiveCamera(30, 1, .01, 100)
    camera.position.set(0, 0, 9.5); camera.lookAt(0, 0, 0)
    const scene = sceneOf(tilt), r = renderer(), gl = r.getContext()
    const timing = await timeThree(scene, camera, frames)
    r.render(scene, camera); const px = readGl(gl)
    rings.dispose(); planet.dispose()
    return {px, timing, metrics: ringMetric(px, projectRadius(camera))}
  }
  async function fireballRingsDisc(frames: number, on: boolean) {
    const body = {x: W / 2, y: H / 2, radius: W * .19, light: [ringSun.x, ringSun.y, ringSun.z], natural: true, seed: 5, angle: 0, pitch: .35,
      biome: 'gas', color: '#c8a56e', accent: '#ead7ad', shadow: '#5a4528', atmosphere: .3, rings: true,
      ringProfile: OC.Rings.saturnRingProfile(), surfaceImage: await image('/packs/solar/surfaces/saturn/1800.webp'), opaqueSurface: true,
      pointLights: OC.Discs.createPointLights(1, [{...ringBall, temperatureK: 3000}], 1, {layers: on})}
    const {px, timing} = await discFrame([body], frames)
    return {px, timing, metrics: ringMetric(px, W * .19)}
  }

  // ---------------------------------------------------------------- 3. Multiple scattering in an umbra
  // The 2024-04-08 eclipse at 18:54 UT on the central line (the eclipse-three view of the 0.29 audit).
  function eclipse2024() {
    const jd = Date.parse('2024-04-08T18:54:00Z') / 864e5 + 2440587.5
    const R = 6378.137, sun = unit(subsolar(jd)), centre = unit([-92 - 17.6 / 60, 35 + 39.2 / 60])
    const D = 359900, along = -R * centre.dot(sun) + Math.sqrt((R * centre.dot(sun)) ** 2 - R * R + D * D)
    const moon = centre.clone().multiplyScalar(R).addScaledVector(sun, along)
    const field = OC.Eclipse.createEclipseField(R, {x: sun.x, y: sun.y, z: sun.z, angularRadius: 959.63 / 1.0018 / 3600 * Math.PI / 180},
      [{x: moon.x, y: moon.y, z: moon.z, radius: 1737.4}])
    return {sun, centre, field}
  }
  const fullAir = (on: boolean) => ({...OC.Planet.EARTH_ATMOSPHERE_FULL, ...(on ? {eclipseTransport: true} : {})})
  /** Linear radiance of the frame (float target), mean over a central square of `half` pixels. */
  function linearMean(scene: any, camera: any, half = 32) {
    const r = renderer()
    const target = new THREE.WebGLRenderTarget(W, H, {type: THREE.FloatType})
    r.setRenderTarget(target); r.render(scene, camera); r.setRenderTarget(null)
    const data = new Float32Array(W * H * 4)
    r.readRenderTargetPixels(target, 0, 0, W, H, data)
    target.dispose()
    let sum = 0, n = 0
    for (let y = H / 2 - half; y < H / 2 + half; y++) for (let x = W / 2 - half; x < W / 2 + half; x++) {
      const i = 4 * (x + W * y); sum += .2126 * data[i] + .7152 * data[i + 1] + .0722 * data[i + 2]; n++
    }
    return sum / n
  }
  async function eclipseGround(frames: number, on: boolean) {
    const {sun, centre, field} = eclipse2024()
    const planet = await earth({air: fullAir(on), clouds: false, water: false})
    planet.setLightDirection(sun); planet.setEclipse(field)
    // At 1 km on the central line: the zenith sky, and the sky 10° above the northern horizon.
    const up = centre.clone(), north = new THREE.Vector3(0, 1, 0).addScaledVector(up, -up.y).normalize()
    const camera = new THREE.PerspectiveCamera(50, 1, 1e-6, 10)
    camera.position.copy(up).multiplyScalar(1 + 1000 / 6378137); camera.up.copy(north)
    const look = (dir: any) => {camera.lookAt(camera.position.clone().add(dir)); camera.updateMatrixWorld()}
    const zenith = up.clone(), low = north.clone().multiplyScalar(Math.cos(10 * Math.PI / 180)).addScaledVector(up, Math.sin(10 * Math.PI / 180))
    const scene = sceneOf(planet), r = aces(3e4), gl = r.getContext()
    const u = planet.surface.material.uniforms, count = u.ocCasterCount.value
    const ratio = (dir: any) => {
      look(dir)
      const shaded = linearMean(scene, camera)
      u.ocCasterCount.value = 0; const open = linearMean(scene, camera); u.ocCasterCount.value = count
      return {eclipsed: +shaded.toExponential(3), open: +open.toExponential(3), ratio: +(shaded / open).toExponential(3)}
    }
    const metrics = {zenith: ratio(zenith), north10: ratio(low)}
    look(low)
    const timing = await timeThree(scene, camera, frames)
    r.render(scene, camera); const px = readGl(gl)
    look(zenith); r.render(scene, camera); const top = readGl(gl)
    planet.dispose()
    return {px, extra: {'zenith.png': png(top)}, timing, metrics}
  }
  async function eclipseSpace(frames: number, on: boolean) {
    aces()
    const {sun, centre, field} = eclipse2024()
    const planet = await earth({air: fullAir(on)})
    planet.setLightDirection(sun); planet.setEclipse(field)
    const camera = new THREE.PerspectiveCamera(30, 1, .01, 100)
    const d = Math.sqrt(1 + (1 / (.9 * Math.tan(15 * Math.PI / 180))) ** 2)
    camera.position.copy(centre).multiplyScalar(d); camera.up.set(0, 1, 0); camera.lookAt(0, 0, 0)
    camera.near = d / 100; camera.far = d * 2; camera.updateProjectionMatrix(); camera.updateMatrixWorld()
    const scene = sceneOf(planet), r = renderer(), gl = r.getContext()
    const timing = await timeThree(scene, camera, frames)
    r.render(scene, camera); const shaded = readGl(gl)
    const u = planet.surface.material.uniforms, count = u.ocCasterCount.value
    const centreShaded = linearMean(scene, camera, 3)
    u.ocCasterCount.value = 0
    r.render(scene, camera); const open = readGl(gl)
    const centreOpen = linearMean(scene, camera, 3)
    u.ocCasterCount.value = count
    let umbra = 0
    for (let i = 0; i < W * H * 4; i += 4) {const o = open[i] + open[i + 1] + open[i + 2]; if (o >= 65 && (shaded[i] + shaded[i + 1] + shaded[i + 2]) / o < .2) umbra++}
    planet.dispose()
    return {px: shaded, timing, metrics: {centreRatioLinear: +(centreShaded / centreOpen).toExponential(3), umbraPixels: umbra}}
  }

  // ---------------------------------------------------------------- 4. Tone mapping per object
  // Three Mercury globes in one ACES page: left on the shoulder curve, middle without tone mapping, right following the page.
  async function toneObjects(frames: number, on: boolean) {
    const r = aces(1.6)
    const globes: any[] = []
    for (const [k, x] of [[0, -2.3], [1, 0], [2, 2.3]]) {
      const planet = new OC.Planet.PlanetObject({id: 'mercury' + k, name: 'Mercury', radiusM: 2439.4e3, coordinates: 'body-fixed-east-north-degrees'})
      planet.setStyle(0, 0, true); planet.setPhotometry('solar'); planet.setBaseColor('#8d8478')
      planet.setSurfaceImage(await image('/packs/solar/surfaces/mercury/2048.webp'))
      planet.setLightDirection(new THREE.Vector3(.6, .3, .74).normalize())
      planet.position.set(x, 0, 0)
      globes.push(planet)
    }
    const camera = new THREE.PerspectiveCamera(30, 1, .01, 100)
    camera.position.set(0, 0, 13); camera.lookAt(0, 0, 0)
    const scene = sceneOf(...globes), gl = r.getContext()
    const shot = () => {r.render(scene, camera); return readGl(gl)}
    const page = shot()
    r.toneMapping = THREE.NoToneMapping; const none = shot(); r.toneMapping = THREE.ACESFilmicToneMapping
    if (on && globes[0].setToneMapping) {globes[0].setToneMapping({}); globes[1].setToneMapping(false); globes[2].setToneMapping(null)}
    const timing = await timeThree(scene, camera, frames)
    const px = shot()
    // The 0.29 way: the whole page on the shoulder curve (installs the global chunk; last).
    let shoulder: Uint8Array | undefined
    if (OC.Planet.useShoulderToneMapping) {OC.Planet.useShoulderToneMapping(r); shoulder = shot(); r.toneMapping = THREE.ACESFilmicToneMapping}
    const third = (k: number) => (x: number) => x >= k * W / 3 && x < (k + 1) * W / 3
    const compare = (a: Uint8Array, b: Uint8Array | undefined, k: number) => {
      if (!b) return null
      let max = 0
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (third(k)(x)) for (let c = 0; c < 3; c++) max = Math.max(max, Math.abs(a[4 * (x + W * y) + c] - b[4 * (x + W * y) + c]))
      return max
    }
    for (const g of globes) g.dispose()
    return {px, timing, metrics: {
      leftVsPageShoulder: compare(px, shoulder, 0), middleVsNone: compare(px, none, 1), rightVsPageAces: compare(px, page, 2),
      leftVsPageAces: compare(px, page, 0)}}
  }

  // ---------------------------------------------------------------- 5. The multiple-scattering table off the main thread
  async function tableBuild(frames: number, on: boolean) {
    // A parameter set no other scene uses, so the table is not cached: Earth with ground albedo 0.3.
    // The on and off runs share a page, so each takes its own albedo to build cold.
    const air = {...OC.Planet.EARTH_ATMOSPHERE_FULL, groundAlbedo: on ? .3 : .31}
    const R = 6378137
    const planet = await earth({air: null, clouds: false, water: false})
    // Longest gap between animation frames while the table builds: what a user sees as a stall.
    let last = performance.now(), worst = 0, running = true
    const loop = () => {const now = performance.now(); worst = Math.max(worst, now - last); last = now; if (running) requestAnimationFrame(loop)}
    requestAnimationFrame(loop)
    await new Promise(r => setTimeout(r, 300))
    worst = 0
    const start = performance.now()
    if (on) planet.setAtmosphere(air, {background: true}); else planet.setAtmosphere(air)
    const callMs = performance.now() - start
    if (on) await planet.atmosphereReady
    const readyMs = performance.now() - start
    await new Promise(r => setTimeout(r, 100))
    running = false
    const stall = worst
    // The table the page drew with against the 0.29 build of the same parameters on this thread.
    const table = OC.Air.atmosphereTable(air, R).data, reference = OC.BaseAir.atmosphereTable(air, R).data
    let maxRel = 0, differ = 0
    for (let i = 0; i < table.length; i++) {
      if (table[i] !== reference[i]) differ++
      maxRel = Math.max(maxRel, Math.abs(table[i] - reference[i]) / Math.max(1e-30, Math.abs(reference[i])))
    }
    // The twilight view of the 0.29 audit with these parameters.
    const up = new THREE.Vector3(0, 0, 1), west = new THREE.Vector3(-1, 0, 0), e = -4 * Math.PI / 180
    planet.setLightDirection(west.clone().multiplyScalar(Math.cos(e)).addScaledVector(up, Math.sin(e)))
    const camera = new THREE.PerspectiveCamera(70, 1, 1e-6, 10)
    camera.position.copy(up).multiplyScalar(1 + 1000 / 6378137); camera.up.copy(up)
    camera.lookAt(camera.position.clone().add(west.clone().addScaledVector(up, Math.tan(25 * Math.PI / 180))))
    const scene = sceneOf(planet), r = aces(400), gl = r.getContext()
    const timing = await timeThree(scene, camera, frames)
    r.render(scene, camera); const px = readGl(gl)
    aces()
    planet.dispose()
    return {px, timing, metrics: {background: on && !!OC.Planet.atmosphereTableAsync, callMs: +callMs.toFixed(2), readyMs: +readyMs.toFixed(1),
      longestFrameGapMs: +stall.toFixed(1), worker: OC.Air.atmosphereTableTiming ?? null, tableEntriesDiffering: differ, tableMaxRelativeDifference: maxRel}}
  }

  function info() {
    const gl = document.createElement('canvas').getContext('webgl2')
    if (!gl) return {renderer: 'none'}
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    return {renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER), timer: !!gl.getExtension('EXT_disjoint_timer_query_webgl2')}
  }
  const run: Record<string, (frames: number, on: boolean) => Promise<any>> = {
    'tear-disc': tearDisc, 'tear-canvas': tearCanvas, 'tide-disc': tideDisc, 'tide-canvas': tideCanvas,
    'fireball-air-three': fireballAirThree, 'fireball-air-disc': fireballAirDisc, 'fireball-air-canvas': fireballAirCanvas,
    'fireball-rings-three': fireballRingsThree, 'fireball-rings-disc': fireballRingsDisc,
    'eclipse-ms-ground': eclipseGround, 'eclipse-ms-space': eclipseSpace, 'tonemap-objects': toneObjects, 'table-build': tableBuild,
  }
  ;(window as any).audit = {
    async run(name: string, frames: number, on: boolean) {
      const result = await run[name](frames, on)
      const extra = Object.fromEntries(Object.entries(result.extra ?? {}))
      return {png: png(result.px), raw: Array.from(result.px as Uint8Array), extra, timing: result.timing, metrics: result.metrics}
    },
    info, maxDiff: (a: number[], b: number[]) => maxDiff(Uint8Array.from(a), Uint8Array.from(b)),
  }
}

const MIME: Record<string, string> = {'.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png', '.gz': 'application/octet-stream', '.json': 'application/json'}
async function main() {
  mkdirSync(out, {recursive: true})
  const code = await bundle()
  const args = software
    ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
    : ['--enable-gpu', '--ignore-gpu-blocklist', ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : [])]
  const browser = await chromium.launch({headless: true, args})
  try {
    const page = await browser.newPage()
    await page.route('http://audit.local/**', async route => {
      const url = new URL(route.request().url())
      if (url.pathname === '/') return route.fulfill({contentType: 'text/html', body: '<!doctype html><body style="margin:0;background:#000"></body>'})
      if (url.pathname.startsWith('/packs/')) {
        const file = join(packs, decodeURIComponent(url.pathname.slice('/packs/'.length)))
        if (!existsSync(file)) return route.fulfill({status: 404})
        return route.fulfill({contentType: MIME[extname(file)] ?? 'application/octet-stream', body: readFileSync(file)})
      }
      return route.fulfill({status: 404})
    })
    page.on('pageerror', error => console.error('page error:', error.message))
    page.on('console', message => {if (message.type() === 'error' || message.type() === 'warning') console.error('console:', message.text().slice(0, 1500))})
    await page.goto('http://audit.local/')
    await page.addScriptTag({content: code})
    await page.addScriptTag({content: `(${harness.toString()})()`})
    const info = await page.evaluate(() => (window as any).audit.info())
    console.log(label, software ? 'swiftshader' : 'hardware', JSON.stringify(info))
    const previous = only && existsSync(join(out, 'report.json')) ? JSON.parse(readFileSync(join(out, 'report.json'), 'utf8')).scenes : {}
    const report: Record<string, unknown> = {label, software, src, info, scenes: {...previous}}
    const frames = software ? 8 : 60
    const current = src === resolve(`${root}src`).replaceAll('\\', '/')
    for (const name of SCENES) {
      if (only && !only.split(',').some(o => name.includes(o))) continue
      const runs = current ? [true, false] : [true]
      const entry: Record<string, unknown> = {}
      for (const on of runs) {
        const result = await page.evaluate(([name, frames, on]) => (window as any).audit.run(name, frames, on), [name, on ? frames : Math.min(frames, 8), on] as const) as
          {png: string; raw: number[]; extra?: Record<string, string>; timing: unknown; metrics: unknown}
        const suffix = on ? '' : '-off'
        writeFileSync(join(out, `${name}${suffix}.png`), Buffer.from(result.png.split(',')[1], 'base64'))
        writeFileSync(join(out, `${name}${suffix}.rgba`), Uint8Array.from(result.raw))
        for (const [file, data] of Object.entries(result.extra ?? {})) writeFileSync(join(out, `${name}${suffix}-${file}`), Buffer.from(data.split(',')[1], 'base64'))
        entry[on ? 'on' : 'off'] = {timing: result.timing, metrics: result.metrics}
        console.log(name + suffix, JSON.stringify(result.timing), JSON.stringify(result.metrics))
      }
      ;(report.scenes as Record<string, unknown>)[name] = entry
    }
    writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2))
  } finally {await browser.close()}
}
await main()
