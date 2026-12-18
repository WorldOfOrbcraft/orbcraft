import {existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {extname, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'

// Planet realism audit (docs/render-realism-0280.md). Renders the same scenes, at the same instant and from the same
// view, through the natural disc program (src/gpu/discs), the Three globe (src/three) and the Canvas fallback, saves
// PNGs and measures per-frame CPU submission and GPU time. Read-only on the data packs.
//
//   bun tests/realism/audit.ts --label after [--src path/to/src] [--software] [--packs D:/repo/orbcraft/public/packs]
//
// --src bundles another copy of src (for example `git archive <base> src` unpacked under .local) so the "before"
// images come from the base commit with the same harness. Hardware runs use ANGLE on D3D11; --software uses
// SwiftShader, whose times describe a CPU rasterizer, not a GPU. GPU time comes from EXT_disjoint_timer_query_webgl2
// when the context offers it; otherwise only synchronised wall time is reported.
const root = fileURLToPath(new URL('../../', import.meta.url)).replaceAll('\\', '/')
const arg = (name: string, fallback: string) => {
  const at = process.argv.indexOf(name)
  return at > 0 ? process.argv[at + 1] : fallback
}
const software = process.argv.includes('--software')
const label = arg('--label', 'current')
const src = resolve(arg('--src', `${root}src`)).replaceAll('\\', '/')
const packs = resolve(arg('--packs', 'D:/repo/orbcraft/public/packs')).replaceAll('\\', '/')
const out = resolve(arg('--out', `${root}.local/render-realism`), label, software ? 'swiftshader' : 'hardware')
const only = arg('--only', '')

async function bundle() {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-realism-'))
  try {
    const entry = join(work, 'entry.ts')
    writeFileSync(entry, `
import * as THREE from '${root}node_modules/three/build/three.module.js'
import {createPlanetDiscs, drawPlanetCanvas} from '${src}/gpu/planetDiscs.ts'
import {PlanetObject} from '${src}/three/PlanetObject.ts'
import {createAtmosphere} from '${src}/three/atmosphere.ts'
import {createPlanetRings} from '${src}/three/planetRings.ts'
;(window as any).OC = {THREE, createPlanetDiscs, drawPlanetCanvas, PlanetObject, createAtmosphere, createPlanetRings}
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

type Scene = {name: string; path: 'disc' | 'three' | 'canvas'; body: string; light: [number, number, number]}
const gibbous: [number, number, number] = [.62, .28, .73]
const crescent: [number, number, number] = [.82, .12, -.56]
const SCENES: Scene[] = [
  {name: 'disc-earth-gibbous', path: 'disc', body: 'earth', light: gibbous},
  {name: 'disc-earth-crescent', path: 'disc', body: 'earth', light: crescent},
  {name: 'disc-ocean-gibbous', path: 'disc', body: 'ocean', light: gibbous},
  {name: 'disc-gas-rings', path: 'disc', body: 'gas', light: [.55, .42, .72]},
  {name: 'three-earth-gibbous', path: 'three', body: 'earth', light: gibbous},
  {name: 'three-earth-crescent', path: 'three', body: 'earth', light: crescent},
  {name: 'three-saturn', path: 'three', body: 'saturn', light: [.55, .42, .72]},
  {name: 'canvas-earth-gibbous', path: 'canvas', body: 'earth', light: gibbous},
]

/** Runs in the page. */
function harness() {
  const OC = (window as any).OC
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
    return {frames, cpuMs: med(cpu), wallMs: med(wall), gpuMs: med(gpu), gpuTimer: !!timer}
  }
  function png(canvas: HTMLCanvasElement | OffscreenCanvas, gl?: WebGL2RenderingContext) {
    const out = document.createElement('canvas')
    out.width = W; out.height = H
    const ctx = out.getContext('2d')!
    if (gl) {
      const raw = new Uint8Array(W * H * 4), img = ctx.createImageData(W, H)
      gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, raw)
      for (let y = 0; y < H; y++) img.data.set(raw.subarray((H - 1 - y) * W * 4, (H - y) * W * 4), y * W * 4)
      ctx.putImageData(img, 0, 0)
    } else ctx.drawImage(canvas as HTMLCanvasElement, 0, 0)
    return out.toDataURL('image/png')
  }
  const sat = {inner: 1.239, outer: 2.27, maxDepth: 2.2}
  function ringProfile() {
    const n = 512, rgba = new Uint8Array(n * 4)
    for (let i = 0; i < n; i++) {
      const r = sat.inner + (i + .5) / n * (sat.outer - sat.inner)
      // Illustrative C, B, Cassini division and A ring (radii in Saturn equatorial radii; Cuzzi et al. 2009).
      const tau = r < 1.527 ? .1 : r < 1.95 ? 1.6 + .5 * Math.sin(r * 90) : r < 2.025 ? .12 : r < 2.27 ? .55 + .1 * Math.sin(r * 140) : 0
      const shade = r < 1.527 ? 150 : r < 1.95 ? 215 : 190
      rgba.set([shade, shade * .93, shade * .82, Math.round(Math.min(1, tau / sat.maxDepth) * 255)], i * 4)
    }
    return {...sat, rgba}
  }
  const discCanvas = document.createElement('canvas')
  discCanvas.width = W; discCanvas.height = H
  let discs: any
  async function discBody(body: string, light: [number, number, number]) {
    const base = {x: W / 2, y: H / 2, radius: W * .36, light, natural: true}
    if (body === 'earth') return {...base, seed: 3, angle: 0, pitch: .12, biome: 'ocean', color: '#2776b5', accent: '#9cd7e2', shadow: '#183e75',
      atmosphere: .48, surfaceImage: await image('/packs/solar/surfaces/earth/2048.webp'), opaqueSurface: true,
      surfaceWater: await mask('/packs/solar/surfaces/earth/water-2048.u8.gz', 2048), cloudImage: await image('/packs/solar/surfaces/earth/clouds-2048.jpg')}
    if (body === 'ocean') return {...base, seed: 41, angle: .3, pitch: .18, biome: 'ocean', color: '#2776b5', accent: '#9cd7e2', shadow: '#183e75', atmosphere: .48}
    return {...base, radius: W * .2, seed: 19, angle: .1, pitch: .3, biome: 'gas', color: '#d8b080', accent: '#fff1bf', shadow: '#7f492c', atmosphere: .3, rings: true}
  }
  async function disc(scene: {body: string; light: [number, number, number]}, frames: number) {
    discs ??= OC.createPlanetDiscs(discCanvas, {deferCompile: false})
    const gl = discCanvas.getContext('webgl2')!
    const bodies = [await discBody(scene.body, scene.light)]
    const compileStart = performance.now()
    discs.render(bodies, 1)
    for (let i = 0; i < 4000 && discs.pending(); i++) {await new Promise(r => setTimeout(r, 10)); discs.render(bodies, 1)}
    const compileMs = performance.now() - compileStart
    for (let i = 0; i < 3; i++) discs.render(bodies, 1)
    const timing = await timeFrames(gl, () => discs.render(bodies, 1), frames)
    discs.render(bodies, 1)
    return {png: png(discCanvas, gl), timing: {...timing, compileMs}}
  }
  async function canvas2d(scene: {body: string; light: [number, number, number]}, frames: number) {
    const c = document.createElement('canvas'); c.width = W; c.height = H
    const ctx = c.getContext('2d')!
    const body = await discBody(scene.body, scene.light)
    const times: number[] = []
    for (let i = 0; i < frames + 1; i++) {
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H)
      const start = performance.now(); OC.drawPlanetCanvas(ctx, body); ctx.getImageData(0, 0, 1, 1); times.push(performance.now() - start)
    }
    times.shift()
    return {png: png(c), timing: {frames, cpuMs: times.sort((a, b) => a - b)[times.length >> 1], wallMs: null, gpuMs: null}}
  }
  let three: any
  async function threeScene(scene: {body: string; light: [number, number, number]}, frames: number) {
    const THREE = OC.THREE
    if (!three) {
      const canvas = document.createElement('canvas')
      const renderer = new THREE.WebGLRenderer({canvas, antialias: true, preserveDrawingBuffer: true})
      renderer.setPixelRatio(1); renderer.setSize(W, H, false)
      // The host's tone mapping. Materials that include <tonemapping_fragment> follow it; others ignore it.
      renderer.toneMapping = THREE.ACESFilmicToneMapping
      renderer.toneMappingExposure = 1
      three = {renderer, canvas}
    }
    const {renderer} = three
    const sceneObj = new THREE.Scene()
    sceneObj.background = new THREE.Color('#000000')
    const camera = new THREE.PerspectiveCamera(30, 1, .01, 100)
    camera.position.set(0, 0, 4.6); camera.lookAt(0, 0, 0)
    const tilt = new THREE.Group()
    sceneObj.add(tilt)
    const planet = new OC.PlanetObject({id: scene.body, name: scene.body, radiusM: scene.body === 'saturn' ? 60268000 : 6371000, coordinates: 'body-fixed-east-north-degrees'})
    planet.setStyle(0, 0, true)
    planet.setPhotometry('solar')
    const world = new THREE.Vector3(...scene.light).normalize()
    const extras: any[] = []
    if (scene.body === 'earth') {
      planet.setSurfaceImage(await image('/packs/solar/surfaces/earth/2048.webp'))
      planet.setCloudImage(await image('/packs/solar/surfaces/earth/clouds-2048.jpg'))
      planet.rotation.x = .12
      if (planet.setAtmosphere) {
        // Current API: physically based scattering and an explicit water mask for the glint.
        planet.setAtmosphere()
        planet.setWaterMask(await mask('/packs/solar/surfaces/earth/water-2048.u8.gz', 2048))
      } else {
        const air = OC.createAtmosphere()
        planet.add(air); extras.push(air)
      }
    } else {
      planet.setSurfaceImage(await image('/packs/solar/surfaces/saturn/1800.webp'))
      planet.setReferenceAxes([1, 1, 54364 / 60268])
      camera.position.set(0, 0, 8.4)
      tilt.rotation.x = .42
      const rings = OC.createPlanetRings(ringProfile())
      rings.mesh.rotation.x = -Math.PI / 2
      tilt.add(rings.mesh); extras.push(rings)
      tilt.updateMatrixWorld(true)
      rings.setSun(world)
      rings.castOn(planet)
    }
    tilt.add(planet)
    sceneObj.updateMatrixWorld(true)
    const local = world.clone().applyQuaternion(planet.getWorldQuaternion(new THREE.Quaternion()).invert())
    planet.setLightDirection(local)
    for (const e of extras) if (e.update) e.update(camera)
    const gl = renderer.getContext() as WebGL2RenderingContext
    const compileStart = performance.now()
    renderer.render(sceneObj, camera)
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
    const compileMs = performance.now() - compileStart
    for (let i = 0; i < 3; i++) renderer.render(sceneObj, camera)
    const timing = await timeFrames(gl, () => renderer.render(sceneObj, camera), frames)
    renderer.render(sceneObj, camera)
    const shot = png(three.canvas, gl)
    for (const e of extras) if (e.dispose) e.dispose()
    planet.dispose()
    return {png: shot, timing: {...timing, compileMs}}
  }
  function info() {
    const gl = document.createElement('canvas').getContext('webgl2')
    if (!gl) return {renderer: 'none'}
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    return {renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER), timer: !!gl.getExtension('EXT_disjoint_timer_query_webgl2')}
  }
  ;(window as any).audit = {disc, canvas2d, threeScene, info}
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
    const report: Record<string, unknown> = {label, software, src, info, scenes: {}}
    const frames = software ? 8 : 60
    for (const scene of SCENES) {
      if (only && !scene.name.includes(only)) continue
      const fn = scene.path === 'disc' ? 'disc' : scene.path === 'three' ? 'threeScene' : 'canvas2d'
      const result = await page.evaluate(([fn, scene, frames]) => (window as any).audit[fn as string](scene, frames), [fn, scene, scene.path === 'canvas' ? Math.min(frames, 5) : frames] as const) as {png: string; timing: unknown}
      writeFileSync(join(out, `${scene.name}.png`), Buffer.from(result.png.split(',')[1], 'base64'))
      ;(report.scenes as Record<string, unknown>)[scene.name] = result.timing
      console.log(scene.name, JSON.stringify(result.timing))
    }
    writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2))
  } finally {await browser.close()}
}
await main()
