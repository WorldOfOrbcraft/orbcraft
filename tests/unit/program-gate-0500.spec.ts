import {afterAll, beforeAll, describe, expect, test} from 'bun:test'
import {createProgramGate} from '../../src/gpu/programGate'

// 0.50 spread mode (Doomsday library needs of the 0.49 round, §1.3): without KHR_parallel_shader_compile the gate links
// one program at a time and reads its status only after a fence (WebGL 2) or two polls (WebGL 1).
const LINK_STATUS = 0x8b82, SYNC_STATUS = 0x9114, SIGNALED = 0x9119, UNSIGNALED = 0x9118

interface FakeProgram {id: number, linked?: boolean, done: boolean, deleted: boolean, fragment: string}
interface FakeFence {after: number, deleted: boolean}

class FakeWebGL2 {}
let saved: unknown
beforeAll(() => {saved = (globalThis as any).WebGL2RenderingContext; (globalThis as any).WebGL2RenderingContext = FakeWebGL2})
afterAll(() => {(globalThis as any).WebGL2RenderingContext = saved})

/** A context without the extension. A link finishes when the test says; fences signal once their program is done. */
function fakeContext({webgl2 = true, fail = (_source: string): boolean => false} = {}) {
  const programs: FakeProgram[] = [], fences: FakeFence[] = [], blocking: number[] = [], linkOrder: number[] = []
  let attaching: string[] = []
  const methods = {
    VERTEX_SHADER: 0x8b31, FRAGMENT_SHADER: 0x8b30, LINK_STATUS, SYNC_GPU_COMMANDS_COMPLETE: 0x9117, SYNC_STATUS, SIGNALED,
    isContextLost: () => false,
    getExtension: () => null,
    createProgram: () => {const p: FakeProgram = {id: programs.length, done: false, deleted: false, fragment: ''}; programs.push(p); attaching = []; return p},
    createShader: () => ({source: ''}),
    shaderSource: (shader: {source: string}, source: string) => {shader.source = source},
    compileShader: () => {},
    attachShader: (program: FakeProgram, shader: {source: string}) => {attaching.push(shader.source); program.fragment = shader.source},
    linkProgram: (program: FakeProgram) => {program.linked = !attaching.some(fail); linkOrder.push(program.id)},
    flush: () => {},
    fenceSync: () => {const f: FakeFence = {after: programs.length - 1, deleted: false}; fences.push(f); return f},
    getSyncParameter: (fence: FakeFence, name: number) => name === SYNC_STATUS && programs[fence.after].done ? SIGNALED : UNSIGNALED,
    deleteSync: (fence: FakeFence) => {fence.deleted = true},
    getProgramParameter: (program: FakeProgram, name: number) => {
      if (!program.done) blocking.push(program.id)
      return name === LINK_STATUS ? program.linked : null
    },
    getProgramInfoLog: (program: FakeProgram) => program.linked ? '' : `program ${program.id} failed`,
    deleteProgram: (program: FakeProgram) => {program.deleted = true},
    deleteShader: () => {},
  }
  const gl = webgl2 ? Object.assign(Object.create(FakeWebGL2.prototype), methods) : methods
  return {gl: gl as unknown as WebGL2RenderingContext, programs, fences, blocking, linkOrder}
}

const sources = (key: string) => ({vertex: 'vertex', fragment: `fragment ${key}`})

describe('program gate spread mode', () => {
  test('without the option nothing changes: every link is read at once and counted as a blocking read', () => {
    const fake = fakeContext()
    const gate = createProgramGate(fake.gl, sources)
    expect(gate.background).toBe(false)
    expect(gate.get('a')).toBe(fake.programs[0] as unknown as WebGLProgram)
    expect(fake.blocking).toEqual([0])
    const stats = gate.stats()
    expect(stats).toMatchObject({mode: 'blocking', started: 1, ready: 1, failed: 0, queued: 0, blockingReads: 1})
    expect(stats.blockingMs).toBeGreaterThanOrEqual(0)
    expect(fake.fences).toHaveLength(0)
  })

  test('links one program at a time and reads it only after its fence signals', () => {
    const fake = fakeContext()
    const gate = createProgramGate(fake.gl, sources, {spread: true, schedule: false})
    expect(gate.background).toBe(true)
    expect(gate.stats().mode).toBe('fence')
    gate.request('a'); gate.request('b'); gate.request('c')
    // Only the first link is issued; the others wait their turn.
    expect(fake.linkOrder).toEqual([0])
    expect(gate.stats()).toMatchObject({started: 1, queued: 2})
    expect(gate.pending()).toBe(true)
    expect(gate.get('a')).toBeUndefined()
    expect(gate.poll()).toEqual([])
    expect(fake.blocking).toEqual([])
    // The driver finishes the first link: the next poll settles it and issues the second, never more than one.
    fake.programs[0].done = true
    expect(gate.poll()).toEqual(['a'])
    expect(fake.linkOrder).toEqual([0, 1])
    expect(gate.state('a')).toBe('ready')
    expect(gate.state('c')).toBe('compiling')
    expect(fake.fences[0].deleted).toBe(true)
    fake.programs[1].done = true
    // `get` settles a signalled program without waiting for a poll, and starts the next one.
    expect(gate.get('b')).toBe(fake.programs[1] as unknown as WebGLProgram)
    expect(fake.linkOrder).toEqual([0, 1, 2])
    fake.programs[2].done = true
    expect(gate.poll()).toEqual(['c'])
    expect(gate.pending()).toBe(false)
    expect(fake.blocking).toEqual([])
    expect(gate.stats()).toMatchObject({started: 3, ready: 3, queued: 0, blockingReads: 0})
  })

  test('get(key, true) and finish issue out of turn and count the reads that may wait', () => {
    const fake = fakeContext()
    const gate = createProgramGate(fake.gl, sources, {spread: true, schedule: false})
    gate.request('a'); gate.request('b')
    // 'b' is still queued: asked for now, it links at once.
    expect(gate.get('b', true)).toBe(fake.programs[1] as unknown as WebGLProgram)
    expect(fake.blocking).toEqual([1])
    gate.request('c')
    gate.finish()
    expect(gate.state('a')).toBe('ready')
    expect(gate.state('c')).toBe('ready')
    expect(gate.pending()).toBe(false)
    expect(gate.stats()).toMatchObject({started: 3, ready: 3, queued: 0, blockingReads: 3})
  })

  test('failures, cancel, forget and dispose keep the counts and the queue consistent', () => {
    const fake = fakeContext({fail: source => source === 'fragment bad'})
    const settled: [string, boolean][] = []
    const gate = createProgramGate(fake.gl, sources, {spread: true, schedule: false, onSettle: (key, linked) => settled.push([key, linked])})
    gate.request('bad'); gate.request('good'); gate.request('later')
    fake.programs[0].done = true
    expect(gate.poll()).toEqual(['bad'])
    expect(gate.state('bad')).toBe('failed')
    expect(gate.log('bad')).toBe('program 0 failed')
    expect(settled).toEqual([['bad', false]])
    gate.forget('good')
    // The in-flight program was forgotten: the queue moves on.
    expect(fake.linkOrder).toEqual([0, 1, 2])
    gate.cancel()
    expect(gate.state('later')).toBe('failed')
    expect(gate.pending()).toBe(false)
    gate.request('again')
    gate.dispose()
    expect(gate.pending()).toBe(false)
    expect(fake.fences.every(f => f.deleted)).toBe(true)
    expect(fake.blocking).toEqual([])
  })

  test('WebGL 1 has no fences: a link is read two polls after it was issued', () => {
    const fake = fakeContext({webgl2: false})
    const gate = createProgramGate(fake.gl, sources, {spread: true, schedule: false})
    expect(gate.stats().mode).toBe('frames')
    gate.request('a'); gate.request('b')
    expect(gate.poll()).toEqual([])
    expect(gate.get('a')).toBeUndefined()
    // The second poll reads it (a real driver may still wait then; that read is not counted as blocking).
    fake.programs[0].done = true
    expect(gate.poll()).toEqual(['a'])
    expect(fake.linkOrder).toEqual([0, 1])
    expect(gate.poll()).toEqual([])
    fake.programs[1].done = true
    expect(gate.poll()).toEqual(['b'])
    expect(fake.fences).toHaveLength(0)
  })

  test('with the extension spread is ignored', () => {
    const fake = fakeContext()
    ;(fake.gl as any).getExtension = (name: string) => name === 'KHR_parallel_shader_compile' ? {COMPLETION_STATUS_KHR: 0x91b1} : null
    ;(fake.gl as any).getProgramParameter = (program: FakeProgram, name: number) => name === 0x91b1 ? program.done : program.linked
    const gate = createProgramGate(fake.gl, sources, {spread: true, schedule: false})
    expect(gate.stats().mode).toBe('parallel')
    gate.request('a'); gate.request('b')
    expect(fake.linkOrder).toEqual([0, 1])
    expect(fake.fences).toHaveLength(0)
  })
})
