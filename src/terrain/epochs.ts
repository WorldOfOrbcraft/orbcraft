import {timeBracket} from '../core/scene'
import {atlasLevel, checkAtlasLevel, readAtlasLevel, type AtlasLevel, type AtlasReadOptions} from '../data/atlasLevel'
import {ByteCache} from '../data/cache'
import {oceanFromSeeds, oceanSeedCells, type OceanSeeds} from './ocean'
import {shadeTerrainCells, type DetailPixelsOptions} from './terrainDetail'
import {platformLittleEndian} from '../core/byteOrder'
import {decodeInt16Grid} from '../core/elevationGrid'
import {hasWasm, preferKernel, type KernelLoadOptions} from '../native/compute'
import type {EpochPaintJob} from '../native/epoch'
import {DETAIL_HILLSHADE, packHillshade} from './hillshade'
import {detailIcePalette, detailLandPalette, detailOceanPalette, packElevationPalette} from './paletteColors'
import type {TerrainBackend} from './render'

/** Model snapshots on a seam-inclusive, north-first grid. Values are surface metres
 * relative to the sea in the snapshot. Grounded ice is a separate thickness plane
 * already included in the elevation. No implicit modern shoreline or sea datum. */
export interface TerrainEpoch {
  readonly id: string
  readonly series: string
  readonly yearsBP: number
  readonly ageNote: string
  readonly credit: string
  readonly sourceUrl: string
  readonly license: string
  readonly encoding: 'i16' | 'f32-ice'
  readonly levels: readonly AtlasLevel[]
}
export interface TerrainEpochGrid {
  readonly frame: TerrainEpoch
  readonly level: AtlasLevel
  readonly nodes: Int16Array | Float32Array
}
export interface EpochPaintOptions extends DetailPixelsOptions {
  /** Explicit open-sea coordinates. If absent, show the model's negative relief
   * without inferring a connection to a modern ocean. */
  oceanSeeds?: OceanSeeds
  /** Additional experimental water rise in metres, relative to this epoch. */
  waterOffset?: number
  /** Optional vertical exaggeration of slopes, never applied to data values. */
  exaggeration?: number
  /** 'auto' (default): the WASM epoch kernel (native/compute/epoch.rs) where WebAssembly exists and the kernel is
   * loaded (`loadEpochKernel`), once resident or from `EPOCH_WASM_MIN_CELLS` cells, TypeScript otherwise; both give
   * the same bytes. 'wasm' prefers the kernel and 'ts' the reference. 0.42: the kernel is a chunk of its own; a call
   * that would use it before it is loaded starts loading it and paints with the reference. */
  backend?: TerrainBackend
}

/** Smallest grid for which 'auto' compiles the WASM kernel on a first call: the 360 × 180 preview level. Measured
 * (docs/epoch-native.md, tools/perf/epoch-native.ts): a resident kernel is faster at every size; a cold one loses
 * on JavaScriptCore up to 256 × 128 (compile and memory growth exceed the TypeScript run) and breaks even at the preview. */
export const EPOCH_WASM_MIN_CELLS = 360 * 180

// 0.42: the epoch kernel (about 19 kB of gzip) is imported on demand, so the entry's first load carries none of it.
type EpochKernel = typeof import('../native/epoch')
let kernel: EpochKernel | undefined, loading: Promise<EpochKernel> | undefined, retained: number | undefined
const DEFAULT_RETAINED = 128 * 1024 * 1024

/** Load the epoch kernel's module (a separate chunk; compiled on its first run). Resolves to false where the realm has
 * no WebAssembly; rejects if the chunk cannot be fetched, after which a later call tries again. A painter that wants
 * the kernel from its first frame awaits this once (`createEarthPainter` does); otherwise the first large paint
 * starts it and paints with the reference. 0.45: `{compile: true}` compiles the WebAssembly too (asynchronously) and
 * resolves to whether it compiled; `preloadKernels` of `./view` does this in idle time. */
export function loadEpochKernel(options: KernelLoadOptions = {}): Promise<boolean> {
  if (!hasWasm()) return Promise.resolve(false)
  loading ??= import('../native/epoch').then(module => {
    if (retained !== undefined) module.setEpochKernelMemory(retained)
    return kernel = module
  }, error => {loading = undefined; throw error})
  // 0.47.0: with the default shading, so the compile is followed by a small run that gets the kernel optimised.
  return loading.then(module => options.compile ? module.prepareEpochKernel(epochPaintJob({})) : true)
}
/** True once `loadEpochKernel` has loaded the kernel's module. */
export const epochKernelLoaded = () => !!kernel

/** The kernel for this call, or undefined for the reference; a call that would use an unloaded kernel starts loading it. */
function useWasm(backend: TerrainBackend | undefined, cells: number): EpochKernel | undefined {
  if (!kernel) {
    if (preferKernel(backend, cells >= EPOCH_WASM_MIN_CELLS)) loadEpochKernel().catch(() => {})
    return
  }
  return preferKernel(backend, kernel.epochKernelResident() || cells >= EPOCH_WASM_MIN_CELLS) ? kernel : undefined
}

/** Whether a compiled instance is resident (a first call compiles and instantiates), and memory use so far; all
 * zero before the kernel is loaded. */
export function epochKernelStats(): ReturnType<EpochKernel['epochKernelStats']> {
  return kernel?.epochKernelStats() ?? {resident: false, memoryBytes: 0, peakBytes: 0, runs: 0, released: 0, retainBytes: retained ?? DEFAULT_RETAINED}
}
/**
 * Instance memory kept between epoch paints (default 128 MiB, enough for a 3601 × 1801 PALEOMAP frame, about 72 MiB).
 * A larger run drops the instance afterwards; 0 drops it after every run. Returns the previous limit. Before the
 * kernel is loaded the limit is kept for it.
 */
export function setEpochKernelMemory(bytes: number): number {
  if (!(bytes >= 0)) throw new RangeError('Retained epoch kernel memory must be ≥ 0')
  const previous = kernel ? kernel.setEpochKernelMemory(bytes) : retained ?? DEFAULT_RETAINED
  retained = bytes
  return previous
}

export function terrainBracket(age: number, epochs: readonly number[]): [number, number, number] | null {
  const bracket = Number.isFinite(age) ? timeBracket(epochs.map(time => ({time, value: time})), age, true) : null
  return bracket && [bracket.a, bracket.b, bracket.mix]
}

/** Water-level difference between two times within the same ordered reference curve. */
export function terrainWaterOffset(age: number, anchor: number, levels: readonly (readonly [number, number])[]) {
  const frames = levels.map(([time, value]) => ({time, value}))
  function at(t: number) {
    const p = Number.isFinite(t) ? timeBracket(frames, t, true) : null
    return p && p.a + (p.b - p.a) * p.mix
  }
  const current = at(age), reference = at(anchor)
  return current === null || reference === null ? null : current - reference
}

/** Never choose a snapshot from another series to fill a gap. Ties prefer the younger frame. */
export function nearestTerrainEpoch(frames: readonly TerrainEpoch[], series: string, yearsBP: number) {
  if (!Number.isFinite(yearsBP) || yearsBP < 0) return
  let best: TerrainEpoch | undefined, distance = Infinity, min = Infinity, max = -Infinity
  for (const frame of frames) {
    if (frame.series !== series) continue
    const d = Math.abs(yearsBP - frame.yearsBP)
    min = Math.min(min, frame.yearsBP)
    max = Math.max(max, frame.yearsBP)
    if (d < distance || (d === distance && best && best.yearsBP > frame.yearsBP)) {
      distance = d
      best = frame
    }
  }
  return yearsBP >= min && yearsBP <= max ? best : undefined
}

/** Decode a pair of Float32 LE planes. A fresh downloaded buffer is owned by the result. */
export function decodeIceGrid(bytes: ArrayBuffer, width: number, height: number) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 2 || height < 2 || bytes.byteLength !== width * height * 8)
    throw RangeError('Ice grid dimensions mismatch')
  const values = new Float32Array(bytes)
  const view = platformLittleEndian ? undefined : new DataView(bytes)
  for (let i = 0; i < values.length; ++i) {
    if (view) values[i] = view.getFloat32(4 * i, true)
    if (!Number.isFinite(values[i])) throw RangeError('Non-finite terrain node')
  }
  return values
}

export function createEpochReader(manifest: {version: number; frames: readonly TerrainEpoch[]}, options: Omit<AtlasReadOptions, 'signal'> & {maxBytes?: number}) {
  if (manifest.version !== 1 || !Array.isArray(manifest.frames)) throw new RangeError('Unsupported epoch manifest')
  const frames = new Map<string, TerrainEpoch>()
  for (const frame of manifest.frames as readonly TerrainEpoch[]) {
    if (!frame.id || !frame.series || !Number.isFinite(frame.yearsBP) || frame.yearsBP < 0 || frames.has(frame.id) ||
        !['i16', 'f32-ice'].includes(frame.encoding) || !Array.isArray(frame.levels) || !frame.levels.length)
      throw new RangeError('Invalid terrain epoch')
    for (const level of frame.levels) checkAtlasLevel(level, 'node')
    frames.set(frame.id, frame)
  }
  const cache = new ByteCache<TerrainEpochGrid, string>(options.maxBytes ?? 48 * 1024 * 1024, g => g.nodes.byteLength)
  let disposed = false
  async function load(id: string, targetWidth = Infinity, signal?: AbortSignal) {
    if (disposed) throw new Error('Terrain epoch reader disposed')
    const frame = frames.get(id), level = frame && atlasLevel(frame.levels, targetWidth)
    if (!frame || !level) throw RangeError('Missing terrain epoch or level')
    return cache.get(JSON.stringify([id, level.sha256]), async sharedSignal => {
      const {width, height} = level
      const bytes = await readAtlasLevel(level, {...options, signal: sharedSignal}, width * height * (frame.encoding === 'i16' ? 2 : 8))
      const nodes = frame.encoding === 'i16' ? decodeInt16Grid(bytes, width, height) : decodeIceGrid(bytes, width, height)
      return {frame, level, nodes}
    }, {signal})
  }
  return {load, frame: (id: string) => frames.get(id), get stats() {return cache.diagnostics},
    dispose() {disposed = true; cache.clear({abort: true})}}
}

function checkEpochNodes(a: ArrayLike<number>, b: ArrayLike<number>, mix: number, width: number, height: number, waterOffset: number) {
  const nodes = width * height
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 2 || height < 2 ||
    (a.length !== nodes && a.length !== nodes * 2) || b.length !== a.length ||
    !Number.isFinite(mix) || mix < 0 || mix > 1 || !Number.isFinite(waterOffset)) throw RangeError('Invalid epoch grid')
}

/** Keep the input nodes for probes and geometry. Only displayed cell centres are averaged. 0.41: always the
 * TypeScript port, whose cells are the epoch kernel's (native/compute/epoch.rs `cells`) to the bit, so that this
 * function no longer carries the kernel (about 19 kB of gzip); `backend` is accepted and ignored. `paintTerrainEpoch`
 * still runs the kernel in its single pass (0.42: once loaded). The port is as fast as the kernel warm (1441 × 721 Int16 nodes blended:
 * 3.0 against 3.4 ms) and faster cold, as it compiles nothing. */
export function terrainCells(a: Int16Array | Float32Array, b: Int16Array | Float32Array, mix: number,
    width: number, height: number, waterOffset = 0, _backend: TerrainBackend = 'auto'): EpochCells {
  const cols = width - 1, rows = height - 1, size = cols * rows, nodes = width * height
  checkEpochNodes(a, b, mix, width, height, waterOffset)
  const elevations = new Float32Array(size), ice = a.length === 2 * nodes ? new Float32Array(size) : undefined
  cellPlane(a, b, mix, width, rows, 0, elevations, waterOffset, false)
  if (ice) cellPlane(a, b, mix, width, rows, nodes, ice, 0, true)
  return {width: cols, height: rows, elevations, ice}
}
/** One plane of cell centres from the nodes at `offset`: the mean of the four corners, blended towards `b` by `mix`
 * (each mean ((n0 + n1) + n2) + n3 times 0.25, then left + (right − left) · mix), less `water`, or clamped to ≥ +0
 * for ice (Math.max(0, v): NaN stays NaN). The kernel's order of operations, in doubles. */
function cellPlane(a: Int16Array | Float32Array, b: Int16Array | Float32Array, mix: number, width: number, rows: number,
    offset: number, out: Float32Array, water: number, clamp: boolean) {
  const only = a === b || !mix, cols = width - 1
  for (let y = 0, i = 0; y < rows; y++) for (let j = offset + y * width, end = j + cols; j < end; j++, i++) {
    const left = (a[j] + a[j + 1] + a[j + width] + a[j + width + 1]) * .25
    const v = only ? left : left + ((b[j] + b[j + 1] + b[j + width] + b[j + width + 1]) * .25 - left) * mix
    out[i] = clamp ? Math.max(0, v) : v - water
  }
}

export interface EpochCells {
  readonly width: number
  readonly height: number
  readonly elevations: Float32Array
  readonly ice: Float32Array | undefined
}

/** `shadeTerrainCells`' defaults and checks for a whole planet, resolved for the kernel; undefined where the
 * reference must run (an empty palette has no defined colour). */
function epochPaintJob(options: EpochPaintOptions): EpochPaintJob | undefined {
  const radiusM = options.radiusM ?? 6378137
  if (!(radiusM > 0)) throw RangeError('Terrain shading needs a positive radiusM')
  const p = options.palettes, land = packElevationPalette(p?.land ?? detailLandPalette),
    sea = packElevationPalette(p?.ocean ?? detailOceanPalette), ice = packElevationPalette(p?.ice ?? detailIcePalette)
  if (!land.length || !sea.length || !ice.length) return
  return {bounds: [-180, -90, 180, 90], radiusM, exaggeration: options.exaggeration ?? 1, minCos: .02,
    light: packHillshade(options.hillshade ?? DETAIL_HILLSHADE), basin: options.basin ?? [91, 105, 104], land, sea, ice, wrap: true}
}

export function paintEpochCells(grid: EpochCells, options: EpochPaintOptions) {
  const {width, height, elevations, ice} = grid, seeds = options.oceanSeeds
  const wasm = useWasm(options.backend, width * height)
  if (wasm) {
    const cells = oceanSeedCells(seeds, width, height), count = width * height
    if (elevations.length !== count || (ice && ice.length !== count)) throw RangeError('Invalid terrain cell count')
    const paint = epochPaintJob(options)
    if (paint) {
      const r = wasm.runEpochKernel({cells: grid, seeds: cells, paint})
      return {pixels: r.pixels!, width, height, oceanCells: r.oceanCells!, ocean: r.ocean!}
    }
  }
  const open = (i: number) => elevations[i] < 0 && (!ice || ice[i] < 1)
  let ocean: Uint8Array, oceanCells = 0
  if (seeds) {
    const result = oceanFromSeeds(width, height, open, seeds)
    ocean = result.filled
    oceanCells = result.cells
  } else {
    ocean = new Uint8Array(width * height)
    for (let i = 0; i < ocean.length; ++i) if (open(i)) {ocean[i] = 1; ++oceanCells}
  }
  const pixels = shadeTerrainCells(elevations, ice, width, height, [-180,-90,180,90], ocean, options, true, options.exaggeration)
  return {pixels, width, height, oceanCells, ocean}
}

function kernelCells(wasm: EpochKernel, nodes: Int16Array | Float32Array, width: number, height: number, waterOffset: number): EpochCells {
  checkEpochNodes(nodes, nodes, 0, width, height, waterOffset)
  const r = wasm.runEpochKernel({nodes: {a: nodes, b: nodes, width, height, mix: 0, waterOffset}})
  return {width: width - 1, height: height - 1, elevations: r.elevations!, ice: r.ice}
}

export function paintTerrainEpoch({level, nodes}: TerrainEpochGrid, options: EpochPaintOptions = {}) {
  const {width, height} = level, waterOffset = options.waterOffset ?? 0
  const wasm = useWasm(options.backend, (width - 1) * (height - 1))
  if (wasm) {
    // One kernel pass: the nodes are copied in once; cells, sea and pixels come back together.
    checkEpochNodes(nodes, nodes, 0, width, height, waterOffset)
    const cols = width - 1, rows = height - 1, seeds = oceanSeedCells(options.oceanSeeds, cols, rows), paint = epochPaintJob(options)
    if (paint) {
      const r = wasm.runEpochKernel({nodes: {a: nodes, b: nodes, width, height, mix: 0, waterOffset}, seeds, paint})
      return {width: cols, height: rows, elevations: r.elevations!, ice: r.ice, pixels: r.pixels!, oceanCells: r.oceanCells!, ocean: r.ocean!}
    }
  }
  // 0.41: the kernel's cells where it runs but cannot paint (an empty palette); terrainCells itself is TypeScript.
  const grid = wasm ? kernelCells(wasm, nodes, width, height, waterOffset) : terrainCells(nodes, nodes, 0, width, height, waterOffset)
  return {...grid, ...paintEpochCells(grid, options)}
}
