// The stroke baker's program compiles through the shared program gate. In deferred mode a long history waits for
// it without blocking and without drawing fewer strokes; the default mode still links it at once. docs/disc-stroke-async.md
import {describe, expect, test} from 'bun:test'
import {createPlanetDiscs, type PlanetDisc, type PlanetDiscStroke} from '../../src/gpu/planetDiscs'
import {createStrokeBaker} from '../../src/gpu/discs/strokeBake'

const COMPLETION = 0x91b1
const LINK_STATUS = 0x8b82
const FRAMEBUFFER_COMPLETE = 0x8cd5

interface FakeProgram {id: number, shaders: {kind: number, source: string}[], linked?: boolean, done: boolean, deleted?: boolean}
type Uniform = {name: string}

/** A recording WebGL2 stand-in. Programs complete only when the test says so; early status reads count as blocking. */
function fakeContext({parallel = true, fail = (_source: string): boolean => false} = {}) {
  const programs: FakeProgram[] = []
  const blocking: string[] = []
  const log: string[] = []
  const counts = {textures: 0, framebuffers: 0}
  const ints = new Map<string, number>()
  let current: FakeProgram | undefined
  let lost = false
  const listeners = new Map<string, ((event: Event) => void)[]>()
  const base: Record<string, unknown> = {
    VERTEX_SHADER: 0x8b31, FRAGMENT_SHADER: 0x8b30, LINK_STATUS, FRAMEBUFFER: 0x8d40, COLOR_BUFFER_BIT: 0x4000,
    SCISSOR_TEST: 0xc11, BLEND: 0xbe2, TRIANGLES: 4, MAX_TEXTURE_SIZE: 0xd33, FRAMEBUFFER_COMPLETE,
    drawingBufferWidth: 64, drawingBufferHeight: 48,
    isContextLost: () => lost,
    getExtension: (name: string) => name === 'KHR_parallel_shader_compile' && parallel ? {COMPLETION_STATUS_KHR: COMPLETION} : null,
    getParameter: () => 4096,
    createProgram: () => { const p: FakeProgram = {id: programs.length, shaders: [], done: !parallel}; programs.push(p); return p },
    deleteProgram: (program: FakeProgram) => { if (program) program.deleted = true },
    createShader: (kind: number) => ({kind, source: ''}),
    shaderSource: (shader: {source: string}, source: string) => { shader.source = source },
    attachShader: (program: FakeProgram, shader: {kind: number, source: string}) => { program.shaders.push(shader) },
    linkProgram: (program: FakeProgram) => { program.linked = !program.shaders.some(s => fail(s.source)) },
    getProgramParameter: (program: FakeProgram, name: number) => {
      if (name === COMPLETION) return program.done
      if (!program.done) blocking.push(`getProgramParameter(${name.toString(16)}) #${program.id}`)
      return name === LINK_STATUS ? program.linked : null
    },
    getShaderParameter: () => { blocking.push('getShaderParameter'); return true },
    getUniformLocation: (program: FakeProgram, name: string) => {
      if (!program.done) blocking.push(`getUniformLocation #${program.id}`)
      return {name}
    },
    useProgram: (program: FakeProgram) => {
      if (program && !program.done) blocking.push(`useProgram #${program.id}`)
      current = program
    },
    uniform1i: (location: Uniform | null, value: number) => { if (location) ints.set(location.name, value) },
    createVertexArray: () => ({}),
    createTexture: () => { counts.textures++; return {} },
    createFramebuffer: () => { counts.framebuffers++; return {} },
    checkFramebufferStatus: () => FRAMEBUFFER_COMPLETE,
    clear: () => log.push('clear'),
    drawArrays: () => log.push(current && bake(current) ? 'bake' : `draw strokes=${ints.get('uStrokeCount') ?? '-'} baked=${ints.get('uStrokeBaked') ?? '-'}`),
  }
  const gl = new Proxy(base, {get: (target, key: string) => key in target ? target[key] : () => undefined})
  const canvas = {
    getContext: (kind: string) => kind === 'webgl2' ? gl : null,
    addEventListener: (type: string, listener: (event: Event) => void) => listeners.set(type, [...listeners.get(type) ?? [], listener]),
    removeEventListener: (type: string, listener: (event: Event) => void) => listeners.set(type, (listeners.get(type) ?? []).filter(l => l !== listener)),
  } as unknown as HTMLCanvasElement
  const bake = (p: FakeProgram) => p.shaders.some(s => s.source.includes('uPrevLayer'))
  return {
    canvas, gl: gl as unknown as WebGL2RenderingContext, programs, blocking, log, counts,
    bakePrograms: () => programs.filter(bake),
    finish(filter = (_p: FakeProgram) => true) { for (const p of programs) if (filter(p)) p.done = true },
    finishDisc() { for (const p of programs) if (!bake(p)) p.done = true },
    lose() { lost = true; for (const l of listeners.get('webglcontextlost') ?? []) l({preventDefault() {}} as Event) },
    restore() { lost = false; for (const l of listeners.get('webglcontextrestored') ?? []) l({} as Event) },
    draws: () => log.filter(entry => entry !== 'clear'),
    reset() { log.length = 0 },
  }
}

const disc: PlanetDisc = {x: 32, y: 24, radius: 10, seed: 3, angle: 0, biome: 'ocean', color: '#2776b5', accent: '#9cd7e2', shadow: '#183e75'}
const strokes = (n: number): PlanetDiscStroke[] => Array.from({length: n}, (_, i) =>
  ({lon: i * 7 - 170, lat: (i % 9) * 8 - 32, radius: .1, color: '#ff0000', strength: 1, mode: 'paint'}))
const long = {...disc, strokes: strokes(48)}

describe('stroke baker compile', () => {
  test('0 to 32 strokes never create the baker, its program, textures or framebuffers', () => {
    for (const deferCompile of [false, true]) {
      const fake = fakeContext()
      const app = createPlanetDiscs(fake.canvas, {deferCompile})!
      fake.finish()
      for (const n of [0, 1, 31, 32]) expect(app.render([{...disc, strokes: strokes(n)}, disc], 1)).toBe(true)
      expect(fake.bakePrograms()).toHaveLength(0)
      expect(fake.counts).toEqual({textures: 0, framebuffers: 0})
      expect(app.ready()).toBe(true)
      expect(app.pending()).toBe(false)
      app.dispose()
    }
  })

  test('an off-screen long history does not start the bake program', () => {
    const fake = fakeContext()
    const app = createPlanetDiscs(fake.canvas, {deferCompile: true})!
    fake.finish()
    expect(app.render([{...long, x: -500}], 1)).toBe(true)
    expect(fake.bakePrograms()).toHaveLength(0)
  })

  test('default mode links the bake program in the first long render, as before', () => {
    const fake = fakeContext()
    const app = createPlanetDiscs(fake.canvas)!
    fake.blocking.length = 0
    expect(app.render([long], 1)).toBe(true)
    expect(fake.bakePrograms()).toHaveLength(1)
    // The documented cost of the default mode: link status read before completion.
    expect(fake.blocking.some(entry => entry.startsWith(`getProgramParameter(8b82) #${fake.bakePrograms()[0].id}`))).toBe(true)
    expect(fake.log).toContain('bake')
    expect(fake.draws().at(-1)).toBe('draw strokes=16 baked=1')
  })

  test('deferred mode waits for the bake program without blocking or drawing fewer strokes', () => {
    const fake = fakeContext()
    const app = createPlanetDiscs(fake.canvas, {deferCompile: true})!
    fake.finish()
    expect(app.render([disc], 1)).toBe(true)
    fake.reset()
    for (let i = 0; i < 20; i++) expect(app.render([long, disc], 1)).toBe(false)
    expect(fake.bakePrograms()).toHaveLength(1)
    // Cleared, nothing drawn: no frame with only the newest 32 strokes.
    expect(fake.draws()).toEqual([])
    expect(fake.counts.textures).toBe(0)
    expect(app.ready()).toBe(false)
    expect(app.status()).toBe('compiling')
    expect(app.pending()).toBe(true)
    // Bodies without a long history do not make the renderer wait once the long one leaves the list.
    expect(app.render([disc], 1)).toBe(true)
    expect(app.ready()).toBe(true)
    expect(app.status()).toBe('ready')
    expect(app.pending()).toBe(true)
    expect(app.render([long], 1)).toBe(false)
    expect(app.ready()).toBe(false)
    expect(app.needsRedraw()).toBe(false)
    fake.reset()
    fake.finish()
    expect(app.pending()).toBe(false)
    expect(app.needsRedraw()).toBe(true)
    expect(app.ready()).toBe(true)
    expect(app.status()).toBe('ready')
    expect(app.pending()).toBe(false)
    expect(app.render([long, disc], 1)).toBe(true)
    expect(app.needsRedraw()).toBe(false)
    // Bake passes first, then the long disc with its newest 16 strokes over the baked 32, then the plain disc (stroke-free program).
    const draws = fake.draws(), passes = draws.filter(entry => entry === 'bake').length
    expect(passes).toBeGreaterThan(0)
    expect(draws.slice(0, passes).every(entry => entry === 'bake')).toBe(true)
    expect(draws.slice(passes)).toHaveLength(2)
    expect(draws[passes]).toBe('draw strokes=16 baked=1')
    expect(fake.blocking).toEqual([])
  })

  test('a deferred cold start issues the bake program with the disc programs', () => {
    const fake = fakeContext()
    const app = createPlanetDiscs(fake.canvas, {deferCompile: true})!
    expect(app.render([long], 1)).toBe(false)
    expect(fake.bakePrograms()).toHaveLength(1)
    fake.finishDisc()
    // Disc programs ready, bake program still in flight: still not ready.
    expect(app.render([long], 1)).toBe(false)
    expect(app.ready()).toBe(false)
    fake.finish()
    expect(app.ready()).toBe(true)
    expect(app.render([long], 1)).toBe(true)
    expect(fake.blocking).toEqual([])
  })

  test('a failed default program abandons the unfinished baker and cannot restart it', () => {
    const fake = fakeContext({fail: () => true})
    const app = createPlanetDiscs(fake.canvas, {deferCompile: true})!
    expect(app.render([long], 1)).toBe(false)
    fake.finishDisc()
    expect(app.status()).toBe('failed')
    expect(app.pending()).toBe(false)
    expect(fake.bakePrograms()[0].deleted).toBe(true)
    expect(app.render([long], 2)).toBe(false)
    expect(fake.bakePrograms()).toHaveLength(1)
    expect(fake.blocking).toEqual([])
    app.dispose()
  })

  test('a failing bake program degrades to the newest strokes, as without render-target support', () => {
    const fake = fakeContext({fail: source => source.includes('uPrevLayer')})
    const app = createPlanetDiscs(fake.canvas, {deferCompile: true})!
    fake.finish()
    expect(app.render([long], 1)).toBe(false)
    fake.finish()
    fake.reset()
    expect(app.render([long], 1)).toBe(true)
    expect(fake.draws()).toEqual(['draw strokes=32 baked=0'])
    expect(fake.bakePrograms()[0].deleted).toBe(true)
    expect(app.ready()).toBe(true)
    expect(app.pending()).toBe(false)
    // Not retried.
    expect(app.render([long], 1)).toBe(true)
    expect(fake.bakePrograms()).toHaveLength(1)
    expect(fake.blocking).toEqual([])
  })

  test('without the extension deferCompile links the bake program at once', () => {
    const fake = fakeContext({parallel: false})
    const app = createPlanetDiscs(fake.canvas, {deferCompile: true})!
    expect(app.render([long], 1)).toBe(true)
    expect(fake.log).toContain('bake')
  })

  test('context loss forgets the baker; restoration compiles it again on demand', () => {
    const fake = fakeContext()
    const app = createPlanetDiscs(fake.canvas, {deferCompile: true})!
    fake.finish()
    expect(app.render([long], 1)).toBe(false)
    fake.lose()
    // Lost while compiling: no calls on the in-flight program.
    expect(fake.bakePrograms()[0].deleted).toBeUndefined()
    expect(app.pending()).toBe(false)
    fake.restore()
    expect(app.render([long], 1)).toBe(false) // disc programs again
    expect(fake.bakePrograms()).toHaveLength(2)
    fake.finish()
    fake.reset()
    expect(app.render([long], 1)).toBe(true)
    expect(fake.draws()[0]).toBe('bake')
    // Lost after baking: the history is rebaked from scratch.
    fake.lose()
    fake.restore()
    expect(app.render([long], 1)).toBe(false)
    fake.finish()
    fake.reset()
    expect(app.render([long], 1)).toBe(true)
    expect(fake.draws()[0]).toBe('bake')
    expect(fake.bakePrograms()).toHaveLength(3)
    expect(fake.blocking).toEqual([])
  })

  test('dispose deletes an in-flight bake program and stops reporting it', () => {
    const fake = fakeContext()
    const app = createPlanetDiscs(fake.canvas, {deferCompile: true})!
    fake.finish()
    expect(app.render([long], 1)).toBe(false)
    app.dispose()
    expect(fake.bakePrograms()[0].deleted).toBe(true)
    expect(app.pending()).toBe(false)
    expect(app.status()).toBe('disposed')
    app.dispose()
  })

  test('the baker alone: background status, prepare before ready and dispose', () => {
    const fake = fakeContext()
    const baker = createStrokeBaker(fake.gl, {background: true, size: 64})!
    expect(baker.status()).toBe('compiling')
    const list = strokes(40)
    // Before ready prepare bakes nothing and reports only the newest strokes.
    expect(baker.prepare(list)).toEqual({live: 8})
    expect(fake.counts.textures).toBe(0)
    fake.finish()
    expect(baker.status()).toBe('ready')
    baker.history.begin()
    const ready = baker.prepare(list)
    expect(ready.textures).toBeDefined()
    // 24 strokes baked, the newest 16 stay live.
    expect(ready.live).toBe(24)
    baker.dispose()
    expect(baker.status()).toBe('failed')
    expect(fake.blocking).toEqual([])
    // Without `background` creation links at once and fails as before.
    expect(createStrokeBaker(fakeContext({fail: source => source.includes('uPrevLayer')}).gl)).toBeUndefined()
    expect(createStrokeBaker(fakeContext().gl)!.status()).toBe('ready')
  })
})
