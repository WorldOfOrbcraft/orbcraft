// Real WebGL2 check of the deferred stroke-baker compile (docs/disc-stroke-async.md). Opt in with
// ORBCRAFT_DISC_WEBGL=1; ORBCRAFT_DISC_ANGLE selects the ANGLE backend (default swiftshader).
import {expect, test} from 'bun:test'
import {chromium} from 'playwright'

const runWebGL = process.env.ORBCRAFT_DISC_WEBGL === '1' ? test : test.skip
const angle = process.env.ORBCRAFT_DISC_ANGLE ?? 'swiftshader'

runWebGL('deferred stroke baker: no blocking reads, no partial frame, same pixels, failure, loss and dispose', async () => {
  const built = await Bun.build({entrypoints: ['src/gpu/planetDiscs.ts'], format: 'esm'})
  if (!built.success) throw new AggregateError(built.logs, 'Test bundle failed')
  const code = await built.outputs[0].text()
  const browser = await chromium.launch({headless: true, args: [
    '--use-gl=angle', `--use-angle=${angle}`, '--enable-unsafe-swiftshader', '--disable-gpu-program-cache', '--disable-gpu-shader-disk-cache',
  ]})
  try {
    const page = await browser.newPage()
    page.on('console', message => { if (process.env.ORBCRAFT_DISC_TRACE) console.log('[page]', message.text()) })
    await page.setContent('<body></body>')
    const result = await page.evaluate(async source => {
      const url = URL.createObjectURL(new Blob([source], {type: 'text/javascript'}))
      const {createPlanetDiscs} = await import(url) as typeof import('../../src/gpu/planetDiscs')
      type Disc = import('../../src/gpu/planetDiscs').PlanetDisc
      type Stroke = import('../../src/gpu/planetDiscs').PlanetDiscStroke
      const W = 320, H = 240
      const proto = WebGL2RenderingContext.prototype
      const completion = 0x91b1
      const sources = new WeakMap<WebGLShader, string>()
      const bakePrograms = new WeakSet<WebGLProgram>()
      const complete = new WeakSet<WebGLProgram>()
      const violations: string[] = []
      let breakBake = false
      const shaderSource = proto.shaderSource
      proto.shaderSource = function (shader, text) {
        sources.set(shader, text)
        // A failing bake program: a stage that does not compile fails the link.
        shaderSource.call(this, shader, breakBake && text.includes('uPrevLayer') ? text.replace('void main()', 'void main() { syntax error }\nvoid unused()') : text)
      }
      const attachShader = proto.attachShader
      proto.attachShader = function (program, shader) {
        if (sources.get(shader)?.includes('uPrevLayer')) bakePrograms.add(program)
        attachShader.call(this, program, shader)
      }
      // SwiftShader omits KHR_parallel_shader_compile: emulate it, completing on the sixth poll.
      const native = new WeakMap<WebGL2RenderingContext, boolean>()
      const getExtension: (this: WebGL2RenderingContext, name: string) => unknown = proto.getExtension
      proto.getExtension = function (this: WebGL2RenderingContext, name: string) {
        const value = getExtension.call(this, name)
        if (name !== 'KHR_parallel_shader_compile') return value
        native.set(this, Boolean(value))
        return value ?? {COMPLETION_STATUS_KHR: completion}
      } as typeof proto.getExtension
      const polls = new WeakMap<WebGLProgram, number>()
      let auditing = false
      const programParameter = proto.getProgramParameter
      proto.getProgramParameter = function (program, name) {
        let value
        if (name === completion && !native.get(this)) {
          polls.set(program, (polls.get(program) ?? 0) + 1)
          value = this.isContextLost() || polls.get(program)! >= 6
        } else value = programParameter.call(this, program, name)
        if (name === completion) { if (value) complete.add(program) }
        else if (auditing && bakePrograms.has(program) && !complete.has(program)) violations.push(`getProgramParameter 0x${name.toString(16)}`)
        return value
      }
      for (const name of ['getUniformLocation', 'useProgram'] as const) {
        const original = proto[name] as (...args: unknown[]) => unknown
        ;(proto as unknown as Record<string, unknown>)[name] = function (this: WebGL2RenderingContext, program: WebGLProgram, ...rest: unknown[]) {
          if (auditing && program && bakePrograms.has(program) && !complete.has(program)) violations.push(name)
          return original.call(this, program, ...rest)
        }
      }
      const shaderParameter = proto.getShaderParameter
      proto.getShaderParameter = function (shader, name) {
        if (auditing) violations.push('getShaderParameter')
        return shaderParameter.call(this, shader, name)
      }

      const modes = ['paint', 'raise', 'ice', 'lava', 'lower'] as const
      const strokes = (n: number, salt: number): Stroke[] => Array.from({length: n}, (_, i) => ({
        lon: ((i * 37 + salt * 11) % 360) - 180, lat: ((i * 23 + salt) % 140) - 70, radius: .04 + (i % 5) * .02,
        color: `#${(0x203040 + i * 0x0b1713 * (salt + 1) & 0xffffff).toString(16).padStart(6, '0')}`, strength: .6 + (i % 4) * .1,
        mode: modes[(i + salt) % 5]}))
      const base = {seed: 3, angle: .2, color: '#b7593c', accent: '#e9a478', shadow: '#6f3028'} as const
      const scene: Disc[] = [
        {...base, x: 90, y: 90, radius: 75, biome: 'desert', strokes: strokes(48, 1)},
        {...base, x: 240, y: 80, radius: 60, biome: 'ice', strokes: strokes(80, 2)},
        {...base, x: 120, y: 190, radius: 45, biome: 'ocean', strokes: strokes(10, 3)},
        {...base, x: 250, y: 190, radius: 40, biome: 'magma'},
      ]
      // Only the newest 32 of each list: what a renderer without a baker draws.
      const newest = scene.map(disc => disc.strokes && disc.strokes.length > 32 ? {...disc, strokes: disc.strokes.slice(-32)} : disc)
      const small = scene.map(disc => ({...disc, strokes: disc.strokes?.slice(0, 20)}))
      const canvas = () => {
        const element = document.createElement('canvas')
        element.width = W
        element.height = H
        document.body.append(element)
        return element
      }
      const tick = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
      const pixels = (element: HTMLCanvasElement) => {
        const gl = element.getContext('webgl2')!
        const data = new Uint8Array(W * H * 4)
        gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, data)
        return data
      }
      const differ = (a: Uint8Array, b: Uint8Array) => { let n = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++; return n }
      const lit = (a: Uint8Array) => { let n = 0; for (let i = 3; i < a.length; i += 4) if (a[i]) n++; return n }
      const probe = document.createElement('canvas').getContext('webgl2')!
      const info = probe.getExtension('WEBGL_debug_renderer_info')
      const renderer = info ? probe.getParameter(info.UNMASKED_RENDERER_WEBGL) as string : ''
      const nativeParallel = Boolean(getExtension.call(probe, 'KHR_parallel_shader_compile'))

      // Reference: default mode, which links the bake program in the first long render.
      const refCanvas = canvas()
      const reference = createPlanetDiscs(refCanvas)!
      reference.render(scene, 1.25)
      const expected = pixels(refCanvas)
      reference.render(scene, 1.25)
      const repeat = differ(expected, pixels(refCanvas))
      const newestCanvas = canvas()
      const newestRenderer = createPlanetDiscs(newestCanvas)!
      newestRenderer.render(newest, 1.25)
      const expectedNewest = pixels(newestCanvas)
      newestRenderer.dispose()
      reference.dispose()

      async function warm(element: HTMLCanvasElement) {
        const app = createPlanetDiscs(element, {deferCompile: true})!
        const begin = performance.now()
        while (!(app.render(small, 1.25) && !app.pending())) {
          if (performance.now() - begin > 120_000) throw Error('Disc programs did not settle')
          await tick()
        }
        return app
      }
      /** Renders until a whole frame; every unready frame must be fully transparent. */
      async function settle(app: ReturnType<typeof createPlanetDiscs> & object, element: HTMLCanvasElement) {
        const begin = performance.now()
        let waits = 0, partial = 0, maxRender = 0
        for (;;) {
          const s = performance.now()
          const full = app.render(scene, 1.25)
          maxRender = Math.max(maxRender, performance.now() - s)
          if (full) break
          waits++
          if (lit(pixels(element))) partial++
          if (performance.now() - begin > 120_000) throw Error('Bake program did not settle')
          await tick()
        }
        return {waits, partial, maxRender, data: pixels(element)}
      }

      // Deferred: ready on a small scene, then the long history arrives.
      const deferredCanvas = canvas()
      const deferred = await warm(deferredCanvas)
      auditing = true
      const late = await settle(deferred, deferredCanvas)
      auditing = false
      const lateStatus = deferred.status()

      // Loss while the bake program is in flight, then restoration.
      const lossCanvas = canvas()
      const lossy = await warm(lossCanvas)
      const lose = lossCanvas.getContext('webgl2')!.getExtension('WEBGL_lose_context')!
      const lostFirst = lossy.render(scene, 1.25)
      lose.loseContext()
      await tick()
      const lostState = {ready: lossy.ready(), pending: lossy.pending(), status: lossy.status()}
      lose.restoreContext()
      await new Promise(resolve => setTimeout(resolve, 50))
      auditing = true
      const restored = await settle(lossy, lossCanvas)
      auditing = false
      lossy.dispose()

      // A failing bake program: newest strokes only, as without a baker.
      const failCanvas = canvas()
      const failing = await warm(failCanvas)
      breakBake = true
      const failed = await settle(failing, failCanvas)
      breakBake = false
      const failState = {ready: failing.ready(), pending: failing.pending(), status: failing.status()}
      failing.dispose()

      // Dispose while the bake program is in flight.
      const disposeCanvas = canvas()
      const disposing = await warm(disposeCanvas)
      const disposeFirst = disposing.render(scene, 1.25)
      disposing.dispose()
      const disposeError = disposeCanvas.getContext('webgl2')!.getError()
      const disposedState = {pending: disposing.pending(), status: disposing.status(), render: disposing.render(scene, 1.25)}
      deferred.dispose()

      return {
        renderer, nativeParallel, violations, repeat, litExpected: lit(expected), newestDiffers: differ(expected, expectedNewest),
        late: {waits: late.waits, partial: late.partial, maxRender: late.maxRender, parity: differ(expected, late.data), status: lateStatus},
        loss: {first: lostFirst, ...lostState, waits: restored.waits, partial: restored.partial, parity: differ(expected, restored.data)},
        fail: {...failState, waits: failed.waits, partial: failed.partial, parity: differ(expectedNewest, failed.data)},
        dispose: {first: disposeFirst, error: disposeError, ...disposedState},
      }
    }, code)
    console.log(JSON.stringify(result))
    expect(result.violations).toEqual([])
    expect(result.litExpected).toBeGreaterThan(10_000)
    // The baked history is visible: dropping it changes the frame.
    expect(result.newestDiffers).toBeGreaterThan(1000)
    expect(result.repeat).toBe(0)
    expect(result.late.waits).toBeGreaterThan(0)
    expect(result.late.partial).toBe(0)
    expect(result.late.parity).toBe(0)
    expect(result.late.status).toBe('ready')
    expect(result.loss).toMatchObject({first: false, ready: false, pending: false, status: 'lost', partial: 0, parity: 0})
    expect(result.fail).toMatchObject({ready: true, pending: false, status: 'ready', partial: 0, parity: 0})
    expect(result.fail.waits).toBeGreaterThan(0)
    expect(result.dispose).toEqual({first: false, error: 0, pending: false, status: 'disposed', render: false})
  } finally {
    await browser.close()
  }
}, 600_000)
