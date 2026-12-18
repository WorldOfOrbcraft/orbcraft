import {expect, test} from 'bun:test'
import {chromium} from 'playwright'

const runWebGL = process.env.ORBCRAFT_DISC_WEBGL === '1' ? test : test.skip
const angle = process.env.ORBCRAFT_DISC_ANGLE ?? 'swiftshader'

runWebGL('deferred disc compile: no blocking reads, same pixels, hang, failure, loss and restore', async () => {
  const built = await Bun.build({entrypoints: ['src/gpu/planetDiscs.ts', 'src/simulation/planetForces.ts', 'src/simulation/surfaceTransport.ts'], format: 'esm'})
  if (!built.success) throw new AggregateError(built.logs, 'Test bundle failed')
  const code = await Promise.all(built.outputs.map(output => output.text()))
  const browser = await chromium.launch({headless: true, args: [
    '--use-gl=angle', `--use-angle=${angle}`, '--enable-unsafe-swiftshader', '--disable-gpu-program-cache', '--disable-gpu-shader-disk-cache',
  ]})
  try {
    const page = await browser.newPage()
    page.on('console', message => { if (process.env.ORBCRAFT_DISC_TRACE) console.log('[page]', message.text()) })
    await page.setContent('<body></body>')
    const result = await page.evaluate(async ({code: [discs, models, transport], trace}) => {
      async function load<T>(source: string): Promise<T> {
        const url = URL.createObjectURL(new Blob([source], {type: 'text/javascript'}))
        try { return await import(url) as T } finally { URL.revokeObjectURL(url) }
      }
      type Disc = import('../../src/gpu/planetDiscs').PlanetDisc
      const {createPlanetDiscs} = await load<typeof import('../../src/gpu/planetDiscs')>(discs)
      const {createPlanetForces} = await load<typeof import('../../src/simulation/planetForces')>(models)
      const {createAdvectedForces} = await load<typeof import('../../src/simulation/surfaceTransport')>(transport)
      const W = 480, H = 320
      const start = performance.now()
      const step = (name: string) => console.log(`${(performance.now() - start).toFixed(0)}ms ${name}`)
      const tick = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
      // Real drivers take tens of seconds for the field program: wait on time, not frame counts.
      async function settle(renderer: {render(bodies: Disc[], time: number): boolean, pending(): boolean}) {
        const begin = performance.now()
        while (!(renderer.render(scene, 1.25) && !renderer.pending())) {
          if (performance.now() - begin > 180_000) throw Error('Disc programs did not settle')
          await tick()
        }
      }
      function canvas() {
        const element = document.createElement('canvas')
        element.width = W
        element.height = H
        document.body.append(element)
        return element
      }

      const proto = WebGL2RenderingContext.prototype
      // Record the exact shader pair on each draw without querying a pending program.
      const sources = new WeakMap<WebGLShader, string>()
      const programSources = new WeakMap<WebGLProgram, string[]>()
      const attached = new WeakMap<WebGLProgram, WebGLShader[]>()
      const attachShader = proto.attachShader
      proto.attachShader = function (program, shader) {
        const shaders = attached.get(program) ?? []
        shaders.push(shader)
        attached.set(program, shaders)
        attachShader.call(this, program, shader)
      }
      let links = 0
      const linkProgram = proto.linkProgram
      proto.linkProgram = function (program) {
        links++
        programSources.set(program, attached.get(program)!.map(shader => sources.get(shader)!).sort())
        linkProgram.call(this, program)
      }
      const recordSource = proto.shaderSource
      proto.shaderSource = function (shader, source) {
        sources.set(shader, source)
        recordSource.call(this, shader, source)
      }
      const completion = 0x91b1
      // Audit program calls until the driver reports completion.
      const complete = new WeakSet<WebGLProgram>()
      const violations: string[] = []
      let auditing = false
      // SwiftShader omits KHR_parallel_shader_compile: emulate it, reporting completion on the sixth poll so the
      // renderer sees programs in flight. Native contexts answer from the driver.
      const getExtension = proto.getExtension
      const native = new WeakMap<WebGL2RenderingContext, boolean>()
      proto.getExtension = function (this: WebGL2RenderingContext, name: string) {
        const value = (getExtension as (this: WebGL2RenderingContext, name: string) => unknown).call(this, name)
        if (name !== 'KHR_parallel_shader_compile') return value
        native.set(this, Boolean(value))
        return value ?? {COMPLETION_STATUS_KHR: completion}
      } as typeof proto.getExtension
      const polls = new WeakMap<WebGLProgram, number>()
      const active = new WeakMap<WebGL2RenderingContext, WebGLProgram>()
      let draws: WebGLProgram[] | undefined
      const drawArrays = proto.drawArrays
      proto.drawArrays = function (mode, first, count) {
        if (draws) draws.push(active.get(this)!)
        drawArrays.call(this, mode, first, count)
      }
      const programParameter = proto.getProgramParameter
      proto.getProgramParameter = function (program, name) {
        let value
        if (name === completion && !native.get(this)) {
          polls.set(program, (polls.get(program) ?? 0) + 1)
          value = this.isContextLost() || polls.get(program)! >= 6
        } else value = programParameter.call(this, program, name)
        if (name === completion) { if (value) complete.add(program) }
        else if (auditing && !complete.has(program)) violations.push(`getProgramParameter 0x${name.toString(16)}`)
        return value
      }
      for (const name of ['getUniformLocation', 'useProgram', 'getProgramInfoLog', 'getAttribLocation'] as const) {
        const original = proto[name] as (...args: unknown[]) => unknown
        ;(proto as unknown as Record<string, unknown>)[name] = function (this: WebGL2RenderingContext, program: WebGLProgram, ...rest: unknown[]) {
          if (auditing && program && !complete.has(program)) violations.push(name)
          if (name === 'useProgram' && program) active.set(this, program)
          return original.call(this, program, ...rest)
        }
      }
      const shaderParameter = proto.getShaderParameter
      proto.getShaderParameter = function (shader, name) {
        if (auditing) violations.push('getShaderParameter')
        return shaderParameter.call(this, shader, name)
      }

      const image = document.createElement('canvas')
      image.width = 64
      image.height = 32
      const paint = image.getContext('2d')!
      const gradient = paint.createLinearGradient(0, 0, 64, 32)
      gradient.addColorStop(0, '#1a5b9a')
      gradient.addColorStop(1, '#c9e27a')
      paint.fillStyle = gradient
      paint.fillRect(0, 0, 64, 32)
      const forces = createPlanetForces({width: 128, height: 64})
      forces.apply({kind: 'heat', lon: 20, lat: 30, radiusDeg: 12, strength: 2})
      const strokes = Array.from({length: 6}, (_, i) => ({lon: i * 25 - 60, lat: 10, radius: .06, color: '#ff3020', strength: 1,
        mode: (['paint', 'raise', 'ice', 'lava', 'lower', 'paint'] as const)[i]}))
      const cloudImage = document.createElement('canvas')
      cloudImage.width=128;cloudImage.height=64
      const cloud=cloudImage.getContext('2d')!
      cloud.fillStyle='#fff';cloud.fillRect(32,0,52,64)
      const bands=new Uint8Array(4*128)
      for(let i=0;i<128;i++)if(i<61||i>73)bands.set([203,187,157,201],4*i)
      const scene: Disc[] = [
        {x: 90, y: 90, radius: 70, seed: 3, angle: .2, biome: 'ocean', color: '#2776b5', accent: '#9cd7e2', shadow: '#183e75',
          natural: true, surfaceImage: image, cloudImage},
        {x: 0, y: 0, radius: 1, seed: 5, angle: .4, biome: 'desert', color: '#b7593c', accent: '#e9a478', shadow: '#6f3028',
          lens: {center: [.6, -.4, -5], x: W / 2, y: H / 2, focal: 380, axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]]}, strokes},
        {x: 380, y: 90, radius: 70, seed: 9, angle: .1, pitch: .5, biome: 'ice', color: '#7fa7cc', accent: '#def6ff', shadow: '#344776',
          field: {forces, mode: 'ice', seconds: 1.25}, strokes},
        {x: 100, y: 240, radius: 60, seed: 11, angle: 0, biome: 'magma', color: '#bd5522', accent: '#ffe2a9', shadow: '#7b230f',
          fracture: {direction: [.4, .2, .9], progress: .5}},
        {x: 380, y: 240, radius: 50, seed: 19, angle: .1, biome: 'gas', color: '#d8b080', accent: '#fff1bf', shadow: '#7f492c', rings: true,
          natural: true, pitch:.45, ringProfile:{inner:1.22,outer:2.26,maxDepth:1.6,rgba:bands}},
      ]
      const pixels = (gl: WebGL2RenderingContext) => {
        const data = new Uint8Array(W * H * 4)
        gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, data)
        return data
      }
      const backend = (gl: WebGL2RenderingContext) => {
        const debug = gl.getExtension('WEBGL_debug_renderer_info')
        return debug && gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)
      }
      const traceDiff = (name: string, a: Uint8Array, b: Uint8Array) => {
        if (!trace) return
        const changed = []
        for (let i = 0; i < a.length; i++) {
          if (a[i] !== b[i]) changed.push([Math.floor(i / 4) % W, H - 1 - Math.floor(i / (4 * W)), i % 4, a[i], b[i]])
        }
        console.log(JSON.stringify({name, count: changed.length, changed: changed.slice(0, 30)}))
      }
      const lit = (data: Uint8Array) => { let n = 0; for (let i = 3; i < data.length; i += 4) n += Number(data[i] > 0); return n }
      const differ = (a: Uint8Array, b: Uint8Array) => { let n = 0; for (let i = 0; i < a.length; i++) n += Number(a[i] !== b[i]); return n }
      function capture(renderer: {render(bodies: Disc[], time: number): boolean, pending(): boolean}, gl: WebGL2RenderingContext, bodies = scene) {
        draws = []
        const rendered = renderer.render(bodies, 1.25)
        const programs = draws
        draws = undefined
        if (!rendered || renderer.pending() || programs.length !== bodies.length ||
            !programs.every(program => programSources.has(program) && programParameter.call(gl, program, gl.LINK_STATUS))) {
          throw Error('Parity capture requires one draw per body with a linked program')
        }
        return {data: pixels(gl), sources: programs.map(program => programSources.get(program))}
      }

      // Bound the number and magnitude of differences in the overlay checks.
      const delta = (a: Uint8Array, b: Uint8Array) => {
        let peak=0
        for(let i=0;i<a.length;i++)peak=Math.max(peak,Math.abs(a[i]-b[i]))
        return {bytes:differ(a,b),peak}
      }

      // Reference: default mode, fully settled.
      const reference = canvas()
      const plain = createPlanetDiscs(reference)!
      const plainGl = reference.getContext('webgl2')!
      if (trace) console.log(backend(plainGl))
      await settle(plain)
      const {data: expected, sources: expectedSources} = capture(plain, plainGl)
      const samePrograms = (sources: typeof expectedSources) => JSON.stringify(sources) === JSON.stringify(expectedSources)
      if (trace) traceDiff('same context repeat', expected, capture(plain, plainGl).data)

      const ground = {...scene[0], cloudImage: undefined}
      const bare = {...scene[4], ringProfile: undefined, rings: false}
      // Same material program, different bindings. Both overlays must
      // change the pixels, then leave an unrelated globe untouched.
      plain.render([ground],1.25)
      const dry=pixels(plainGl)
      plain.render([scene[0]],1.25)
      const cloudPixels=differ(dry,pixels(plainGl))
      plain.render([ground],1.25)
      const cloudyLeak=delta(dry,pixels(plainGl))
      plain.render([bare],1.25)
      const noRings=pixels(plainGl)
      plain.render([scene[4]],1.25)
      const ringPixels=differ(noRings,pixels(plainGl))
      plain.render([bare],1.25)
      const ringLeak=delta(noRings,pixels(plainGl))
      // A rupture starts at the contact, retains an optically thick interior
      // for the first instant, and only uncovers the sky behind the front.
      const burst = (d: Disc, progress: number) => {
        plain.render([{...d, fracture: {direction:[0,0,1], progress}}],1.25)
        return pixels(plainGl)
      }
      const unbroken = burst(ground,0), contact = burst(ground,.075), late = burst(ground,.74)
      const gas = burst({...ground, biome:'gas', surfaceImage:undefined},.17)
      const rock = burst(ground,.17)
      let centre = 0, leaks = 0, ahead = 0, cleared = 0, distinct = 0
      for(let y=0;y<180;y++)for(let x=0;x<180;x++){
        const d=Math.hypot(x+.5-ground.x,y+.5-ground.y)/ground.radius
        const offset=4*((H-1-y)*W+x)
        if(d<.18){
          if(contact[offset+3]<245)leaks++
          if(Math.abs(unbroken[offset]-contact[offset])+Math.abs(unbroken[offset+1]-contact[offset+1])>8)centre++
          if(Math.abs(gas[offset+3]-rock[offset+3])>5)distinct++
        }
        if(d>.55&&d<.93)for(let c=0;c<4;c++)ahead+=Number(unbroken[offset+c]!==contact[offset+c])
        if(d<.9&&late[offset+3]<20)cleared++
      }
      const front = {centre,leaks,ahead,cleared,distinct,zero:delta(dry,unbroken)}
      plain.render(scene,1.25)
      step('reference')
      // A second default instance measures run-to-run variation between contexts.
      const twinCanvas = canvas()
      const twin = createPlanetDiscs(twinCanvas)!
      const twinGl = twinCanvas.getContext('webgl2')!
      await settle(twin)
      const {data: twinPixels, sources: twinSources} = capture(twin, twinGl)
      const twinParity = differ(expected, twinPixels)
      traceDiff('default twin', expected, twinPixels)
      twin.dispose()

      // Deferred cold start under audit.
      const target = canvas()
      auditing = true
      const app = createPlanetDiscs(target, {deferCompile: true})!
      const gl = target.getContext('webgl2')!
      const parallel = (gl.getExtension('KHR_parallel_shader_compile'), native.get(gl) ? 'native' : 'emulated')
      const early = {pending: app.pending(), ready: app.ready()}
      let unreadyFrames = 0, unreadyLit = 0, unreadyReturnedTrue = 0
      for (const begin = performance.now(); performance.now() - begin < 180_000 && !app.ready();) {
        if (app.render(scene, 1.25)) unreadyReturnedTrue++
        unreadyLit += lit(pixels(gl))
        unreadyFrames++
        await tick()
      }
      const readyFrames = unreadyFrames
      // Ready: every frame draws in full while natural variants finish.
      let partialFrames = 0, settleFrames = 0
      for (const begin = performance.now(); performance.now() - begin < 180_000; settleFrames++) {
        if (!app.render(scene, 1.25)) partialFrames++
        if (!app.pending()) break
        await tick()
      }
      const {data: deferredPixels, sources: deferredSources} = capture(app, gl)
      auditing = false
      traceDiff('deferred', expected, deferredPixels)
      if (trace) traceDiff('deferred repeat', deferredPixels, capture(app, gl).data)
      const shifted = scene.map((disc, index) => index === 0 ? {...disc, angle: disc.angle + .15} : disc)
      const negative = capture(app, gl, shifted)
      const audit = {violations: [...new Set(violations)], early, parallel, readyFrames, unreadyLit, unreadyReturnedTrue,
        partialFrames, settleFrames, twinParity, status: app.status(), litExpected: lit(expected), parity: differ(expected, deferredPixels),
        samePrograms: [twinSources, deferredSources, negative.sources].every(samePrograms), negativeParity: differ(expected, negative.data)}

      step('deferred')
      // A driver that never reports completion: never ready, always pending, nothing drawn, nothing blocking.
      const hungCanvas = canvas()
      const hungGl = hungCanvas.getContext('webgl2', {preserveDrawingBuffer: false})!
      let hold = true
      const realParameter = hungGl.getProgramParameter.bind(hungGl)
      hungGl.getProgramParameter = (program, name) => name === completion && hold ? false : realParameter(program, name)
      violations.length = 0
      auditing = true
      const hung = createPlanetDiscs(hungCanvas, {deferCompile: true})!
      let hungDrawn = 0, hungLit = 0
      for (let i = 0; i < 30; i++) {
        hungDrawn += Number(hung.render(scene, 1))
        hungLit += lit(pixels(hungGl))
        await tick()
      }
      const hangState = {ready: hung.ready(), pending: hung.pending(), status: hung.status(), drawn: hungDrawn, lit: hungLit,
        violations: [...new Set(violations)]}
      auditing = false
      hold = false
      for (let i = 0; i < 2000 && !hung.ready(); i++) { hung.render(scene, 1); await tick() }
      const hangReleased = hung.ready()
      hung.dispose()
      const hangDisposed = {pending: hung.pending(), status: hung.status(), error: hungGl.getError()}

      step('hang')
      // A default program that fails to compile converges to failed.
      const brokenCanvas = canvas()
      const brokenGl = brokenCanvas.getContext('webgl2')!
      const source = brokenGl.shaderSource.bind(brokenGl)
      brokenGl.shaderSource = (shader, text) => source(shader, text.includes('uBiome') ? text + '\nthis does not compile' : text)
      const broken = createPlanetDiscs(brokenCanvas, {deferCompile: true})
      let brokenFrames = 0
      for (; broken && brokenFrames < 2000 && broken.status() === 'compiling'; brokenFrames++) { broken.render(scene, 1); await tick() }
      const failure = broken
        ? {created: true, status: broken.status(), ready: broken.ready(), pending: broken.pending(), drawn: broken.render(scene, 1)}
        : {created: false}

      step('failure')
      // Loss after ready, then restoration; and loss while still compiling.
      const lose = gl.getExtension('WEBGL_lose_context')!
      const event = (name: string) => new Promise<void>(resolve => target.addEventListener(name, () => resolve(), {once: true}))
      let lostEvent = event('webglcontextlost')
      lose.loseContext()
      await lostEvent
      await new Promise(resolve => setTimeout(resolve, 50)) // restoration is allowed once dispatch returns
      const whileLost = {ready: app.ready(), status: app.status(), pending: app.pending(), drawn: app.render(scene, 1.25)}
      let restored = event('webglcontextrestored')
      lose.restoreContext()
      await restored
      const afterRestore = app.status()
      await settle(app)
      const restoredFrame = capture(app, gl)
      const restoredParity = differ(expected, restoredFrame.data)
      step('restore')
      lostEvent = event('webglcontextlost')
      lose.loseContext()
      await lostEvent
      await new Promise(resolve => setTimeout(resolve, 50)) // restoration is allowed once dispatch returns
      restored = event('webglcontextrestored')
      lose.restoreContext()
      await restored
      app.render(scene, 1.25)
      lostEvent = event('webglcontextlost')
      lose.loseContext() // during the restored compile
      await lostEvent
      await new Promise(resolve => setTimeout(resolve, 50)) // restoration is allowed once dispatch returns
      restored = event('webglcontextrestored')
      lose.restoreContext()
      await restored
      await settle(app)
      const midCompileFrame = capture(app, gl)
      const midCompileParity = differ(expected, midCompileFrame.data)
      // The same loss in default mode, for comparison: restored contexts may differ by rounding from a fresh one.
      const plainLose = plainGl.getExtension('WEBGL_lose_context')!
      const plainLost = new Promise(resolve => reference.addEventListener('webglcontextlost', resolve, {once: true}))
      plainLose.loseContext()
      await plainLost
      await new Promise(resolve => setTimeout(resolve, 50))
      const plainRestored = new Promise(resolve => reference.addEventListener('webglcontextrestored', resolve, {once: true}))
      plainLose.restoreContext()
      await plainRestored
      await settle(plain)
      const {data: plainRestoredPixels, sources: plainRestoredSources} = capture(plain, plainGl)
      const defaultRestoredParity = differ(expected, plainRestoredPixels)
      const finalFrame = capture(app, gl)
      const restoredVsDefaultRestored = differ(plainRestoredPixels, finalFrame.data)
      const restoredSamePrograms = [restoredFrame.sources, midCompileFrame.sources, plainRestoredSources, finalFrame.sources].every(samePrograms)
      app.dispose()
      const disposed = {ready: app.ready(), status: app.status(), pending: app.pending(), drawn: app.render(scene, 1), error: gl.getError()}
      plain.dispose()
      // Hold only the final procedural material. The editor must retain day/night shading and
      // the full pen during a cold biome switch, even when the host only polls between draws.
      const studio = canvas()
      const ctx = studio.getContext('webgl2')!
      const read = ctx.getProgramParameter.bind(ctx)
      let held = true
      ctx.getProgramParameter = (program, name) => held && name === completion &&
        programSources.get(program)?.some(text => text.includes('crater = craterField(')) ? false : read(program, name)
      violations.length = 0
      auditing = true
      const options = {deferCompile: true, specializeBiomes: true}
      const preview = createPlanetDiscs(studio, {...options, naturalOnly: true, fields: 'required'})!
      const base: Disc = {...scene[1], x: W/2, y: H/2, radius: 128, lens: undefined, pitch: .24,
        light: [1, 0, 0], strokes: undefined}
      const ink: Disc = {...base, strokes: [{...strokes[0], lon: 30, lat: 0, radius: .18, color: '#00ff18'}]}
      async function waitFor(view: typeof preview, disc: Disc | Disc[], complete: boolean) {
        const bodies = Array.isArray(disc) ? disc : [disc]
        const began = performance.now()
        let drawn = view.render(bodies, 1.25)
        while (!drawn || (complete && view.pending())) {
          if (performance.now() - began > 90_000) throw Error('No complete material or preview')
          await tick()
          if (view.needsRedraw()) drawn = view.render(bodies, 1.25)
        }
        if (!view.render(bodies, 1.25)) throw Error('Preview lost after link')
        return pixels(ctx)
      }
      const rough = await waitFor(preview, base, false)
      const painted = await waitFor(preview, ink, false)
      const cold = preview.pending()
      const repeat = await waitFor(preview, base, false)
      const stable = !preview.needsRedraw()
      const strike = createPlanetForces({width:128, height:64})
      strike.apply({kind:'volcano', lon:30, lat:5, radiusDeg:12, strength:2})
      const disturbed: Disc = {...base, field:{forces:strike, mode:'rock', seconds:0}}
      const fieldHeld = !preview.render([ink, disturbed],1.25) && lit(pixels(ctx)) === 0
      const cancelled = differ(rough, await waitFor(preview, base, false))
      held = false
      const after = await waitFor(preview, disturbed, true)
      const fieldDiff = differ(after, await waitFor(preview, base, true))
      const detailed = await waitFor(preview, ink, true)
      preview.dispose()
      const referenceView = createPlanetDiscs(studio, options)!
      const referencePixels = await waitFor(referenceView, {...ink, natural: true}, true)
      const maps: Disc[] = [80,240,400].map(x => ({...base, x, radius:65, light:[0,0,1], natural:true,
        surfaceImage:image, opaqueSurface:true, requireSurfaceImage:true}))
      maps[0]!.surfaceWater = {width:64, height:32, data:new Uint8Array(64*32).fill(255)}
      const plainMaps = await waitFor(referenceView, maps, true)
      referenceView.dispose()

      // Draw the first edit, then a quiet neighbour with the very same program, in both preview and full modes.
      held = true
      const liveView = createPlanetDiscs(studio, {...options,fields:'interactive'})!
      const controls = [110,370].map(x=>({...base,x,radius:88}))
      const edited = [{...controls[0]!,field:disturbed.field},controls[1]!]
      async function liveEdit(final: boolean) {
        const quiet = await waitFor(liveView,controls,final)
        const count = links
        const live = await waitFor(liveView,edited,final)
        const cleared = await waitFor(liveView,controls,final)
        let leak = 0
        for(let i=0; i<live.length; i++) if ((i>>2)%W >= W/2 && live[i]!==quiet[i]) leak++
        return {pending:liveView.pending(), compiles:links-count, diff:differ(live,quiet), leak, undo:differ(quiet,cleared)}
      }
      const coldEdit = await liveEdit(false)
      held = false
      const warmEdit = await liveEdit(true)
      // A gas storm moves existing radiance via the inverse flow. Withhold the detailed
      // program so neither a late material switch nor an unrelated animation can pass.
      const giant: Disc = {...scene[4], x: W/2, y: H/2, radius: 154, angle:0, pitch:0,
        rings:false, ringProfile:undefined, light:[0,0,1]}
      const air = createAdvectedForces({width:128,height:64,material:'gas'})
      air.apply({kind:'storm',lon:8,lat:16,radiusDeg:22,strength:2})
      for(let i=0;i<8;i++) air.step(.03)
      const windy: Disc = {...giant,field:{forces:air,mode:'gas',seconds:.24}}
      async function firstStorm(final: boolean) {
        const still = await waitFor(liveView,giant,final)
        const count = links
        const gust = await waitFor(liveView,windy,final)
        const reset = await waitFor(liveView,giant,final)
        let moving = 0
        for(let i=0;i<gust.length;i+=4)
          if(Math.max(Math.abs(gust[i]-still[i]),Math.abs(gust[i+1]-still[i+1]),Math.abs(gust[i+2]-still[i+2]))>16) moving++
        return {still,gust,summary:{moving,compiles:links-count,undo:differ(still,reset),pending:liveView.pending()}}
      }
      held = true
      const first = await firstStorm(false)
      held = false
      const linked = await firstStorm(true)
      let peak = 0
      for (let i=0;i<first.still.length;i++) peak = Math.max(peak,
        Math.abs(first.still[i]-linked.still[i]), Math.abs(first.gust[i]-linked.gust[i]))
      const gasStorm = {cold:first.summary,warm:linked.summary,peak}
      liveView.dispose()

      // The common map is also the fallback for a slow mask. Count actual draws and sphere pixels.
      const firstLink = links
      let holdMask = true
      ctx.getProgramParameter = (program, name) => holdMask && name === completion &&
        programSources.get(program)?.some(text => text.includes('uniform sampler2D surfaceWater;')) ? false : read(program, name)
      const gallery = createPlanetDiscs(studio,{deferCompile:true,mappedOnly:true})!
      const interim = await waitFor(gallery,maps,false)
      const covers = maps.map(m => interim[4*((H/2)*W + m.x)+3])
      const unmasked = gallery.waterMaskFallbacks
      holdMask = false
      const finalMaps = await waitFor(gallery,maps,true)
      const observed = {programs:links-firstLink,covers,unmasked,masked:gallery.waterMaskFallbacks,
        parity:differ(plainMaps,finalMaps),glint:differ(interim,finalMaps)}
      gallery.dispose()
      const half = (data: Uint8Array, side: number) => {
        let total = 0
        for (let j = -32; j < 32; j++) for (let i = 40; i < 104; i++) {
          const offset = ((H/2+j)*W + W/2+side*i)*4
          total += data[offset] + data[offset+1] + data[offset+2]
        }
        return Math.round(total/(64*64*3))
      }
      const naturalPreview = {gasStorm, coldEdit, warmEdit, observed, cold, stable, fieldHeld, cancelled, fieldDiff, day: half(rough, 1), night: half(rough, -1),
        pen: differ(painted, rough), undo: differ(repeat, rough), upgraded: differ(painted, detailed),
        parity: differ(detailed, referencePixels), error: ctx.getError(), violations: [...new Set(violations)]}
      auditing = false
      return {naturalPreview, audit, front, cloudPixels, cloudyLeak, ringPixels, ringLeak, hangState, hangReleased, hangDisposed, failure, brokenFrames, whileLost, afterRestore, restoredParity,
        midCompileParity, defaultRestoredParity, restoredVsDefaultRestored, restoredSamePrograms, disposed}
    }, {code, trace: Boolean(process.env.ORBCRAFT_DISC_TRACE)})
    console.log(JSON.stringify(result))
    const preview = result.naturalPreview
    expect(preview.gasStorm.cold.pending).toBe(true)
    expect(preview.gasStorm.warm.pending).toBe(false)
    for(const storm of [preview.gasStorm.cold,preview.gasStorm.warm]) {
      expect(storm.moving).toBeGreaterThan(50)
      expect(storm.compiles).toBe(0)
      expect(storm.undo).toBe(0)
    }
    expect(preview.gasStorm.peak).toBeLessThanOrEqual(1)
    expect(preview.coldEdit.pending).toBe(true)
    expect(preview.warmEdit.pending).toBe(false)
    for (const edit of [preview.coldEdit,preview.warmEdit]) {
      expect(edit.compiles).toBe(0)
      expect(edit.diff).toBeGreaterThan(200)
      expect(edit.leak).toBe(0)
      expect(edit.undo).toBe(0)
    }
    expect(preview.observed.programs).toBe(2)
    expect(preview.observed.covers).toEqual([255,255,255])
    expect(preview.observed.unmasked).toBe(1)
    expect(preview.observed.masked).toBe(0)
    expect(preview.observed.parity).toBeLessThanOrEqual(16)
    expect(preview.observed.glint).toBeGreaterThan(100)
    expect(preview.cold).toBe(true)
    expect(preview.stable).toBe(true)
    expect(preview.fieldHeld).toBe(true)
    expect(preview.cancelled).toBe(0)
    expect(preview.fieldDiff).toBeGreaterThan(500)
    expect(preview.day).toBeGreaterThan(preview.night * 3)
    expect(preview.pen).toBeGreaterThan(500)
    expect(preview.undo).toBe(0)
    expect(preview.upgraded).toBeGreaterThan(10_000)
    expect(preview.parity).toBeLessThanOrEqual(16)
    expect(preview.error).toBe(0)
    expect(preview.violations).toEqual([])
    const {audit} = result
    expect(['native', 'emulated']).toContain(audit.parallel)
    expect(audit.violations).toEqual([])
    expect(audit.early.ready).toBe(false)
    expect(audit.early.pending).toBe(true)
    expect(audit.readyFrames).toBeGreaterThan(0)
    expect(audit.partialFrames).toBe(0)
    expect(audit.unreadyLit).toBe(0)
    expect(audit.unreadyReturnedTrue).toBe(0)
    expect(audit.status).toBe('ready')
    expect(audit.samePrograms).toBe(true)
    expect(result.restoredSamePrograms).toBe(true)
    expect(audit.negativeParity).toBeGreaterThan(Math.max(16, audit.twinParity))
    for(const drift of [result.front.zero,result.cloudyLeak,result.ringLeak]){
      expect(drift.bytes).toBeLessThanOrEqual(16)
      expect(drift.peak).toBeLessThanOrEqual(1)
    }
    expect(result.front.centre).toBeGreaterThan(200)
    expect(result.front.leaks).toBe(0)
    expect(result.front.ahead).toBe(0)
    expect(result.front.cleared).toBeGreaterThan(10_000)
    expect(result.front.distinct).toBeGreaterThan(100)
    expect(result.cloudPixels).toBeGreaterThan(5000)
    expect(result.ringPixels).toBeGreaterThan(3000)
    expect(audit.litExpected).toBeGreaterThan(20000)
    // Compare against the existing parity bound and default-instance control.
    expect(audit.parity).toBeLessThanOrEqual(Math.max(16, audit.twinParity))
    expect(result.hangState).toEqual({ready: false, pending: true, status: 'compiling', drawn: 0, lit: 0, violations: []})
    expect(result.hangReleased).toBe(true)
    expect(result.hangDisposed).toEqual({pending: false, status: 'disposed', error: 0})
    expect(result.failure).toEqual({created: true, status: 'failed', ready: false, pending: false, drawn: false})
    expect(result.whileLost).toEqual({ready: false, status: 'lost', pending: false, drawn: false})
    expect(['compiling', 'ready']).toContain(result.afterRestore)
    // A restored context renders as the default mode's restored context does.
    expect(result.restoredVsDefaultRestored).toBeLessThanOrEqual(16)
    expect(result.restoredParity).toBeLessThanOrEqual(Math.max(16, result.defaultRestoredParity))
    expect(result.midCompileParity).toBeLessThanOrEqual(Math.max(16, result.defaultRestoredParity))
    expect(result.disposed).toEqual({ready: false, status: 'disposed', pending: false, drawn: false, error: 0})
  } finally {
    await browser.close()
  }
}, 900_000)
