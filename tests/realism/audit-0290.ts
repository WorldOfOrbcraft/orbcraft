import {existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {extname, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'

// 0.29 render audit (docs/render-0290.md). Same harness as tests/realism/audit.ts: renders each scene from the same
// view at the same instant through the Three globe, the natural disc program and the Canvas fallback, saves PNGs,
// measures the item's acceptance number and per-frame GPU time. Read-only on the data packs.
//
//   bun tests/realism/audit-0290.ts --label after [--src path/to/src] [--software] [--only name]
//
// --src bundles another copy of src (the base commit unpacked under .local) for the "before" images. New APIs are
// reached through namespace imports, so the base bundle simply lacks them and draws its own output.
const root = fileURLToPath(new URL('../../', import.meta.url)).replaceAll('\\', '/')
const arg = (name: string, fallback: string) => {
  const at = process.argv.indexOf(name)
  return at > 0 ? process.argv[at + 1] : fallback
}
const software = process.argv.includes('--software')
const label = arg('--label', 'current')
const src = resolve(arg('--src', `${root}src`)).replaceAll('\\', '/')
const packs = resolve(arg('--packs', 'D:/repo/orbcraft/public/packs')).replaceAll('\\', '/')
const out = resolve(arg('--out', `${root}.local/render-0290`), label, software ? 'swiftshader' : 'hardware')
const only = arg('--only', '')

async function bundle() {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-0290-'))
  try {
    const entry = join(work, 'entry.ts')
    writeFileSync(entry, `
import * as THREE from '${root}node_modules/three/build/three.module.js'
import * as Discs from '${src}/gpu/planetDiscs.ts'
import * as Planet from '${src}/three/PlanetObject.ts'
import * as Eclipse from '${src}/gpu/eclipse.ts'
import * as Physical from '${src}/gpu/physicalSurface.ts'
;(window as any).OC = {THREE, Discs, Planet, Eclipse, Physical}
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
  'eclipse-three', 'tonemap-titan', 'tonemap-mercury', 'fireball-three', 'fireball-disc', 'fireball-canvas',
  'shake-disc', 'shake-canvas', 'twilight-space', 'twilight-ground', 'tide-three', 'cooling-strip',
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
    const med = (v: number[]) => v.length ? [...v].sort((a, b) => a - b)[v.length >> 1] : null
    return {frames, cpuMs: med(cpu), wallMs: med(wall), gpuMs: med(gpu)}
  }
  function readGl(gl: WebGL2RenderingContext) {
    const raw = new Uint8Array(W * H * 4)
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, raw)
    // Flip to top-down rows.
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
  // Every Three scene but the tone-mapping one draws through ACES at exposure 1 unless it says otherwise.
  function aces(exposure = 1) {
    const r = renderer()
    r.toneMapping = THREE.ACESFilmicToneMapping
    r.toneMappingExposure = exposure
    return r
  }
  function sceneOf(camera: any, ...objects: any[]) {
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
    const compileMs = performance.now() - start
    for (let i = 0; i < 3; i++) r.render(scene, camera)
    const timing = await timeFrames(gl, () => r.render(scene, camera), frames)
    r.render(scene, camera)
    return {...timing, compileMs}
  }
  const unit = ([lon, lat]: number[]) => {const r = Math.PI / 180; return new THREE.Vector3(Math.cos(lat * r) * Math.sin(lon * r), Math.sin(lat * r), Math.cos(lat * r) * Math.cos(lon * r))}
  // Low-precision solar position (Astronomical Almanac / NOAA form, about 0.01°): subsolar longitude and latitude.
  function subsolar(jd: number) {
    const n = jd - 2451545, d = Math.PI / 180
    const L = (280.46 + .9856474 * n) % 360, g = (357.528 + .9856003 * n) % 360
    const lambda = L + 1.915 * Math.sin(g * d) + .02 * Math.sin(2 * g * d), eps = 23.439 - 4e-7 * n
    const ra = Math.atan2(Math.cos(eps * d) * Math.sin(lambda * d), Math.cos(lambda * d)) / d
    const dec = Math.asin(Math.sin(eps * d) * Math.sin(lambda * d)) / d
    const gmst = (280.46061837 + 360.98564736629 * n) % 360
    return [((ra - gmst) % 360 + 540) % 360 - 180, dec]
  }

  async function eclipseThree(frames: number) {
    aces()
    // April 8 2024, 18:54 UT, the central line at 92°17.6′ W, 35°39.2′ N (NASA GSFC), as Solar's browser check.
    const jd = Date.parse('2024-04-08T18:54:00Z') / 864e5 + 2440587.5
    const R = 6378.137, sun = unit(subsolar(jd)), centre = unit([-92 - 17.6 / 60, 35 + 39.2 / 60])
    const D = 359900, along = -R * centre.dot(sun) + Math.sqrt((R * centre.dot(sun)) ** 2 - R * R + D * D)
    const moon = centre.clone().multiplyScalar(R).addScaledVector(sun, along)
    const field = OC.Eclipse.createEclipseField(R, {x: sun.x, y: sun.y, z: sun.z, angularRadius: 959.63 / 1.0018 / 3600 * Math.PI / 180},
      [{x: moon.x, y: moon.y, z: moon.z, radius: 1737.4}])
    const planet = await earth()
    planet.setLightDirection(sun)
    planet.setEclipse(field)
    const camera = new THREE.PerspectiveCamera(30, 1, .01, 100)
    const d = Math.sqrt(1 + (1 / (.9 * Math.tan(15 * Math.PI / 180))) ** 2)
    camera.position.copy(centre).multiplyScalar(d); camera.up.set(0, 1, 0); camera.lookAt(0, 0, 0)
    camera.near = d / 100; camera.far = d * 2; camera.updateProjectionMatrix(); camera.updateMatrixWorld()
    const scene = sceneOf(camera, planet), r = renderer(), gl = r.getContext()
    const timing = await timeThree(scene, camera, frames)
    r.render(scene, camera); const shaded = readGl(gl)
    const u = planet.surface.material.uniforms, count = u.ocCasterCount.value
    u.ocCasterCount.value = 0
    r.render(scene, camera); const open = readGl(gl)
    u.ocCasterCount.value = count
    let umbra = 0, partial = 0, clear = 0, total = 0, a = 0, b = 0
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = 4 * (x + W * y), s = shaded[i] + shaded[i + 1] + shaded[i + 2], o = open[i] + open[i + 1] + open[i + 2]
      if (o < 65) continue
      const dx = x + .5 - W / 2, dy = y + .5 - H / 2
      if (dx * dx + dy * dy <= 9) {a += s; b += o}
      const ratio = s / o
      if (ratio < .2) umbra++; else if (ratio < .96) partial++; else clear++
      total++
    }
    // Without the air: the ground alone.
    planet.setAtmosphere(null)
    r.render(scene, camera); const groundShaded = readGl(gl)
    u.ocCasterCount.value = 0; r.render(scene, camera); const groundOpen = readGl(gl); u.ocCasterCount.value = count
    let ga = 0, gb = 0
    for (let y = H / 2 - 3; y <= H / 2 + 3; y++) for (let x = W / 2 - 3; x <= W / 2 + 3; x++) {
      const i = 4 * (x + W * y), dx = x + .5 - W / 2, dy = y + .5 - H / 2
      if (dx * dx + dy * dy > 9) continue
      ga += groundShaded[i] + groundShaded[i + 1] + groundShaded[i + 2]; gb += groundOpen[i] + groundOpen[i + 1] + groundOpen[i + 2]
    }
    planet.dispose()
    return {png: png(shaded), extra: {'open.png': png(open)}, timing, metrics: {centreRatio: a / b, umbra, partial, clear, total, groundOnlyRatio: ga / gb}}
  }

  const TONE: Record<string, (r: any) => void> = {
    none: r => {r.toneMapping = THREE.NoToneMapping},
    neutral: r => {r.toneMapping = THREE.NeutralToneMapping},
    aces: r => {r.toneMapping = THREE.ACESFilmicToneMapping},
    shoulder: r => {if (OC.Planet.useShoulderToneMapping) OC.Planet.useShoulderToneMapping(r); else r.toneMapping = THREE.NeutralToneMapping},
  }
  async function toneScene(body: 'titan' | 'mercury', frames: number) {
    const radiusM = body === 'titan' ? 2574.73e3 : 2439.4e3
    const planet = new OC.Planet.PlanetObject({id: body, name: body, radiusM, coordinates: 'body-fixed-east-north-degrees'})
    planet.setStyle(0, 0, true); planet.setPhotometry('solar')
    // Solar's no-data marker colour shows through the gaps (alpha 0).
    const marker = body === 'titan' ? '#c9a66b' : '#8d8478'
    planet.setBaseColor(marker)
    planet.setSurfaceImage(await image(`/packs/solar/surfaces/${body}/2048.webp`))
    const camera = new THREE.PerspectiveCamera(30, 1, .01, 100)
    // Titan near opposition as seen from Earth (phase 5°); Mercury from above 60° N toward the polar gap, phase 40°.
    const view = body === 'titan' ? new THREE.Vector3(0, .15, 1).normalize() : new THREE.Vector3(.2, .87, .45).normalize()
    camera.position.copy(view).multiplyScalar(4.4); camera.lookAt(0, 0, 0); camera.updateMatrixWorld()
    const sunDir = view.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), (body === 'titan' ? 5 : 40) * Math.PI / 180)
    planet.setLightDirection(sunDir)
    const scene = sceneOf(camera, planet), r = renderer(), gl = r.getContext()
    const shots: Record<string, Uint8Array> = {}
    const metrics: Record<string, unknown> = {}
    let timing: any
    const markerRgb = [parseInt(marker.slice(1, 3), 16), parseInt(marker.slice(3, 5), 16), parseInt(marker.slice(5, 7), 16)]
    for (const name of ['none', 'neutral', 'aces', 'shoulder']) {
      TONE[name](r)
      if (name === 'shoulder') timing = await timeThree(scene, camera, frames)
      r.render(scene, camera)
      shots[name] = readGl(gl)
      let disc = 0, black = 0
      const px = shots[name]
      for (let i = 0; i < W * H * 4; i += 4) {
        if (px[i] + px[i + 1] + px[i + 2] === 0) continue
        disc++
        if (Math.max(px[i], px[i + 1], px[i + 2]) < 14) black++
      }
      metrics[name] = {disc, nearBlack: +(black / Math.max(1, disc)).toFixed(4)}
    }
    // Pixels at or below the knee (sRGB 225) in the untone-mapped frame: how far each operator moves them; and how many
    // gap pixels (alpha 0, lit marker colour) keep the marker hue within 10 levels of the untone-mapped frame.
    for (const name of ['neutral', 'aces', 'shoulder']) {
      let maxDark = 0, moved = 0, dark = 0
      for (let i = 0; i < W * H * 4; i += 4) {
        const a = shots.none, b = shots[name]
        if (a[i] + a[i + 1] + a[i + 2] === 0 || Math.max(a[i], a[i + 1], a[i + 2]) > 225) continue
        dark++
        const diff = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]))
        maxDark = Math.max(maxDark, diff); if (diff > 2) moved++
      }
      ;(metrics[name] as any).darkPixels = dark
      ;(metrics[name] as any).maxShiftBelowKnee = maxDark
      ;(metrics[name] as any).movedBelowKnee = +(moved / Math.max(1, dark)).toFixed(4)
    }
    metrics.marker = markerRgb
    planet.dispose()
    // Side by side: none | neutral | shoulder, each scaled to a third.
    return {png: png(shots.shoulder), extra: {'none.png': png(shots.none), 'neutral.png': png(shots.neutral), 'aces.png': png(shots.aces)}, timing, metrics}
  }

  // An impact fireball on Earth's night side: 3000 K melt, radius 300 km, 1.3 Earth radii out, crescent phase.
  const crescent = new THREE.Vector3(.82, .12, -.56).normalize()
  const fireballView = {x: -.55, y: -.25, z: 1.2, radius: .047}
  async function fireballThree(frames: number) {
    aces()
    const planet = await earth({clouds: false})
    planet.setLightDirection(crescent)
    const camera = new THREE.PerspectiveCamera(30, 1, .01, 100)
    camera.position.set(0, 0, 4.6); camera.lookAt(0, 0, 0)
    let lit = false
    if (planet.setPointLights && OC.Planet.createPointLights) {
      const R = 6378137, f = fireballView
      planet.setPointLights(OC.Planet.createPointLights(R, [{x: f.x * R, y: f.y * R, z: f.z * R, radius: f.radius * R, temperatureK: 3000}]))
      lit = true
    }
    const ball = new THREE.Mesh(new THREE.SphereGeometry(fireballView.radius, 24, 12), new THREE.MeshBasicMaterial({color: '#ffd8a0'}))
    ball.position.set(fireballView.x, fireballView.y, fireballView.z)
    const scene = sceneOf(camera, planet, ball), r = renderer(), gl = r.getContext()
    const timing = await timeThree(scene, camera, frames)
    r.render(scene, camera); const px = readGl(gl)
    planet.dispose(); ball.geometry.dispose(); ball.material.dispose()
    return {png: png(px), timing, metrics: {pointLights: lit, nightMean: nightMean(px)}}
  }
  // Mean sRGB luma of the lower-left quarter of the globe, where the fireball lights the night side.
  function nightMean(px: Uint8Array | Uint8ClampedArray) {
    let sum = 0, n = 0
    for (let y = Math.round(H * .5); y < Math.round(H * .7); y++) for (let x = Math.round(W * .3); x < Math.round(W * .5); x++) {
      const i = 4 * (x + W * y); sum += .2126 * px[i] + .7152 * px[i + 1] + .0722 * px[i + 2]; n++
    }
    return +(sum / n).toFixed(2)
  }

  const discCanvas = document.createElement('canvas')
  discCanvas.width = W; discCanvas.height = H
  let discs: any
  async function earthDisc() {
    return {x: W / 2, y: H / 2, radius: W * .36, light: [crescent.x, crescent.y, crescent.z], natural: true, seed: 3, angle: 0, pitch: .12,
      biome: 'ocean', color: '#2776b5', accent: '#9cd7e2', shadow: '#183e75', atmosphere: .48,
      surfaceImage: await image('/packs/solar/surfaces/earth/2048.webp'), opaqueSurface: true}
  }
  function fireballLights() {
    const f = fireballView
    return OC.Discs.createPointLights?.(1, [{x: f.x, y: f.y, z: f.z, radius: f.radius, temperatureK: 3000}])
  }
  async function discFrame(bodies: any[], frames: number) {
    discs ??= OC.Discs.createPlanetDiscs(discCanvas, {deferCompile: false})
    const gl = discCanvas.getContext('webgl2')!
    const start = performance.now()
    discs.render(bodies, 1)
    for (let i = 0; i < 4000 && discs.pending(); i++) {await new Promise(r => setTimeout(r, 10)); discs.render(bodies, 1)}
    const compileMs = performance.now() - start
    for (let i = 0; i < 3; i++) discs.render(bodies, 1)
    const timing = await timeFrames(gl, () => discs.render(bodies, 1), frames)
    discs.render(bodies, 1)
    return {px: readGl(gl), timing: {...timing, compileMs}}
  }
  function canvasFrame(body: any, frames: number) {
    const c = document.createElement('canvas'); c.width = W; c.height = H
    const ctx = c.getContext('2d')!
    const times: number[] = []
    for (let i = 0; i < Math.min(frames, 5) + 1; i++) {
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H)
      const start = performance.now(); OC.Discs.drawPlanetCanvas(ctx, body); ctx.getImageData(0, 0, 1, 1); times.push(performance.now() - start)
    }
    times.shift()
    return {px: ctx.getImageData(0, 0, W, H).data, timing: {cpuMs: times.sort((a, b) => a - b)[times.length >> 1]}}
  }
  async function fireballDisc(frames: number) {
    const lights = fireballLights()
    const {px, timing} = await discFrame([{...await earthDisc(), pointLights: lights}], frames)
    return {png: png(px), timing, metrics: {pointLights: !!lights, nightMean: nightMean(px)}}
  }
  async function fireballCanvas(frames: number) {
    const lights = fireballLights()
    const {px, timing} = canvasFrame({...await earthDisc(), pointLights: lights}, frames)
    return {png: png(px), timing, metrics: {pointLights: !!lights, nightMean: nightMean(px)}}
  }

  // A synthetic rock-world ground-motion field: surface waves of an Mw 8.5 event, 1 m/s at the source falling to
  // about 10⁻³ m/s at 40° (docs/sim-realism-0280.md), as a ring packet plus the decaying epicentral region.
  function shakeFrame() {
    const width = 512, height = 256, n = width * height
    const shake = new Float32Array(n), zero = new Float32Array(n)
    const src = unit([20, 10]), d = Math.PI / 180
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
      const lon = (i + .5) / width * 360 - 180, lat = 90 - (j + .5) / height * 180
      const delta = Math.acos(Math.max(-1, Math.min(1, unit([lon, lat]).dot(src)))) / d
      const near = 1 / (1 + (delta / .6) ** 2)
      const ring = 1e-3 * (40 / Math.max(delta, 1)) * Math.exp(-(((delta - 40) / 4) ** 2)) * (1 + .5 * Math.cos(delta * 1.7))
      const coda = 3e-4 * Math.exp(-delta / 25) * (delta < 40 ? 1 : 0)
      shake[j * width + i] = near + ring + coda
    }
    return {width, height, radiusM: 6371e3, heatScaleK: 1, gravityMps2: 9.81, material: 'rock',
      revision: {terrain: 0, wave: 0, wind: 0, heat: 0, shake: 1},
      heightDelta: zero, groundElevationM: zero, waterDatumM: zero, heat: zero, wave: zero, water: zero, waterSpeedMps: zero,
      waterJumpMps: zero, shake, windEast: zero, windNorth: zero}
  }
  let shakeForces: any
  async function shakeBody() {
    shakeForces ??= shakeFrame()
    return {x: W / 2, y: H / 2, radius: W * .36, light: [-.45, .55, .7], natural: true, seed: 7, angle: -.35, pitch: .17,
      biome: 'desert', color: '#a88763', accent: '#e3c79a', shadow: '#5b4029', atmosphere: .2,
      field: {forces: shakeForces, mode: 'rock', seconds: 1, shake: OC.Discs.SHAKE_LOG_SCALE}}
  }
  // Relief the field adds: luma change against the same body drawn without a field, over the disc.
  function relief(px: Uint8Array | Uint8ClampedArray, flat: Uint8Array | Uint8ClampedArray) {
    let sum = 0, n = 0, seen = 0
    const l = (p: Uint8Array | Uint8ClampedArray, k: number) => .2126 * p[k] + .7152 * p[k + 1] + .0722 * p[k + 2]
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const dx = x - W / 2, dy = y - H / 2
      if (dx * dx + dy * dy > (W * .34) ** 2) continue
      const d = Math.abs(l(px, 4 * (x + W * y)) - l(flat, 4 * (x + W * y)))
      sum += d; n++; if (d > 2) seen++
    }
    return {meanLumaChange: +(sum / n).toFixed(3), visibleShare: +(seen / n).toFixed(4)}
  }
  const flatBody = async () => {const b: any = await shakeBody(); delete b.field; return b}
  async function shakeDisc(frames: number) {
    const flat = (await discFrame([await flatBody()], 1)).px
    const {px, timing} = await discFrame([await shakeBody()], frames)
    return {png: png(px), timing, metrics: {log: !!OC.Discs.SHAKE_LOG_SCALE, ...relief(px, flat)}}
  }
  async function shakeCanvas(frames: number) {
    const flat = canvasFrame(await flatBody(), 1).px
    const {px, timing} = canvasFrame(await shakeBody(), frames)
    return {png: png(px), timing, metrics: {log: !!OC.Discs.SHAKE_LOG_SCALE, ...relief(px, flat)}}
  }

  const twilightAir = () => OC.Planet.EARTH_ATMOSPHERE_FULL ?? OC.Planet.EARTH_ATMOSPHERE
  async function twilightSpace(frames: number) {
    aces()
    const planet = await earth({air: twilightAir(), clouds: false})
    planet.setLightDirection(crescent)
    const camera = new THREE.PerspectiveCamera(30, 1, .01, 100)
    camera.position.set(0, 0, 4.6); camera.lookAt(0, 0, 0)
    const scene = sceneOf(camera, planet), r = renderer(), gl = r.getContext()
    const timing = await timeThree(scene, camera, frames)
    r.render(scene, camera); const shown = readGl(gl)
    r.toneMappingExposure = SPACE_TWILIGHT_EXPOSURE
    r.render(scene, camera); const px = readGl(gl)
    r.toneMappingExposure = 1
    // Luma in bands of the sun's zenith cosine on the ground (projected from the pixel's ray), and of the sky
    // beyond the limb on the night side.
    const bands: Record<string, [number, number]> = {day: [0, 0], 'twilight 0..-6°': [0, 0], 'twilight -6..-12°': [0, 0], 'limb night': [0, 0], 'limb day': [0, 0]}
    const inv = camera.projectionMatrixInverse, world = camera.matrixWorld
    for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) {
      const ndc = new THREE.Vector3((x + .5) / W * 2 - 1, 1 - (y + .5) / H * 2, .5).applyMatrix4(inv).applyMatrix4(world)
      const o = camera.position, d = ndc.sub(o).normalize()
      const b = o.dot(d), c = o.dot(o) - 1, disc = b * b - c
      const i = 4 * (x + W * y), l = .2126 * px[i] + .7152 * px[i + 1] + .0722 * px[i + 2]
      let band: string | undefined
      if (disc > 0) {
        const p = o.clone().addScaledVector(d, -b - Math.sqrt(disc)), mu = p.dot(crescent)
        band = mu > .1 ? 'day' : mu > -.1045 && mu <= 0 ? 'twilight 0..-6°' : mu > -.2079 && mu <= -.1045 ? 'twilight -6..-12°' : undefined
      } else {
        const closest = o.clone().addScaledVector(d, -b), r = closest.length()
        if (r < 1.012) band = closest.dot(crescent) < -.2 ? 'limb night' : closest.dot(crescent) > .2 ? 'limb day' : undefined
      }
      if (band) {bands[band][0] += l; bands[band][1]++}
    }
    planet.dispose()
    return {png: png(shown), extra: {'x64.png': png(px)}, timing, metrics: {exposure: SPACE_TWILIGHT_EXPOSURE, full: !!OC.Planet.EARTH_ATMOSPHERE_FULL, ...Object.fromEntries(Object.entries(bands).map(([k, [s, n]]) => [k, +(s / Math.max(1, n)).toFixed(2)]))}}
  }
  // Twilight sky radiance is about 10⁻³ of the day sky's: shown and measured through a fixed exposure.
  const GROUND_EXPOSURE = 400, SPACE_TWILIGHT_EXPOSURE = 64
  async function twilightGround(frames: number) {
    // Standing at 1 km on the equator, looking west 10° above the horizon toward a sun 4° below it.
    const planet = await earth({air: twilightAir(), clouds: false, water: false})
    const up = new THREE.Vector3(0, 0, 1), west = new THREE.Vector3(-1, 0, 0), e = -4 * Math.PI / 180
    planet.setLightDirection(west.clone().multiplyScalar(Math.cos(e)).addScaledVector(up, Math.sin(e)))
    const camera = new THREE.PerspectiveCamera(70, 1, 1e-6, 10)
    camera.position.copy(up).multiplyScalar(1 + 1000 / 6378137)
    camera.up.copy(up)
    camera.lookAt(camera.position.clone().add(west.clone().addScaledVector(up, Math.tan(25 * Math.PI / 180))))
    const scene = sceneOf(camera, planet), r = aces(GROUND_EXPOSURE), gl = r.getContext()
    const timing = await timeThree(scene, camera, frames)
    r.render(scene, camera); const px = readGl(gl)
    const row = (p: Uint8Array, fy: number) => {const s = [0, 0, 0]; for (let x = 0; x < W; x++) {const i = 4 * (x + W * Math.round(fy * H)); for (let c = 0; c < 3; c++) s[c] += p[i + c]} return s.map(v => Math.round(v / W))}
    const luma = (rgb: number[]) => +(.2126 * rgb[0] + .7152 * rgb[1] + .0722 * rgb[2]).toFixed(1)
    // Rows: 60° (top), 25° (centre) and 3° (just above the dip of the horizon) elevation.
    const read = (p: Uint8Array) => Object.fromEntries([['60°', .0], ['25°', .5], ['3°', .78]].map(([k, fy]) => {const c = row(p, fy as number); return [k, {luma: luma(c), rgb: c}]}))
    const metrics: Record<string, unknown> = {exposure: GROUND_EXPOSURE, shown: read(px)}
    const E = OC.Planet.EARTH_ATMOSPHERE, F = OC.Planet.EARTH_ATMOSPHERE_FULL
    const extra: Record<string, string> = {}
    if (F) for (const [name, air] of Object.entries({single: E, ozone: {...E, ozone: F.ozone, ozoneLayer: F.ozoneLayer}, multiple: {...E, multipleScattering: true, groundAlbedo: .1}})) {
      planet.setAtmosphere(air); r.render(scene, camera); const v = readGl(gl)
      metrics[name] = read(v); extra[name + '.png'] = png(v)
    }
    aces()
    planet.dispose()
    return {png: png(px), extra, timing, metrics}
  }

  // The Moon at the fluid Roche limit of the Earth: (a − c)/R = 3.75 / 2.455³ ≈ 0.25 (Doomsday's case), long axis
  // toward the Earth, 60° to the left of the line of sight; lit from the right.
  async function tideThree(frames: number) {
    aces()
    const planet = new OC.Planet.PlanetObject({id: 'moon', name: 'Moon', radiusM: 1737.4e3, coordinates: 'body-fixed-east-north-degrees'})
    planet.setStyle(0, 0, true); planet.setPhotometry('solar')
    planet.setSurfaceImage(await image('/packs/solar/surfaces/moon/2048.webp'))
    planet.setLightDirection(new THREE.Vector3(.8, .25, .55).normalize())
    const axis = [-Math.sin(Math.PI / 3), 0, Math.cos(Math.PI / 3)]
    let elongated = false
    if (planet.setTide) {planet.setTide({axis, elongation: OC.Planet.equilibriumElongation(1, 2.455)}); elongated = true}
    const camera = new THREE.PerspectiveCamera(30, 1, .01, 100)
    camera.position.set(0, 0, 4.6); camera.lookAt(0, 0, 0)
    const scene = sceneOf(camera, planet), r = renderer(), gl = r.getContext()
    const timing = await timeThree(scene, camera, frames)
    r.render(scene, camera); const shown = readGl(gl)
    // Silhouette extent on screen, from an unlit frame (the night limb is black when lit).
    planet.setStyle(0, 0, false); r.render(scene, camera); const px = readGl(gl); planet.setStyle(0, 0, true)
    let left = W, right = 0, topRow = H, bottom = 0
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = 4 * (x + W * y); if (px[i] + px[i + 1] + px[i + 2] === 0) continue
      left = Math.min(left, x); right = Math.max(right, x); topRow = Math.min(topRow, y); bottom = Math.max(bottom, y)
    }
    const ray = new THREE.Ray(camera.position.clone(), new THREE.Vector3(0, 0, -1))
    const hit = planet.intersectReference(ray)
    planet.dispose()
    return {png: png(shown), timing, metrics: {elongated, elongation: elongated ? +OC.Planet.equilibriumElongation(1, 2.455).toFixed(4) : 0,
      width: right - left + 1, height: bottom - topRow + 1, centreHitZ: hit ? +hit.z.toFixed(4) : null}}
  }

  function coolingStrip() {
    // Rows (top to bottom): the arbitrary exp(−age/τ) ramp with τ = 47 min at 3000 K; Stefan–Boltzmann, lumped
    // 5 cm spatter at 1500 K; 100 m fragment with a crust at 2000 K and full melt; 100 km fragment with a crust.
    // Columns: log time from 1 s to 10 years. Display radiance through an exposure of 1/2000 and the shoulder curve.
    const c = document.createElement('canvas'); c.width = W; c.height = H
    const ctx = c.getContext('2d')!, img = ctx.createImageData(W, H)
    const thermal = OC.Physical.thermalRadiance, cooling = OC.Discs.radiativeCooling
    const rows: ((t: number, out: Float64Array) => void)[] = [
      (t, out) => {thermal(3000, out); for (let k = 0; k < 3; k++) out[k] *= Math.exp(-t / 2820)},
    ]
    if (cooling) for (const f of [{temperatureK: 1500, radiusM: .05}, {temperatureK: 2000, radiusM: 100, meltFraction: 1, surface: 'crust'}, {temperatureK: 2000, radiusM: 1e5, meltFraction: 1, surface: 'crust'}]) {
      const curve = cooling(f); rows.push((t, out) => curve.glow(t, out))
    }
    const out = new Float64Array(3), shoulder = (v: number) => v <= .76 ? v : 1 - .0576 / (v + .24 - .76)
    for (let x = 0; x < W; x++) {
      const t = 10 ** (x / (W - 1) * Math.log10(3.15e8))
      rows.forEach((f, k) => {
        f(t, out)
        const col = [0, 1, 2].map(c => {const v = shoulder(Math.max(0, out[c] / 2000)); return Math.round(255 * (v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055))})
        for (let y = Math.round(k * H / 4) + 8; y < Math.round((k + 1) * H / 4) - 8; y++) img.data.set([...col, 255], 4 * (x + W * y))
      })
    }
    ctx.putImageData(img, 0, 0)
    return {png: c.toDataURL('image/png'), timing: {}, metrics: {rows: rows.length}}
  }

  function info() {
    const gl = document.createElement('canvas').getContext('webgl2')
    if (!gl) return {renderer: 'none'}
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    return {renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER), timer: !!gl.getExtension('EXT_disjoint_timer_query_webgl2')}
  }
  const run: Record<string, (frames: number) => Promise<any> | any> = {
    'eclipse-three': eclipseThree, 'tonemap-titan': f => toneScene('titan', f), 'tonemap-mercury': f => toneScene('mercury', f),
    'fireball-three': fireballThree, 'fireball-disc': fireballDisc, 'fireball-canvas': fireballCanvas,
    'shake-disc': shakeDisc, 'shake-canvas': shakeCanvas, 'twilight-space': twilightSpace, 'twilight-ground': twilightGround,
    'tide-three': tideThree, 'cooling-strip': coolingStrip,
  }
  ;(window as any).audit = {run: (name: string, frames: number) => run[name](frames), info}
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
    // `--only` refreshes the named scenes and keeps the others from the last run on this path.
    const previous = only && existsSync(join(out, 'report.json')) ? JSON.parse(readFileSync(join(out, 'report.json'), 'utf8')).scenes : {}
    const report: Record<string, unknown> = {label, software, src, info, scenes: {...previous}}
    const frames = software ? 8 : 60
    for (const name of SCENES) {
      if (only && !only.split(',').some(o => name.includes(o))) continue
      const result = await page.evaluate(([name, frames]) => (window as any).audit.run(name, frames), [name, frames] as const) as
        {png: string; extra?: Record<string, string>; timing: unknown; metrics: unknown}
      writeFileSync(join(out, `${name}.png`), Buffer.from(result.png.split(',')[1], 'base64'))
      for (const [file, data] of Object.entries(result.extra ?? {})) writeFileSync(join(out, `${name}-${file}`), Buffer.from(data.split(',')[1], 'base64'))
      ;(report.scenes as Record<string, unknown>)[name] = {timing: result.timing, metrics: result.metrics}
      console.log(name, JSON.stringify(result.timing), JSON.stringify(result.metrics))
    }
    writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2))
  } finally {await browser.close()}
}
await main()
