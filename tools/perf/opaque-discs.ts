import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {extname, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium, type Browser, type Page} from 'playwright'

// Opaque-surface disc path (docs/disc-opaque.md): a trusted, fully covered colour map selects the `mapped` natural
// program (variant bit 8), which skips the procedural ground the map would hide. This module owns the real-Chromium
// harness for it: bundles planetDiscs and the solar surface reader, serves the shipped surfaces pack from disk,
// instruments WebGL (which program drew, whether it was reported complete first), and runs the pixel pairs,
// upload failures, context loss and the cold/steady timing that tests/unit/disc-opaque-webgl.spec.ts asserts.
//
//   bun tools/perf/opaque-discs.ts [--angle swiftshader|d3d11|both] [--size 960x540] [--image 4096] [--out dir]
//        [--steady 5] [--batch 1] [--rich]
//
// d3d11 is the machine's GPU through ANGLE; swiftshader is a CPU rasteriser whose times only compare modes.
// Results go to --out (default .local/disc-opaque) as bench-<angle>.json.
const root = fileURLToPath(new URL('../../', import.meta.url)).replaceAll('\\', '/')
export const ORIGIN = 'http://localhost:47831'
export const OTHER_ORIGIN = 'http://elsewhere.invalid'
const surfaces = join(root, 'public/packs/solar/surfaces')

/** Entry that exposes the pieces the page needs as window.OC. */
export async function bundleOpaque() {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-disc-opaque-'))
  try {
    const entry = join(work, 'entry.ts')
    writeFileSync(entry, [
      `import {createPlanetDiscs, createDiscRelief, createEclipseField} from '${root}src/gpu/planetDiscs.ts'`,
      `import {createPlanetForces} from '${root}src/simulation/planetForces.ts'`,
      `import {createSolarSurfaces} from '${root}src/solar/surface.ts'`,
      `;(window as any).OC = {createPlanetDiscs, createDiscRelief, createEclipseField, createPlanetForces, createSolarSurfaces}`,
    ].join('\n'))
    const result = await Bun.build({entrypoints: [entry], target: 'browser', format: 'iife', minify: false})
    if (!result.success) throw Error(result.logs.join('\n'))
    return await result.outputs[0].text()
  } finally {rmSync(work, {recursive: true, force: true})}
}

/** Runs before any page script: records which program draws, and whether it was reported complete before use. */
export const GL_INSTRUMENT = `(() => {
  const P = WebGL2RenderingContext.prototype
  const COMPLETION = 0x91B1, LINK = 0x8B82, VERTEX = 0x8B31, FRAGMENT = 0x8B30
  const state = window.__gl = {
    shaderType: new WeakMap(), shaderSource: new WeakMap(), attached: new WeakMap(), label: new WeakMap(),
    complete: new WeakSet(), parallel: new WeakSet(), current: null, drawn: [], violations: [], strictDefault: false,
    liveTextures: 0, created: 0, deleted: 0, linked: [],
    take() {const d = this.drawn; this.drawn = []; return d},
    takeViolations() {const v = this.violations; this.violations = []; return v},
  }
  const strict = p => {
    const label = state.label.get(p)
    return label && (label.startsWith('natural') || label.startsWith('mapped') || (state.strictDefault && label.startsWith('default')))
  }
  function wrap(name, pre, post) {
    const original = P[name]
    P[name] = function(...args) {
      if (pre) pre.call(this, ...args)
      const result = original.apply(this, args)
      if (post) post.call(this, result, ...args)
      return result
    }
  }
  wrap('createShader', null, function(shader, type) {state.shaderType.set(shader, type)})
  wrap('shaderSource', null, function(_, shader, source) {state.shaderSource.set(shader, source)})
  wrap('attachShader', null, function(_, program, shader) {
    const list = state.attached.get(program) || []
    list.push(shader)
    state.attached.set(program, list)
  })
  wrap('linkProgram', null, function(_, program) {
    const fragment = (state.attached.get(program) || []).filter(s => state.shaderType.get(s) === FRAGMENT).map(s => state.shaderSource.get(s) || '').join('')
    let label = 'aux'
    if (fragment.includes('uEmissive')) label = fragment.includes('vec3 naturalMaterial(') ? 'natural' : 'mapped'
    else if (fragment.includes('uDisc')) label = 'default'
    if (label !== 'aux') {
      if (fragment.includes('#define DISC_STROKES')) label += '+strokes'
      if (fragment.includes('ocFieldWarp(')) label += '+field'
    }
    state.label.set(program, label)
    state.linked.push({label, at: performance.now()})
  })
  wrap('getExtension', null, function(extension, name) {if (name === 'KHR_parallel_shader_compile' && extension) state.parallel.add(this)})
  wrap('getProgramParameter', function(program, name) {
    if (name === LINK && state.parallel.has(this) && strict(program) && !state.complete.has(program)) state.violations.push('link-status:' + state.label.get(program))
  }, function(result, program, name) {if (name === COMPLETION && result) state.complete.add(program)})
  wrap('getUniformLocation', function(program) {
    if (state.parallel.has(this) && strict(program) && !state.complete.has(program)) state.violations.push('uniform:' + state.label.get(program))
  })
  wrap('useProgram', function(program) {
    if (program && state.parallel.has(this) && strict(program) && !state.complete.has(program)) state.violations.push('use:' + state.label.get(program))
    state.current = program
  })
  wrap('drawArrays', function() {state.drawn.push(state.label.get(state.current) || 'unknown')})
  wrap('createTexture', null, function(texture) {if (texture) {state.liveTextures++; state.created++}})
  wrap('deleteTexture', function(texture) {if (texture) {state.liveTextures--; state.deleted++}})
})()`

const mime: Record<string, string> = {'.webp': 'image/webp', '.jpg': 'image/jpeg', '.json': 'application/json', '.gz': 'application/octet-stream'}

export interface OpenOptions {
  /** `swiftshader` (software) or `d3d11` (hardware through ANGLE on Windows). */
  angle: string
  /** Strict: also forbid touching a default program the driver has not completed (deferCompile runs). */
  headed?: boolean
}

export interface OpenedPage {browser: Browser; page: Page; renderer: string; parallel: boolean}

/** A fresh Chromium with cold driver program caches, the bundle, the instrumentation and the harness as window.H. */
export async function openOpaquePage(options: OpenOptions, code?: string): Promise<OpenedPage> {
  const args = ['--use-gl=angle', `--use-angle=${options.angle}`, '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-gpu',
    '--disable-gpu-program-cache', '--disable-gpu-shader-disk-cache']
  const browser = await chromium.launch({headless: !options.headed, args})
  const page = await browser.newPage({viewport: {width: 1280, height: 720}})
  await page.route(`${ORIGIN}/**`, route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/') return route.fulfill({status: 200, contentType: 'text/html', body: '<!doctype html><body style="margin:0;background:#080c19"></body>'})
    if (path.startsWith('/surfaces/')) {
      const file = join(surfaces, decodeURIComponent(path.slice('/surfaces/'.length)))
      if (!file.startsWith(surfaces) || !existsSync(file)) return route.fulfill({status: 404, body: 'missing'})
      return route.fulfill({status: 200, contentType: mime[extname(file)] ?? 'application/octet-stream', body: readFileSync(file)})
    }
    return route.fulfill({status: 404, body: 'missing'})
  })
  // Without CORS headers: an image from here taints WebGL uploads (SecurityError), a genuine upload failure.
  await page.route(`${OTHER_ORIGIN}/**`, route => route.fulfill({status: 200, contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="32"><rect width="64" height="32" fill="#2a8"/></svg>'}))
  await page.addInitScript(GL_INSTRUMENT)
  await page.goto(`${ORIGIN}/`)
  await page.addScriptTag({content: code ?? await bundleOpaque()})
  await page.addScriptTag({content: `window.H = (${harness.toString()})(${JSON.stringify({origin: ORIGIN, other: OTHER_ORIGIN})});`})
  const info = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2')
    const debug = gl?.getExtension('WEBGL_debug_renderer_info')
    return {renderer: gl && debug ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)) : 'unknown', parallel: Boolean(gl?.getExtension('KHR_parallel_shader_compile'))}
  })
  return {browser, page, ...info}
}

/** One harness call in the page; arguments and results are JSON. */
export function call<K extends keyof Harness>(page: Page, name: K, ...args: Parameters<Harness[K]>) {
  return page.evaluate(([name, args]) => (window as unknown as {H: Record<string, (...a: unknown[]) => unknown>}).H[name as string](...(args as unknown[])),
    [name, args] as const) as Promise<Awaited<ReturnType<Harness[K]>>>
}

export interface FrameLog {
  ms: number; returned: boolean; ready: boolean; pending: boolean; kinds: string[]
  /** Alpha of the centre pixel right after this render (read forces the frame), or -1 when it was not read. */
  alpha: number
}

/**
 * The in-page measurements, one self-contained function (it is stringified into the page; it may only touch
 * window.OC, window.__gl and the DOM). Pixel buffers never leave the page.
 */
export function harness(config: {origin: string; other: string}) {
  type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any
  const OC = (window as Any).OC, GL = (window as Any).__gl
  const wait = (ms: number) => new Promise<void>(done => setTimeout(done, ms))
  let reader: Any
  const images = new Map<string, Any>()
  let relief: Any, forces: Any
  const sessions = new Map<string, Any>()

  async function setup() {
    if (reader) return
    const manifest = await (await fetch(`${config.origin}/surfaces/manifest.json`)).json()
    reader = OC.createSolarSurfaces(manifest, {baseUrl: `${config.origin}/surfaces/`})
    forces = OC.createPlanetForces({width: 128, height: 64})
    forces.apply({kind: 'heat', lon: 20, lat: 30, radiusDeg: 14, strength: 2})
    forces.apply({kind: 'impact', lon: -60, lat: -10, radiusDeg: 10, strength: 1})
    forces.step(.2)
  }
  /** Decodes one colour level through the real reader. `opaque` is what the reader attests. */
  async function image(body: number, width: number) {
    await setup()
    const key = `${body}:${width}`
    if (!images.has(key)) images.set(key, await reader.image(body, width))
    const img = images.get(key)
    return {key, width: img.naturalWidth, height: img.naturalHeight, opaque: reader.isOpaque(img) as boolean}
  }
  async function cloud(body: number, width: number) {
    await setup()
    const key = `cloud:${body}:${width}`
    if (!images.has(key)) images.set(key, await reader.cloudImage(body, width))
    return key
  }
  async function reliefOf(body: number, width: number, exaggeration = 30) {
    await setup()
    const dem = await reader.elevation(body, width)
    relief = OC.createDiscRelief({width: dem.level.width, height: dem.level.height, samples: dem.samples, radiusM: 6371008.8, exaggeration})
    return relief
  }
  /** Decodes every colour level up to `maxWidth` and counts alpha below 255, against the manifest flag. */
  async function audit(maxWidth: number, bodies?: number[]) {
    await setup()
    const rows: Any[] = []
    for (const body of (await (await fetch(`${config.origin}/surfaces/manifest.json`)).json()).bodies) {
      if (bodies && !bodies.includes(body.naif)) continue
      for (const level of body.color.levels) {
        if (level.width > maxWidth) continue
        const img = await reader.image(body.naif, level.width)
        const canvas = document.createElement('canvas')
        canvas.width = level.width
        canvas.height = level.height
        const context = canvas.getContext('2d', {willReadFrequently: true})!
        context.drawImage(img, 0, 0)
        const data = context.getImageData(0, 0, canvas.width, canvas.height).data
        let transparent = 0
        for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) transparent++
        rows.push({id: body.id, width: level.width, flag: level.opaque as boolean | undefined, attested: reader.isOpaque(img) as boolean, transparent})
      }
    }
    return rows
  }

  function session(name: string, w: number, h: number, options: Any = {}) {
    const old = sessions.get(name)
    if (old) {old.app.dispose(); old.canvas.remove()}
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    document.body.appendChild(canvas)
    const app = OC.createPlanetDiscs(canvas, options)
    if (!app) throw Error('WebGL2 disc renderer unavailable')
    const gl = canvas.getContext('webgl2')!
    const made = {canvas, app, gl, w, h, options}
    sessions.set(name, made)
    return made
  }
  const get = (name: string) => {const s = sessions.get(name); if (!s) throw Error('No session ' + name); return s}
  const bodies = (list: Any[]) => list.map(d => resolve(d))
  /** Resolves image keys used in JSON scene descriptions to decoded sources and relief/forces handles. */
  function resolve(d: Any) {
    const out = {...d}
    if (typeof d.surfaceImage === 'string') out.surfaceImage = images.get(d.surfaceImage)
    if (typeof d.cloudImage === 'string') out.cloudImage = images.get(d.cloudImage)
    if (d.relief === 'earth') out.relief = relief
    if (d.field) out.field = {...d.field, forces}
    if (d.opaqueSurface === 'reader') out.opaqueSurface = reader.isOpaque(out.surfaceImage)
    if (d.eclipse) {
      const e = d.eclipse
      out.eclipse = OC.createEclipseField(1, e.light, e.others)
    }
    return out
  }
  async function settle(s: Any, scene: Any[], time = 1, limitMs = 240000) {
    s.app.render(scene, time)
    const start = performance.now()
    while (s.app.pending()) {
      if (performance.now() - start > limitMs) throw Error('Disc programs did not settle')
      await wait(20)
      s.app.render(scene, time)
    }
  }
  function pixels(s: Any) {
    const data = new Uint8Array(s.w * s.h * 4)
    s.gl.readPixels(0, 0, s.w, s.h, s.gl.RGBA, s.gl.UNSIGNED_BYTE, data)
    return data
  }
  /** Renders to a settled frame; the kinds are those of the final render. */
  async function final(s: Any, scene: Any[], time = 1) {
    await settle(s, scene, time)
    GL.take()
    const returned = s.app.render(scene, time)
    const kinds: string[] = [...new Set<string>(GL.take())]
    return {data: pixels(s), kinds, returned}
  }
  /**
   * Whole-frame difference, split by coverage: `solid` pixels are fully opaque in both frames (the disc interior), `edge` pixels
   * are partly covered in either (the antialiased limb, halos, ring edges). Counts are pixels; max is the largest channel step.
   */
  function compare(a: Uint8Array, b: Uint8Array) {
    let changed = 0, max = 0, covered = 0, solidChanged = 0, solidMax = 0, solidBig = 0, edgeChanged = 0, edgeMax = 0, solid = 0
    for (let i = 0; i < a.length; i += 4) {
      let d = 0
      for (let c = 0; c < 4; c++) d = Math.max(d, Math.abs(a[i + c] - b[i + c]))
      const interior = a[i + 3] === 255 && b[i + 3] === 255
      if (a[i + 3]) covered++
      if (interior) solid++
      if (d) {
        changed++
        if (interior) {solidChanged++; if (d > solidMax) solidMax = d; if (d > 1) solidBig++} else {edgeChanged++; if (d > edgeMax) edgeMax = d}
      }
      if (d > max) max = d
    }
    return {changed, max, covered, solid, solidChanged, solidMax, solidBig, edgeChanged, edgeMax}
  }

  /**
   * The same scene without and with the attestation, `repeats` renders each. The software rasteriser is not bit-stable
   * between two renders of one program at partly covered limb pixels (derivatives taken in non-uniform flow), so a pixel
   * is judged by what every render of it did: a pixel that did not move in either program must be identical in both
   * (`inner` counts the differing ones that were fully opaque in every render, `rim` those that were partly covered, with
   * their largest step); a pixel that moved is judged by how far apart the two programs' ranges are (`gap`, 0 when they
   * overlap). `noiseMax` is the largest move of one pixel between repeats of one program. On a stable device every
   * pixel is exact.
   */
  async function pair(name: string, slow: Any[], fast: Any[], extra: Any = {}) {
    const [w, h] = extra.size ?? [640, 360]
    const s = sessions.get(`pairs:${w}x${h}`) ?? session(`pairs:${w}x${h}`, w, h, {})
    const repeats = extra.repeats ?? 3
    const A: Uint8Array[] = [], B: Uint8Array[] = []
    let slowKinds: string[] = [], fastKinds: string[] = []
    for (let r = 0; r < repeats; r++) {
      const a = await final(s, bodies(slow)), b = await final(s, bodies(fast))
      A.push(a.data); B.push(b.data)
      slowKinds = a.kinds; fastKinds = b.kinds
    }
    const error = s.gl.getError()
    let covered = 0, noisy = 0, noiseMax = 0, gapMax = 0, gapOver = 0
    let inner = 0, innerMax = 0, rim = 0, rimMax = 0
    for (let i = 0; i < A[0].length; i += 4) {
      if (A[0][i + 3]) covered++
      let moved = false, gap = 0, step = 0, whole = true
      for (let r = 0; r < repeats; r++) if (A[r][i + 3] !== 255 || B[r][i + 3] !== 255) whole = false
      for (let c = 0; c < 4; c++) {
        let sMin = 255, sMax = 0, fMin = 255, fMax = 0
        for (let r = 0; r < repeats; r++) {
          const x = A[r][i + c], y = B[r][i + c]
          if (x < sMin) sMin = x
          if (x > sMax) sMax = x
          if (y < fMin) fMin = y
          if (y > fMax) fMax = y
        }
        if (sMin !== sMax || fMin !== fMax) {moved = true; noiseMax = Math.max(noiseMax, sMax - sMin, fMax - fMin)}
        gap = Math.max(gap, Math.max(sMin, fMin) - Math.min(sMax, fMax))
        step = Math.max(step, Math.abs(sMin - fMin))
      }
      if (moved) {
        noisy++
        gapMax = Math.max(gapMax, gap)
        if (gap > 1) gapOver++
      } else if (step) {
        if (whole) {inner++; innerMax = Math.max(innerMax, step)} else {rim++; rimMax = Math.max(rimMax, step)}
      }
    }
    let sheet: string | undefined
    if (extra.sheet) sheet = montage(s, [A[0], B[0]])
    // Where the first renders differ, relative to the first disc: radius fraction and both colours (top-down y).
    const places: Any[] = []
    if (extra.inspect) {
      const first = slow[0]
      for (let i = 0; i < A[0].length && places.length < 40; i += 4) {
        if ([0, 1, 2, 3].every(c => A[0][i + c] === B[0][i + c])) continue
        const x = (i / 4) % s.w, y = s.h - 1 - Math.floor(i / 4 / s.w)
        places.push({x, y, r: +(Math.hypot(x + .5 - first.x, y + .5 - first.y) / first.radius).toFixed(4), a: Array.from(A[0].subarray(i, i + 4)), b: Array.from(B[0].subarray(i, i + 4))})
      }
    }
    return {name, covered, noisy, noiseMax, inner, innerMax, rim, rimMax, gapMax, gapOver, first: compare(A[0], B[0]), slowKinds, fastKinds, error, sheet,
      places: extra.inspect ? places : undefined}
  }
  function montage(s: Any, list: Uint8Array[]) {
    const out = document.createElement('canvas')
    out.width = s.w * (list.length + 1)
    out.height = s.h
    const g = out.getContext('2d')!
    g.fillStyle = '#080c19'
    g.fillRect(0, 0, out.width, out.height)
    const flip = (data: Uint8Array) => {
      const image = new ImageData(s.w, s.h)
      for (let y = 0; y < s.h; y++) image.data.set(data.subarray((s.h - 1 - y) * s.w * 4, (s.h - y) * s.w * 4), y * s.w * 4)
      const tile = document.createElement('canvas')
      tile.width = s.w
      tile.height = s.h
      tile.getContext('2d')!.putImageData(image, 0, 0)
      return tile
    }
    list.forEach((data, i) => g.drawImage(flip(data), i * s.w, 0))
    const diff = new Uint8Array(list[0].length)
    for (let i = 0; i < diff.length; i += 4) {
      const d = Math.max(...[0, 1, 2, 3].map(c => Math.abs(list[0][i + c] - list[1][i + c])))
      diff[i] = diff[i + 1] = diff[i + 2] = Math.min(255, d * 16)
      diff[i + 3] = 255
    }
    g.drawImage(flip(diff), list.length * s.w, 0)
    return out.toDataURL('image/png')
  }

  const earthLight = [-.62, .55, .78]
  const base = (key: string, extra: Any = {}) => ({x: 320, y: 180, radius: 150, seed: 41, angle: .3, biome: 'ocean', color: '#2776b5',
    accent: '#9cd7e2', shadow: '#183e75', atmosphere: .48, natural: true, light: earthLight, surfaceImage: key, ...extra})
  /** The scene matrix: every entry is rendered without and with the opaque attestation. */
  function matrix(earth: string, moon: string, mars: string, clouds: string): [string, Any[]][] {
    const strokes = (n: number) => Array.from({length: n}, (_, i) => ({lon: -150 + i * (300 / Math.max(1, n)), lat: ((i * 37) % 120) - 60, radius: .08 + (i % 3) * .03,
      color: ['#ff2a1c', '#2cb6ff', '#f2f2ff', '#ffb02a'][i % 4], strength: .5 + (i % 2) * .5, mode: ['paint', 'raise', 'lower', 'ice', 'lava'][i % 5]}))
    const sun = {x: -300, y: 200, z: 400, radius: 20}
    const dir = [-300, 200, 400].map(v => v / Math.hypot(-300, 200, 400))
    const shade = {light: sun, others: [{x: dir[0] * 3.2 + .35, y: dir[1] * 3.2 - .1, z: dir[2] * 3.2, radius: .9}]}
    const rich = {relief: 'earth', cloudImage: clouds}
    return [
      ['plain', [base(earth)]],
      ['daylight', [base(earth, {light: [.9, .1, .4]})]],
      ['terminator', [base(earth, {light: [1, 0, 0]})]],
      ['backlit', [base(earth, {light: [0, .1, -1]})]],
      ['night', [base(earth, {light: [0, 0, -1], atmosphere: 0})]],
      ['pitch-north', [base(earth, {pitch: .7})]],
      ['pitch-south', [base(earth, {pitch: -.9, angle: 2.4})]],
      ['lens', [base(earth, {lens: {center: [.6, -.4, -5], x: 320, y: 180, focal: 380, axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]]}})]],
      ['small', [base(earth, {radius: 24})]],
      ['cropped', [base(earth, {radius: 520, x: 380, y: 240})]],
      ['no-atmosphere-scaled', [base(earth, {atmosphere: 0, textureScale: 3})]],
      ['translucent', [base(earth, {opacity: .55})]],
      ['relief', [base(earth, {relief: 'earth'})]],
      ['relief-grazing', [base(earth, {relief: 'earth', light: [1, .05, .12], pitch: .3})]],
      ['clouds', [base(earth, {cloudImage: clouds})]],
      ['clouds-relief-pitch', [base(earth, {...rich, pitch: .4, angle: 1.4})]],
      ['rings', [base(earth, {rings: true, radius: 110})]],
      ['strokes-few', [base(earth, {strokes: strokes(3)})]],
      ['strokes-baked', [base(earth, {strokes: strokes(70)})]],
      ['strokes-relief', [base(earth, {relief: 'earth', strokes: strokes(70)})]],
      ['eclipse', [base(earth, {light: dir, eclipse: shade})]],
      ['field-ocean', [base(earth, {field: {mode: 'ocean', seconds: 3}})]],
      ['field-ice', [base(earth, {biome: 'ice', field: {mode: 'ice', seconds: 3}})]],
      ['field-magma-strokes', [base(earth, {biome: 'magma', field: {mode: 'magma', seconds: 5}, strokes: strokes(40)})]],
      ['everything', [base(earth, {...rich, pitch: .35, angle: 1.1, rings: true, radius: 100, light: dir, eclipse: shade,
        field: {mode: 'ocean', seconds: 2}, strokes: strokes(70), atmosphere: .7})]],
      ['moon-metal', [base(moon, {biome: 'metal', color: '#aaa9a2', accent: '#e7e3d8', shadow: '#605e5a', atmosphere: 0})]],
      ['mars-desert-relief', [base(mars, {biome: 'desert', color: '#b7593c', accent: '#e9a478', shadow: '#6f3028', atmosphere: .08, relief: 'earth'})]],
      ['biome-gas', [base(earth, {biome: 'gas', color: '#d8b080', accent: '#fff1bf', shadow: '#7f492c'})]],
      ['biome-crystal', [base(moon, {biome: 'crystal', color: '#c060c8', accent: '#f7aeed', shadow: '#4a2860', atmosphere: .3})]],
      ['biome-forest', [base(earth, {biome: 'forest', color: '#4f8a3c', accent: '#b9d77a', shadow: '#22401f'})]],
      ['mixed-frame', [base(earth, {x: 160, y: 180, radius: 140}), base(earth, {x: 480, y: 120, radius: 90, surfaceImage: undefined, seed: 9, biome: 'metal'}),
        base(moon, {x: 480, y: 280, radius: 70, biome: 'metal', atmosphere: 0, strokes: strokes(5)})]],
    ]
  }
  const withFlag = (scene: Any[], flag: Any) => scene.map(d => d.surfaceImage ? {...d, opaqueSurface: flag} : d)

  /** Pixel pairs over the whole matrix, the flag read from the real reader (earth, moon and mars levels are attested). */
  async function pairs(width: number, sheets: string[] = [], inspect: string[] = []) {
    await setup()
    const earth = (await image(399, width)).key, moon = (await image(301, width)).key, mars = (await image(499, width)).key
    const clouds = await cloud(399, 2048)
    await reliefOf(399, 1024)
    const rows: Any[] = []
    for (const [name, scene] of matrix(earth, moon, mars, clouds)) {
      rows.push(await pair(name, withFlag(scene, undefined), withFlag(scene, 'reader'), {sheet: sheets.includes(name), inspect: inspect.includes(name)}))
    }
    return {rows, attested: {earth: reader.isOpaque(images.get(earth)) as boolean, moon: reader.isOpaque(images.get(moon)) as boolean, mars: reader.isOpaque(images.get(mars)) as boolean}}
  }

  /** A fabricated opaque or holed canvas, 2:1. A hole is fully transparent. */
  function synthetic(width: number, hole: boolean) {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = width / 2
    const g = canvas.getContext('2d')!
    const gradient = g.createLinearGradient(0, 0, width, width / 2)
    gradient.addColorStop(0, '#2d6a9f')
    gradient.addColorStop(.5, '#c8b878')
    gradient.addColorStop(1, '#46703a')
    g.fillStyle = gradient
    g.fillRect(0, 0, width, width / 2)
    g.fillStyle = '#ffffff'
    for (let i = 0; i < 40; i++) g.fillRect((i * 37) % width, (i * 53) % (width / 2), width / 32, width / 64)
    if (hole) g.clearRect(width * .45, width * .1, width * .2, width * .15)
    return canvas
  }
  /** Honest fallback for a partially transparent map, and what a wrong attestation would show instead. */
  async function holes() {
    await setup()
    const s = sessions.get('holes') ?? session('holes', 360, 360, {})
    const holed = synthetic(256, true), solid = synthetic(256, false)
    const flat = (d: Any) => ({x: 180, y: 180, radius: 160, seed: 41, angle: 0, biome: 'desert', color: '#b7593c', accent: '#e9a478', shadow: '#6f3028',
      atmosphere: 0, natural: true, light: [.2, .1, 1], ...d})
    const procedural = await final(s, [flat({})])
    const honest = await final(s, [flat({surfaceImage: holed})])
    const wrong = await final(s, [flat({surfaceImage: holed, opaqueSurface: true})])
    const solidFull = await final(s, [flat({surfaceImage: solid})])
    const solidFast = await final(s, [flat({surfaceImage: solid, opaqueSurface: true})])
    // The hole spans columns .45..65 and rows .1w..25w of a w x w/2 map: longitude -18..54 and latitude 54..0 degrees.
    // Its centre (18, 27 degrees) faces the viewer's right-hand side at angle 0.
    const lon = 18 * Math.PI / 180, lat = 27 * Math.PI / 180
    const px = 180 + 160 * Math.cos(lat) * Math.sin(lon), py = 180 - 160 * Math.sin(lat)
    const at = (r: Any, x: number, y: number) => {const i = ((359 - Math.round(y)) * 360 + Math.round(x)) * 4; return [r.data[i], r.data[i + 1], r.data[i + 2], r.data[i + 3]]}
    // A square well inside the hole: 18 px at this magnification is still inside it (hole is ~46 px wide on screen).
    let inHoleSame = 0, inHoleTotal = 0, inHoleWrongSame = 0
    for (let dy = -6; dy <= 6; dy++) for (let dx = -6; dx <= 6; dx++) {
      inHoleTotal++
      if (at(procedural, px + dx, py + dy).join() === at(honest, px + dx, py + dy).join()) inHoleSame++
      if (at(procedural, px + dx, py + dy).join() === at(wrong, px + dx, py + dy).join()) inHoleWrongSame++
    }
    return {honestKinds: honest.kinds, wrongKinds: wrong.kinds, procedural: procedural.kinds, solidFullKinds: solidFull.kinds, solidFastKinds: solidFast.kinds,
      solid: compare(solidFull.data, solidFast.data), honestVsWrong: compare(honest.data, wrong.data), inHoleSame, inHoleTotal, inHoleWrongSame, px, py}
  }

  /** Upload failure, budget refusal, eviction and unsuitable images: each must fall back to the full natural look. */
  async function uploads() {
    await setup()
    const earth = (await image(399, 2048)).key, moon = (await image(301, 2048)).key
    const flat = (extra: Any) => ({x: 180, y: 180, radius: 160, seed: 41, angle: .3, biome: 'ocean', color: '#2776b5', accent: '#9cd7e2', shadow: '#183e75',
      atmosphere: .48, natural: true, light: earthLight, ...extra})
    const out: Any = {}
    const baseline = GL.liveTextures
    // Reference: no image at all (what a refused upload must look like).
    let s = session('up', 360, 360, {})
    const none = await final(s, bodies([flat({})]))
    const good = await final(s, bodies([flat({surfaceImage: earth, opaqueSurface: true})]))
    out.goodKinds = good.kinds
    out.goodVsNone = compare(none.data, good.data).changed

    // A tainted, cross-origin image: texImage2D throws; nothing may be left bound, no flat disc, no leaked texture.
    const foreign = new Image()
    foreign.src = `${config.other}/cross.svg`
    await foreign.decode()
    const before = GL.liveTextures
    const failed = await final(s, bodies([flat({})]).map(d => ({...d, surfaceImage: foreign, opaqueSurface: true})))
    out.foreignKinds = failed.kinds
    out.foreignVsNone = compare(none.data, failed.data)
    out.foreignLeak = GL.liveTextures - before
    // The same frame order: good body, then the failing one, then the good one again (stale bindings must not carry over).
    const seq = await final(s, bodies([flat({x: 100, radius: 80, surfaceImage: earth, opaqueSurface: true}),
      {...flat({x: 180, radius: 40}), surfaceImage: foreign, opaqueSurface: true}, flat({x: 260, radius: 70, surfaceImage: moon, opaqueSurface: true, biome: 'metal'})]))
    const refSeq = await final(s, bodies([flat({x: 100, radius: 80, surfaceImage: earth}), flat({x: 180, radius: 40}),
      flat({x: 260, radius: 70, surfaceImage: moon, biome: 'metal'})]))
    out.sequenceKinds = seq.kinds
    out.sequence = compare(seq.data, refSeq.data)

    // A zero budget disables uploads: the attested map is ignored and the body keeps its procedural material.
    s = session('up', 360, 360, {imageCacheBytes: 0})
    const noBudget = await final(s, bodies([flat({surfaceImage: earth, opaqueSurface: true})]))
    out.zeroBudgetKinds = noBudget.kinds
    out.zeroBudget = compare(none.data, noBudget.data)
    out.zeroBudgetUploads = s.app.imageUploads

    // An image wider than the texture limit cannot bind.
    s = session('up', 360, 360, {})
    const limit = s.app.maxTextureSize
    const oversize = {width: limit * 2, height: limit}
    const big = await final(s, [flat({surfaceImage: oversize, opaqueSurface: true})])
    out.oversizeKinds = big.kinds
    out.oversize = compare(none.data, big.data)
    out.oversizeUploads = s.app.imageUploads

    // Two attested maps that cannot both stay resident: every frame still draws both correctly, even while thrashing.
    const bytes = 2048 * 1024 * 4 * 4 / 3
    s = session('up', 360, 360, {imageCacheBytes: Math.ceil(bytes * 1.2)})
    const crowd = [flat({x: 100, radius: 90, surfaceImage: earth, opaqueSurface: true}), flat({x: 260, radius: 90, surfaceImage: moon, opaqueSurface: true, biome: 'metal'})]
    const crowded = await final(s, bodies(crowd))
    const ample = session('up2', 360, 360, {})
    const roomy = await final(ample, bodies(crowd))
    out.crowdKinds = crowded.kinds
    out.crowd = compare(crowded.data, roomy.data)
    const uploadsBefore = s.app.imageUploads
    for (let i = 0; i < 4; i++) s.app.render(bodies(crowd), 1)
    out.crowdUploadsPerFrame = (s.app.imageUploads - uploadsBefore) / 4
    out.crowdError = s.gl.getError()
    for (const name of ['up', 'up2']) {sessions.get(name)?.app.dispose(); sessions.delete(name)}
    sessions.get('up')?.app.dispose()
    sessions.delete('up')
    out.textureLeak = GL.liveTextures - baseline
    return out
  }

  /** Context loss: nothing draws while lost; after restoration the same pixels return without stale state. */
  async function loss() {
    await setup()
    const earth = (await image(399, 2048)).key, clouds = await cloud(399, 2048)
    await reliefOf(399, 1024)
    const scene = bodies([base(earth, {relief: 'earth', cloudImage: clouds, opaqueSurface: 'reader', radius: 130, x: 320, y: 180})])
    const s = session('loss', 640, 360, {})
    const first = await final(s, scene)
    const extension = s.gl.getExtension('WEBGL_lose_context')
    if (!extension) throw Error('WEBGL_lose_context unavailable')
    GL.takeViolations()
    const lost = new Promise(done => s.canvas.addEventListener('webglcontextlost', done, {once: true}))
    extension.loseContext()
    await lost
    GL.take()
    const duringLoss = {returned: s.app.render(scene, 1), ready: s.app.ready(), status: s.app.status(), drawn: GL.take().length}
    const restored = new Promise(done => s.canvas.addEventListener('webglcontextrestored', done, {once: true}))
    await wait(50)
    extension.restoreContext()
    await restored
    // The restored context starts with default programs only; the mapped one compiles again in the background.
    const trail: Any[] = []
    const start = performance.now()
    while (performance.now() - start < 240000) {
      const returned = s.app.render(scene, 1)
      const kinds = [...new Set<string>(GL.take())]
      trail.push({returned, kinds, pending: s.app.pending()})
      if (!s.app.pending() && returned && kinds.includes('mapped')) break
      await wait(20)
    }
    const after = await final(s, scene)
    const compared = compare(first.data, after.data)
    const uploadsAfter = s.app.imageUploads
    return {first: first.kinds, duringLoss, trail: trail.slice(0, 40), trailLength: trail.length, after: after.kinds, compared, uploadsAfter,
      violations: GL.takeViolations(), error: s.gl.getError(), status: s.app.status()}
  }

  /**
   * A fresh renderer facing a full-screen body, drawn once per animation frame as a host would. Records, per frame, what it
   * drew and whether any not-yet-complete program was touched, until the intended material draws and nothing is pending.
   */
  async function cold(config2: Any) {
    await setup()
    const {w, h, mode, imageWidth, defer, rich} = config2 as {w: number; h: number; mode: 'full' | 'mapped'; imageWidth: number; defer: boolean; rich: boolean}
    const key = (await image(399, imageWidth)).key
    const extras: Any = rich ? {relief: 'earth', cloudImage: await cloud(399, 2048)} : {}
    if (rich) await reliefOf(399, 1024)
    const radius = Math.hypot(w, h) / 2 * 1.02
    const scene = bodies([{x: w / 2, y: h / 2, radius, seed: 41, angle: .3, pitch: .25, biome: 'ocean', color: '#2776b5', accent: '#9cd7e2', shadow: '#183e75',
      atmosphere: .48, natural: true, light: earthLight, surfaceImage: key, opaqueSurface: mode === 'mapped' ? 'reader' : false, ...extras}])
    GL.strictDefault = defer
    GL.takeViolations(); GL.take()
    const t0 = performance.now()
    const s = session('cold', w, h, defer ? {deferCompile: true} : {})
    const createMs = performance.now() - t0
    const intended = mode === 'mapped' ? 'mapped' : 'natural'
    const one = new Uint8Array(4)
    const frames: FrameLog[] = []
    let firstDrawMs = NaN, firstIntendedMs = NaN, settledMs = NaN, longest = 0
    while (performance.now() - t0 < 600000) {
      const start = performance.now()
      const returned = s.app.render(scene, 1 + frames.length * .016)
      const kinds = [...new Set<string>(GL.take())]
      s.gl.readPixels(w >> 1, h >> 1, 1, 1, s.gl.RGBA, s.gl.UNSIGNED_BYTE, one)
      const now = performance.now()
      longest = Math.max(longest, now - start)
      frames.push({ms: now - start, returned, ready: s.app.ready(), pending: s.app.pending(), kinds, alpha: one[3]})
      if (returned && Number.isNaN(firstDrawMs)) firstDrawMs = now - t0
      if (kinds.some((k: string) => k.startsWith(intended)) && Number.isNaN(firstIntendedMs)) firstIntendedMs = now - t0
      if (returned && !s.app.pending() && kinds.some((k: string) => k.startsWith(intended))) {settledMs = now - t0; break}
      await new Promise(done => requestAnimationFrame(() => done(null)))
    }
    const centre = pixelsAt(s, w >> 1, h >> 1)
    return {mode, defer, w, h, imageWidth, rich, createMs, firstDrawMs, firstIntendedMs, settledMs, longestRenderMs: longest, frameCount: frames.length,
      frames: frames.slice(0, 60), violations: GL.takeViolations(), linked: GL.linked.map((l: Any) => l.label), centre, error: s.gl.getError(),
      parallel: Boolean(s.gl.getExtension('KHR_parallel_shader_compile')), opaque: (scene[0].opaqueSurface as boolean)}
  }
  const pixelsAt = (s: Any, x: number, y: number) => {const p = new Uint8Array(4); s.gl.readPixels(x, y, 1, 1, s.gl.RGBA, s.gl.UNSIGNED_BYTE, p); return Array.from(p)}

  /**
   * Settled steady timing of the session `cold` left behind: the median of `samples`, each `batch` frames closed by a
   * 1 px read. Same inputs as `cold` (the scene is rebuilt identically).
   */
  async function steadyMs(config2: Any) {
    const {w, h, mode, imageWidth, rich, samples, batch} = config2 as {w: number; h: number; mode: 'full' | 'mapped'; imageWidth: number; rich: boolean; samples: number; batch: number}
    const s = get('cold')
    const key = (await image(399, imageWidth)).key
    const extras: Any = rich ? {relief: 'earth', cloudImage: await cloud(399, 2048)} : {}
    const radius = Math.hypot(w, h) / 2 * 1.02
    const scene = bodies([{x: w / 2, y: h / 2, radius, seed: 41, angle: .3, pitch: .25, biome: 'ocean', color: '#2776b5', accent: '#9cd7e2', shadow: '#183e75',
      atmosphere: .48, natural: true, light: earthLight, surfaceImage: key, opaqueSurface: mode === 'mapped' ? 'reader' : false, ...extras}])
    await settle(s, scene)
    // A fixed-time frame, hashed (FNV-1a over RGBA), so the two modes can be compared without moving pixel buffers around.
    s.app.render(scene, 1)
    const whole = pixels(s)
    let checksum = 2166136261
    for (let i = 0; i < whole.length; i++) checksum = Math.imul(checksum ^ whole[i], 16777619) >>> 0
    GL.take()
    const one = new Uint8Array(4), times: number[] = []
    s.gl.readPixels(0, 0, 1, 1, s.gl.RGBA, s.gl.UNSIGNED_BYTE, one)
    for (let i = 0; i < samples; i++) {
      const start = performance.now()
      for (let f = 0; f < batch; f++) s.app.render(scene, 1 + (i * batch + f) * .016)
      s.gl.readPixels(0, 0, 1, 1, s.gl.RGBA, s.gl.UNSIGNED_BYTE, one)
      times.push((performance.now() - start) / batch)
    }
    const kinds = [...new Set<string>(GL.take())]
    times.sort((a, b) => a - b)
    return {median: times[times.length >> 1], min: times[0], max: times[times.length - 1], samples: times, kinds, uploads: s.app.imageUploads,
      error: s.gl.getError(), checksum}
  }

  /** The full-screen scene of `cold`, rendered without and with the attestation and compared pixel by pixel (see `pair`). */
  async function fullscreen(config2: Any) {
    await setup()
    const {w, h, imageWidth, rich, repeats} = config2 as {w: number; h: number; imageWidth: number; rich: boolean; repeats: number}
    const key = (await image(399, imageWidth)).key
    const extras: Any = rich ? {relief: 'earth', cloudImage: await cloud(399, 2048)} : {}
    if (rich) await reliefOf(399, 1024)
    const radius = Math.hypot(w, h) / 2 * 1.02
    const disc = (flag: Any) => [{x: w / 2, y: h / 2, radius, seed: 41, angle: .3, pitch: .25, biome: 'ocean', color: '#2776b5', accent: '#9cd7e2', shadow: '#183e75',
      atmosphere: .48, natural: true, light: earthLight, surfaceImage: key, opaqueSurface: flag, ...extras}]
    const result = await pair(`fullscreen ${w}x${h}`, disc(false), disc('reader'), {size: [w, h], repeats})
    sessions.get(`pairs:${w}x${h}`)?.app.dispose()
    sessions.delete(`pairs:${w}x${h}`)
    return result
  }

  /** What the real reader's attestation selects for real levels (flag, attested, program of the settled frame). */
  async function select(levels: [number, number][]) {
    await setup()
    const rows: Any[] = []
    for (const [body, width] of levels) {
      const info = await image(body, width)
      const s = sessions.get('select') ?? session('select', 320, 180, {})
      const scene = bodies([base(info.key, {x: 160, y: 90, radius: 80, pitch: 1.4, opaqueSurface: 'reader'})])
      const settled = await final(s, scene)
      const bare = await final(s, bodies([base(info.key, {x: 160, y: 90, radius: 80, pitch: 1.4})]))
      // The pole of a body facing us: a flat uColor disc would show here as (almost) one colour.
      const colours = new Set<string>()
      for (let y = 70; y < 110; y++) for (let x = 140; x < 180; x++) {
        const i = ((179 - y) * 320 + x) * 4
        colours.add(`${settled.data[i]},${settled.data[i + 1]},${settled.data[i + 2]}`)
      }
      rows.push({body, width, attested: info.opaque, kinds: settled.kinds, bareKinds: bare.kinds, sameAsUnflagged: compare(settled.data, bare.data).changed, colours: colours.size})
    }
    return rows
  }

  /**
   * Proves the instrumentation can see a violation: a program linked like a mapped disc material and used at once, before
   * anyone asked the driver whether it completed. Null where the context compiles synchronously.
   */
  function canary() {
    const canvas = document.createElement('canvas')
    const gl = canvas.getContext('webgl2')!
    if (!gl.getExtension('KHR_parallel_shader_compile')) return null
    const vertex = gl.createShader(gl.VERTEX_SHADER)!
    gl.shaderSource(vertex, '#version 300 es\nvoid main(){gl_Position=vec4(0.);}')
    gl.compileShader(vertex)
    const fragment = gl.createShader(gl.FRAGMENT_SHADER)!
    let body = ''
    for (let i = 0; i < 60; i++) body += `v = sin(v * ${(1 + i * .01).toFixed(2)}) + cos(v.yzx * ${(2 + i * .02).toFixed(2)});\n`
    gl.shaderSource(fragment, `#version 300 es\nprecision highp float;\nuniform float uEmissive; uniform vec3 uDisc;\nout vec4 o;\nvoid main(){vec3 v = uDisc * uEmissive;\n${body}o = vec4(v, 1.);}`)
    gl.compileShader(fragment)
    const program = gl.createProgram()!
    gl.attachShader(program, vertex)
    gl.attachShader(program, fragment)
    gl.linkProgram(program)
    GL.takeViolations()
    gl.useProgram(program)
    const seen = GL.takeViolations()
    gl.deleteProgram(program)
    return seen
  }

  function dispose() {for (const s of sessions.values()) {s.app.dispose(); s.canvas.remove()} sessions.clear()}
  return {setup, image, audit, pairs, holes, uploads, loss, cold, steadyMs, fullscreen, select, canary, dispose}
}

export type Harness = ReturnType<typeof harness>

// ---------------------------------------------------------------------------------------------------- command line

interface BenchRow {
  angle: string; renderer: string; parallel: boolean; mode: string; w: number; h: number; imageWidth: number; rich: boolean
  cold: Awaited<ReturnType<Harness['cold']>>; steady: Awaited<ReturnType<Harness['steadyMs']>>
}

/** Cold then steady for each mode, each in its own Chromium so no driver or page state is shared. */
export async function bench(options: {angle: string; w: number; h: number; imageWidth: number; rich: boolean; samples: number; batch: number; defer?: boolean
  modes?: readonly ('full' | 'mapped')[]}, code?: string) {
  const rows: BenchRow[] = []
  for (const mode of options.modes ?? ['full', 'mapped'] as const) {
    const {browser, page, renderer, parallel} = await openOpaquePage({angle: options.angle}, code)
    try {
      const coldResult = await call(page, 'cold', {w: options.w, h: options.h, mode, imageWidth: options.imageWidth, defer: Boolean(options.defer), rich: options.rich} as never)
      const steadyResult = await call(page, 'steadyMs', {w: options.w, h: options.h, mode, imageWidth: options.imageWidth, rich: options.rich,
        samples: options.samples, batch: options.batch} as never)
      rows.push({angle: options.angle, renderer, parallel, mode, w: options.w, h: options.h, imageWidth: options.imageWidth, rich: options.rich, cold: coldResult, steady: steadyResult})
    } finally {await browser.close()}
  }
  return rows
}

async function main() {
  const flag = (name: string) => {const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined}
  const angles = (flag('--angle') ?? 'both') === 'both' ? ['swiftshader', 'd3d11'] : [flag('--angle')!]
  const [w, h] = (flag('--size') ?? '960x540').split('x').map(Number)
  const imageWidth = Number(flag('--image') ?? 4096)
  const out = resolve(flag('--out') ?? join(root, '.local/disc-opaque'))
  const rich = process.argv.includes('--rich')
  mkdirSync(out, {recursive: true})
  const code = await bundleOpaque()
  for (const angle of angles) {
    const hardware = angle !== 'swiftshader'
    const rows = await bench({angle, w, h, imageWidth, rich, samples: Number(flag('--steady') ?? (hardware ? 15 : 3)), batch: Number(flag('--batch') ?? (hardware ? 20 : 1))}, code)
    writeFileSync(join(out, `bench-${angle}${rich ? '-rich' : ''}-${w}x${h}-${imageWidth}.json`), JSON.stringify(rows, null, 2))
    for (const row of rows) {
      console.log(angle, row.renderer, row.mode, `${w}x${h}`, `map ${imageWidth}`, `steady ${row.steady.median.toFixed(2)} ms`,
        `first draw ${row.cold.firstDrawMs.toFixed(0)} ms`, `intended ${row.cold.firstIntendedMs.toFixed(0)} ms`, `settled ${row.cold.settledMs.toFixed(0)} ms`,
        `longest render ${row.cold.longestRenderMs.toFixed(0)} ms`, `violations ${row.cold.violations.length}`)
    }
  }
}

if (import.meta.main) await main()
