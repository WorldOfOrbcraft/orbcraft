// Bun/node bridge for the climate-batch wasm kernel (native/climate-batch/src/lib.rs).
//
// It steps a dry airless `ClimateWorld` (no gas, no ocean column, no condensable) the way `stepClimate` /
// `advanceClimate` in src/simulation/planetClimate.ts do, with the state resident in WebAssembly memory:
//
//   const batch = createClimateBatch(world, state)      // validate + pack once (the "setup" cost)
//   const r = batch.advance(86400 * 30)                 // warm: no marshalling at all
//   const next = batch.readState()                      // optional: back to ClimateState objects
//
// Only erasable TypeScript and `import type` from src/, so Bun and Node >= 22.18 run this file as is, with
// no build step beyond `node native/climate-batch/build.mjs` for the .wasm (never committed).
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import type {ClimateLayer, ClimateState, ClimateWorld, Substance} from '../../src/simulation/planetClimate'

const RAD = 0.017453292519943295 // src/core/angles.ts

export const CLIMATE_BATCH_WASM = fileURLToPath(new URL('./dist/orbcraft_climate_batch.wasm', import.meta.url))
export const CLIMATE_BATCH_WASM_SIMD = fileURLToPath(new URL('./dist/orbcraft_climate_batch.simd.wasm', import.meta.url))

/** The world is valid for stepClimate but outside this kernel's scope (air, ocean or a condensable). */
export class ClimateBatchUnsupported extends Error {
  constructor(reason: string) {
    super('climate-batch handles dry airless worlds only: ' + reason)
    this.name = 'ClimateBatchUnsupported'
  }
}

interface Kernel {
  memory: WebAssembly.Memory
  variant: 'simd' | 'scalar'
  create(width: number, height: number, layers: number, uniform: number): number
  free(sim: number): void
  ptr(sim: number, id: number): number
  prepare(sim: number): number
  setTime(sim: number, timeS: number): void
  step(sim: number, maxS: number, diagnostics: number): number
  advance(sim: number, durationS: number, maxSteps: number): number
  budget(sim: number): number
}

const kernels = new Map<string, Kernel>()
let anyKernel: Kernel | null = null
/** The SIMD build (autovectorised layer-major loops) when the host validates it, else the scalar build.
 * `variant` forces one; a missing SIMD file falls back to scalar unless forced. */
function loadKernel(options: ClimateBatchOptions): Kernel {
  const want = options.wasmPath ? options.wasmPath : options.variant ?? 'auto'
  const hit = kernels.get(want)
  if (hit) return hit
  const read = (path: string) => {try {return readFileSync(path)} catch {return null}}
  let bytes: Uint8Array<ArrayBuffer> | null, variant: Kernel['variant'] = 'scalar'
  if (options.wasmPath) bytes = read(options.wasmPath)
  else if (want === 'scalar') bytes = read(CLIMATE_BATCH_WASM)
  else {
    bytes = read(CLIMATE_BATCH_WASM_SIMD)
    if (bytes && WebAssembly.validate(bytes)) variant = 'simd'
    else if (want === 'simd') throw Error('climate-batch: the SIMD build is missing or this host cannot run it')
    else bytes = read(CLIMATE_BATCH_WASM)
  }
  if (!bytes) throw Error(`climate-batch: the wasm kernel is missing. Build it with: node native/climate-batch/build.mjs`)
  const x = new WebAssembly.Instance(new WebAssembly.Module(bytes), {}).exports as Record<string, any>
  const k: Kernel = {
    memory: x.memory, variant,
    create: x.cb_create, free: x.cb_free, ptr: x.cb_ptr, prepare: x.cb_prepare, setTime: x.cb_set_time,
    step: x.cb_step, advance: x.cb_advance, budget: x.cb_budget
  }
  kernels.set(want, k)
  anyKernel = k
  return k
}

const positive = (n: number) => Number.isFinite(n) && n > 0
const nonnegative = (n: number) => Number.isFinite(n) && n >= 0
const unit = (n: number) => nonnegative(n) && n <= 1

// bulkProperties of planetClimate.ts, operation for operation.
function bulk(parts: readonly Substance[]) {
  let sum = 0, capacity = 0, conductivity = 0, heat = 0
  for (const m of parts) {
    if (!m.id || !unit(m.fraction) || !positive(m.density) || !positive(m.heatCapacity) ||
      ![m.conductivity, m.heatWkg, m.infraredM2kg, m.shortwaveM2kg].every(nonnegative))
      throw RangeError('Invalid climate substance')
    sum += m.fraction
    capacity += m.fraction * m.density * m.heatCapacity
    conductivity += m.fraction * m.conductivity
    heat += m.fraction * m.density * m.heatWkg
  }
  if (Math.abs(sum - 1) > 1e-8) throw RangeError('Composition must sum to one')
  return {capacity, conductivity, heat}
}

/** Why `stepClimate` would take a path this kernel does not implement, or null when it is dry and airless. */
export function climateBatchUnsupported(world: ClimateWorld, state: ClimateState): string | null {
  const p = world.planet
  if (p.pressurePa !== 0) return 'pressurePa is not 0'
  if (p.gases.length) return 'the planet lists gases'
  for (let i = 0; i < world.columns.length; i++) {
    const c = world.columns[i], q = state.columns[i]
    if (c.ocean) return `column ${i} is ocean`
    if (c.volatile) return `column ${i} has a condensable`
    if (q && (q.liquid || q.ice || q.vapor)) return `column ${i} holds liquid, ice or vapour`
  }
  return null
}

function checkOrbit(o: ClimateWorld['planet']['orbit']) {
  const {solarConstantWm2: s, obliquityDeg: ob, eccentricity: e, perihelionLongitudeDeg: v} = o
  if (!(s >= 0) || !(ob >= 0 && ob <= 180) || !(e >= 0 && e < 1) || !Number.isFinite(v)) throw RangeError('Invalid orbital parameters')
}

export interface ClimateBatchBudget {energyJm2: number; meanK: number}
export interface ClimateBatchAdvance {
  timeS: number
  steps: number
  forcingJm2: number
  start: ClimateBatchBudget
  budget: ClimateBatchBudget
  energyResidualJm2: number
}
export interface ClimateBatchStep {
  dt: number
  timeS: number
  netMeanWm2: number
  /** Only with `diagnostics: true`: copies of the per-column sunlight and net flux, W/m². */
  sun?: Float64Array
  netWm2?: Float64Array
}

const OUT = {time: 0, steps: 1, forcing: 2, energy0: 3, energy1: 4, meanK1: 5, dt: 6, netMean: 7, residual: 8, bad: 9, meanK0: 10}
const registry = typeof FinalizationRegistry === 'function' ? new FinalizationRegistry<{k: Kernel; sim: number}>(({k, sim}) => k.free(sim)) : null

export class ClimateBatch {
  readonly width: number
  readonly height: number
  /** Layers in total over all columns. */
  readonly layers: number
  /** 'uniform': every column has the same layer count, stored layer-major (the vectorised path);
   * 'ragged': column-major with arbitrary counts. Use `index`, not arithmetic, to address `temperatures`. */
  readonly layout: 'uniform' | 'ragged'
  /** Which wasm build runs: 'simd' (autovectorised) or 'scalar'. */
  readonly variant: 'simd' | 'scalar'
  readonly #k: Kernel
  readonly #counts: Uint32Array | null
  readonly #m: number
  #sim: number
  #buffer: ArrayBufferLike | null = null
  #views: {[name: string]: Float64Array | Uint32Array} = {}
  readonly #airK: Float64Array

  constructor(k: Kernel, sim: number, width: number, height: number, layers: number, airK: Float64Array, m: number, counts: Uint32Array | null) {
    this.#k = k
    this.#m = m
    this.#counts = counts
    this.layout = m ? 'uniform' : 'ragged'
    this.variant = k.variant
    this.#sim = sim
    this.width = width
    this.height = height
    this.layers = layers
    this.#airK = airK
    registry?.register(this, {k, sim}, this)
  }

  /** Typed view of one kernel buffer. Views are re-derived when linear memory grew (another batch was created). */
  #view(name: string, id: number, length: number, u32 = false) {
    if (!this.#sim) throw Error('climate-batch: disposed')
    const buffer = this.#k.memory.buffer
    if (buffer !== this.#buffer) {this.#buffer = buffer; this.#views = {}}
    const key = name
    let v = this.#views[key]
    // Temperatures swap buffers every step: never cache that view.
    if (!v || id === 4) {
      const ptr = this.#k.ptr(this.#sim, id)
      v = u32 ? new Uint32Array(buffer, ptr, length) : new Float64Array(buffer, ptr, length)
      this.#views[key] = v
    }
    return v
  }
  get #out() {return this.#view('out', 13, 12) as Float64Array}

  /** Packed temperatures, column-major with `layerStart` offsets. A live view: it is replaced by every step. */
  get temperatures(): Float64Array {return this.#view('temps', 4, this.layers) as Float64Array}
  /** Number of layers of column `i`. */
  layerCount(i: number): number {return this.#m || this.#counts![i]}
  /** Position of layer `k` of column `i` in `temperatures`. */
  index(i: number, k: number): number {
    if (this.#m) return k * this.width * this.height + i
    return (this.#view('start', 0, this.width * this.height + 1, true) as Uint32Array)[i] + k
  }
  get timeS(): number {return this.#out[OUT.time]}
  /** Overwrite the packed temperatures (same layout as `temperatures`) and optionally the clock. */
  load(temperatures: ArrayLike<number>, timeS?: number) {
    if (temperatures.length !== this.layers) throw RangeError('Invalid climate state')
    ;(this.temperatures as Float64Array).set(temperatures as ArrayLike<number>)
    if (timeS !== undefined) this.#k.setTime(this.#sim, timeS)
  }

  /** `stepClimate` for at most `maxS` seconds. Throws like the reference on an invalid step. */
  step(maxS: number, diagnostics = false): ClimateBatchStep {
    if (!positive(maxS)) throw RangeError('Invalid climate step')
    this.#check(this.#k.step(this.#sim, maxS, diagnostics ? 1 : 0))
    const o = this.#out
    const r: ClimateBatchStep = {dt: o[OUT.dt], timeS: o[OUT.time], netMeanWm2: o[OUT.netMean]}
    if (diagnostics) {
      const n = this.width * this.height
      r.sun = (this.#view('sun', 14, n) as Float64Array).slice()
      r.netWm2 = (this.#view('net', 15, n) as Float64Array).slice()
    }
    return r
  }

  /** `advanceClimate` without a driver, entirely inside the kernel. */
  advance(durationS: number, maxSteps = 100000): ClimateBatchAdvance {
    if (!positive(durationS) || !Number.isSafeInteger(maxSteps) || maxSteps < 1) throw RangeError('Invalid duration or budget')
    const end = this.timeS + durationS
    if (!(end > this.timeS && Number.isFinite(end))) throw RangeError('Time resolution exceeded')
    this.#check(this.#k.advance(this.#sim, durationS, maxSteps))
    const o = this.#out
    return {
      timeS: o[OUT.time], steps: o[OUT.steps], forcingJm2: o[OUT.forcing],
      start: {energyJm2: o[OUT.energy0], meanK: o[OUT.meanK0]},
      budget: {energyJm2: o[OUT.energy1], meanK: o[OUT.meanK1]},
      energyResidualJm2: o[OUT.residual]
    }
  }

  /** `climateBudget` of the current state. */
  budget(): ClimateBatchBudget {
    this.#k.budget(this.#sim)
    const o = this.#out
    return {energyJm2: o[OUT.energy1], meanK: o[OUT.meanK1]}
  }

  /** The current state as `ClimateState` objects (airK is carried through unchanged, as in the reference). */
  readState(): ClimateState {
    const t = this.temperatures, n = this.width * this.height, m = this.#m
    const columns = new Array(n)
    if (m) {
      for (let i = 0; i < n; i++) {
        const T = new Array<number>(m)
        for (let k = 0; k < m; k++) T[k] = t[k * n + i]
        columns[i] = {temperatureK: T, airK: this.#airK[i], liquid: 0, ice: 0, vapor: 0}
      }
    } else {
      const s = this.#view('start', 0, n + 1, true) as Uint32Array
      for (let i = 0; i < n; i++) {
        const T = new Array<number>(s[i + 1] - s[i])
        for (let k = s[i], j = 0; k < s[i + 1]; k++, j++) T[j] = t[k]
        columns[i] = {temperatureK: T, airK: this.#airK[i], liquid: 0, ice: 0, vapor: 0}
      }
    }
    return {columns, timeS: this.timeS}
  }

  dispose() {
    if (!this.#sim) return
    registry?.unregister(this)
    this.#k.free(this.#sim)
    this.#sim = 0
  }

  #check(status: number) {
    if (status === 0) return
    if (status === 1) throw RangeError('Climate timestep underflow')
    if (status === 3) throw RangeError('Climate substep budget exceeded')
    if (status === 2) throw RangeError('Invalid climate column ' + this.#out[OUT.bad])
    throw RangeError('Invalid climate layer layout')
  }
}

export interface ClimateBatchOptions {
  /** Force a build; default 'auto' (SIMD when the host runs it). */
  variant?: 'auto' | 'simd' | 'scalar'
  /** Use the column-major layout even when all columns have the same layer count (the reference layout for tests). */
  ragged?: boolean
  /** Load this .wasm file instead of dist/. */
  wasmPath?: string
}

/** Validate like `stepClimate`, then pack `world` and `state` into a resident kernel. Throws
 * `ClimateBatchUnsupported` for air, ocean or condensables and `RangeError` for an invalid world. */
export function createClimateBatch(world: ClimateWorld, state: ClimateState, options: ClimateBatchOptions = {}): ClimateBatch {
  const unsupported = climateBatchUnsupported(world, state)
  if (unsupported) throw new ClimateBatchUnsupported(unsupported)
  const {planet: p, width: n, height: h, columns} = world
  // properties() of planetClimate.ts: world level
  if (!Number.isInteger(n) || !Number.isInteger(h) || n < 4 || h < 2 || columns.length !== n * h || state.columns.length !== n * h ||
    !nonnegative(state.timeS) || ![p.radiusM, p.gravity, p.yearS, Math.abs(p.rotationS), p.maxStepS, p.evaporationS, p.precipitationS].every(positive) ||
    ![p.pressurePa, p.hazeDepth, p.cloudOpacity, p.sensibleWm2K, p.airMixM2s, p.oceanMixM2s, p.iceFlowM2s].every(nonnegative) ||
    ![p.initialLongitudeDeg, p.windMs, p.currentMs].every(Number.isFinite) || !unit(p.cloudAlbedo) ||
    (p.solarDayS !== null && !positive(Math.abs(p.solarDayS))))
    throw RangeError('Invalid climate world')
  checkOrbit(p.orbit)
  const N = n * h
  // Columns, layer by layer.
  const memo = new Map<ClimateLayer, {cap: number; res: number; heat: number}>()
  let total = 0
  const airK = new Float64Array(N)
  const counts = new Uint32Array(N)
  for (let i = 0; i < N; i++) {
    const c = columns[i], q = state.columns[i]
    if (!unit(c.albedo) || !unit(c.emissivity) || !Number.isFinite(c.elevationM) || !Number.isFinite(c.basalWm2) ||
      !nonnegative(c.weatherability) || !c.layers.length || c.layers.length !== q.temperatureK.length ||
      !q.temperatureK.every(positive) || !positive(q.airK) || ![q.liquid, q.ice, q.vapor].every(nonnegative))
      throw RangeError('Invalid climate column ' + i)
    airK[i] = q.airK
    counts[i] = c.layers.length
    total += c.layers.length
  }
  const m = !options.ragged && total === N * counts[0] && counts.every(x => x === counts[0]) ? counts[0] : 0
  const k = loadKernel(options)
  const sim = k.create(n, h, total, m)
  if (!sim) throw RangeError('Invalid climate world')
  const batch = new ClimateBatch(k, sim, n, h, total, airK, m, m ? null : counts)
  try {
    const buffer = k.memory.buffer
    const f = (id: number, len: number) => new Float64Array(buffer, k.ptr(sim, id), len)
    const start = new Uint32Array(buffer, k.ptr(sim, 0), N + 1)
    const cap = f(1, total), res = f(2, total), heat = f(3, total), temps = f(4, total)
    const albedo = f(5, N), emissivity = f(6, N), basal = f(7, N)
    let at = 0
    for (let i = 0; i < N; i++) {
      const c = columns[i], T = state.columns[i].temperatureK
      if (!m) start[i] = at
      albedo[i] = c.albedo
      emissivity[i] = c.emissivity
      basal[i] = c.basalWm2
      for (let j = 0; j < c.layers.length; j++, at++) {
        const slot = m ? j * N + i : at
        const l = c.layers[j]
        let cached = memo.get(l)
        if (!cached) {
          if (!positive(l.depthM) || !nonnegative(l.tidalWm2)) throw RangeError('Invalid layer')
          const b = bulk(l.substances)
          cached = {cap: b.capacity * l.depthM, res: l.depthM / (2 * b.conductivity), heat: b.heat * l.depthM + l.tidalWm2}
          memo.set(l, cached)
        }
        cap[slot] = cached.cap
        res[slot] = cached.res
        heat[slot] = cached.heat
        temps[slot] = T[j]
      }
    }
    if (!m) start[N] = at
    // Row and column tables use the host's Math so that they equal climateCoordinates() bit for bit.
    const sinPhi = f(8, h), cosPhi = f(9, h), phi = f(10, h), lonRad = f(11, n)
    for (let y = 0; y < h; y++) {
      const lat = Math.asin(1 - 2 * (y + .5) / h) / RAD
      phi[y] = lat * RAD
      sinPhi[y] = Math.sin(lat * RAD)
      cosPhi[y] = Math.cos(lat * RAD)
    }
    for (let x = 0; x < n; x++) lonRad[x] = (360 * (x + .5) / n - 180 - p.initialLongitudeDeg) * RAD
    const o = p.orbit, e = o.eccentricity, varpi = o.perihelionLongitudeDeg * RAD
    const E0 = 2 * Math.atan(Math.sqrt((1 - e) / (1 + e)) * Math.tan(-varpi / 2))
    const par = f(12, 10)
    par.set([p.yearS, p.solarDayS === null ? NaN : p.solarDayS, p.dailyMean ? 1 : 0, Math.exp(-p.hazeDepth), p.maxStepS,
      o.solarConstantWm2, e, varpi, Math.sin(o.obliquityDeg * RAD), E0 - e * Math.sin(E0)])
    k.setTime(sim, state.timeS)
    if (k.prepare(sim) !== 0) throw RangeError('Invalid climate layer layout')
  } catch (error) {
    batch.dispose()
    throw error
  }
  return batch
}

/** Cold path with the `advanceClimate` result shape: pack, run, read back. */
export function advanceAirlessClimate(world: ClimateWorld, input: ClimateState, durationS: number, maxSteps = 100000) {
  const batch = createClimateBatch(world, input)
  try {
    const r = batch.advance(durationS, maxSteps)
    const state = batch.readState()
    return {
      state, steps: r.steps, forcingJm2: r.forcingJm2, energyResidualJm2: r.energyResidualJm2, volatileResidualKgM2: 0,
      budget: {energyJm2: r.budget.energyJm2, volatileKgM2: 0, meanK: r.budget.meanK, iceFraction: 0, iceKgM2: 0}
    }
  } finally {
    batch.dispose()
  }
}
