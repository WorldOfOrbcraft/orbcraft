import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {extname, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'

// 0.50 link audit of the physical disc program (docs/guides/realism.md#programs). Three parts, each in a fresh
// Chromium (a new profile: no program cache) so that no link is warm:
//   compile  every feature mask (0–15) of the physical variant, as plain, stroked, force-field, mapped-water and
//            stroked-field-water programs: each must link;
//   pixels   one Earth disc per scene drawn with `realismPrograms: 'single'` (the 0.49 program, all features) and
//            'per-feature' (this release's default) in one context: the pixel hashes must match;
//   link     first-link time of the scene's physical program, from `linkProgram` to COMPLETION_STATUS_KHR (or to
//            the LINK_STATUS read without the extension), for the full source (byte-identical to 0.49) and the
//            scene's own mask; and the renderer's time from the first `render` until nothing is pending.
//
//   bun tests/realism/link-0500.ts [--software] [--runs 3] [--only link] [--variant plain] [--masks -1,0,15]
//
// Results go to .local/link-0500/<hardware|swiftshader>/report.json. Read-only on the packs.
const root = fileURLToPath(new URL('../../', import.meta.url)).replaceAll('\\', '/')
const arg = (name: string, fallback: string) => {
  const at = process.argv.indexOf(name)
  return at > 0 ? process.argv[at + 1] : fallback
}
const software = process.argv.includes('--software')
const runs = Number(arg('--runs', '3'))
const only = arg('--only', '')
const variant = arg('--variant', 'mapped-water')
const maskList = arg('--masks', '-1,0,1,2,4,8,3,9,15').split(',').map(Number)
const packs = resolve(arg('--packs', 'D:/repo/orbcraft/public/packs')).replaceAll('\\', '/')
const out = resolve(arg('--out', `${root}.local/link-0500`), software ? 'swiftshader' : 'hardware')

async function bundle() {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-0500-'))
  try {
    const entry = join(work, 'entry.ts')
    writeFileSync(entry, `
import * as Discs from '${root}src/gpu/planetDiscs.ts'
import {naturalFragment} from '${root}src/gpu/discs/natural.ts'
import {discVertex} from '${root}src/gpu/discs/shaders.ts'
import * as Realism from '${root}src/gpu/realism/index.ts'
import {createEclipseField} from '${root}src/gpu/eclipse.ts'
;(window as any).OC = {Discs, naturalFragment, discVertex, Realism, createEclipseField}
`)
    const result = await Bun.build({entrypoints: [entry], target: 'browser', format: 'iife', minify: false})
    if (!result.success) throw Error(result.logs.join('\n'))
    return await result.outputs[0].text()
  } finally {rmSync(work, {recursive: true, force: true})}
}

/** Scenes: realism options and the feature mask they use (air 1, ocean 2, night 4, clouds 8). */
const SCENES = {physical: 0, air: 1, ocean: 3, night: 5, clouds: 9, all: 15} as const

/** Runs in the page. */
function harness() {
  const OC = (window as any).OC
  const {Realism} = OC
  const W = 512
  const unit = (v: number[]) => {const l = Math.hypot(...v); return v.map(c => c / l) as [number, number, number]}
  const sun = unit([.86, .22, .46])
  let assets: any
  async function load() {
    if (assets) return assets
    const image = async (url: string) => createImageBitmap(await (await fetch(url)).blob())
    const raw = new Uint8Array(await new Response((await fetch('/packs/solar/surfaces/earth/water-2048.u8.gz')).body!.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())
    const water = {width: 2048, height: 1024, data: raw}
    const lights = new Uint8Array(2048 * 1024)
    for (let i = 0; i < lights.length; i += 97) if (raw[i] < 128) lights[i] = 200
    assets = {surface: await image('/packs/solar/surfaces/earth/2048.webp'), clouds: await image('/packs/solar/surfaces/earth/clouds-2048.jpg'), water,
      lights: Realism.createEmissionMask({width: 2048, height: 1024, data: lights})}
    return assets
  }
  async function disc(scene: string) {
    const a = await load(), air = Realism.EARTH_ATMOSPHERE
    const realism: any = {radiusM: 6371e3}
    const mask = ({physical: 0, air: 1, ocean: 3, night: 5, clouds: 9, all: 15} as Record<string, number>)[scene]
    if (mask & 1) realism.air = scene === 'all' ? Realism.EARTH_ATMOSPHERE_FULL : air
    if (mask & 2) realism.ocean = {}
    if (mask & 4) realism.night = {mask: a.lights, gain: 3e5}
    if (mask & 8) realism.clouds = {}
    return {x: W / 2, y: W / 2, radius: W * .4, light: sun, natural: true, seed: 3, angle: 2.2, pitch: .25, biome: 'ocean', color: '#2776b5',
      accent: '#9cd7e2', shadow: '#183e75', atmosphere: .48, surfaceImage: a.surface, opaqueSurface: true, surfaceWater: a.water, cloudImage: a.clouds, realism,
      ...(scene === 'all' ? {eclipse: OC.createEclipseField(1, {x: sun[0], y: sun[1], z: sun[2], angularRadius: .00465},
        [{x: sun[0] * 60 - .35, y: sun[1] * 60 + .1, z: sun[2] * 60 + .3, radius: .2727}], {limbDarkening: Realism.SOLAR_LIMB_DARKENING})} : {})}
  }
  const fnv = (bytes: ArrayLike<number>) => {
    let h = 0x811c9dc5
    for (let i = 0; i < bytes.length; i++) {h ^= bytes[i]; h = Math.imul(h, 0x01000193) >>> 0}
    return h.toString(16).padStart(8, '0')
  }
  const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
  /** Links one program and times it without blocking where the extension allows. */
  async function link(gl: WebGL2RenderingContext, fragment: string) {
    const parallel = gl.getExtension('KHR_parallel_shader_compile') as {COMPLETION_STATUS_KHR: number} | null
    const program = gl.createProgram()!
    for (const [kind, source] of [[gl.VERTEX_SHADER, OC.discVertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(kind)!
      gl.shaderSource(shader, source); gl.compileShader(shader); gl.attachShader(program, shader)
    }
    const start = performance.now()
    gl.linkProgram(program)
    let longest = 0
    if (parallel) while (!gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR)) {const t = performance.now(); await wait(2); longest = Math.max(longest, performance.now() - t)}
    const read = performance.now()
    const linked = !!gl.getProgramParameter(program, gl.LINK_STATUS)
    const ms = performance.now() - start
    const log = linked ? '' : gl.getProgramInfoLog(program)
    gl.deleteProgram(program)
    return {linked, ms: +ms.toFixed(1), readMs: +(performance.now() - read).toFixed(1), log}
  }
  ;(window as any).audit = {
    info() {
      const gl = document.createElement('canvas').getContext('webgl2')!
      const debug = gl.getExtension('WEBGL_debug_renderer_info')
      return {renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER), parallel: !!gl.getExtension('KHR_parallel_shader_compile')}
    },
    async compile(mask: number) {
      const gl = document.createElement('canvas').getContext('webgl2')!
      const results: Record<string, unknown> = {}
      // plain, stroked, force field, mapped with water, stroked with field and water
      for (const [name, strokes, field, mapped, water] of [['plain', 0, 0, 0, 0], ['strokes', 1, 0, 0, 0], ['field', 0, 1, 0, 0], ['mapped-water', 0, 0, 1, 1], ['strokes-field-water', 1, 1, 0, 1]] as const) {
        const r = await link(gl, OC.naturalFragment(!!strokes, !!field, !!mapped, !!water, mask))
        results[name] = r.linked ? r.ms : 'FAILED ' + (r.log ?? '').slice(0, 400)
      }
      return results
    },
    async linkTime(mask: number, variant: string) {
      const gl = document.createElement('canvas').getContext('webgl2')!
      // Default: the disc renderer's program for an opaque Earth map with a water mask (natural, mapped, water: 2 | 8 | 16);
      // 'plain' is the procedural natural material without a map.
      const mapped = variant === 'mapped-water'
      return link(gl, OC.naturalFragment(false, false, mapped, mapped, mask < 0 ? false : mask))
    },
    async renderer(scene: string, mode: string) {
      const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = W
      const discs = OC.Discs.createPlanetDiscs(canvas, {deferCompile: true, spreadCompile: true, realismPrograms: mode})
      const body = await disc(scene)
      const start = performance.now()
      let drawn = discs.render([body], 1), longest = 0, frames = 0, last = performance.now()
      while (discs.pending() || !drawn) {
        await new Promise(r => requestAnimationFrame(r))
        const t = performance.now(); longest = Math.max(longest, t - last); last = t
        drawn = discs.render([body], 1); frames++
        if (t - start > 120000) break
      }
      const firstMs = +(performance.now() - start).toFixed(1)
      discs.render([body], 1)
      const gl = canvas.getContext('webgl2')!, px = new Uint8Array(W * W * 4)
      gl.readPixels(0, 0, W, W, gl.RGBA, gl.UNSIGNED_BYTE, px)
      const stats = discs.compileStats()
      discs.dispose()
      return {firstMs, frames, longestFrameMs: +longest.toFixed(1), hash: fnv(px), stats}
    },
  }
}

const MIME: Record<string, string> = {'.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png', '.gz': 'application/gzip'}

async function page(code: string) {
  const args = software
    ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
    : ['--enable-gpu', '--ignore-gpu-blocklist', ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : [])]
  const browser = await chromium.launch({headless: true, args})
  const p = await browser.newPage()
  await p.route('http://audit.local/**', async route => {
    const url = new URL(route.request().url())
    if (url.pathname === '/') return route.fulfill({contentType: 'text/html', body: '<!doctype html><body style="margin:0;background:#000"></body>'})
    if (url.pathname.startsWith('/packs/')) {
      const file = join(packs, decodeURIComponent(url.pathname.slice('/packs/'.length)))
      if (!existsSync(file)) return route.fulfill({status: 404})
      return route.fulfill({contentType: MIME[extname(file)] ?? 'application/octet-stream', body: readFileSync(file)})
    }
    return route.fulfill({status: 404})
  })
  p.on('pageerror', error => console.error('page error:', error.message))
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
  for (const part of ['compile', 'pixels', 'link', 'renderer']) report[part] ??= {}
  Object.assign(report, {software, runs})
  {
    const {page: p, close} = await page(code)
    report.info = await p.evaluate(() => (window as any).audit.info())
    console.log(software ? 'swiftshader' : 'hardware', JSON.stringify(report.info))
    await close()
  }
  if (!only || only === 'compile') for (let mask = 0; mask <= 15; mask++) {
    const {page: p, close} = await page(code)
    report.compile[mask] = await p.evaluate(m => (window as any).audit.compile(m), mask)
    console.log('compile', mask, JSON.stringify(report.compile[mask]))
    await close()
  }
  if (!only || only === 'pixels') for (const scene of Object.keys(SCENES)) {
    const {page: p, close} = await page(code)
    const single = await p.evaluate(([s]) => (window as any).audit.renderer(s, 'single'), [scene])
    const split = await p.evaluate(([s]) => (window as any).audit.renderer(s, 'per-feature'), [scene])
    report.pixels[scene] = {single: single.hash, perFeature: split.hash, same: single.hash === split.hash}
    console.log('pixels', scene, single.hash, split.hash, single.hash === split.hash ? 'same' : 'DIFFERENT')
    await close()
  }
  // Masks: -1 the natural program without realism, 0 physical photometry alone, then single features, air + ocean,
  // air + clouds, and all four (the 0.49 program). Runs interleave the masks so drift spreads over all of them.
  if (!only || only === 'link') {
    const masks = maskList, rows: any[] = []
    for (let run = 0; run < runs; run++) for (const mask of masks) {
      const {page: p, close} = await page(code)
      const r = await p.evaluate(([m, v]) => (window as any).audit.linkTime(m, v), [mask, variant] as const)
      rows.push({run, mask, ...r})
      console.log('link', run, mask, r.linked, r.ms, r.readMs)
      await close()
    }
    const key = variant
    report.link[key] ??= {}
    for (const mask of masks) {
      const v = rows.filter(r => r.mask === mask).map(r => r.ms).sort((a, b) => a - b)
      report.link[key][mask] = {medianMs: v[v.length >> 1], minMs: v[0], maxMs: v.at(-1), linked: rows.filter(r => r.mask === mask).every(r => r.linked)}
    }
    console.log('link medians', key, JSON.stringify(report.link[key]))
  }
  if (!only || only === 'renderer') for (const scene of Object.keys(SCENES)) {
    const rows: any[] = []
    for (let run = 0; run < runs; run++) for (const mode of ['single', 'per-feature'] as const) {
      const {page: p, close} = await page(code)
      const r = await p.evaluate(([s, m]) => (window as any).audit.renderer(s, m), [scene, mode])
      rows.push({run, mode, firstMs: r.firstMs, frames: r.frames, longestFrameMs: r.longestFrameMs, hash: r.hash, stats: r.stats})
      await close()
    }
    const med = (mode: string, key: string) => {const v = rows.filter(r => r.mode === mode).map(r => r[key]).sort((a: number, b: number) => a - b); return v[v.length >> 1]}
    report.renderer[scene] = {singleMs: med('single', 'firstMs'), perFeatureMs: med('per-feature', 'firstMs'),
      singleLongestFrameMs: med('single', 'longestFrameMs'), perFeatureLongestFrameMs: med('per-feature', 'longestFrameMs'), rows}
    console.log('renderer', scene, JSON.stringify(report.renderer[scene], (k, v) => k === 'rows' ? undefined : v))
  }
  writeFileSync(file, JSON.stringify(report, null, 2))
}
await main()
