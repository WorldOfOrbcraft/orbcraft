// One place that compiles WebGL programs without waiting on the driver (docs/program-gate.md). With
// KHR_parallel_shader_compile a program in flight is only asked for COMPLETION_STATUS_KHR; its link status, info log
// and uniforms are read after the driver reports it complete. Without the extension every program links at once, as
// a plain compile would, unless `spread` (0.50) is set: then the gate starts one program at a time, at most one per
// poll, and reads its link status only once a fence issued after the link has signalled (WebGL 2) or two polls later
// (WebGL 1). In Chromium the link runs in the GPU process when its command arrives; a sync read before then (the link
// status, or any other) waits for it on the main thread, which is the long task this avoids. A fence is the only
// completion signal WebGL 2 has without the extension. `stats` counts the link-status reads that could have waited.
// The gate owns the programs and shaders it makes and deletes them in `dispose`.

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
  /**
   * Without KHR_parallel_shader_compile, still compile in the background (0.50): one program in flight at a time, the
   * next started by the following `poll`, each settled once a fence after its link signals (WebGL 2) or after two
   * polls (WebGL 1). `background` is then true. Default false. Ignored when the extension is present.
   */
  spread?: boolean
}

/** How the gate learns that a link has finished without waiting on it (0.50). */
export type ProgramGateMode = 'parallel' | 'fence' | 'frames' | 'blocking'

/** Compile counters since the gate was made (0.50). */
export interface ProgramGateStats {
  mode: ProgramGateMode
  /** Programs whose link was issued. */
  started: number
  ready: number
  failed: number
  /** Programs requested but not yet issued (spread mode). */
  queued: number
  /**
   * Link-status reads made without a completion signal: every link of a blocking gate, and a `get(key, true)` or
   * `finish` of a program still in flight. Each may wait on the driver.
   */
  blockingReads: number
  /** Time in those reads, ms, and the longest one. */
  blockingMs: number
  longestBlockingMs: number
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
  /** Compile counters (0.50). */
  stats(): ProgramGateStats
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
  /** Spread mode: requested, not yet issued. */
  queued?: boolean
  /** Spread mode: the fence after the link (WebGL 2), or polls seen since the link (WebGL 1). */
  fence?: WebGLSync | null
  polls?: number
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
  const gl2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext ? gl : null
  const spread = !parallel && options.background !== false && Boolean(options.spread)
  const mode: ProgramGateMode = parallel ? 'parallel' : spread ? gl2 ? 'fence' : 'frames' : 'blocking'
  const background = Boolean(parallel) || spread
  const counts = {started: 0, ready: 0, failed: 0, blockingReads: 0, blockingMs: 0, longestBlockingMs: 0}
  const queue: Entry[] = []
  /** The spread program in flight, if any. */
  let active: Entry | undefined
  const now = () => typeof performance !== 'undefined' ? performance.now() : Date.now()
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

  const keyOf = new Map<Entry, K>()

  function start(key: K): Entry {
    let entry = entries.get(key)
    if (entry) return entry
    entry = {shaders: [], state: 'failed', log: ''}
    entries.set(key, entry)
    keyOf.set(entry, key)
    if (disposed) return entry
    if (spread) {
      // Issued in request order, one at a time (see `pump`).
      entry.state = 'compiling'
      entry.queued = true
      queue.push(entry)
      inFlight++
      pump()
      watch()
      return entry
    }
    issue(entry)
    if (entry.state === 'compiling' && parallel) {
      inFlight++
      watch()
    }
    return entry
  }

  /** Compiles and links the program of `entry` without reading any status. */
  function issue(entry: Entry) {
    const {vertex, fragment} = sources(keyOf.get(entry)!)
    const program = gl.createProgram()
    if (!program) {
      entry.state = 'failed'
      counts.failed++
      return
    }
    for (const [kind, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const id = acquire(kind, source)
      if (!id) {
        releaseShaders(entry)
        gl.deleteProgram(program)
        entry.state = 'failed'
        counts.failed++
        return
      }
      entry.shaders.push(id)
      gl.attachShader(program, shaders.get(id)!.shader)
    }
    // A stage that failed to compile fails the link: no compile status is read, since that would wait.
    gl.linkProgram(program)
    counts.started++
    entry.program = program
    entry.state = 'compiling'
    if (spread) {
      entry.fence = gl2 ? gl2.fenceSync(gl2.SYNC_GPU_COMMANDS_COMPLETE, 0) : null
      entry.polls = 0
      // Make sure the link and the fence reach the GPU process now rather than with the next frame's commands.
      gl.flush()
    }
  }

  /** Spread mode: issues the next queued program when none is in flight. */
  function pump() {
    if (active && active.state === 'compiling' && !active.queued) return
    active = undefined
    while (queue.length) {
      const entry = queue.shift()!
      if (!entry.queued) continue
      entry.queued = false
      issue(entry)
      if (entry.state === 'compiling') {
        active = entry
        return
      }
      // Could not even start: it reads as failed.
      inFlight--
    }
  }

  function dropFence(entry: Entry) {
    if (entry.fence) gl2!.deleteSync(entry.fence)
    entry.fence = undefined
  }

  /** Reads the link status, waiting on the driver when it still compiles. */
  function settle(entry: Entry, signalled = false) {
    if (entry.state !== 'compiling') return
    if (entry.queued) {
      // Asked for now: issue it out of turn.
      entry.queued = false
      issue(entry)
      if (entry.state !== 'compiling') {
        inFlight--
        return
      }
    }
    if (background) inFlight--
    dropFence(entry)
    if (entry === active) active = undefined
    const program = entry.program!
    const before = signalled ? 0 : now()
    const linked = Boolean(gl.getProgramParameter(program, gl.LINK_STATUS))
    if (!signalled) {
      const waited = now() - before
      counts.blockingReads++
      counts.blockingMs += waited
      counts.longestBlockingMs = Math.max(counts.longestBlockingMs, waited)
    }
    counts[linked ? 'ready' : 'failed']++
    if (!linked) {
      entry.log = gl.getProgramInfoLog(program) ?? ''
      gl.deleteProgram(program)
      entry.program = undefined
    }
    entry.state = linked ? 'ready' : 'failed'
    releaseShaders(entry)
  }

  /** True when the link is known to have finished (and the status read will not wait). */
  function signalled(entry: Entry): boolean {
    if (entry.state !== 'compiling' || entry.queued) return false
    if (parallel) return Boolean(gl.getProgramParameter(entry.program!, parallel.COMPLETION_STATUS_KHR))
    if (!spread) return false
    if (entry.fence) return gl2!.getSyncParameter(entry.fence, gl2!.SYNC_STATUS) === gl2!.SIGNALED
    return (entry.polls ?? 0) >= 2
  }

  function poll(): K[] {
    const settled: K[] = []
    if (disposed || !inFlight) return settled
    if (active && active.fence === null) active.polls = (active.polls ?? 0) + 1
    for (const [key, entry] of entries) {
      if (entry.state !== 'compiling' || entry.queued || !signalled(entry)) continue
      settle(entry, true)
      settled.push(key)
    }
    // One new link per poll.
    if (spread) pump()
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
    if (entry.state === 'compiling' && background) inFlight--
    if (entry === active) active = undefined
    entry.queued = false
    if (deleteObjects) dropFence(entry)
    entry.fence = undefined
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
    background,
    request(key) {
      start(key)
    },
    get(key, wait = false) {
      const entry = start(key)
      if (entry.state === 'compiling') {
        const known = signalled(entry)
        if (!wait && !known && background) return undefined
        settle(entry, known)
        if (spread) pump()
        unschedule()
      }
      return entry.state === 'ready' ? entry.program! : false
    },
    state: key => entries.get(key)?.state ?? 'idle',
    log: key => entries.get(key)?.log ?? '',
    poll,
    pending: () => inFlight > 0,
    finish() {
      for (const entry of entries.values()) settle(entry, signalled(entry))
      queue.length = 0
      unschedule()
    },
    cancel() {
      for (const entry of entries.values()) {
        if (entry.state !== 'compiling') continue
        drop(entry)
        entry.state = 'failed'
      }
      queue.length = 0
      unschedule()
    },
    forget(key) {
      const entry = entries.get(key)
      if (!entry) return
      drop(entry)
      entries.delete(key)
      keyOf.delete(entry)
      if (spread) pump()
      unschedule()
    },
    stats() {
      let queued = 0
      for (const entry of queue) if (entry.queued) queued++
      return {mode, ...counts, queued}
    },
    dispose(deleteObjects = !gl.isContextLost()) {
      if (disposed) return
      disposed = true
      for (const entry of entries.values()) drop(entry, deleteObjects)
      entries.clear()
      queue.length = 0
      for (const {shader} of shaders.values()) if (deleteObjects) gl.deleteShader(shader)
      shaders.clear()
      inFlight = 0
      stopSchedule?.()
      stopSchedule = undefined
    },
  }
}
