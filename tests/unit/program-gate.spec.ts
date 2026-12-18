import {describe, expect, test} from 'bun:test'
import {createProgramGate, parallelShaderCompile} from '../../src/gpu/programGate'

const COMPLETION = 0x91b1
const LINK_STATUS = 0x8b82

interface FakeShader {id: number, kind: number, source: string, deleted: boolean}
interface FakeProgram {id: number, shaders: FakeShader[], linked?: boolean, done: boolean, deleted: boolean}

/** A recording WebGL stand-in: a program completes only when the test says so, and any read that would wait is logged. */
function fakeContext({parallel = true, fail = (_source: string): boolean => false, lost = false} = {}) {
  const programs: FakeProgram[] = []
  const shaders: FakeShader[] = []
  const blocking: string[] = []
  const gl = {
    VERTEX_SHADER: 0x8b31, FRAGMENT_SHADER: 0x8b30, LINK_STATUS,
    isContextLost: () => lost,
    getExtension: (name: string) => name === 'KHR_parallel_shader_compile' && parallel ? {COMPLETION_STATUS_KHR: COMPLETION} : null,
    createProgram: () => {
      if (lost) return null
      const p: FakeProgram = {id: programs.length, shaders: [], done: !parallel, deleted: false}
      programs.push(p)
      return p
    },
    createShader: (kind: number) => {
      if (lost) return null
      const s: FakeShader = {id: shaders.length, kind, source: '', deleted: false}
      shaders.push(s)
      return s
    },
    shaderSource: (shader: FakeShader, source: string) => { shader.source = source },
    compileShader: () => {},
    attachShader: (program: FakeProgram, shader: FakeShader) => { program.shaders.push(shader) },
    linkProgram: (program: FakeProgram) => { program.linked = !program.shaders.some(s => fail(s.source)) },
    getProgramParameter: (program: FakeProgram, name: number) => {
      if (name === COMPLETION) return program.done
      if (!program.done) blocking.push(`getProgramParameter(${name.toString(16)}) #${program.id}`)
      return name === LINK_STATUS ? program.linked : null
    },
    getProgramInfoLog: (program: FakeProgram) => {
      if (!program.done) blocking.push(`getProgramInfoLog #${program.id}`)
      return program.linked ? '' : `program ${program.id} failed`
    },
    getShaderParameter: () => { blocking.push('getShaderParameter') },
    deleteProgram: (program: FakeProgram) => { program.deleted = true },
    deleteShader: (shader: FakeShader) => { shader.deleted = true },
  }
  return {
    gl: gl as unknown as WebGL2RenderingContext, programs, shaders, blocking,
    finish(filter = (_p: FakeProgram) => true) { for (const p of programs) if (filter(p)) p.done = true },
    lose() { lost = true },
  }
}

const sources = (key: string) => ({vertex: 'vertex', fragment: `fragment ${key}`})

/** A schedule the test drives by hand. */
function manual() {
  const queued: (() => void)[] = []
  let cancels = 0
  return {
    schedule: (poll: () => void) => { queued.push(poll); return () => { cancels++; queued.splice(queued.indexOf(poll), 1) } },
    run() { const next = queued.splice(0); for (const poll of next) poll() },
    queued: () => queued.length,
    cancels: () => cancels,
  }
}

describe('program gate without KHR_parallel_shader_compile', () => {
  test('links each program when it is first asked for, as a plain compile does', () => {
    const fake = fakeContext({parallel: false})
    expect(parallelShaderCompile(fake.gl)).toBe(false)
    const gate = createProgramGate(fake.gl, sources)
    expect(gate.background).toBe(false)
    gate.request('a')
    expect(gate.state('a')).toBe('compiling')
    expect(gate.pending()).toBe(false)
    const program = gate.get('a')
    expect(program).toBe(fake.programs[0] as unknown as WebGLProgram)
    expect(gate.state('a')).toBe('ready')
    expect(gate.get('b')).toBeTruthy()
    // Every shader is flagged for deletion once its program linked; the linked program keeps it.
    expect(fake.shaders.every(s => s.deleted)).toBe(true)
    expect(fake.programs.some(p => p.deleted)).toBe(false)
    gate.dispose()
    expect(fake.programs.every(p => p.deleted)).toBe(true)
  })

  test('background false ignores the extension', () => {
    const fake = fakeContext()
    const gate = createProgramGate(fake.gl, sources, {background: false})
    expect(gate.background).toBe(false)
    expect(gate.get('a')).toBeTruthy()
    gate.dispose()
  })
})

describe('program gate with KHR_parallel_shader_compile', () => {
  test('never reads a program the driver has not completed, and hands it out once complete', () => {
    const fake = fakeContext()
    const clock = manual()
    const settled: [string, boolean][] = []
    const gate = createProgramGate(fake.gl, sources, {schedule: clock.schedule, onSettle: (key, linked) => settled.push([key, linked])})
    expect(gate.background).toBe(true)
    expect(gate.get('a')).toBeUndefined()
    gate.request('b')
    expect(gate.state('a')).toBe('compiling')
    expect(gate.pending()).toBe(true)
    expect(clock.queued()).toBe(1)
    clock.run()
    expect(settled).toEqual([])
    expect(clock.queued()).toBe(1)
    fake.finish(p => p.id === 1)
    clock.run()
    expect(settled).toEqual([['b', true]])
    expect(gate.get('a')).toBeUndefined()
    fake.finish()
    // A get that settles a program reports it to its caller only.
    expect(gate.get('a')).toBeTruthy()
    expect(settled).toEqual([['b', true]])
    expect(gate.pending()).toBe(false)
    expect(clock.queued()).toBe(0)
    expect(fake.blocking).toEqual([])
    // Programs in flight together share one vertex shader, deleted once both settled.
    expect(fake.shaders.filter(s => s.source === 'vertex')).toHaveLength(1)
    expect(fake.shaders.every(s => s.deleted)).toBe(true)
    gate.dispose()
  })

  test('wait finishes a program now; finish settles every program in flight', () => {
    const fake = fakeContext()
    const gate = createProgramGate(fake.gl, sources, {schedule: false})
    expect(gate.get('a', true)).toBeTruthy()
    expect(fake.blocking).toEqual(['getProgramParameter(8b82) #0'])
    gate.request('b')
    gate.request('c')
    gate.finish()
    expect(gate.pending()).toBe(false)
    expect(gate.state('b')).toBe('ready')
    expect(gate.state('c')).toBe('ready')
    gate.dispose()
  })

  test('a failed link is deleted, logged once and reported', () => {
    const fake = fakeContext({fail: source => source === 'fragment bad'})
    const settled: [string, boolean][] = []
    const gate = createProgramGate(fake.gl, sources, {schedule: false, onSettle: (key, linked) => settled.push([key, linked])})
    gate.request('bad')
    gate.request('good')
    fake.finish()
    expect(gate.poll().sort()).toEqual(['bad', 'good'])
    expect(settled.sort()).toEqual([['bad', false], ['good', true]])
    expect(gate.get('bad')).toBe(false)
    expect(gate.state('bad')).toBe('failed')
    expect(gate.log('bad')).toBe('program 0 failed')
    expect(gate.log('good')).toBe('')
    expect(fake.programs[0].deleted).toBe(true)
    expect(fake.programs[1].deleted).toBe(false)
    expect(gate.poll()).toEqual([])
    expect(fake.blocking).toEqual([])
    gate.dispose()
  })

  test('cancel drops programs in flight and keeps linked ones; forget compiles again', () => {
    const fake = fakeContext()
    const gate = createProgramGate(fake.gl, sources, {schedule: false})
    gate.request('a')
    fake.finish()
    expect(gate.get('a')).toBeTruthy()
    gate.request('b')
    gate.cancel()
    expect(gate.pending()).toBe(false)
    expect(gate.get('b')).toBe(false)
    expect(fake.programs[1].deleted).toBe(true)
    expect(fake.programs[0].deleted).toBe(false)
    gate.forget('a')
    expect(fake.programs[0].deleted).toBe(true)
    expect(gate.state('a')).toBe('idle')
    expect(gate.get('a')).toBeUndefined()
    expect(fake.programs).toHaveLength(3)
    gate.dispose()
  })

  test('dispose deletes programs and shaders in flight once; a lost context only forgets them', () => {
    const fake = fakeContext()
    const clock = manual()
    const gate = createProgramGate(fake.gl, sources, {schedule: clock.schedule, onSettle: () => {}})
    gate.request('a')
    gate.request('b')
    gate.dispose()
    expect(clock.cancels()).toBe(1)
    expect(clock.queued()).toBe(0)
    expect(fake.programs.every(p => p.deleted)).toBe(true)
    expect(fake.shaders.every(s => s.deleted)).toBe(true)
    expect(gate.pending()).toBe(false)
    expect(gate.get('a')).toBe(false)
    gate.dispose()
    expect(fake.programs).toHaveLength(2)

    const lost = fakeContext()
    const other = createProgramGate(lost.gl, sources, {schedule: false})
    other.request('a')
    lost.lose()
    other.dispose()
    expect(lost.programs.some(p => p.deleted)).toBe(false)
    expect(lost.shaders.some(s => s.deleted)).toBe(false)
  })

  test('a lost context fails a request without throwing', () => {
    const fake = fakeContext({lost: true})
    const gate = createProgramGate(fake.gl, sources, {schedule: false})
    expect(gate.get('a')).toBe(false)
    expect(gate.state('a')).toBe('failed')
    expect(gate.pending()).toBe(false)
    gate.dispose()
  })

  test('the default schedule polls once a frame while programs are in flight, and stops after', async () => {
    const fake = fakeContext()
    let settled = 0
    const gate = createProgramGate(fake.gl, sources, {onSettle: () => settled++})
    gate.request('a')
    await Bun.sleep(40)
    expect(settled).toBe(0)
    fake.finish()
    await Bun.sleep(60)
    expect(settled).toBe(1)
    expect(gate.pending()).toBe(false)
    gate.dispose()
  })

  test('without onSettle or a schedule nothing polls in the background', () => {
    const fake = fakeContext()
    let calls = 0
    const gate = createProgramGate(fake.gl, sources)
    const original = globalThis.setTimeout
    globalThis.setTimeout = ((...args: Parameters<typeof setTimeout>) => { calls++; return original(...args) }) as typeof setTimeout
    try { gate.request('a') } finally { globalThis.setTimeout = original }
    expect(calls).toBe(0)
    gate.dispose()
  })
})
