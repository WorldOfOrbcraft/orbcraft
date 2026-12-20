import {describe, expect, test} from 'bun:test'
import {createPlanetForces} from '../../src/simulation/planetForces'
import {createPlanetDiscs, type PlanetDisc} from '../../src/gpu/planetDiscs'

const COMPLETION = 0x91b1
const LINK_STATUS = 0x8b82

interface FakeProgram {id: number, shaders: {kind: number, source: string}[], linked?: boolean, done: boolean}

/**
 * A recording WebGL2 stand-in. Programs complete only when the test says so; reading link status, uniforms or
 * using a program before completion is recorded as a blocking call.
 */
function fakeContext({parallel = true, fail = (_source: string): boolean => false} = {}) {
  const programs: FakeProgram[] = []
  const blocking: string[] = []
  const log: string[] = []
  let lost = false, allowTextures = true
  const listeners = new Map<string, ((event: Event) => void)[]>()
  const base: Record<string, unknown> = {
    VERTEX_SHADER: 0x8b31, FRAGMENT_SHADER: 0x8b30, LINK_STATUS, FRAMEBUFFER: 0x8d40, COLOR_BUFFER_BIT: 0x4000,
    SCISSOR_TEST: 0xc11, BLEND: 0xbe2, TRIANGLES: 4, MAX_TEXTURE_SIZE: 0xd33,
    drawingBufferWidth: 64, drawingBufferHeight: 48,
    isContextLost: () => lost,
    getExtension: (name: string) => name === 'KHR_parallel_shader_compile' && parallel ? {COMPLETION_STATUS_KHR: COMPLETION} : null,
    getParameter: () => 4096,
    createProgram: () => { const p: FakeProgram = {id: programs.length, shaders: [], done: !parallel}; programs.push(p); return p },
    createShader: (kind: number) => ({kind, source: ''}),
    shaderSource: (shader: {source: string}, source: string) => { shader.source = source },
    attachShader: (program: FakeProgram, shader: {kind: number, source: string}) => { program.shaders.push(shader) },
    linkProgram: (program: FakeProgram) => { program.linked = !program.shaders.some(s => fail(s.source)) },
    getProgramParameter: (program: FakeProgram, name: number) => {
      if (name === COMPLETION) return program.done
      if (!program.done) blocking.push(`getProgramParameter(${name.toString(16)}) #${program.id}`)
      return name === LINK_STATUS ? program.linked : null
    },
    getUniformLocation: (program: FakeProgram, name: string) => {
      if (!program.done) blocking.push(`getUniformLocation #${program.id}`)
      return {name}
    },
    useProgram: (program: FakeProgram) => {
      if (program && !program.done) blocking.push(`useProgram #${program.id}`)
      log.push(`use #${program.id}`)
    },
    createVertexArray: () => ({}),
    createTexture: () => allowTextures ? {} : null,
    clear: () => log.push('clear'),
    drawArrays: () => log.push('draw'),
  }
  const gl = new Proxy(base, {get: (target, key: string) => key in target ? target[key] : () => undefined})
  const canvas = {
    getContext: (kind: string) => kind === 'webgl2' ? gl : null,
    addEventListener: (type: string, listener: (event: Event) => void) => listeners.set(type, [...listeners.get(type) ?? [], listener]),
    removeEventListener: (type: string, listener: (event: Event) => void) => listeners.set(type, (listeners.get(type) ?? []).filter(l => l !== listener)),
  } as unknown as HTMLCanvasElement
  return {
    canvas, programs, blocking, log,
    textures(allow: boolean) { allowTextures = allow },
    finish(filter = (_p: FakeProgram) => true) { for (const p of programs) if (filter(p)) p.done = true },
    lose() { lost = true; for (const l of listeners.get('webglcontextlost') ?? []) l({preventDefault() {}} as Event) },
    restore() { lost = false; for (const l of listeners.get('webglcontextrestored') ?? []) l({} as Event) },
    listenerCount: () => [...listeners.values()].reduce((n, list) => n + list.length, 0),
  }
}

const disc: PlanetDisc = {x: 32, y: 24, radius: 10, seed: 3, angle: 0, biome: 'ocean', color: '#2776b5', accent: '#9cd7e2', shadow: '#183e75'}
const stroke = {lon: 0, lat: 0, radius: .1, color: '#ff0000', strength: 1, mode: 'paint'} as const

describe('createPlanetDiscs deferCompile', () => {
  test('default mode compiles the plain program during creation and is ready at once', () => {
    const fake = fakeContext()
    const app = createPlanetDiscs(fake.canvas)!
    expect(fake.programs).toHaveLength(1)
    // The documented cold-start cost: link status is read before the driver reports completion.
    expect(fake.blocking[0]).toBe('getProgramParameter(8b82) #0')
    expect(app.ready()).toBe(true)
    expect(app.status()).toBe('ready')
    expect(app.render([disc], 0)).toBe(true)
    expect(fake.log).toContain('draw')
  })

  test('deferred creation, unready renders and polling never wait on an incomplete program', () => {
    const fake = fakeContext()
    const app = createPlanetDiscs(fake.canvas, {deferCompile: true})!
    expect(app).toBeDefined()
    // Default and stroke programs are issued together.
    expect(fake.programs).toHaveLength(2)
    expect(app.ready()).toBe(false)
    expect(app.status()).toBe('compiling')
    expect(app.pending()).toBe(true)
    // An unready render clears, draws nothing, and requests the natural and field variants its bodies need.
    expect(app.render([{...disc, natural: true, field: undefined}, {...disc, strokes: [stroke], pitch: .3}], 1)).toBe(false)
    expect(fake.log).toEqual(['clear'])
    expect(fake.programs.length).toBeGreaterThan(2)
    expect(fake.blocking).toEqual([])
    fake.finish(p => p.id === 0)
    expect(app.ready()).toBe(false) // the stroke fallback is still compiling
    fake.finish(p => p.id === 1)
    expect(app.ready()).toBe(true)
    expect(fake.blocking).toEqual([])
    // Natural programs still compiling: the frame draws in full with the default material.
    expect(app.render([{...disc, natural: true}, {...disc, strokes: [stroke]}], 1)).toBe(true)
    expect(fake.log.filter(entry => entry === 'draw')).toHaveLength(2)
    expect(app.pending()).toBe(true)
    fake.finish()
    expect(app.render([{...disc, natural: true}], 1)).toBe(true)
    expect(app.pending()).toBe(false)
    expect(fake.blocking).toEqual([])
  })

  test('a hung driver keeps the renderer unready and pending without blocking', () => {
    const fake = fakeContext()
    const app = createPlanetDiscs(fake.canvas, {deferCompile: true})!
    for (let i = 0; i < 100; i++) expect(app.render([disc], i)).toBe(false)
    expect(app.ready()).toBe(false)
    expect(app.pending()).toBe(true)
    expect(fake.blocking).toEqual([])
    app.dispose()
    expect(app.pending()).toBe(false)
    expect(app.status()).toBe('disposed')
    expect(fake.listenerCount()).toBe(0)
  })

  test('a failing default program converges: not ready, not pending, failed', () => {
    const fake = fakeContext({fail: source => source.includes('uBiome')})
    const app = createPlanetDiscs(fake.canvas, {deferCompile: true})!
    app.render([{...disc, natural: true}], 0)
    fake.finish(p => p.id === 0)
    expect(app.ready()).toBe(false)
    expect(app.status()).toBe('failed')
    expect(app.pending()).toBe(false)
    expect(app.render([disc], 0)).toBe(false)
    expect(fake.blocking).toEqual([])
  })

  test('a failing stroke program falls back to the default one', () => {
    const fake = fakeContext({fail: source => source.includes('#define DISC_STROKES')})
    const app = createPlanetDiscs(fake.canvas, {deferCompile: true})!
    fake.finish()
    expect(app.ready()).toBe(true)
    expect(app.render([{...disc, strokes: [stroke]}], 0)).toBe(true)
    expect(fake.log).toContain('draw')
  })

  test('without the extension deferCompile keeps the blocking default path', () => {
    const fake = fakeContext({parallel: false})
    const app = createPlanetDiscs(fake.canvas, {deferCompile: true})!
    expect(fake.programs).toHaveLength(1)
    expect(app.ready()).toBe(true)
    expect(app.render([disc], 0)).toBe(true)
  })

  test('0.50: without the extension spreadCompile links one program at a time, never reading one early', () => {
    const fake = fakeContext({parallel: false})
    const app = createPlanetDiscs(fake.canvas, {deferCompile: true, spreadCompile: true})!
    // One link in flight; this fake is no WebGL2RenderingContext, so the gate counts polls instead of a fence.
    expect(fake.programs).toHaveLength(1)
    expect(app.compileStats()).toMatchObject({mode: 'frames', started: 1, blockingReads: 0})
    expect(app.render([disc], 0)).toBe(false)
    let polls = 0
    while (!app.ready() && polls < 20) polls++
    expect(app.ready()).toBe(true)
    expect(polls).toBeGreaterThan(0)
    expect(app.render([disc], 0)).toBe(true)
    expect(app.compileStats()).toMatchObject({blockingReads: 0, status: 'ready'})
    // The same option is ignored where the extension exists.
    const parallel = createPlanetDiscs(fakeContext().canvas, {deferCompile: true, spreadCompile: true})!
    expect(parallel.compileStats().mode).toBe('parallel')
  })

  test('context loss and restoration restart the deferred compile', () => {
    const fake = fakeContext()
    const app = createPlanetDiscs(fake.canvas, {deferCompile: true})!
    fake.finish()
    expect(app.ready()).toBe(true)
    fake.lose()
    expect(app.ready()).toBe(false)
    expect(app.status()).toBe('lost')
    expect(app.pending()).toBe(false)
    expect(app.render([disc], 0)).toBe(false)
    const before = fake.programs.length
    fake.restore()
    expect(fake.programs.length).toBe(before + 2)
    expect(app.ready()).toBe(false)
    expect(app.pending()).toBe(true)
    fake.finish()
    expect(app.ready()).toBe(true)
    expect(app.render([disc], 0)).toBe(true)
    expect(fake.blocking).toEqual([])
    app.dispose()
    app.dispose()
    expect(app.ready()).toBe(false)
  })
})

test('a stationary host polls links without redrawing unchanged frames or losing a completion to status()', () => {
  const fake = fakeContext()
  const gpu = createPlanetDiscs(fake.canvas, {deferCompile:true, specializeBiomes:true})!
  const scene: PlanetDisc[] = [{...disc,natural:true},{...disc,natural:true,biome:'ice'}]
  expect(gpu.render(scene,0)).toBe(false)
  for (let i=0;i<200;i++) expect(gpu.needsRedraw()).toBe(false)
  fake.finish(p => p.id === 0)
  expect(gpu.needsRedraw()).toBe(false)
  fake.finish(p => p.id === 1)
  expect(gpu.status()).toBe('ready')
  expect(gpu.needsRedraw()).toBe(true)
  expect(gpu.needsRedraw()).toBe(true)
  expect(fake.log.filter(x => x === 'clear')).toHaveLength(1)
  expect(fake.log.filter(x => x === 'draw')).toHaveLength(0)
  expect(gpu.render(scene,0)).toBe(true)
  expect(gpu.needsRedraw()).toBe(false)
  fake.finish(p => p.id === 2)
  expect(gpu.needsRedraw()).toBe(true)
  expect(gpu.pending()).toBe(true)
  expect(gpu.render(scene,0)).toBe(true)
  for (let i=0;i<200;i++) expect(gpu.needsRedraw()).toBe(false)
  fake.finish()
  expect(gpu.ready()).toBe(true)
  expect(gpu.pending()).toBe(false)
  expect(gpu.needsRedraw()).toBe(true)
  expect(gpu.render(scene,0)).toBe(true)
  expect(gpu.needsRedraw()).toBe(false)
  expect(fake.log.filter(x => x === 'draw')).toHaveLength(6)
  fake.lose()
  expect(gpu.needsRedraw()).toBe(false)
  fake.restore()
  expect(gpu.needsRedraw()).toBe(false)
  fake.finish()
  expect(gpu.needsRedraw()).toBe(true)
  expect(fake.blocking).toEqual([])
  gpu.dispose()
  expect(gpu.needsRedraw()).toBe(false)
})

test('a failed background program wakes the host once for a fallback', () => {
  const fake = fakeContext({fail:src => src.includes('bool terran = uBiome')})
  const gpu = createPlanetDiscs(fake.canvas,{deferCompile:true})!
  const scene = [{...disc,natural:true}]
  fake.finish()
  gpu.render(scene,0)
  expect(gpu.needsRedraw()).toBe(false)
  fake.finish()
  expect(gpu.needsRedraw()).toBe(true)
  expect(gpu.render(scene,0)).toBe(true)
  expect(gpu.pending()).toBe(false)
  expect(gpu.needsRedraw()).toBe(false)
  gpu.dispose()
})

test('measured discs stay hidden on upload failure and while their tilted program compiles', () => {
  const image = {width: 16, height: 8} as HTMLCanvasElement
  const observed = {...disc, surfaceImage:image, opaqueSurface:true, pitch:.5, requireSurfaceImage:true}
  const fake = fakeContext(), gpu = createPlanetDiscs(fake.canvas, {deferCompile:true})!
  fake.finish()
  expect(gpu.render([observed],0)).toBe(true)
  expect(gpu.skippedSurfaces).toBe(1)
  expect(gpu.pending()).toBe(true)
  expect(fake.log).not.toContain('draw')
  fake.finish()
  expect(gpu.render([observed],0)).toBe(true)
  expect(gpu.skippedSurfaces).toBe(0)
  expect(fake.log).toContain('draw')
  expect(gpu.imageUploads).toBe(1)
  expect(fake.blocking).toEqual([])
  gpu.dispose()

  const limited = fakeContext({parallel:false})
  const empty = createPlanetDiscs(limited.canvas,{imageCacheBytes:0})!
  expect(empty.render([observed, {...observed, surfaceImage:undefined}],0)).toBe(true)
  expect(empty.skippedSurfaces).toBe(2)
  expect(limited.log).not.toContain('draw')
  expect(empty.render([disc],0)).toBe(true)
  expect(empty.skippedSurfaces).toBe(0)
  expect(limited.log).toContain('draw')
  empty.dispose()
})

describe('optional natural material specialisation', () => {
  const palette: PlanetDisc['biome'][] = ['ocean','ice','magma','forest','desert','metal','gas','crystal']
  const scene = palette.map(biome => ({...disc, biome, natural: true}))
  const source = (p: FakeProgram) => p.shaders.find(s => s.kind === 0x8b30)!.source

  test('only visible procedural materials get a program, reused on redraw and rebuilt on restore', () => {
    const fake = fakeContext()
    const gpu = createPlanetDiscs(fake.canvas, {deferCompile:true, specializeBiomes:true})!
    expect(gpu.render([scene[0]!, {...scene[1]!, x:-1000}, scene[0]!],0)).toBe(false)
    expect(fake.programs).toHaveLength(3)
    expect(gpu.render(scene,0)).toBe(false)
    expect(fake.programs).toHaveLength(10)
    for (const [index, p] of fake.programs.slice(2).entries()) {
      const fragment = source(p)
      expect(fragment.includes('bool terran = (' + index + ' == 0)')).toBe(true)
      expect(fragment.includes('min(uBiome, 0)')).toBe(true)
      expect(/\buBiome\s*(?:==|!=)/.test(fragment)).toBe(false)
    }
    fake.finish()
    expect(gpu.render(scene,0)).toBe(true)
    expect(fake.programs).toHaveLength(10)
    expect(fake.log.filter(x=>x==='draw')).toHaveLength(8)
    for (const p of fake.programs.slice(2)) expect(fake.log).toContain('use #'+p.id)
    expect(gpu.pending()).toBe(false)
    fake.lose()
    fake.restore()
    expect(gpu.render([scene[1]!],0)).toBe(false)
    expect(fake.programs).toHaveLength(13)
    expect(source(fake.programs[12]!) === source(fake.programs[3]!)).toBe(true)
    fake.finish()
    expect(gpu.render([scene[1]!],0)).toBe(true)
    expect(fake.blocking).toEqual([])
    gpu.dispose()
  })

  test('opaque maps keep a shared program, failed uploads select the matching procedural material', () => {
    const surfaceImage = {width:2,height:1} as HTMLCanvasElement
    const swatches = scene.map(d => ({...d, surfaceImage, opaqueSurface:true}))
    for (const budget of [4096,0]) {
      const fake = fakeContext()
      const gpu = createPlanetDiscs(fake.canvas, {deferCompile:true, specializeBiomes:true, imageCacheBytes:budget})!
      gpu.render(swatches,0)
      expect(fake.programs).toHaveLength(3)
      fake.finish()
      gpu.render(swatches,0)
      expect(fake.programs).toHaveLength(budget ? 3 : 11)
      expect(gpu.imageUploads).toBe(budget ? 1 : 0)
      fake.finish()
      gpu.render(swatches,0)
      expect(fake.blocking).toEqual([])
      expect(gpu.pending()).toBe(false)
      gpu.dispose()
    }
  })

  test('fallback on a compiler rejection reuses the shared material without a retry loop', () => {
    const fake = fakeContext({fail: src => src.includes('bool terran = (1 == 0)')})
    const gpu = createPlanetDiscs(fake.canvas, {deferCompile:true,specializeBiomes:true})!
    for (let i=0;i<5;i++) {
      gpu.render([scene[1]!],0)
      fake.finish()
    }
    expect(fake.programs).toHaveLength(4)
    expect(source(fake.programs[3]!).includes('bool terran = uBiome == 0')).toBe(true)
    expect(fake.log).toContain('use #3')
    expect(fake.blocking).toEqual([])
    expect(gpu.pending()).toBe(false)
    gpu.dispose()
  })

  test('the default and drivers without parallel compile keep the single shared shader', () => {
    for (const parallel of [true,false]) {
      const fake = fakeContext({parallel})
      const gpu = createPlanetDiscs(fake.canvas, {deferCompile:true, specializeBiomes:!parallel})!
      gpu.render(scene,0)
      fake.finish()
      expect(gpu.render(scene,0)).toBe(true)
      expect(fake.programs).toHaveLength(parallel ? 3 : 2)
      expect(source(fake.programs.at(-1)!).includes('bool terran = uBiome == 0')).toBe(true)
      gpu.dispose()
    }
  })
})

describe('daylit interim material', () => {
  const image = {width:2,height:1} as HTMLCanvasElement
  const map = {...disc, surfaceImage:image, opaqueSurface:true}
  const opts = {deferCompile:true, specializeBiomes:true, naturalOnly:true}
  const source = (p: FakeProgram) => p.shaders.find(s => s.kind === 0x8b30)!.source

  test('a mapped view can finish before the unused fallback, including after context restoration', () => {
    const fake = fakeContext()
    const gpu = createPlanetDiscs(fake.canvas,opts)!
    for (let i=0; i<2; i++) {
      const base = fake.programs.length-2
      expect(gpu.render([map],0)).toBe(false)
      expect(gpu.status()).toBe('compiling')
      expect(gpu.needsRedraw()).toBe(false)
      fake.finish(p=>p.id===base+2)
      expect(gpu.pending()).toBe(true)
      expect(gpu.needsRedraw()).toBe(true)
      expect(gpu.render([map],0)).toBe(true)
      expect(fake.log.slice(-2)).toEqual(['use #'+(base+2),'draw'])
      expect(gpu.status()).toBe('ready')
      expect(gpu.ready()).toBe(true)
      expect(gpu.needsRedraw()).toBe(false)
      // Switching to an unavailable material invalidates that decision, with no incomplete frame.
      expect(gpu.render([map,disc],0)).toBe(false)
      expect(fake.log.at(-1)).toBe('clear')
      expect(gpu.ready()).toBe(false)
      if (!i) { fake.lose(); fake.restore() }
    }
    fake.finish()
    expect(gpu.render([map,disc],0)).toBe(true)
    expect(gpu.pending()).toBe(false)
    expect(fake.blocking).toEqual([])
    gpu.dispose()
  })

  test('a stroke never disappears if only the pen-free preview is ready', () => {
    const fake=fakeContext()
    const gpu=createPlanetDiscs(fake.canvas,opts)!
    const painted={...disc,strokes:[stroke]}
    gpu.render([painted],0)
    fake.finish(p=>p.id===0)
    expect(gpu.render([disc],0)).toBe(true)
    expect(gpu.render([painted],0)).toBe(false)
    expect(fake.log.at(-1)).toBe('clear')
    fake.finish(p=>p.id===1)
    expect(gpu.needsRedraw()).toBe(true)
    expect(gpu.render([painted],0)).toBe(true)
    expect(fake.log.slice(-2)).toEqual(['use #1','draw'])
    const coarse=source(fake.programs[1]!), detail=source(fake.programs[2]!)
    expect(coarse).toContain('vec4 h = vec4(.5')
    expect(coarse).toContain('float lommel =')
    expect(coarse).toContain('applyStrokes(n, layer')
    expect(coarse).not.toContain('crater = craterField(')
    expect(detail).toContain('crater = craterField(')
    fake.finish()
    expect(gpu.render([painted],0)).toBe(true)
    expect(fake.log.slice(-2)).toEqual(['use #2','draw'])
    expect(fake.blocking).toEqual([])
    gpu.dispose()
  })

  test('a rejected pen preview cannot remove strokes while finer programs compile or fail', () => {
    for (const rejectDetail of [false, true]) {
      const fake = fakeContext({fail: src => src.includes('#define DISC_STROKES') &&
        (rejectDetail || !src.includes('crater = craterField('))})
      const gpu = createPlanetDiscs(fake.canvas,opts)!
      const scene = [disc, {...disc,strokes:[stroke]}]
      gpu.render(scene,0)
      fake.finish(p=>p.id<2)
      expect(gpu.status()).toBe('ready')
      expect(gpu.render(scene,0)).toBe(false)
      expect(fake.log.at(-1)).toBe('clear')
      // A specialised rejection can also start a shared link.
      for(let i=0; i<2; i++) {
        fake.finish()
        expect(gpu.render(scene,0)).toBe(!rejectDetail)
        expect(fake.log.at(-1)).toBe(rejectDetail?'clear':'draw')
      }
      expect(gpu.pending()).toBe(false)
      expect(gpu.needsRedraw()).toBe(false)
      expect(gpu.render([disc],0)).toBe(true)
      expect(fake.blocking).toEqual([])
      gpu.dispose()
    }
  })

  test('an image refused after preflight leaves the entire colour buffer clear', () => {
    const fake=fakeContext()
    const gpu=createPlanetDiscs(fake.canvas,{...opts,imageCacheBytes:16})!
    const oversized={...map,surfaceImage:{width:512,height:256} as HTMLCanvasElement}
    gpu.render([map,oversized],0)
    fake.finish(p=>p.id===2)
    expect(gpu.render([map,oversized],0)).toBe(false)
    expect(fake.log.slice(-2)).toEqual(['draw','clear'])
    expect(gpu.status()).toBe('compiling')
    fake.finish()
    expect(gpu.needsRedraw()).toBe(true)
    expect(gpu.render([map,oversized],0)).toBe(true)
    expect(gpu.pending()).toBe(false)
    expect(fake.blocking).toEqual([])
    gpu.dispose()
  })

  test('a host requiring fields never sees the unperturbed material in place of a draft', () => {
    const fake = fakeContext()
    const gpu = createPlanetDiscs(fake.canvas, {...opts, fields:'required'})!
    const physics = createPlanetForces({width:32, height:16})
    physics.apply({kind:'impact',lon:10,lat:15,radiusDeg:8,strength:1})
    const active: PlanetDisc = {...disc,field:{forces:physics,mode:'ocean',seconds:0}}
    gpu.render([disc],0)
    fake.finish()
    expect(gpu.render([disc],0)).toBe(true)
    expect(gpu.render([disc,active],0)).toBe(false)
    expect(fake.log.slice(-2)).toEqual(['draw','clear'])
    expect(gpu.pending()).toBe(true)
    expect(gpu.needsRedraw()).toBe(false)
    // Cancelling the input is immediate even while its program remains in flight.
    expect(gpu.render([disc],0)).toBe(true)
    expect(gpu.render([active],0)).toBe(false)
    fake.finish()
    expect(gpu.needsRedraw()).toBe(true)
    expect(gpu.render([active],0)).toBe(true)
    expect(fake.log.at(-1)).toBe('draw')
    expect(gpu.needsRedraw()).toBe(false)
    fake.textures(false)
    const other = {...active,field:{...active.field!,forces:createPlanetForces({width:32,height:16})}}
    expect(gpu.render([other],0)).toBe(false)
    expect(fake.log.at(-1)).toBe('clear')
    expect(gpu.needsRedraw()).toBe(false)
    fake.textures(true)
    expect(gpu.render([other],0)).toBe(true)
    expect(fake.blocking).toEqual([])
    gpu.dispose()
  })

  test('a rejected field stays on the host path without spinning, opt-out preserves the material fallback', () => {
    const forces = createPlanetForces({width:32, height:16})
    const active: PlanetDisc = {...disc,field:{forces,mode:'ocean',seconds:0}}
    for (const strict of [false,true]) {
      const fake = fakeContext({fail: source=>source.includes('ocFieldSurface(')})
      const gpu = createPlanetDiscs(fake.canvas,{...opts,fields:strict?'required':'optional'})!
      gpu.render([active],0)
      // Exhaust both the specialised and the shared-program attempts.
      for (let i=0; i<3; i++) {
        fake.finish()
        expect(gpu.render([active],0)).toBe(!strict)
        expect(fake.log.at(-1)).toBe(strict?'clear':'draw')
      }
      expect(gpu.pending()).toBe(false)
      expect(gpu.needsRedraw()).toBe(false)
      expect(gpu.render([disc],0)).toBe(true)
      expect(fake.blocking).toEqual([])
      gpu.dispose()
    }
  })

  test('a failed preview wakes the host and releases the pending queue', () => {
    const fake=fakeContext({fail: source=>source.includes('Pools occupy the same basins')})
    const gpu=createPlanetDiscs(fake.canvas,opts)!
    gpu.render([disc],0)
    fake.finish(p=>p.id===0)
    expect(gpu.needsRedraw()).toBe(true)
    expect(gpu.status()).toBe('failed')
    expect(gpu.render([disc],0)).toBe(false)
    expect(gpu.pending()).toBe(false)
    expect(gpu.needsRedraw()).toBe(false)
    expect(fake.blocking).toEqual([])
    gpu.dispose()
  })

  test('synchronous drivers keep their ordinary boot shader and get natural discs', () => {
    const fake=fakeContext({parallel:false})
    const gpu=createPlanetDiscs(fake.canvas,opts)!
    expect(gpu.render([disc],0)).toBe(true)
    expect(fake.programs).toHaveLength(2)
    expect(source(fake.programs[0]!)).not.toContain('float lommel =')
    expect(source(fake.programs[1]!)).toContain('float lommel =')
    expect(source(fake.programs[1]!)).toContain('bool terran = uBiome == 0')
    expect(fake.log.slice(-2)).toEqual(['use #1','draw'])
    gpu.dispose()
  })
})

describe('opaque map viewer', () => {
  const map = {...disc, opaqueSurface:true, surfaceImage:{width:16,height:8} as HTMLCanvasElement}
  const wet = {...map, surfaceWater:{width:16,height:8,data:new Uint8Array(128).fill(220)}}
  const opts = {deferCompile:true, mappedOnly:true}

  test('only the two map programs can link, with neither pen nor procedural fallback', () => {
    const fake = fakeContext(), gpu = createPlanetDiscs(fake.canvas,opts)!
    for (let i=0; i<2; i++) {
      const n = i*2
      expect(fake.programs).toHaveLength(n+1)
      expect(gpu.render([map,wet],0)).toBe(false)
      expect(fake.programs).toHaveLength(n+2)
      expect(gpu.pending()).toBe(true)
      fake.finish(p => p.id === n)
      expect(gpu.needsRedraw()).toBe(true)
      expect(gpu.render([map,wet],0)).toBe(true)
      expect(gpu.waterMaskFallbacks).toBe(1)
      expect(fake.log.slice(-2)).toEqual(['draw','draw'])
      for (let poll=0;poll<720;poll++) expect(gpu.needsRedraw()).toBe(false)
      fake.finish()
      expect(gpu.needsRedraw()).toBe(true)
      expect(gpu.render([map,wet],0)).toBe(true)
      expect(gpu.waterMaskFallbacks).toBe(0)
      expect(gpu.pending()).toBe(false)
      expect(gpu.needsRedraw()).toBe(false)
      expect(fake.programs).toHaveLength(n+2)
      for (const p of fake.programs) {
        const code = p.shaders.find(s=>s.kind === 0x8b30)!.source
        expect(code).not.toContain('#define DISC_STROKES')
        expect(code).not.toContain('crater = craterField(')
        expect(code.includes('uniform sampler2D surfaceWater;')).toBe(!!(p.id&1))
      }
      if (!i) {fake.lose();fake.restore()}
    }
    expect(fake.blocking).toEqual([])
    gpu.dispose()
  })

  test('a ready mask never causes a single partially drawn group while a common map is missing', () => {
    const fake = fakeContext(), gpu = createPlanetDiscs(fake.canvas,opts)!
    gpu.render([wet,map],0)
    fake.finish(p=>p.id===1)
    expect(gpu.render([wet],0)).toBe(true)
    expect(gpu.render([wet,map],0)).toBe(false)
    expect(fake.log.at(-1)).toBe('clear')
    fake.finish()
    expect(gpu.render([wet,map],0)).toBe(true)
    expect(gpu.pending()).toBe(false)
    gpu.dispose()
  })

  test('refused uploads and unrepresentable bodies fall back as a group and do not request extra programs', () => {
    const fake = fakeContext({parallel:false})
    const gpu = createPlanetDiscs(fake.canvas,{...opts,imageCacheBytes:2048})!
    expect(gpu.render([map],0)).toBe(true)
    for(const changed of [
      {...map,opaqueSurface:false}, {...map,emissive:true}, {...map,strokes:Array(80).fill(stroke)},
      {...map,surfaceImage:undefined}, {...map,surfaceImage:{width:512,height:256} as HTMLCanvasElement},
    ]) {
      expect(gpu.render([map,changed],0)).toBe(false)
      expect(gpu.skippedSurfaces).toBe(1)
      expect(fake.log.at(-1)).toBe('clear')
      expect(gpu.render([map,{...changed,x:-300}],0)).toBe(true)
      expect(gpu.skippedSurfaces).toBe(0)
    }
    expect(fake.programs).toHaveLength(1)
    expect(gpu.pending()).toBe(false)
    expect(gpu.needsRedraw()).toBe(false)
    gpu.dispose()
  })
})

test('interactive materials share their program with the first edit and disable its field before the next body', () => {
  const fake = fakeContext()
  const gl = fake.canvas.getContext('webgl2')!
  const toggles: number[] = []
  gl.uniform4f = (loc,_x,on) => { if ((loc as {name?: string})?.name === 'ocFieldClock') toggles.push(on) }
  const gpu = createPlanetDiscs(fake.canvas,{deferCompile:true,fields:'interactive',specializeBiomes:true})!
  const forces = createPlanetForces({width:32,height:16})
  forces.apply({kind:'volcano',lon:20,lat:5,radiusDeg:12,strength:2})
  const draft: PlanetDisc = {...disc,field:{forces,mode:'ocean',seconds:0}}
  gpu.render([disc],0)
  const count = fake.programs.length
  // Hold the final shader for the first round. Both preview and final must support all four draws.
  for(const limit of [2,count]) {
    fake.finish(p=>p.id<limit)
    expect(gpu.render([disc],0)).toBe(true)
    expect(gpu.render([draft,draft,disc,disc],0)).toBe(true)
    expect(gpu.render([draft],0)).toBe(true)
    expect(gpu.render([disc],0)).toBe(true)
    expect(toggles.splice(0)).toEqual([1,0,1,0])
    expect(fake.programs).toHaveLength(count)
  }
  expect(fake.blocking).toEqual([])
  expect(gpu.pending()).toBe(false)
  gpu.dispose()
})
