// Host side of the optional CUDA direct-gravity solver: a persistent Python/ctypes process (direct_gravity.py serve)
// that owns the CUDA context and the compiled kernel, spoken to over framed binary stdio.
//
//   const cuda = await CudaDirectGravity.open()          // spawns Python, CUDA context, NVRTC compile (setup, once)
//   const r = await cuda.run(treeBodies(state))          // upload, kernel, download (one call)
//   cuda.close()
//
// Not proof of a working integration on its own: `open` rejects when Python, numpy, NVRTC or a CUDA device is
// missing, and callers keep `directGravity` / `treeAcceleration` as the portable path.
import {spawn, type ChildProcessByStdio} from 'node:child_process'
import type {Readable, Writable} from 'node:stream'
import {fileURLToPath} from 'node:url'

/** Particles as structure-of-arrays, the shape of `TreeBodies` in src/physics/impact/treeGravity.ts. */
export interface DirectBodies {
  x: Float64Array, y: Float64Array, z: Float64Array, m: Float64Array
  /** G, m³ kg⁻¹ s⁻². Zero gives zero accelerations. */
  gravity: number
  /** ε, metres (SOFTENING_PER_H · h). */
  softeningM: number
}

export interface CudaTiming {
  h2dMs: number
  /** Mean over `repeat` launches of the pair kernel plus the slice reduction. */
  kernelMs: number
  kernelMsTotal: number
  d2hMs: number
  /** Python-side wall time of the call (packing, copies, kernels, events). */
  wallMs: number
  repeat: number
  splits: number
  blocks: number
}

export interface CudaDirectResult {
  /** x, y, z interleaved per particle, m/s², as `DirectGravity.accelerationMs2`. */
  accelerationMs2: Float64Array
  /** Per particle, J/kg, as `DirectGravity.potentialJkg`; null when not requested. */
  potentialJkg: Float64Array | null
  /** -Σ pairs G mᵢ mⱼ / sqrt(r² + ε²); null when potentials were not requested. */
  potentialEnergyJ: number | null
  timing: CudaTiming
  /** Node-side round trip including pipe transfer, ms. */
  roundTripMs: number
}

export interface CudaDirectInfo {
  device: string
  computeCapability: string
  multiprocessors: number
  memoryBytes: number
  setupMs: {context: number, compile: number, total: number}
  compile: {nvrtc: string, nvrtcVersion: string, target: string, image: 'cubin' | 'ptx', exact: boolean, log: string}
}

export interface CudaDirectOptions {
  /** Interpreter; defaults to ORBCRAFT_PYTHON, then `python`. */
  python?: string
  /** 1/sqrt then a division, as the TS reference, instead of rsqrt: slower (about 0.6x) and ~1 ulp closer. */
  exact?: boolean
}

interface Pending {resolve(frame: {head: Record<string, unknown>, body: Buffer}): void, reject(error: Error): void}

const SCRIPT = fileURLToPath(new URL('./direct_gravity.py', import.meta.url))

export class CudaDirectGravity {
  /** Device and compile report plus the one-time setup cost, ms. Set by `open`. */
  info!: CudaDirectInfo
  #child: ChildProcessByStdio<Writable, Readable, null>
  #buffer: Buffer = Buffer.alloc(0)
  #queue: Pending[] = []
  #exact: boolean
  #closed = false

  private constructor(python: string, exact: boolean) {
    this.#exact = exact
    this.#child = spawn(python, ['-u', SCRIPT, 'serve'], {stdio: ['pipe', 'pipe', 'inherit']})
    this.#child.stdout.on('data', (chunk: Buffer) => this.receive(chunk))
    this.#child.stdin.on('error', error => this.fail(error))
    this.#child.on('error', error => this.fail(error))
    this.#child.on('exit', code => this.fail(new Error(`CUDA worker exited (${code})`)))
  }

  /** Spawns the worker and waits for the CUDA context and kernel. Rejects with the Python-side reason when unavailable. */
  static async open(options: CudaDirectOptions = {}): Promise<CudaDirectGravity> {
    const solver = new CudaDirectGravity(options.python ?? process.env.ORBCRAFT_PYTHON ?? 'python', options.exact === true)
    try {
      const {head} = await solver.call({op: 'init', exact: solver.#exact})
      const {ok: _ok, ...info} = head as Record<string, unknown> & {ok: boolean}
      solver.info = info as unknown as CudaDirectInfo
      return solver
    } catch (error) {
      solver.close()
      throw error
    }
  }

  private receive(chunk: Buffer): void {
    this.#buffer = this.#buffer.length ? Buffer.concat([this.#buffer, chunk]) : chunk
    for (;;) {
      if (this.#buffer.length < 8) return
      const hl = this.#buffer.readUInt32LE(0), bl = this.#buffer.readUInt32LE(4)
      if (this.#buffer.length < 8 + hl + bl) return
      const head = JSON.parse(this.#buffer.subarray(8, 8 + hl).toString('utf8')) as Record<string, unknown>
      const body = Buffer.from(this.#buffer.subarray(8 + hl, 8 + hl + bl))
      this.#buffer = this.#buffer.subarray(8 + hl + bl)
      const waiter = this.#queue.shift()
      if (!waiter) continue
      if (head.ok === false) waiter.reject(new Error(String(head.error)))
      else waiter.resolve({head, body})
    }
  }

  private fail(error: Error): void {
    this.#closed = true
    for (const waiter of this.#queue.splice(0)) waiter.reject(error)
  }

  private call(head: Record<string, unknown>, body: Uint8Array = new Uint8Array(0)) {
    if (this.#closed) return Promise.reject(new Error('CUDA worker is closed'))
    return new Promise<{head: Record<string, unknown>, body: Buffer}>((resolve, reject) => {
      this.#queue.push({resolve, reject})
      const h = Buffer.from(JSON.stringify(head))
      const prefix = Buffer.alloc(8)
      prefix.writeUInt32LE(h.length, 0); prefix.writeUInt32LE(body.byteLength, 4)
      this.#child.stdin.write(Buffer.concat([prefix, h, Buffer.from(body.buffer, body.byteOffset, body.byteLength)]))
    })
  }

  /**
   * Direct-sum accelerations (and potentials) of all bodies. Throws RangeError on the conditions of `treeBodies`
   * (non-positive mass, non-finite position, negative G, ε <= 0, no bodies); the worker re-validates.
   * `repeat` > 1 re-runs the kernels on resident data to time the warmed device cost (output unchanged).
   */
  async run(bodies: DirectBodies, options: {potential?: boolean, repeat?: number} = {}): Promise<CudaDirectResult> {
    const n = bodies.x.length
    if (!n || bodies.y.length !== n || bodies.z.length !== n || bodies.m.length !== n) throw new RangeError('Invalid gravity bodies')
    if (!(bodies.softeningM > 0) || !Number.isFinite(bodies.softeningM) || !Number.isFinite(bodies.gravity) || bodies.gravity < 0) throw new RangeError('Invalid gravity state')
    if (options.repeat !== undefined && (!Number.isSafeInteger(options.repeat) || options.repeat < 1)) throw new RangeError('Invalid repeat count')
    const t0 = performance.now()
    const potential = options.potential !== false
    const packed = new Float64Array(4 * n)
    packed.set(bodies.x, 0); packed.set(bodies.y, n); packed.set(bodies.z, 2 * n); packed.set(bodies.m, 3 * n)
    const {head, body} = await this.call({op: 'run', n, gravity: bodies.gravity, softeningM: bodies.softeningM, potential, repeat: options.repeat ?? 1, exact: this.#exact},
      new Uint8Array(packed.buffer))
    const all = new Float64Array(body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength))
    const roundTripMs = performance.now() - t0
    return {
      accelerationMs2: all.subarray(0, 3 * n),
      potentialJkg: potential ? all.subarray(3 * n, 4 * n) : null,
      potentialEnergyJ: (head.potentialEnergyJ as number | null) ?? null,
      timing: head.timing as CudaTiming,
      roundTripMs
    }
  }

  /** Stops the worker. */
  close(): void {
    if (this.#closed) return
    this.#closed = true
    this.#child.stdin.end()
    this.#child.kill()
  }
}
