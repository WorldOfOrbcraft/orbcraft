import {afterAll, expect, test} from 'bun:test'
import {chromium, type Browser, type Page} from 'playwright'
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createEarthPainter, type EpochManifest} from '../../src/paleo/atlas'
import {createDiscWaterMask} from '../../src/gpu/discs/waterMask'

// Explicit water masks on planet discs (docs/disc-water-mask.md) in real Chromium WebGL2, on Earth frames painted by
// Orbcraft's own painter. ORBCRAFT_DISC_WEBGL=1 enables it; ORBCRAFT_DISC_ANGLE picks swiftshader (default) or d3d11.
// The isolated source bundle and a JSON report go to .local/disc-water-mask/.
const run = process.env.ORBCRAFT_DISC_WEBGL === '1' ? test : test.skip
const angle = process.env.ORBCRAFT_DISC_ANGLE ?? 'swiftshader'
const LOCAL = resolve('.local/disc-water-mask')
const ORIGIN = 'http://probe.test/'

interface Frame {tag: string; width: number; height: number; pixels: Uint8Array; mask: Uint8Array; stats: Record<string, number>}
let browser: Browser | undefined
afterAll(async () => {await browser?.close()})

async function paintFrames(): Promise<Frame[]> {
  const root = resolve('public/packs/paleo/epochs') + '/'
  const manifest = JSON.parse(readFileSync(root + 'manifest.json', 'utf8')) as EpochManifest
  const painter = createEarthPainter(), frames: Frame[] = []
  try {
    for (const [id, width] of [['paleomist-0', 1441], ['paleomist-0', 361], ['paleomist-20000', 1441], ['scotese-250', 1201], ['scotese-250', 3601]] as const) {
      const frame = manifest.frames.find(f => f.id === id)!
      const r = await painter.paint({kind: 'epoch', base: pathToFileURL(root).href, frame, targetWidth: width, waterOffset: 0})
      const t0 = performance.now()
      const {mask, open, covered} = createDiscWaterMask({width: r.width, height: r.height, water: r.water, ice: r.ice})
      const maskMs = performance.now() - t0
      // Data semantics, per cell: ice cover over a below-datum bed vs over ground; unconnected depressions.
      let floatingOrMarineIce = 0, groundedIce = 0, lakes = 0, shallow = 0, alphaBelow = 0
      for (let i = 0; i < r.water.length; i++) {
        const h = r.heights[i], ice = r.ice?.[i] ?? 0
        if (ice >= 1) h < 0 ? floatingOrMarineIce++ : groundedIce++
        if (h < 0 && ice < 1 && !r.water[i]) lakes++
        if (r.water[i] && h >= -10) shallow++
        if (r.pixels[4 * i + 3] !== 255) alphaBelow++
      }
      frames.push({tag: `${id}-${r.width}`, width: r.width, height: r.height, pixels: r.pixels, mask: mask.data,
        stats: {open, covered, floatingOrMarineIce, groundedIce, lakes, shallow, alphaBelow, maskMs: +maskMs.toFixed(2)}})
    }
  } finally {painter.dispose()}
  return frames
}

async function openPage(frames: Frame[]) {
  mkdirSync(LOCAL + '/bundle', {recursive: true})
  const built = await Bun.build({entrypoints: ['src/gpu/planetDiscs.ts'], outdir: LOCAL + '/bundle', format: 'esm', naming: 'planet-discs.js', throw: true})
  const source = await built.outputs[0].text()
  browser ??= await chromium.launch({headless: true, args: ['--use-gl=angle', '--use-angle=' + angle, '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']})
  const page = await browser.newPage()
  const files = new Map<string, Uint8Array>()
  for (const f of frames) {files.set(f.tag + '.rgba', f.pixels); files.set(f.tag + '.mask', f.mask)}
  await page.route(ORIGIN + '**', route => {
    const body = files.get(route.request().url().slice(ORIGIN.length))
    return body ? route.fulfill({body: Buffer.from(body.buffer, body.byteOffset, body.byteLength), contentType: 'application/octet-stream',
      headers: {'access-control-allow-origin': '*'}}) : route.fulfill({status: 404})
  })
  await page.route('http://page.test/', route => route.fulfill({body: '<!doctype html><body></body>', contentType: 'text/html'}))
  await page.goto('http://page.test/')
  await page.evaluate(async ({source, list}) => {
    const url = URL.createObjectURL(new Blob([source], {type: 'text/javascript'}))
    const M = await import(url) as typeof import('../../src/gpu/planetDiscs')
    const frames: Record<string, {image: HTMLCanvasElement; mask: {width: number; height: number; data: Uint8Array}; rgba: Uint8Array; width: number; height: number}> = {}
    for (const {tag, width, height} of list) {
      const [rgba, mask] = await Promise.all(['.rgba', '.mask'].map(async ext => new Uint8Array(await (await fetch('http://probe.test/' + tag + ext)).arrayBuffer())))
      const image = document.createElement('canvas'); image.width = width; image.height = height
      image.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer), width, height), 0, 0)
      frames[tag] = {image, mask: {width, height, data: mask}, rgba, width, height}
    }
    ;(window as any).P = {M, frames}
  }, {source, list: frames.map(({tag, width, height}) => ({tag, width, height}))})
  return page
}

/** Renders one view with and without the mask and compares them per screen pixel, classed by the texel under it. */
async function compare(page: Page, spec: {tag: string; lon: number; lat: number; radius: number; variant: 'default' | 'natural' | 'mapped';
  alphaBand?: [number, number]; timing?: boolean}) {
  return page.evaluate(async spec => {
    const {M, frames} = (window as any).P, f = frames[spec.tag]
    const S = 384, c = document.createElement('canvas'); c.width = c.height = S
    const gpu = M.createPlanetDiscs(c)!, gl = c.getContext('webgl2')!
    let image: HTMLCanvasElement = f.image, rgba: Uint8Array = f.rgba
    if (spec.alphaBand) {
      // A copy whose texels inside the longitude band are fully transparent.
      rgba = rgba.slice()
      for (let y = 0; y < f.height; y++) for (let x = 0; x < f.width; x++) {
        const lon = (x + .5) / f.width * 360 - 180
        if (lon >= spec.alphaBand[0] && lon <= spec.alphaBand[1]) rgba[4 * (y * f.width + x) + 3] = 0
      }
      image = document.createElement('canvas'); image.width = f.width; image.height = f.height
      image.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer as ArrayBuffer), f.width, f.height), 0, 0)
    }
    const rad = Math.PI / 180
    const disc: any = {x: S / 2, y: S / 2, radius: spec.radius, seed: 11, angle: spec.lon * rad, pitch: spec.lat * rad, biome: 'ocean',
      color: '#235886', accent: '#a9e7f2', shadow: '#09131f', atmosphere: 0, light: [0, 0, 1], surfaceImage: image,
      natural: spec.variant !== 'default', opaqueSurface: spec.variant === 'mapped' && !spec.alphaBand}
    if (spec.variant === 'default') {disc.pitch = 0}
    const read = () => {const out = new Uint8Array(S * S * 4); gl.readPixels(0, 0, S, S, gl.RGBA, gl.UNSIGNED_BYTE, out); return out}
    async function settled(d: any) {
      const t0 = performance.now()
      gpu.render([d], 0)
      while (gpu.pending() || gpu.waterMaskFallbacks) {
        if (performance.now() - t0 > 240000) throw Error('compile timeout')
        await new Promise(requestAnimationFrame); gpu.render([d], 0)
      }
      return read()
    }
    const plain = await settled(disc)
    const masked = await settled({...disc, surfaceWater: f.mask})
    const fallbacks = gpu.waterMaskFallbacks
    // Timing, synchronised by a one-pixel read.
    const px = new Uint8Array(4), time = (d: any) => {
      for (let i = 0; i < 3; i++) gpu.render([d], 0)
      const t0 = performance.now()
      for (let i = 0; i < 10; i++) {gpu.render([d], 0); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px)}
      return (performance.now() - t0) / 10
    }
    const msPlain = spec.timing ? time(disc) : 0, msMasked = spec.timing ? time({...disc, surfaceWater: f.mask}) : 0
    gpu.dispose()
    // Classes. The colour rule exactly as the shader: sRGB decode, then pow(1/2.2).
    const approx = (v: number) => {const s = v / 255, l = s <= .04045 ? s / 12.92 : Math.pow((s + .055) / 1.055, 2.4); return Math.pow(l, 1 / 2.2)}
    const lut = Float64Array.from({length: 256}, (_, v) => approx(v))
    const W = f.width, H = f.height, cls = new Int8Array(W * H) // bit0 mask water, bit1 colour water, 4 transparent
    for (let i = 0; i < W * H; i++) {
      const r = lut[rgba[4 * i]], g = lut[rgba[4 * i + 1]], b = lut[rgba[4 * i + 2]]
      cls[i] = (f.mask.data[i] ? 1 : 0) | (b > Math.max(r * 1.3, g * .92) ? 2 : 0) | (rgba[4 * i + 3] === 0 ? 4 : 0)
    }
    // Texels a pixel spans inside r < .8, doubled for trilinear and anisotropic support: at least one texel of margin.
    const K = 1 + Math.ceil(2 * W / (2 * Math.PI * spec.radius * .6))
    const homogeneous = (x: number, y: number) => {
      const k = cls[y * W + x]
      for (let dy = -K; dy <= K; dy++) {
        const yy = y + dy
        if (yy < 0 || yy >= H) continue
        for (let dx = -K; dx <= K; dx++) if (cls[yy * W + (((x + dx) % W) + W) % W] !== k) return -1
      }
      return k
    }
    const cp = Math.cos(disc.pitch), sp = Math.sin(disc.pitch), ca = Math.cos(disc.angle), sa = Math.sin(disc.angle)
    const tally = () => ({n: 0, changed: 0, max: 0, sum: 0})
    const groups: Record<string, ReturnType<typeof tally>> = {agreeWater: tally(), agreeLand: tally(), shallow: tally(), maskLand: tally(), transparent: tally(), seam: tally()}
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      const x = (i + .5 - S / 2) / spec.radius, y = (j + .5 - S / 2) / spec.radius
      if (x * x + y * y > .8 * .8) continue
      const z = Math.sqrt(1 - x * x - y * y)
      const ty = cp * y + sp * z, tz = cp * z - sp * y
      const nx = ca * x + sa * tz, nz = ca * tz - sa * x
      const lon = Math.atan2(nx, nz), lat = Math.asin(Math.max(-1, Math.min(1, ty)))
      const tx = Math.min(W - 1, Math.floor((lon / (2 * Math.PI) + .5) * W)), tyx = Math.min(H - 1, Math.floor((.5 - lat / Math.PI) * H))
      const k = homogeneous(tx, tyx)
      if (k < 0) continue
      const o = 4 * (j * S + i)
      const d = Math.max(Math.abs(plain[o] - masked[o]), Math.abs(plain[o + 1] - masked[o + 1]), Math.abs(plain[o + 2] - masked[o + 2]))
      const group = k & 4 ? 'transparent' : k === 3 ? 'agreeWater' : k === 0 ? 'agreeLand' : k === 1 ? 'shallow' : 'maskLand'
      for (const g of [group, ...(Math.abs(lon) > 3.1 && !(k & 4) && (k === 0 || k === 3) ? ['seam'] : [])]) {
        const t = groups[g]; t.n++; t.sum += d; if (d > 1) t.changed++; if (d > t.max) t.max = d
      }
    }
    let covered = 0
    for (let i = 3; i < masked.length; i += 4) if (masked[i]) covered++
    return {groups, fallbacks, covered, msPlain, msMasked}
  }, spec)
}

run('real paleo frames: shallow sea becomes water, agreeing texels stay bit-identical, alpha and ice preserved', async () => {
  const frames = await paintFrames()
  const page = await openPage(frames)
  const report: Record<string, unknown> = {angle, frames: Object.fromEntries(frames.map(f => [f.tag, f.stats]))}
  const views = [
    // Persian Gulf and Gulf of Oman (paleomist-0 shallow shelf), the antimeridian, a polar view, LGM ice sheets.
    // Head-on light puts the specular point at the view centre; zoomed views keep every pixel inside the glint.
    {tag: 'paleomist-0-1440', lon: 49.875, lat: 26.875, radius: 2400, timing: true},
    {tag: 'paleomist-0-1440', lon: 52, lat: 26, radius: 900},
    {tag: 'paleomist-0-1440', lon: 121, lat: 32, radius: 2400},
    // Equatorial shelves, so the default program (which cannot pitch) also centres on shallow sea.
    {tag: 'paleomist-0-1440', lon: 104.5, lat: 0.5, radius: 2400},
    {tag: 'paleomist-0-1440', lon: -49.5, lat: 0.5, radius: 2400},
    {tag: 'paleomist-0-1440', lon: 52, lat: 26, radius: 170},
    {tag: 'paleomist-0-1440', lon: 180, lat: 5, radius: 600},
    {tag: 'paleomist-0-1440', lon: -20, lat: 70, radius: 400},
    {tag: 'paleomist-0-360', lon: 110, lat: 5, radius: 400},
    {tag: 'paleomist-20000-1440', lon: -60, lat: 60, radius: 400},
    {tag: 'scotese-250-1200', lon: 20, lat: 10, radius: 500},
    {tag: 'scotese-250-1200', lon: 20, lat: 10, radius: 2000},
  ]
  const rows: Record<string, unknown>[] = []
  for (const view of views) for (const variant of ['default', 'natural', 'mapped'] as const) {
    const r = await compare(page, {...view, variant})
    rows.push({...view, variant, ...r})
    writeFileSync(LOCAL + `/report-views-${angle}.json`, JSON.stringify({...report, views: rows}, null, 1))
    const {groups} = r
    const label = `${view.tag} ${view.lon},${view.lat} r${view.radius} ${variant}`
    expect({label, fallbacks: r.fallbacks}).toEqual({label, fallbacks: 0})
    expect(r.covered).toBeGreaterThan(1000)
    // Where mask and colour agree the result does not move (a stray near-threshold blend at most).
    for (const g of [groups.agreeWater, groups.agreeLand, groups.seam]) expect(g.changed).toBeLessThanOrEqual(Math.max(2, g.n * .003))
    // Shallow sea the colour rule called land: water now, visibly.
    if (groups.shallow.n >= 50 && view.radius >= 2000) expect(groups.shallow.changed / groups.shallow.n).toBeGreaterThan(.5)
    // A painter mask never turns coloured water into land on these frames.
    expect(groups.maskLand.n).toBe(0)
  }
  const shallowTotal = rows.reduce((n, row: any) => n + row.groups.shallow.n, 0)
  expect(shallowTotal).toBeGreaterThan(500)
  for (const variant of ['default', 'natural'] as const) {
    const r = await compare(page, {tag: 'paleomist-0-1440', lon: 52, lat: 26, radius: 300, variant, alphaBand: [40, 60]})
    rows.push({tag: 'paleomist-0-1440 alpha 0 in 40..60E', variant, ...r})
    expect(r.groups.transparent.n).toBeGreaterThan(1000)
    expect(r.groups.transparent.changed).toBe(0)
  }
  report.views = rows
  // Ice sheets: never open water, the mask says so too.
  const lgm = frames.find(f => f.tag === 'paleomist-20000-1440')!
  expect(lgm.stats.groundedIce + lgm.stats.floatingOrMarineIce).toBeGreaterThan(1000)
  writeFileSync(LOCAL + `/report-views-${angle}.json`, JSON.stringify(report, null, 1))
  await page.close()
}, 1_800_000)

run('budget refusal, mismatch, upload failure, context loss, release, level switches and deferred compile', async () => {
  const frames = (await paintFrames()).filter(f => f.tag.startsWith('paleomist-0') || f.tag === 'scotese-250-3600')
  const page = await openPage(frames)
  page.on('console', m => console.log('[page]', m.text()))
  // Shared helpers in the page; each step below is its own evaluate so a stall or crash names its step.
  await page.evaluate(() => {
    const {M} = (window as any).P
    const S = 256
    const mip = (w: number, h: number, c: number) => {let b = 0; for (;;) {b += w * h * c; if (w === 1 && h === 1) return b; w = Math.max(1, w >> 1); h = Math.max(1, h >> 1)}}
    const make = (options?: any) => {const c = document.createElement('canvas'); c.width = c.height = S; return {c, gpu: M.createPlanetDiscs(c, options)!, gl: c.getContext('webgl2')!}}
    const disc = (f: any, extra: any = {}) => ({x: 128, y: 128, radius: 120, seed: 2, angle: 52 * Math.PI / 180, pitch: 0, biome: 'ocean', color: '#235886',
      accent: '#a9e7f2', shadow: '#09131f', atmosphere: 0, light: [.25, .3, .92], surfaceImage: f.image, ...extra})
    const read = (gl: WebGL2RenderingContext) => {const o = new Uint8Array(S * S * 4); gl.readPixels(0, 0, S, S, gl.RGBA, gl.UNSIGNED_BYTE, o); return o}
    const hash = (a: Uint8Array) => {let h = 2166136261; for (let i = 0; i < a.length; i++) h = Math.imul(h ^ a[i], 16777619); return h >>> 0}
    const drawn = (a: Uint8Array) => {let n = 0; for (let i = 3; i < a.length; i += 4) if (a[i]) n++; return n}
    const frame = () => new Promise(r => setTimeout(r, 0))
    async function settle(gpu: any, list: any[], ms = 240000) {
      const t0 = performance.now()
      while (!gpu.render(list, 0) || gpu.pending()) {if (performance.now() - t0 > ms) throw Error('timeout'); await frame()}
    }
    ;(window as any).L = {mip, make, disc, read, hash, drawn, frame, settle}
  })
  const step = async (name: string, body: string) => {
    const t0 = performance.now()
    const value = await page.evaluate(`(async () => {const {M, frames} = window.P; const {mip, make, disc, read, hash, drawn, frame, settle} = window.L;
      const big = frames['paleomist-0-1440'], small = frames['paleomist-0-360'], huge = frames['scotese-250-3600']; ${body}})()`)
    console.log(name, ((performance.now() - t0) / 1000).toFixed(1) + ' s', JSON.stringify(value))
    return value as any
  }
  const r: Record<string, any> = {}
  r.budget = await step('budget', `
    const imageBytes = mip(big.width, big.height, 4), maskBytes = mip(big.width, big.height, 1)
    const {gpu, gl} = make({imageCacheBytes: imageBytes + maskBytes - 1})
    await settle(gpu, [disc(big)]); const plain = read(gl)
    gpu.render([disc(big, {surfaceWater: big.mask})], 0); const refused = read(gl)
    const out = {imageBytes, maskBytes, fallbacks: gpu.waterMaskFallbacks, same: hash(plain) === hash(refused), drawn: drawn(refused), uploads: gpu.imageUploads}
    gpu.render([disc(big, {surfaceWater: big.mask, radius: 3})], 0)
    out.tiny = drawn(read(gl)); out.tinyFallbacks = gpu.waterMaskFallbacks
    gpu.dispose(); return out`)
  r.lifecycle = await step('mismatch, upload failure, release, levels', `
    const {gpu, gl} = make(), out = {}
    window.L.keep = {gpu, gl}
    await settle(gpu, [disc(big)]); const plain = read(gl)
    gpu.render([disc(big, {surfaceWater: small.mask})], 0)
    out.mismatch = {fallbacks: gpu.waterMaskFallbacks, same: hash(read(gl)) === hash(plain)}
    const proto = WebGL2RenderingContext.prototype, original = proto.texImage2D
    proto.texImage2D = function (...args) {if (args[2] === this.R8) throw Error('simulated upload failure'); return original.apply(this, args)}
    const before = gpu.imageUploads
    gpu.render([disc(big, {surfaceWater: big.mask})], 0)
    out.uploadFailure = {fallbacks: gpu.waterMaskFallbacks, same: hash(read(gl)) === hash(plain), uploads: gpu.imageUploads - before, error: gl.getError()}
    proto.texImage2D = original
    await settle(gpu, [disc(big, {surfaceWater: big.mask})])
    const masked = read(gl); window.L.masked = masked
    out.recovered = {fallbacks: gpu.waterMaskFallbacks, differs: hash(masked) !== hash(plain), uploads: gpu.imageUploads - before}
    const steady = gpu.imageUploads
    for (let i = 0; i < 5; i++) gpu.render([disc(big, {surfaceWater: big.mask})], 0)
    out.steady = gpu.imageUploads - steady
    gpu.releaseImage(big.mask)
    gpu.render([disc(big, {surfaceWater: big.mask})], 0)
    out.released = {uploads: gpu.imageUploads - steady, same: hash(read(gl)) === hash(masked)}
    let t0 = performance.now()
    gpu.render([disc(small, {surfaceWater: small.mask})], 0); const low = read(gl)
    const switchDownMs = performance.now() - t0
    gpu.render([disc(small)], 0); const lowPlain = read(gl)
    gpu.releaseImage(big.image); gpu.releaseImage(big.mask)
    t0 = performance.now()
    gpu.render([disc(big, {surfaceWater: big.mask})], 0); const back = read(gl)
    out.levels = {fallbacks: gpu.waterMaskFallbacks, lowDiffers: hash(low) !== hash(lowPlain), backSame: hash(back) === hash(masked),
      switchDownMs, switchUpMs: performance.now() - t0}
    return out`)
  r.contextLoss = await step('context loss', `
    const {gpu, gl} = window.L.keep
    const lose = gl.getExtension('WEBGL_lose_context')
    const lost = new Promise(r => gl.canvas.addEventListener('webglcontextlost', r, {once: true}))
    lose.loseContext(); await lost
    await new Promise(r => setTimeout(r, 60)) // restoration is allowed once dispatch returns
    const during = gpu.render([disc(big, {surfaceWater: big.mask})], 0)
    const restored = new Promise(r => gl.canvas.addEventListener('webglcontextrestored', r, {once: true}))
    lose.restoreContext(); await restored
    await settle(gpu, [disc(big, {surfaceWater: big.mask})])
    const out = {during, status: gpu.status(), fallbacks: gpu.waterMaskFallbacks, same: hash(read(gl)) === hash(window.L.masked), uploads: gpu.imageUploads}
    gpu.dispose(); return out`)
  r.deferred = await step('deferred compile', `
    const {gpu} = make({deferCompile: true})
    const d = disc(big, {surfaceWater: big.mask, natural: true, radius: 40}), seen = []
    const t0 = performance.now()
    while (performance.now() - t0 < 180000) {
      const ok = gpu.render([d], 0)
      if (ok) seen.push(gpu.waterMaskFallbacks)
      if (ok && !gpu.pending() && !gpu.waterMaskFallbacks) break
      await frame()
    }
    const out = {frames: seen.length, first: seen[0], last: seen.at(-1), ms: performance.now() - t0, status: gpu.status()}
    gpu.dispose(); return out`)
  r.large = await step('3600 pair', `
    const {gpu, gl} = make()
    await settle(gpu, [disc(huge, {radius: 60})])
    const t0 = performance.now()
    gpu.render([disc(huge, {surfaceWater: huge.mask, radius: 60})], 0); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
    const out = {uploadMs: performance.now() - t0, fallbacks: gpu.waterMaskFallbacks, maskBytes: mip(huge.width, huge.height, 1),
      imageBytes: mip(huge.width, huge.height, 4), maxTextureSize: gpu.maxTextureSize}
    gpu.dispose(); return out`)
  writeFileSync(LOCAL + `/report-lifecycle-${angle}.json`, JSON.stringify(r, null, 1))
  expect(r.budget).toMatchObject({fallbacks: 1, same: true, tinyFallbacks: 1})
  expect(r.budget.drawn).toBeGreaterThan(10000)
  expect(r.budget.tiny).toBeGreaterThan(0)
  const l = r.lifecycle
  expect(l.mismatch).toEqual({fallbacks: 1, same: true})
  expect(l.uploadFailure).toMatchObject({fallbacks: 1, same: true, uploads: 0})
  expect(l.recovered).toMatchObject({fallbacks: 0, differs: true, uploads: 1})
  expect(l.steady).toBe(0)
  expect(l.released).toEqual({uploads: 1, same: true})
  expect(l.levels).toMatchObject({fallbacks: 0, lowDiffers: true, backSame: true})
  expect(r.contextLoss).toMatchObject({during: false, status: 'ready', fallbacks: 0, same: true, uploads: 2})
  expect(r.deferred).toMatchObject({last: 0, status: 'ready'})
  if (r.large.maxTextureSize >= 3600) expect(r.large.fallbacks).toBe(0)
  await page.close()
}, 1_800_000)
