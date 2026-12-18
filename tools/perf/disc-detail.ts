import {existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium, type Page} from 'playwright'
import type {PlanetDisc, createPlanetDiscs} from '../../src/gpu/planetDiscs'
import {median} from '../../src/perf/stats'

// Natural disc detail (docs/disc-natural.md): the pixel-footprint filtered material against a baseline copy of
// src/gpu/discs/natural.ts, on the same inputs in real Chromium WebGL2. It measures aliasing and rotation shimmer
// against a 4x4 supersampled render, continuity of a body point's color as the radius sweeps, close-up detail,
// first compile and steady frame time, and writes contact sheets.
//
//   bun tools/perf/disc-detail.ts [--software] [--baseline path/to/natural.ts] [--out dir] [--quick]
//
// The default runs on the machine's GPU through ANGLE; --software uses SwiftShader, a CPU simulation whose times
// say little about a GPU. Without a baseline file (default .local/disc-detail/baseline/natural.ts) only the
// current material is measured. Images and report.json go to --out (default .local/disc-detail).
const root = fileURLToPath(new URL('../../', import.meta.url)).replaceAll('\\', '/')

type Create = typeof createPlanetDiscs

/** Every scene below, by biome; colors as the disc tests use them. */
export const DETAIL_BODIES: Record<string, Omit<PlanetDisc, 'x' | 'y' | 'radius'>> = {
  ocean: {seed: 41, angle: .3, pitch: .18, biome: 'ocean', color: '#2776b5', accent: '#9cd7e2', shadow: '#183e75', atmosphere: .48, natural: true},
  forest: {seed: 23, angle: 1.1, pitch: -.12, biome: 'forest', color: '#4f8a3c', accent: '#b9d77a', shadow: '#22401f', atmosphere: .3, natural: true},
  desert: {seed: 13, angle: .4, pitch: .1, biome: 'desert', color: '#b7593c', accent: '#e9a478', shadow: '#6f3028', atmosphere: .08, natural: true},
  metal: {seed: 9, angle: 2.2, pitch: .3, biome: 'metal', color: '#aaa9a2', accent: '#e7e3d8', shadow: '#605e5a', atmosphere: 0, natural: true},
  ice: {seed: 42, angle: .31, pitch: .4, biome: 'ice', color: '#7fa7cc', accent: '#def6ff', shadow: '#344776', atmosphere: 0, natural: true},
  magma: {seed: 5, angle: .9, pitch: 0, biome: 'magma', color: '#7a2a18', accent: '#ffb347', shadow: '#2a0d08', atmosphere: .1, natural: true},
  gas: {seed: 19, angle: .1, pitch: .21, biome: 'gas', color: '#d8b080', accent: '#fff1bf', shadow: '#7f492c', atmosphere: .3, rings: true, natural: true},
  crystal: {seed: 7, angle: .6, pitch: -.2, biome: 'crystal', color: '#c060c8', accent: '#f7aeed', shadow: '#4a2860', atmosphere: .3, natural: true},
  star: {seed: 6, angle: 0, pitch: -.2, biome: 'magma', color: '#f8bb43', accent: '#fff2ad', shadow: '#d86422', atmosphere: 0, emissive: true},
}

/** planetDiscs bundled as a browser script that sets `window[name]` to createPlanetDiscs, natural material optionally swapped. */
export async function bundleDiscs(name: string, natural?: string) {
  const swap = natural && resolve(natural).replaceAll('\\', '/')
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-disc-detail-'))
  try {
    const entry = join(work, 'entry.ts')
    writeFileSync(entry, `import {createPlanetDiscs} from '${root}src/gpu/planetDiscs.ts'\n;(window as any)[${JSON.stringify(name)}] = createPlanetDiscs\n`)
    const result = await Bun.build({
      entrypoints: [entry], target: 'browser', format: 'iife', minify: false,
      plugins: swap ? [{name: 'baseline-natural', setup(build) {
        build.onResolve({filter: /[\\/]discs[\\/]natural$/}, () => ({path: swap}))
      }}] : [],
    })
    if (!result.success) throw Error(result.logs.join('\n'))
    return await result.outputs[0].text()
  } finally {rmSync(work, {recursive: true, force: true})}
}

/** planetForces bundled as a browser script that sets `window.discForces` to createPlanetForces. */
export async function bundleForces() {
  const result = await Bun.build({entrypoints: [`${root}src/simulation/planetForces.ts`], target: 'browser', format: 'esm', minify: false})
  if (!result.success) throw Error(result.logs.join('\n'))
  const code = await result.outputs[0].text()
  return `import(URL.createObjectURL(new Blob([${JSON.stringify(code)}], {type: 'text/javascript'}))).then(m => {window.discForces = m.createPlanetForces})`
}

/**
 * The in-page measurements, as one self-contained function the page evaluates with the renderers it should
 * compare. Images are top-down RGBA. Every scene renders until no program is pending.
 */
export function detailHarness(renderers: Record<string, Create>) {
  type Disc = PlanetDisc
  const slots = new Map<string, {canvas: HTMLCanvasElement, gl: WebGL2RenderingContext, app: NonNullable<ReturnType<Create>>}>()
  function slot(kind: string, w: number, h: number) {
    const key = `${kind}:${w}x${h}`
    let found = slots.get(key)
    if (!found) {
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const app = renderers[kind](canvas)
      if (!app) throw Error('WebGL2 disc renderer unavailable')
      found = {canvas, gl: canvas.getContext('webgl2')!, app}
      slots.set(key, found)
    }
    return found
  }
  async function settle(kind: string, w: number, h: number, bodies: readonly Disc[], time = 1) {
    const {app} = slot(kind, w, h)
    app.render(bodies, time)
    for (let i = 0; i < 2400 && app.pending(); i++) {
      await new Promise(resolve => setTimeout(resolve, 25))
      app.render(bodies, time)
    }
    if (app.pending()) throw Error('Disc program did not settle')
  }
  async function frame(kind: string, w: number, h: number, bodies: readonly Disc[], time = 1) {
    await settle(kind, w, h, bodies, time)
    const {gl} = slot(kind, w, h)
    const raw = new Uint8Array(w * h * 4), image = new Uint8ClampedArray(w * h * 4)
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, raw)
    for (let y = 0; y < h; y++) image.set(raw.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4)
    return image
  }
  const luma = (a: ArrayLike<number>, i: number) => .2126 * a[i] + .7152 * a[i + 1] + .0722 * a[i + 2]
  function downsample(image: Uint8ClampedArray, w: number, h: number, k: number) {
    const out = new Float32Array((w / k) * (h / k) * 4)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const o = (Math.floor(y / k) * (w / k) + Math.floor(x / k)) * 4, i = (y * w + x) * 4
      for (let c = 0; c < 4; c++) out[o + c] += image[i + c] / (k * k)
    }
    return out
  }
  /** Pixels inside a fraction of the disc, away from the limb's coverage edge and its extreme foreshortening. */
  function inside(size: number, radius: number) {
    const list: number[] = []
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      if (Math.hypot(x + .5 - size / 2, y + .5 - size / 2) < radius) list.push(y * size + x)
    }
    return list
  }
  /**
   * Rotation shimmer and sharpness. The body turns a third of a pixel a frame; each frame is predicted by moving
   * the previous one along the surface's analytic screen motion, and the luma left unexplained is the shimmer:
   * band-limited texture moves with the surface, aliased texture does not. The same is reported for a 4x4
   * supersampled render as the floor, with the mean absolute Laplacian as sharpness (blur lowers both) and the
   * mean luma bias against the supersampled render (filtering that shifts the average color shows here).
   */
  async function aliasing(kind: string, body: Omit<Disc, 'x' | 'y' | 'radius'>, radius: number, frames = 5) {
    const size = 2 * Math.ceil(radius * 1.05), k = 4, c = size / 2
    const pixels = inside(size, .85 * radius)
    const delta = .33 / radius, pitch = body.pitch ?? 0
    const axis = [0, Math.cos(pitch), Math.sin(pitch)]
    const lumaOf = (image: ArrayLike<number>) => {
      const out = new Float32Array(size * size)
      for (let i = 0; i < out.length; i++) out[i] = luma(image, i * 4)
      return out
    }
    const sample = (l: Float32Array, x: number, y: number) => {
      const x0 = Math.floor(x - .5), y0 = Math.floor(y - .5), fx = x - .5 - x0, fy = y - .5 - y0
      const v = (xx: number, yy: number) => l[yy * size + xx]
      return (1 - fy) * ((1 - fx) * v(x0, y0) + fx * v(x0 + 1, y0)) + fy * ((1 - fx) * v(x0, y0 + 1) + fx * v(x0 + 1, y0 + 1))
    }
    const residual = (a: Float32Array, b: Float32Array) => {
      let best = Infinity
      for (const sign of [1, -1]) {
        let sum = 0
        for (const i of pixels) {
          const x = i % size + .5, y = Math.floor(i / size) + .5
          const P = [(x - c) / radius, (c - y) / radius, 0]
          P[2] = Math.sqrt(Math.max(0, 1 - P[0] * P[0] - P[1] * P[1]))
          const vx = sign * delta * (axis[1] * P[2] - axis[2] * P[1]), vy = sign * delta * (axis[2] * P[0] - axis[0] * P[2])
          sum += Math.abs(b[i] - sample(a, x - vx * radius, y + vy * radius))
        }
        best = Math.min(best, sum / pixels.length)
      }
      return best
    }
    const sharpness = (l: Float32Array) => {
      let sum = 0
      for (const i of pixels) sum += Math.abs(4 * l[i] - l[i - 1] - l[i + 1] - l[i - size] - l[i + size])
      return sum / pixels.length
    }
    let shimmer = 0, shimmerReference = 0, sharp = 0, sharpReference = 0, bias = 0
    let previous: [Float32Array, Float32Array] | undefined
    for (let f = 0; f < frames; f++) {
      const angle = body.angle + f * delta
      const one = lumaOf(await frame(kind, size, size, [{...body, angle, x: c, y: c, radius}]))
      const big = await frame(kind, size * k, size * k, [{...body, angle, x: c * k, y: c * k, radius: radius * k}])
      const reference = lumaOf(downsample(big, size * k, size * k, k))
      sharp += sharpness(one) / frames
      sharpReference += sharpness(reference) / frames
      for (const i of pixels) bias += (one[i] - reference[i]) / pixels.length / frames
      if (previous) {
        shimmer += residual(previous[0], one) / (frames - 1)
        shimmerReference += residual(previous[1], reference) / (frames - 1)
      }
      previous = [one, reference]
    }
    return {shimmer, shimmerReference, sharp, sharpReference, bias}
  }
  /**
   * Continuity: the same body points (a grid over the middle of the disc) sampled as the radius grows by a few
   * percent a step. A jump in detail shows as a step far above the steps beside it (spike).
   */
  async function sweep(kind: string, body: Omit<Disc, 'x' | 'y' | 'radius'>, radii: readonly number[]) {
    const size = 360, grid = 20, colors: number[][] = []
    for (const radius of radii) {
      const image = await frame(kind, size, size, [{...body, x: size / 2, y: size / 2, radius}])
      const sample: number[] = []
      for (let j = 0; j < grid; j++) for (let i = 0; i < grid; i++) {
        // Body-fixed points: a grid over the middle 60% of the disc, which fits the canvas up to radius 290.
        const x = size / 2 + (i / (grid - 1) - .5) * .6 * radius, y = size / 2 + (j / (grid - 1) - .5) * .6 * radius
        const x0 = Math.floor(x - .5), y0 = Math.floor(y - .5), fx = x - .5 - x0, fy = y - .5 - y0
        for (let c = 0; c < 3; c++) {
          const v = (xx: number, yy: number) => image[(yy * size + xx) * 4 + c]
          const value = (1 - fy) * ((1 - fx) * v(x0, y0) + fx * v(x0 + 1, y0)) + fy * ((1 - fx) * v(x0, y0 + 1) + fx * v(x0 + 1, y0 + 1))
          sample.push(value)
        }
      }
      colors.push(sample)
    }
    const steps = colors.slice(1).map((sample, s) => sample.reduce((sum, v, i) => sum + Math.abs(v - colors[s][i]), 0) / sample.length)
    // A pop is one step far above its neighbours; steady growth of detail raises them together.
    const spike = Math.max(...steps.map((step, i) => step / Math.max(((steps[i - 1] ?? steps[i + 1]) + (steps[i + 1] ?? steps[i - 1])) / 2, 1e-6)))
    return {steps, spike}
  }
  /** Mean absolute Laplacian of luma over a close-up crop: the fine structure a near view holds. */
  async function closeUp(kind: string, body: Omit<Disc, 'x' | 'y' | 'radius'>, radius: number, size: number) {
    const shift = .3 * radius
    const image = await frame(kind, size, size, [{...body, x: size / 2 + shift, y: size / 2 + shift, radius}])
    let energy = 0, count = 0
    for (let y = 1; y < size - 1; y++) for (let x = 1; x < size - 1; x++) {
      const i = (y * size + x) * 4
      energy += Math.abs(4 * luma(image, i) - luma(image, i - 4) - luma(image, i + 4) - luma(image, i - size * 4) - luma(image, i + size * 4))
      count++
    }
    return {energy: energy / count, image}
  }
  /**
   * Milliseconds per steady frame (median of samples). Each sample renders `batch` frames and then forces them to
   * finish with a one-pixel read, so a fast GPU's frames add up past the timer's 0.1 ms resolution.
   */
  async function frameTime(kind: string, w: number, h: number, bodies: readonly Disc[], samples: number, batch = 1) {
    await settle(kind, w, h, bodies)
    const {app, gl} = slot(kind, w, h)
    const one = new Uint8Array(4), times: number[] = []
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, one)
    for (let s = 0; s < samples; s++) {
      const start = performance.now()
      for (let f = 0; f < batch; f++) app.render(bodies, 1 + (s * batch + f) * .016)
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, one)
      times.push((performance.now() - start) / batch)
    }
    times.sort((a, b) => a - b)
    return times[Math.floor(times.length / 2)]
  }
  /** Milliseconds from the first request of the natural program on a fresh canvas until it draws. */
  async function compile(kind: string, body: Disc) {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 64
    const app = renderers[kind](canvas)!
    const start = performance.now()
    app.render([body], 1)
    while (app.pending()) {
      await new Promise(resolve => setTimeout(resolve, 5))
      app.render([body], 1)
    }
    const ms = performance.now() - start
    app.dispose()
    return ms
  }
  /** A contact sheet: rows of equally sized cells (top-down RGBA, optionally magnified), as a PNG data URL. */
  function sheet(rows: {cells: {image: Uint8ClampedArray, size: number, zoom?: number}[], label: string}[], cell: number, titles: string[]) {
    const pad = 4, head = 18, side = 64
    const canvas = document.createElement('canvas')
    canvas.width = side + titles.length * (cell + pad)
    canvas.height = head + rows.length * (cell + pad)
    const g = canvas.getContext('2d')!
    g.fillStyle = '#080c19'
    g.fillRect(0, 0, canvas.width, canvas.height)
    g.fillStyle = '#c8d0e0'
    g.font = '12px sans-serif'
    titles.forEach((title, i) => g.fillText(title, side + i * (cell + pad), 13))
    rows.forEach((row, r) => {
      g.fillText(row.label, 4, head + r * (cell + pad) + cell / 2)
      row.cells.forEach((item, i) => {
        const tile = document.createElement('canvas')
        tile.width = tile.height = item.size
        tile.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(item.image), item.size, item.size), 0, 0)
        g.imageSmoothingEnabled = false
        const zoom = item.zoom ?? 1, view = item.size / zoom
        g.drawImage(tile, (item.size - view) / 2, (item.size - view) / 2, view, view, side + i * (cell + pad), head + r * (cell + pad), cell, cell)
      })
    })
    return canvas.toDataURL('image/png')
  }
  /** Absolute frame-to-frame change for a third-of-a-pixel turn, amplified, as an image. */
  async function motion(kind: string, body: Omit<Disc, 'x' | 'y' | 'radius'>, radius: number, size: number) {
    const place = {x: size / 2, y: size / 2, radius}
    const a = await frame(kind, size, size, [{...body, ...place}])
    const b = await frame(kind, size, size, [{...body, ...place, angle: body.angle + .33 / radius}])
    const out = new Uint8ClampedArray(a.length)
    for (let i = 0; i < a.length; i += 4) {
      const d = Math.min(255, 6 * Math.abs(luma(a, i) - luma(b, i)))
      out[i] = out[i + 1] = out[i + 2] = d
      out[i + 3] = 255
    }
    return out
  }
  return {frame, aliasing, sweep, closeUp, frameTime, compile, sheet, motion}
}

export type DetailHarness = ReturnType<typeof detailHarness>

/** Starts Chromium with the current material (and the baseline, when given) and installs the harness as `discDetail`. */
export async function openDetailPage(options: {software: boolean, baseline?: string, forces?: boolean}) {
  const args = options.software
    ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']
    : ['--enable-gpu', '--ignore-gpu-blocklist', ...(process.platform === 'win32' ? ['--use-angle=d3d11'] : [])]
  const browser = await chromium.launch({headless: true, args})
  const page = await browser.newPage()
  await page.setContent('<body style="margin:0;background:#080c19"></body>')
  await page.addScriptTag({content: await bundleDiscs('discCurrent')})
  if (options.baseline) await page.addScriptTag({content: await bundleDiscs('discBaseline', options.baseline)})
  if (options.forces) {
    await page.addScriptTag({content: await bundleForces()})
    await page.waitForFunction(() => 'discForces' in window)
  }
  await page.addScriptTag({content: `window.discDetail = (${detailHarness.toString()})({current: window.discCurrent${
    options.baseline ? ', baseline: window.discBaseline' : ''}});`})
  const renderer = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2')
    const info = gl?.getExtension('WEBGL_debug_renderer_info')
    return gl && info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : 'unknown'
  })
  return {browser, page, renderer}
}

/** Runs one harness call in the page; arguments must be JSON. */
export function inPage<K extends keyof DetailHarness>(page: Page, name: K, ...args: Parameters<DetailHarness[K]>) {
  return page.evaluate(([name, args]) => {
    const harness = (window as unknown as {discDetail: Record<string, (...a: unknown[]) => unknown>}).discDetail
    const result = harness[name as string](...(args as unknown[]))
    return Promise.resolve(result).then(value => value instanceof Uint8ClampedArray ? Array.from(value) : value)
  }, [name, args] as const) as Promise<Awaited<ReturnType<DetailHarness[K]>> extends Uint8ClampedArray ? number[] : Awaited<ReturnType<DetailHarness[K]>>>
}

async function main() {
  const software = process.argv.includes('--software'), quick = process.argv.includes('--quick')
  const flag = (name: string) => {const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined}
  const out = resolve(flag('--out') ?? join(root, '.local/disc-detail'))
  const baselinePath = flag('--baseline') ?? join(root, '.local/disc-detail/baseline/natural.ts')
  const baseline = existsSync(baselinePath) ? baselinePath : undefined
  mkdirSync(out, {recursive: true})
  const {browser, page, renderer} = await openDetailPage({software, baseline})
  const kinds = baseline ? ['baseline', 'current'] : ['current']
  const names = quick ? ['ocean', 'gas', 'metal'] : Object.keys(DETAIL_BODIES)
  const report: Record<string, unknown> = {renderer, software, baseline: baseline ?? null, kinds}
  try {
    // First compile of the plain natural program, each source cold in this browser.
    const compileBody = {...DETAIL_BODIES.ocean, x: 32, y: 32, radius: 30} as PlanetDisc
    const compileMs: Record<string, number> = {}
    for (const kind of kinds) compileMs[kind] = await inPage(page, 'compile', kind, compileBody)
    report.compileMs = compileMs

    const rows: Record<string, unknown> = {}
    const radii = Array.from({length: quick ? 16 : 25}, (_, i) => Math.round(30 * 1.1 ** i))
    for (const name of names) {
      const body = DETAIL_BODIES[name]
      const entry: Record<string, unknown> = {}
      for (const kind of kinds) {
        const small = await inPage(page, 'aliasing', kind, body, 48, quick ? 3 : 5)
        const mid = await inPage(page, 'aliasing', kind, body, 110, quick ? 3 : 4)
        const swept = await inPage(page, 'sweep', kind, body, radii)
        const sorted = [...swept.steps].sort((a, b) => a - b)
        const near = await page.evaluate(([kind, body]) => (window as any).discDetail.closeUp(kind, body, 1800, 256).then((r: {energy: number}) => r.energy), [kind, body] as const)
        entry[kind] = {shimmer48: small.shimmer, floor48: small.shimmerReference, sharp48: small.sharp, sharpRef48: small.sharpReference,
          shimmer110: mid.shimmer, floor110: mid.shimmerReference, sharp110: mid.sharp, sharpRef110: mid.sharpReference,
          sweepMaxStep: sorted.at(-1), sweepMedianStep: median(sorted), sweepSpike: swept.spike,
          bias48: small.bias, bias110: mid.bias, closeUpEnergy: near}
      }
      rows[name] = entry
      console.log(name, JSON.stringify(entry))
    }
    report.quality = rows

    // Steady frame time: every biome at mixed sizes, and a full-canvas close-up.
    const scene = names.map((name, i) => ({...DETAIL_BODIES[name], x: 120 + (i % 5) * 300, y: 170 + Math.floor(i / 5) * 420,
      radius: [40, 140, 70, 110, 24, 160, 90, 55, 120][i % 9]})) as PlanetDisc[]
    const close = [{...DETAIL_BODIES.ocean, x: 480 + 600, y: 270 + 600, radius: 2400}] as PlanetDisc[]
    const frames = software ? 5 : 15, batch = software ? 1 : 20
    const timing: Record<string, unknown> = {}
    for (const kind of kinds) timing[kind] = {
      scene1440x900: await inPage(page, 'frameTime', kind, 1440, 900, scene, frames, batch),
      closeUp960x540: await inPage(page, 'frameTime', kind, 960, 540, close, frames, batch),
    }
    // Cost per covered pixel by on-screen size: a 960x540 canvas tiled with one biome at one radius.
    const tiles = (name: string, radius: number) => {
      const list: PlanetDisc[] = []
      for (let y = radius; y + radius <= 540; y += 2 * radius + 2) for (let x = radius; x + radius <= 960; x += 2 * radius + 2) {
        list.push({...DETAIL_BODIES[name], x, y, radius, angle: DETAIL_BODIES[name].angle + list.length * .7} as PlanetDisc)
      }
      return list
    }
    const bySize: Record<string, Record<string, Record<string, number>>> = {}
    for (const name of names) {
      bySize[name] = {}
      for (const kind of kinds) {
        bySize[name][kind] = {}
        for (const radius of [16, 48, 130, 260]) bySize[name][kind][`r${radius}`] = await inPage(page, 'frameTime', kind, 960, 540, tiles(name, radius), frames, batch)
      }
    }
    timing.bySize = bySize
    report.frameMs = timing
    console.log('frame ms', JSON.stringify(timing), 'compile ms', JSON.stringify(report.compileMs))

    // Contact sheets.
    const save = (file: string, url: string) => writeFileSync(join(out, file), Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'))
    const sheetRows = async (cell: (kind: string, name: string) => Promise<{image: number[], size: number, zoom?: number}[]>) => {
      const list = []
      for (const name of names) {
        const cells = []
        for (const kind of kinds) cells.push(...await cell(kind, name))
        list.push({label: name, cells})
      }
      return list
    }
    const place = (size: number, radius: number, name: string) => [{...DETAIL_BODIES[name], x: size / 2, y: size / 2, radius}]
    const titles = (labels: string[]) => kinds.flatMap(kind => labels.map(label => `${kind} ${label}`))
    const draw = (kind: string, size: number, bodies: PlanetDisc[]) => page.evaluate(([kind, size, bodies]) =>
      (window as any).discDetail.frame(kind, size, size, bodies).then((image: Uint8ClampedArray) => Array.from(image)), [kind, size, bodies] as const) as Promise<number[]>
    const evaluateSheet = (rows: unknown, cell: number, labels: string[]) => page.evaluate(([rows, cell, labels]) => (window as any).discDetail.sheet(
      (rows as {label: string, cells: {image: number[], size: number, zoom?: number}[]}[]).map(row => ({label: row.label,
        cells: row.cells.map(c => ({...c, image: new Uint8ClampedArray(c.image)}))})), cell, labels), [rows, cell, labels] as const) as Promise<string>
    save('far-mid.png', await evaluateSheet(await sheetRows(async (kind, name) => [
      {image: await draw(kind, 104, place(104, 40, name)), size: 104},
      {image: await draw(kind, 240, place(240, 110, name)), size: 240},
      {image: await draw(kind, 240, place(240, 110, name)), size: 240, zoom: 3},
    ]), 220, titles(['R40', 'R110', 'R110 centre x3'])))
    save('near.png', await evaluateSheet(await sheetRows(async (kind, name) => [
      {image: await page.evaluate(([kind, body]) => (window as any).discDetail.closeUp(kind, body, 600, 256).then((r: {image: Uint8ClampedArray}) => Array.from(r.image)), [kind, DETAIL_BODIES[name]] as const), size: 256},
      {image: await page.evaluate(([kind, body]) => (window as any).discDetail.closeUp(kind, body, 1800, 256).then((r: {image: Uint8ClampedArray}) => Array.from(r.image)), [kind, DETAIL_BODIES[name]] as const), size: 256},
      {image: await page.evaluate(([kind, body]) => (window as any).discDetail.closeUp(kind, body, 6000, 256).then((r: {image: Uint8ClampedArray}) => Array.from(r.image)), [kind, DETAIL_BODIES[name]] as const), size: 256},
    ]), 256, titles(['R600', 'R1800', 'R6000'])))
    save('motion.png', await evaluateSheet(await sheetRows(async (kind, name) => [
      {image: await page.evaluate(([kind, body]) => (window as any).discDetail.motion(kind, body, 110, 240).then((image: Uint8ClampedArray) => Array.from(image)), [kind, DETAIL_BODIES[name]] as const), size: 240},
    ]), 240, titles(['|frame change| x6, 1/3 px turn, R110'])))
    writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2))
    console.log(`wrote ${out}/{far-mid,near,motion}.png and report.json (${renderer})`)
  } finally {
    await browser.close()
  }
}

if (import.meta.main) await main()
