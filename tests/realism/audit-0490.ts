import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {extname, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'

// 0.49 render audit (docs/guides/realism.md). Each 0.49 feature is drawn on Earth (the Moon for the lunar eclipse)
// through the natural disc program, the Canvas fallback and the Three globe, and timed: GPU time per frame from
// EXT_disjoint_timer_query_webgl2 where the context has it, wall time to a one-pixel read otherwise, CPU time for the
// Canvas raster. PNGs and report.json go to .local/render-0490/<label>/<hardware|swiftshader>. Read-only on the packs.
//
//   bun tests/realism/audit-0490.ts --label after [--software] [--src .local/base/src] [--only disc,air]
//
// With --src another copy of src is bundled (the base commit unpacked under .local/base); it has no 0.49 module, so
// only the default scenes are drawn, for a pixel comparison with the current source's defaults on the same device.
const root = fileURLToPath(new URL('../../', import.meta.url)).replaceAll('\\', '/')
const arg = (name: string, fallback: string) => {
  const at = process.argv.indexOf(name)
  return at > 0 ? process.argv[at + 1] : fallback
}
const software = process.argv.includes('--software')
const label = arg('--label', 'current')
const src = resolve(arg('--src', `${root}src`)).replaceAll('\\', '/')
const current = src === resolve(`${root}src`).replaceAll('\\', '/')
const packs = resolve(arg('--packs', 'D:/repo/orbcraft/public/packs')).replaceAll('\\', '/')
const out = resolve(arg('--out', `${root}.local/render-0490`), label, software ? 'swiftshader' : 'hardware')
const only = arg('--only', '')

async function bundle() {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-0490-'))
  try {
    const entry = join(work, 'entry.ts')
    writeFileSync(entry, `
import * as THREE from '${root}node_modules/three/build/three.module.js'
import * as Discs from '${src}/gpu/planetDiscs.ts'
import {rasterPlanetDisc} from '${src}/gpu/discs/canvas.ts'
import * as Planet from '${src}/three/PlanetObject.ts'
import * as Eclipse from '${src}/gpu/eclipse.ts'
${current ? `import * as Realism from '${src}/gpu/realism/index.ts'` : 'const Realism = undefined'}
;(window as any).OC = {THREE, Discs, rasterPlanetDisc, Planet, Eclipse, Realism}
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

const FEATURES = ['default', 'physical', 'air', 'airFull', 'ocean', 'night', 'thermal', 'clouds', 'eclipse', 'lunar', 'all'] as const
const RENDERERS = ['disc', 'canvas', 'three'] as const

/** Runs in the page. */
function harness() {
  const OC = (window as any).OC
  const {THREE, Realism} = OC
  const W = 768, H = 768, CW = 384
  const images: Record<string, ImageBitmap> = {}
  const masks: Record<string, {width: number; height: number; data: Uint8Array}> = {}
  async function image(url: string) {return images[url] ??= await createImageBitmap(await (await fetch(url)).blob())}
  async function mask(url: string, width: number) {
    if (masks[url]) return masks[url]
    const raw = await new Response((await fetch(url)).body!.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
    return masks[url] = {width, height: width / 2, data: new Uint8Array(raw)}
  }
  // Illustrative emission masks (the library ships no night-lights data): lit cells on land within 3 cells of the
  // coast, every few cells; and for the thermal case, scattered hot spots on land.
  let lights: any, lava: any
  async function emission() {
    if (lights) return
    const water = await mask('/packs/solar/surfaces/earth/water-2048.u8.gz', 2048), {width, height, data} = water
    const a = new Uint8Array(width * height), b = new Uint8Array(width * height)
    for (let y = 3; y < height - 3; y++) for (let x = 3; x < width - 3; x++) {
      const i = y * width + x
      if (data[i] > 127 || Math.abs(y - height / 2) > height * .36) continue
      const coast = data[i - 3] > 127 || data[i + 3] > 127 || data[i - 3 * width] > 127 || data[i + 3 * width] > 127
      const h = Math.imul(x * 73856093 ^ y * 19349663, 2654435761) >>> 0
      if (coast ? h % 3 === 0 : h % 23 === 0) a[i] = 160 + h % 96
      if (h % 1500 === 0) for (let k = -2; k <= 2; k++) for (let m = -2; m <= 2; m++) b[i + k * width + m] = 255 - 40 * Math.max(Math.abs(k), Math.abs(m))
    }
    lights = Realism.createEmissionMask({width, height, data: a})
    lava = Realism.createEmissionMask({width, height, data: b})
  }
  const timerOf = (gl: WebGL2RenderingContext) => gl.getExtension('EXT_disjoint_timer_query_webgl2') as null | {TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number}
  async function timeFrames(gl: WebGL2RenderingContext, draw: () => void, frames: number) {
    const timer = timerOf(gl), wall: number[] = [], gpu: number[] = [], pixel = new Uint8Array(4)
    for (let i = 0; i < frames; i++) {
      const query = timer ? gl.createQuery()! : null
      const start = performance.now()
      if (query) gl.beginQuery(timer!.TIME_ELAPSED_EXT, query)
      draw()
      if (query) gl.endQuery(timer!.TIME_ELAPSED_EXT)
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
    return {frames, wallMs: med(wall), gpuMs: med(gpu)}
  }
  function readGl(gl: WebGL2RenderingContext, w = W, h = H) {
    const raw = new Uint8Array(w * h * 4)
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, raw)
    const flipped = new Uint8Array(w * h * 4)
    for (let y = 0; y < h; y++) flipped.set(raw.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4)
    return flipped
  }
  function png(pixels: Uint8Array | Uint8ClampedArray, w = W, h = H) {
    const c = document.createElement('canvas'); c.width = w; c.height = h
    const ctx = c.getContext('2d')!, img = ctx.createImageData(w, h)
    img.data.set(pixels); ctx.putImageData(img, 0, 0)
    return c.toDataURL('image/png')
  }
  const fnv = (bytes: ArrayLike<number>) => {
    let h = 0x811c9dc5
    for (let i = 0; i < bytes.length; i++) {h ^= bytes[i]; h = Math.imul(h, 0x01000193) >>> 0}
    return h.toString(16).padStart(8, '0')
  }
  const unit = (v: number[]) => {const l = Math.hypot(...v); return v.map(c => c / l) as [number, number, number]}
  const sun = unit([.86, .22, .46])
  const EARTH_R = 6371e3, MOON_R = 1737.4e3
  const moon = (options?: object) => OC.Eclipse.createEclipseField(1, {x: sun[0], y: sun[1], z: sun[2], angularRadius: .00465},
    [{x: sun[0] * 60 - .35, y: sun[1] * 60 + .1, z: sun[2] * 60 + .3, radius: .2727}], options)
  const lunar = () => OC.Eclipse.createEclipseField(1, {x: sun[0] * 1e5, y: sun[1] * 1e5, z: sun[2] * 1e5, radius: 465},
    [{x: sun[0] * 221.3, y: sun[1] * 221.3, z: sun[2] * 221.3, radius: EARTH_R / MOON_R,
      atmosphere: {scattering: Realism.EARTH_ATMOSPHERE, radiusM: EARTH_R, refractivity: Realism.surfaceRefractivity(Realism.EARTH_GAS)}}],
    {limbDarkening: Realism.SOLAR_LIMB_DARKENING})
  /** Disc options of a feature; undefined realism = the 0.48 disc. */
  function realismOf(feature: string) {
    const air = Realism?.EARTH_ATMOSPHERE
    switch (feature) {
      case 'default': return {}
      case 'physical': return {realism: {radiusM: EARTH_R}}
      case 'air': return {realism: {radiusM: EARTH_R, air}}
      case 'airFull': return {realism: {radiusM: EARTH_R, air: Realism.EARTH_ATMOSPHERE_FULL}}
      case 'ocean': return {realism: {radiusM: EARTH_R, air, ocean: {}}}
      case 'night': return {realism: {radiusM: EARTH_R, air, night: {mask: lights, gain: 3e5}}}
      case 'thermal': return {realism: {radiusM: EARTH_R, night: {mask: lava, kind: 'thermal'}}}
      case 'clouds': return {realism: {radiusM: EARTH_R, air, clouds: {}}}
      case 'eclipse': return {realism: {radiusM: EARTH_R, air}, eclipse: moon({limbDarkening: Realism.SOLAR_LIMB_DARKENING})}
      case 'all': return {realism: {radiusM: EARTH_R, air: Realism.EARTH_ATMOSPHERE_FULL, ocean: {}, night: {mask: lights, gain: 3e5}, clouds: {}},
        eclipse: moon({limbDarkening: Realism.SOLAR_LIMB_DARKENING})}
    }
    throw Error(feature)
  }
  async function earthDisc(feature: string, size: number) {
    const base = {x: size / 2, y: size / 2, radius: size * .4, light: sun, natural: true, seed: 3, angle: 2.2, pitch: .25,
      biome: 'ocean', color: '#2776b5', accent: '#9cd7e2', shadow: '#183e75', atmosphere: .48,
      surfaceImage: await image('/packs/solar/surfaces/earth/2048.webp'), opaqueSurface: true,
      surfaceWater: await mask('/packs/solar/surfaces/earth/water-2048.u8.gz', 2048), cloudImage: await image('/packs/solar/surfaces/earth/clouds-2048.jpg')}
    if (feature === 'lunar') return {...base, biome: 'desert', color: '#8d8a84', accent: '#b9b4aa', shadow: '#3b3935', atmosphere: 0,
      surfaceImage: await image('/packs/solar/surfaces/moon/2048.webp'), surfaceWater: undefined, cloudImage: undefined,
      realism: {radiusM: MOON_R, exposure: 3000}, eclipse: lunar()}
    return {...base, ...realismOf(feature)}
  }

  let discs: any, discCanvas: HTMLCanvasElement
  async function disc(feature: string, frames: number) {
    if (!discs) {discCanvas = document.createElement('canvas'); discCanvas.width = W; discCanvas.height = H; discs = OC.Discs.createPlanetDiscs(discCanvas)}
    const gl = discCanvas.getContext('webgl2')!, body = await earthDisc(feature, W)
    const compileStart = performance.now()
    let drawn = discs.render([body], 1)
    for (let i = 0; i < 6000 && (discs.pending() || !drawn); i++) {await new Promise(r => setTimeout(r, 5)); drawn = discs.render([body], 1)}
    const firstMs = +(performance.now() - compileStart).toFixed(1)
    discs.render([body], 1)
    const px = readGl(gl)
    return {px, timing: {...await timeFrames(gl, () => discs.render([body], 1), frames), firstMs}}
  }
  async function canvas(feature: string, frames: number) {
    const body = await earthDisc(feature, CW), out = new Uint8ClampedArray(CW * CW * 4), raster = {left: 0, top: 0, width: CW, height: CW, step: 1}
    OC.rasterPlanetDisc(body, raster, out)
    const times: number[] = []
    for (let i = 0; i < frames; i++) {const t = performance.now(); OC.rasterPlanetDisc(body, raster, out); times.push(performance.now() - t)}
    return {px: out, timing: {frames, cpuMs: +[...times].sort((a, b) => a - b)[times.length >> 1].toFixed(2)}, size: CW}
  }
  let three: any
  async function globe(feature: string, frames: number) {
    if (!three) {
      const c = document.createElement('canvas')
      three = new THREE.WebGLRenderer({canvas: c, antialias: true, preserveDrawingBuffer: true})
      three.setPixelRatio(1); three.setSize(W, H, false)
      three.toneMapping = THREE.ACESFilmicToneMapping
    }
    three.toneMappingExposure = feature === 'lunar' ? 300 : 1
    const planet = new OC.Planet.PlanetObject({id: 'earth', name: 'Earth', radiusM: feature === 'lunar' ? MOON_R : 6378137, coordinates: 'body-fixed-east-north-degrees'})
    planet.setStyle(0, 0, true)
    planet.setPhotometry('solar')
    planet.setLightDirection(new THREE.Vector3(...sun))
    planet.rotation.y = -2.2
    // The light and the eclipse field are in the planet's local axes; the rotation turns the surface under them.
    const local = (v: number[]) => new THREE.Vector3(...v).applyAxisAngle(new THREE.Vector3(0, 1, 0), 2.2)
    planet.setLightDirection(local(sun))
    const field = (f: any) => {
      if (!f) return f
      const s = local([f.sun[0], f.sun[1], f.sun[2]]), c = new Float32Array(f.casters)
      for (let i = 0; i < f.count; i++) {const p = local([c[4 * i], c[4 * i + 1], c[4 * i + 2]]); c[4 * i] = p.x; c[4 * i + 1] = p.y; c[4 * i + 2] = p.z}
      return {...f, sun: new Float32Array([s.x, s.y, s.z, f.sun[3]]), casters: c}
    }
    if (feature === 'lunar') {
      planet.setSurfaceImage(await image('/packs/solar/surfaces/moon/2048.webp'))
      planet.setEclipse(field(lunar()))
    } else {
      planet.setSurfaceImage(await image('/packs/solar/surfaces/earth/2048.webp'))
      planet.setCloudImage(await image('/packs/solar/surfaces/earth/clouds-2048.jpg'))
      planet.setWaterMask(await mask('/packs/solar/surfaces/earth/water-2048.u8.gz', 2048))
      if (feature !== 'physical' && feature !== 'thermal') planet.setAtmosphere(feature === 'airFull' || feature === 'all' ? OC.Planet.EARTH_ATMOSPHERE_FULL : OC.Planet.EARTH_ATMOSPHERE)
      const r = realismOf(feature) as any
      if (r.realism?.ocean) planet.setOcean(r.realism.ocean)
      if (r.realism?.night) planet.setNightEmission(r.realism.night)
      if (r.realism?.clouds) planet.setCloudLayer(r.realism.clouds)
      if (r.eclipse) planet.setEclipse(field(r.eclipse))
    }
    await planet.atmosphereReady
    const scene = new THREE.Scene()
    scene.background = new THREE.Color('#000000')
    scene.add(planet); scene.updateMatrixWorld(true)
    const camera = new THREE.PerspectiveCamera(30, 1, .01, 100)
    camera.position.set(0, 0, 4.2); camera.lookAt(0, 0, 0)
    const gl = three.getContext() as WebGL2RenderingContext
    const compileStart = performance.now()
    three.render(scene, camera)
    const firstMs = +(performance.now() - compileStart).toFixed(1)
    const px = readGl(gl)
    const timing = {...await timeFrames(gl, () => three.render(scene, camera), frames), firstMs}
    planet.dispose()
    return {px, timing}
  }
  ;(window as any).audit = {
    info() {
      const gl = document.createElement('canvas').getContext('webgl2')!
      const debug = gl.getExtension('WEBGL_debug_renderer_info')
      return {renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER), timer: !!timerOf(gl), realism: !!Realism}
    },
    async run(renderer: string, feature: string, frames: number) {
      if (Realism) await emission()
      const result = renderer === 'disc' ? await disc(feature, frames) : renderer === 'canvas' ? await canvas(feature, Math.max(2, frames >> 3)) : await globe(feature, frames)
      const size = (result as any).size ?? W
      return {png: png(result.px, size, size), hash: fnv(result.px), timing: result.timing}
    },
  }
}

const MIME: Record<string, string> = {'.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png', '.gz': 'application/gzip'}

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
    page.on('console', message => {if (message.type() === 'error') console.error('console:', message.text().slice(0, 1500))})
    await page.goto('http://audit.local/')
    await page.addScriptTag({content: code})
    await page.addScriptTag({content: `(${harness.toString()})()`})
    const info = await page.evaluate(() => (window as any).audit.info())
    console.log(label, software ? 'swiftshader' : 'hardware', JSON.stringify(info))
    const report: Record<string, any> = {label, software, src, info, runs: {}}
    const frames = software ? 6 : 60
    for (const renderer of RENDERERS) for (const feature of current ? FEATURES : (['default'] as const)) {
      const name = `${renderer}-${feature}`
      if (only && !only.split(',').some(o => name.includes(o))) continue
      const result = await page.evaluate(([r, f, n]) => (window as any).audit.run(r, f, n), [renderer, feature, frames] as const) as {png: string; hash: string; timing: unknown}
      writeFileSync(join(out, `${name}.png`), Buffer.from(result.png.split(',')[1], 'base64'))
      report.runs[name] = {hash: result.hash, timing: result.timing}
      console.log(name, result.hash, JSON.stringify(result.timing))
    }
    writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2))
  } finally {await browser.close()}
}
await main()
