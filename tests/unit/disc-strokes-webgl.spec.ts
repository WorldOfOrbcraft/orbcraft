// Opt-in Chromium WebGL2 checks for baked planet disc stroke history. Run with ORBCRAFT_DISC_WEBGL=1.
import {chromium, type Browser, type Page} from 'playwright'
import {afterAll, beforeAll, describe, expect, test} from 'bun:test'
import type {PlanetDisc, PlanetDiscStroke} from '../../src/gpu/planetDiscs'

const describeWebGL = process.env.ORBCRAFT_DISC_WEBGL === '1' ? describe : describe.skip

type Discs = typeof import('../../src/gpu/planetDiscs')
interface Harness {
  discs: Discs
  counts: Record<string, number>
  /** Renders on a fresh canvas and context, returning RGBA rows top to bottom. */
  canvas(size: number): {render(bodies: readonly PlanetDisc[]): Uint8Array; app: NonNullable<ReturnType<Discs['createPlanetDiscs']>>; gl: WebGL2RenderingContext; canvas: HTMLCanvasElement}
  compare(a: Uint8Array, b: Uint8Array): {max: number; mean: number; changed: number}
}
declare global {
  interface Window {harness: Harness}
}

let browser: Browser
let page: Page

async function setup() {
  const built = await Bun.build({entrypoints: ['src/gpu/planetDiscs.ts'], format: 'esm'})
  expect(built.success).toBe(true)
  const code = await built.outputs[0].text()
  browser = await chromium.launch({headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']})
  page = await browser.newPage()
  await page.setContent('<body style="margin:0;background:#080c19"></body>')
  await page.evaluate(async code => {
    // Count GPU objects so cache release can be observed without widening the renderer's API.
    const counts: Record<string, number> = {textures: 0, framebuffers: 0}
    const proto = WebGL2RenderingContext.prototype
    const wrap = (create: 'createTexture' | 'createFramebuffer', remove: 'deleteTexture' | 'deleteFramebuffer', key: string) => {
      const made = proto[create]
      const gone = proto[remove] as (object: object | null) => void
      ;(proto as unknown as Record<string, unknown>)[create] = function (this: WebGL2RenderingContext) {
        const object = made.call(this)
        if (object) counts[key]++
        return object
      }
      ;(proto as unknown as Record<string, unknown>)[remove] = function (this: WebGL2RenderingContext, object: object | null) {
        if (object) counts[key]--
        return gone.call(this, object)
      }
    }
    wrap('createTexture', 'deleteTexture', 'textures')
    wrap('createFramebuffer', 'deleteFramebuffer', 'framebuffers')
    const url = URL.createObjectURL(new Blob([code], {type: 'text/javascript'}))
    const discs = await import(url) as Discs
    URL.revokeObjectURL(url)
    window.harness = {
      discs, counts,
      canvas(size) {
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = size
        document.body.append(canvas)
        const app = discs.createPlanetDiscs(canvas)
        if (!app) throw Error('WebGL2 disc renderer unavailable')
        const gl = canvas.getContext('webgl2')!
        return {
          app, gl, canvas,
          render(bodies) {
            app.render(bodies, 0)
            const data = new Uint8Array(size * size * 4)
            gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, data)
            const rows = new Uint8Array(data.length)
            for (let y = 0; y < size; y++) rows.set(data.subarray((size - 1 - y) * size * 4, (size - y) * size * 4), y * size * 4)
            return rows
          },
        }
      },
      compare(a, b) {
        let max = 0
        let sum = 0
        let changed = 0
        for (let i = 0; i < a.length; i += 4) {
          let delta = 0
          for (let j = 0; j < 4; j++) delta = Math.max(delta, Math.abs(a[i + j] - b[i + j]))
          max = Math.max(max, delta)
          sum += delta
          changed += Number(delta > 0)
        }
        return {max, mean: sum / (a.length / 4), changed}
      },
    }
  }, code)
}

const planet = {x: 160, y: 160, radius: 150, seed: 13, angle: 0, biome: 'desert', color: '#8a6a4a', accent: '#c9a77a', shadow: '#2a1d14', atmosphere: 0} as const
const palette = ['#ff0000', '#00ff00', '#0000ff']

/** 1024 small paint strokes on a 32 by 32 grid, spaced so that no stroke reaches a neighbour's centre. */
function grid(): PlanetDiscStroke[] {
  return Array.from({length: 1024}, (_, i) => ({
    lon: -60 + (i % 32) * 120 / 31, lat: -45 + Math.floor(i / 32) * 90 / 31,
    radius: .02, color: palette[i % 3], strength: 1, mode: 'paint' as const,
  }))
}

describeWebGL('baked planet disc stroke history in Chromium WebGL2', () => {
  beforeAll(setup, 60000)
  afterAll(() => browser?.close())

  test('all 1024 history strokes show, after rotation, reload and a new renderer', async () => {
    const result = await page.evaluate(({planet, strokes}) => {
      const {harness} = window
      const view = harness.canvas(320)
      const size = 320
      function hits(image: Uint8Array, angle: number) {
        let visible = 0
        let correct = 0
        strokes.forEach((stroke, i) => {
          const lon = stroke.lon * Math.PI / 180 - angle
          const lat = stroke.lat * Math.PI / 180
          if (Math.cos(lat) * Math.cos(lon) < .35) return
          visible++
          const x = Math.round(planet.x + planet.radius * Math.cos(lat) * Math.sin(lon) - .5)
          const y = Math.round(planet.y - planet.radius * Math.sin(lat) - .5)
          const at = (y * size + x) * 4
          const rgb = [image[at], image[at + 1], image[at + 2]]
          const channel = i % 3
          if (rgb[channel] > 1.5 * Math.max(...rgb.filter((_, j) => j !== channel))) correct++
        })
        return {visible, correct}
      }
      const t0 = performance.now()
      const first = view.render([{...planet, strokes}])
      const bakeMs = performance.now() - t0
      const front = hits(first, 0)
      const turned = hits(view.render([{...planet, angle: .5, strokes}]), .5)
      const back = view.render([{...planet, strokes}])
      const reloaded = view.render([{...planet, strokes: JSON.parse(JSON.stringify(strokes))}])
      const textures = harness.counts.textures
      const fresh = harness.canvas(320).render([{...planet, strokes: JSON.parse(JSON.stringify(strokes))}])
      const newest = view.render([{...planet, strokes: strokes.slice(-32)}])
      return {
        front, turned, bakeMs, textures,
        rotateBack: harness.compare(first, back), reload: harness.compare(first, reloaded),
        fresh: harness.compare(first, fresh), newestOnly: hits(newest, 0), error: view.gl.getError(),
      }
    }, {planet, strokes: grid()})
    console.log(result)
    expect(result.error).toBe(0)
    expect(result.front.visible).toBeGreaterThan(1000)
    expect(result.front.correct).toBe(result.front.visible)
    expect(result.turned.correct).toBe(result.turned.visible)
    expect(result.rotateBack.changed).toBe(0)
    expect(result.reload.changed).toBe(0)
    expect(result.fresh.changed).toBe(0)
    // The defect being fixed: before baking only the newest 32 strokes were drawn.
    expect(result.newestOnly.correct).toBeLessThan(40)
  }, 60000)

  test('continuous drawing, in-place undo, replacement and edits match a fresh bake', async () => {
    const result = await page.evaluate(({planet, all}) => {
      const {harness} = window
      const drawing = harness.canvas(320)
      const strokes: typeof all = []
      const modes = ['raise', 'lower', 'paint', 'ice', 'lava'] as const
      const source = all.map((stroke, i) => ({...stroke, radius: .02 + (i % 7) * .015, strength: .4 + (i % 5) * .15, mode: modes[i % 5]}))
      let frames = 0
      // The sandbox keeps one array and pushes into it while each frame builds a new shell object.
      for (let i = 0; i < source.length; i += 4) {
        strokes.push(...source.slice(i, i + 4))
        drawing.app.render([{...planet, angle: frames * .002, strokes}], 0)
        frames++
      }
      const fresh = () => harness.canvas(320).render([{...planet, strokes: JSON.parse(JSON.stringify(strokes))}])
      const check = () => harness.compare(drawing.render([{...planet, strokes}]), fresh())
      const drawn = check()
      const target = 400
      const before = drawing.render([{...planet, strokes}])
      strokes.splice(target, 1)
      const undone = check()
      const undoShows = harness.compare(before, drawing.render([{...planet, strokes}])).changed
      strokes.splice(target, 0, {...source[target], mode: 'paint', color: '#00ffff', strength: 1})
      const replaced = check()
      ;(strokes[5] as {color: string}).color = '#ffffff'
      const edited = check()
      strokes.splice(-10, 10)
      const popped = check()
      return {frames, drawn, undone, replaced, edited, popped, undoShows, error: drawing.gl.getError()}
    }, {planet, all: grid()})
    console.log(result)
    expect(result.error).toBe(0)
    for (const key of ['drawn', 'undone', 'replaced', 'edited', 'popped'] as const) {
      // The two renderers bake different prefixes, so a few edge pixels of the strokes in between come from a
      // 1024 by 512 texture in one and from per-pixel evaluation in the other.
      expect(result[key].max).toBeLessThanOrEqual(40)
      expect(result[key].mean).toBeLessThan(.1)
    }
    expect(result.undoShows).toBeGreaterThan(20)
  }, 120000)

  test('baked strokes match per-pixel strokes across the poles and the antimeridian', async () => {
    const result = await page.evaluate(({planet}) => {
      const {harness} = window
      const view = harness.canvas(320)
      // Fillers on the hidden hemisphere push the strokes under test into the baked prefix.
      const fillers = (lon: number) => Array.from({length: 40}, (_, i) => ({lon, lat: -40 + i * 2, radius: .02, color: '#ffffff', strength: 1, mode: 'paint' as const}))
      const cases = {
        north: {angle: 0, fill: 180, strokes: [
          {lon: 0, lat: 90, radius: .25, color: '#ff2200', strength: .8, mode: 'paint'},
          {lon: 40, lat: 72, radius: .2, color: '#ffffff', strength: 1, mode: 'raise'},
          {lon: -30, lat: 80, radius: .12, color: '#ffaa00', strength: 1, mode: 'lava'},
        ]},
        south: {angle: 2, fill: 0, strokes: [
          {lon: 120, lat: -88, radius: .3, color: '#3355ff', strength: 1, mode: 'ice'},
          {lon: 100, lat: -70, radius: .15, color: '#ffffff', strength: 1, mode: 'lower'},
        ]},
        seam: {angle: Math.PI, fill: 0, strokes: [
          {lon: 180, lat: 10, radius: .12, color: '#ff00ff', strength: 1, mode: 'paint'},
          {lon: -179, lat: -20, radius: .1, color: '#ffffff', strength: 1, mode: 'raise'},
          {lon: 179.5, lat: 35, radius: .08, color: '#ff8800', strength: 1, mode: 'lava'},
          {lon: 540, lat: -45, radius: .06, color: '#00ffcc', strength: .7, mode: 'ice'},
        ]},
      } as const
      const out: Record<string, unknown> = {}
      for (const [name, item] of Object.entries(cases)) {
        const disc = {...planet, angle: item.angle}
        const direct = view.render([{...disc, strokes: item.strokes}])
        const baked = view.render([{...disc, strokes: [...item.strokes, ...fillers(item.fill)]}])
        const bare = view.render([disc])
        out[name] = {difference: harness.compare(direct, baked), strokesShow: harness.compare(direct, bare).changed}
      }
      out.error = view.gl.getError()
      return out
    }, {planet})
    console.log(result)
    expect(result.error).toBe(0)
    for (const name of ['north', 'south', 'seam']) {
      const {difference, strokesShow} = result[name] as {difference: {max: number; mean: number}; strokesShow: number}
      expect(strokesShow).toBeGreaterThan(1000)
      expect(difference.mean).toBeLessThan(.6)
      expect(difference.max).toBeLessThan(80)
    }
  }, 60000)

  test('cache textures are released when unused, cleared, disposed or lost, and stroke-free discs allocate none', async () => {
    const result = await page.evaluate(async ({planet, strokes}) => {
      const {harness} = window
      const base = harness.counts.textures
      const view = harness.canvas(160)
      const small = {...planet, x: 80, y: 80, radius: 70}
      const plain = view.render([small, {...small, strokes: strokes.slice(0, 32)}])
      const plainTextures = harness.counts.textures - base
      const history = strokes.slice(0, 300)
      const baked = view.render([{...small, strokes: history}])
      const withHistory = harness.counts.textures - base
      const framebuffers = harness.counts.framebuffers
      history.length = 20
      view.render([{...small, strokes: history}])
      const afterClear = harness.counts.textures - base
      history.push(...strokes.slice(20, 300))
      view.render([{...small, strokes: history}])
      for (let i = 0; i < 61; i++) view.app.render([small], 0)
      const afterIdle = harness.counts.textures - base
      const again = view.render([{...small, strokes: history}])
      const lose = view.gl.getExtension('WEBGL_lose_context')!
      const lost = new Promise(resolve => view.canvas.addEventListener('webglcontextlost', resolve, {once: true}))
      lose.loseContext()
      await lost
      view.app.render([{...small, strokes: history}], 0)
      const restored = new Promise(resolve => view.canvas.addEventListener('webglcontextrestored', resolve, {once: true}))
      await new Promise(resolve => setTimeout(resolve, 50))
      lose.restoreContext()
      await restored
      const recovered = view.render([{...small, strokes: history}])
      const error = view.gl.getError()
      view.app.dispose()
      return {
        plainTextures, withHistory, framebuffers, afterClear, afterIdle, error,
        again: harness.compare(baked, again), recovery: harness.compare(baked, recovered),
        historyShows: harness.compare(plain, baked).changed,
        // Textures that were live when the context was lost are gone with it; only later ones should remain.
        disposed: harness.counts.textures - base,
      }
    }, {planet, strokes: grid()})
    console.log(result)
    expect(result.error).toBe(0)
    expect(result.plainTextures).toBe(0)
    expect(result.withHistory).toBe(6)
    expect(result.afterClear).toBe(0)
    expect(result.afterIdle).toBe(0)
    expect(result.again.changed).toBe(0)
    expect(result.recovery.changed).toBe(0)
    expect(result.historyShows).toBeGreaterThan(100)
    // Textures from before the loss were never deleted through the API, so the count only drops to them.
    expect(result.disposed).toBe(6)
  }, 60000)

  test('frame cost: stroke-free, 32 live strokes and 1024 baked strokes', async () => {
    const result = await page.evaluate(({planet, strokes}) => {
      const {harness} = window
      const view = harness.canvas(320)
      const time = (bodies: readonly PlanetDisc[]) => {
        view.render(bodies)
        const t0 = performance.now()
        for (let i = 0; i < 20; i++) view.render(bodies)
        return (performance.now() - t0) / 20
      }
      return {
        none: time([planet]),
        live32: time([{...planet, strokes: strokes.slice(-32)}]),
        baked1024: time([{...planet, strokes}]),
      }
    }, {planet, strokes: grid()})
    console.log('SwiftShader ms per 320x320 frame including readPixels', result)
    expect(result.baked1024).toBeLessThan(result.live32 * 3 + 20)
  }, 60000)
})
