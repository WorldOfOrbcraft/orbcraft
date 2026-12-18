// One place that compiles WebGL programs without waiting on the driver (docs/program-gate.md). With
// KHR_parallel_shader_compile a program in flight is only asked for COMPLETION_STATUS_KHR; its link status, info log
// and uniforms are read after the driver reports it complete. Without the extension every program links at once, as
// a plain compile would. The gate owns the programs and shaders it makes and deletes them in `dispose`.

/** The two stages of one program. A shared source (the vertex stage of several variants) compiles once while in use. */
export interface ProgramSources {
  vertex: string
  fragment: string
}

/** `idle`: never requested; `compiling`: in flight in the background; `ready`: linked; `failed`: did not link or start. */
export type ProgramGateState = 'idle' | 'compiling' | 'ready' | 'failed'

export interface ProgramGateOptions<K> {
  /**
   * Compile in the background when the context offers KHR_parallel_shader_compile (default true). False, or a
   * context without the extension, links each program when it is first requested, as a plain compile does.
   */
  background?: boolean
  /**
   * Called once for each program that settles (links or fails) in `poll`, that is after the host stopped asking
   * for it: schedule a redraw here. Not called for a program a `get` settled, since that caller already has it.
   */
  onSettle?: (key: K, linked: boolean) => void
  /**
   * Who calls `poll` while programs are in flight. Default: the gate itself, once per animation frame (a 16 ms
   * timer where `requestAnimationFrame` is missing), only while something is in flight and only with `onSettle`.
   * `false`: the host polls, for instance from its own frame loop. A function receives `poll` and returns a cancel.
   */
  schedule?: false | ((poll: () => void) => () => void)
}

export interface ProgramGate<K> {
  /** True when programs compile in the background (the extension is present and `background` is not false). */
  readonly background: boolean
  /** Starts the program of `key` unless it is started already. Never waits. */
  request(key: K): void
  /**
   * The linked program, `false` when it failed, `undefined` while it compiles in the background. Never waits on
   * the driver, but `wait` (or a gate without background compile) finishes the link now, as a plain compile would.
   */
  get(key: K, wait?: boolean): WebGLProgram | false | undefined
  state(key: K): ProgramGateState
  /** The program info log of a failed program, read once when it settled; empty otherwise. */
  log(key: K): string
  /** Settles every program the driver reports complete and returns their keys; calls `onSettle` for each. */
  poll(): K[]
  /** Any program in flight. */
  pending(): boolean
  /** Waits for every program in flight. For a capture that must not miss the frame. */
  finish(): void
  /** Drops every program in flight; they read as failed. Linked programs stay. */
  cancel(): void
  /** Deletes the program of `key` (linked or in flight) and forgets it, so that a later request compiles it again. */
  forget(key: K): void
  /**
   * Deletes every program and shader the gate made. `deleteObjects` (default: the context is live) false only
   * forgets them, for a lost context whose objects are gone. Repeated calls do nothing.
   */
  dispose(deleteObjects?: boolean): void
}

interface ParallelCompile {
  COMPLETION_STATUS_KHR: number
}

interface SharedShader {
  shader: WebGLShader
  uses: number
}

interface Entry {
  program?: WebGLProgram
  shaders: string[]
  state: ProgramGateState
  log: string
}

/** True when the context offers KHR_parallel_shader_compile. Enabling it is what lets the driver link in the background. */
export function parallelShaderCompile(gl: WebGLRenderingContext | WebGL2RenderingContext): boolean {
  return Boolean(gl.getExtension('KHR_parallel_shader_compile'))
}

/** Lets the driver compile programs of one context in the background, and hands them out once they are linked. */
export function createProgramGate<K>(gl: WebGLRenderingContext | WebGL2RenderingContext,
  sources: (key: K) => ProgramSources, options: ProgramGateOptions<K> = {}): ProgramGate<K> {
  const parallel = options.background === false
    ? null
    : gl.getExtension('KHR_parallel_shader_compile') as ParallelCompile | null
  const entries = new Map<K, Entry>()
  const shaders = new Map<string, SharedShader>()
  let disposed = false
  let inFlight = 0
  let stopSchedule: (() => void) | undefined

  function acquire(kind: number, source: string): string | undefined {
    const id = `${kind}\n${source}`
    const shared = shaders.get(id)
    if (shared) {
      shared.uses++
      return id
    }
    const shader = gl.createShader(kind)
    if (!shader) return
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    shaders.set(id, {shader, uses: 1})
    return id
  }

  function releaseShaders(entry: Entry, deleteObjects = true) {
    for (const id of entry.shaders) {
      const shared = shaders.get(id)
      if (!shared || --shared.uses > 0) continue
      shaders.delete(id)
      // Deleting an attached shader only flags it: a linked program keeps it until the program is deleted.
      if (deleteObjects) gl.deleteShader(shared.shader)
    }
    entry.shaders = []
  }

  function start(key: K): Entry {
    let entry = entries.get(key)
    if (entry) return entry
    entry = {shaders: [], state: 'failed', log: ''}
    entries.set(key, entry)
    if (disposed) return entry
    const {vertex, fragment} = sources(key)
    const program = gl.createProgram()
    if (!program) return entry
    for (const [kind, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const id = acquire(kind, source)
      if (!id) {
        releaseShaders(entry)
        gl.deleteProgram(program)
        return entry
      }
      entry.shaders.push(id)
      gl.attachShader(program, shaders.get(id)!.shader)
    }
    // A stage that failed to compile fails the link: no compile status is read, since that would wait.
    gl.linkProgram(program)
    entry.program = program
    entry.state = 'compiling'
    if (parallel) {
      inFlight++
      watch()
    }
    return entry
  }

  /** Reads the link status, waiting on the driver when it still compiles. */
  function settle(entry: Entry) {
    if (entry.state !== 'compiling') return
    if (parallel) inFlight--
    const program = entry.program!
    const linked = Boolean(gl.getProgramParameter(program, gl.LINK_STATUS))
    if (!linked) {
      entry.log = gl.getProgramInfoLog(program) ?? ''
      gl.deleteProgram(program)
      entry.program = undefined
    }
    entry.state = linked ? 'ready' : 'failed'
    releaseShaders(entry)
  }

  function complete(entry: Entry): boolean {
    return entry.state !== 'compiling' || !parallel ||
      Boolean(gl.getProgramParameter(entry.program!, parallel.COMPLETION_STATUS_KHR))
  }

  function poll(): K[] {
    const settled: K[] = []
    if (disposed || !inFlight) return settled
    for (const [key, entry] of entries) {
      if (entry.state !== 'compiling' || !complete(entry)) continue
      settle(entry)
      settled.push(key)
    }
    // States first: a callback may dispose the gate.
    const linked = settled.map(key => entries.get(key)?.state === 'ready')
    settled.forEach((key, i) => options.onSettle?.(key, linked[i]))
    return settled
  }

  function watch() {
    if (stopSchedule || options.schedule === false || (!options.schedule && !options.onSettle)) return
    const tick = () => {
      stopSchedule = undefined
      poll()
      if (!disposed && inFlight) watch()
    }
    if (options.schedule) {
      stopSchedule = options.schedule(tick)
      return
    }
    const frame = globalThis.requestAnimationFrame
    if (typeof frame === 'function') {
      const id = frame(tick)
      stopSchedule = () => globalThis.cancelAnimationFrame?.(id)
    } else {
      const id = setTimeout(tick, 16)
      stopSchedule = () => clearTimeout(id)
    }
  }

  function drop(entry: Entry, deleteObjects = true) {
    if (entry.state === 'compiling' && parallel) inFlight--
    if (entry.program && deleteObjects) gl.deleteProgram(entry.program)
    entry.program = undefined
    releaseShaders(entry, deleteObjects)
  }

  function unschedule() {
    if (inFlight) return
    stopSchedule?.()
    stopSchedule = undefined
  }

  return {
    background: Boolean(parallel),
    request(key) {
      start(key)
    },
    get(key, wait = false) {
      const entry = start(key)
      if (entry.state === 'compiling') {
        if (!wait && !complete(entry)) return undefined
        settle(entry)
        unschedule()
      }
      return entry.state === 'ready' ? entry.program! : false
    },
    state: key => entries.get(key)?.state ?? 'idle',
    log: key => entries.get(key)?.log ?? '',
    poll,
    pending: () => inFlight > 0,
    finish() {
      for (const entry of entries.values()) settle(entry)
      unschedule()
    },
    cancel() {
      for (const entry of entries.values()) {
        if (entry.state !== 'compiling') continue
        drop(entry)
        entry.state = 'failed'
      }
      unschedule()
    },
    forget(key) {
      const entry = entries.get(key)
      if (!entry) return
      drop(entry)
      entries.delete(key)
      unschedule()
    },
    dispose(deleteObjects = !gl.isContextLost()) {
      if (disposed) return
      disposed = true
      for (const entry of entries.values()) drop(entry, deleteObjects)
      entries.clear()
      for (const {shader} of shaders.values()) if (deleteObjects) gl.deleteShader(shader)
      shaders.clear()
      inFlight = 0
      stopSchedule?.()
      stopSchedule = undefined
    },
  }
}
