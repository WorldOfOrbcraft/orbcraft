import {discNoiseOffset, discNoiseSeed, gpuTerranLevel, terranLevel, TERRAN_SEA_LEVEL} from './terrainNoise'
// Generated bed of a fictional disc world (docs/disc-bed.md): the ocean/forest terrain of the natural disc program
// (./natural) as a cell-centred elevation grid in metres, on the CPU, for simulations such as createPlanetForces.
// It is authored, illustrative relief, not a measured or real-body DEM: the vertical scale is a documented choice.
//
// Grid: `width` x `height` cell centres; column x at longitude -180 + (x + .5) * 360 / width (east positive), row y at
// latitude 90 - (y + .5) * 180 / height (north positive, row 0 northmost). Body-fixed n = (sin lon cos lat, sin lat,
// cos lon cos lat), the disc renderers' frame. Positive is land, negative is under the sea, metres.

export {discNoiseSeed} from './terrainNoise'

export type DiscBedBiome = 'ocean' | 'forest'
/** 'webgl' reproduces the natural WebGL and Canvas coasts (default). 'canvas' selects the legacy Canvas lattice. */
export type DiscBedLattice = 'webgl' | 'canvas'

export interface DiscBedOptions {
  /** PlanetDisc.seed (the same integer the renderer gets). */
  seed: number
  biome: DiscBedBiome
  /** PlanetDisc.textureScale, clamped to [.1, 8] like the renderers; default 1. */
  textureScale?: number
  width: number
  height: number
  /** Which renderer's coastline to match; default 'webgl'. */
  lattice?: DiscBedLattice
}

/**
 * Authored vertical scale from the dimensionless terrain level e (level minus sea level) to metres; illustrative,
 * not fitted to any real body. Under the sea depth = deepM * sqrt(smoothstep(0, shelf, -e)), the depth ramp the Canvas
 * material colours water with: it falls about linearly off the coast and flattens into an abyssal plain at deepM
 * (the 4 km aqua-planet depth createPlanetForces assumes). On land height = highM * smoothstep(0, upland, e): coastal
 * plains, uplands, a few peaks near highM. Every wet cell is at least minM deep and every dry cell at least minM
 * high, so the sign always agrees with the drawn water mask (sea where e < 0).
 */
export const DISC_BED_RELIEF = Object.freeze({deepM: 4000, highM: 4500, shelf: .13, upland: .25, minM: 1})

const smooth01 = (x: number) => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x)

/** Metres for a terrain level relative to sea level (see DISC_BED_RELIEF). */
export function discBedMetres(level: number): number {
  const {deepM, highM, shelf, upland, minM} = DISC_BED_RELIEF
  return level < 0 ? -Math.max(minM, deepM * Math.sqrt(smooth01(-level / shelf))) : Math.max(minM, highM * smooth01(level / upland))
}

interface Spec { webgl: boolean; sea: number; toSphere: number; ox: number; oy: number; oz: number; unit: number; octaves: number }

function specOf(options: DiscBedOptions): Spec {
  const {seed, biome, width: W, height: H} = options
  if (!Number.isFinite(seed)) throw RangeError('seed must be a finite number')
  if (biome !== 'ocean' && biome !== 'forest') throw RangeError("biome must be 'ocean' or 'forest'")
  if (!Number.isInteger(W) || !Number.isInteger(H) || W < 4 || H < 2 || W * H > 1 << 26) throw RangeError('width and height must be integers, at least 4 x 2')
  const lattice = options.lattice ?? 'webgl'
  if (lattice !== 'webgl' && lattice !== 'canvas') throw RangeError("lattice must be 'webgl' or 'canvas'")
  const raw = options.textureScale
  const scale = Math.min(8, Math.max(.1, Number.isFinite(raw) ? raw! : 1))
  const noiseSeed = discNoiseSeed(seed)
  const [ox, oy, oz] = discNoiseOffset(noiseSeed)
  const toSphere = 3.3 * scale
  return {
    webgl: lattice === 'webgl', sea: TERRAN_SEA_LEVEL[biome], toSphere, ox, oy, oz,
    // Noise units per cell (meridional spacing): octaves finer than a cell fade to their mean, as in a pixel.
    unit: toSphere * Math.PI / H,
    // The Canvas map's octave count for a map this wide (canvas.ts buildMap).
    octaves: 3 + (W >= 512 ? 2 : W >= 256 ? 1 : 0),
  }
}

function levelAt(s: Spec, nx: number, ny: number, nz: number) {
  const px = nx * s.toSphere + s.ox, py = ny * s.toSphere + s.oy, pz = nz * s.toSphere + s.oz
  return (s.webgl ? gpuTerranLevel(px, py, pz, s.unit) : terranLevel(px, py, pz, s.octaves)) - s.sea
}

/**
 * Terrain level relative to sea level (dimensionless; negative is sea) at one body-fixed point, filtered to the
 * grid `options` describes. Equals the grid cell's value at its centre.
 */
export function discBedLevel(options: DiscBedOptions, lonDeg: number, latDeg: number): number {
  const s = specOf(options)
  const lon = lonDeg * Math.PI / 180, lat = latDeg * Math.PI / 180, cl = Math.cos(lat)
  return levelAt(s, Math.sin(lon) * cl, Math.sin(lat), Math.cos(lon) * cl)
}

/** Elevation in metres at one point; see discBedLevel. */
export function sampleDiscBed(options: DiscBedOptions, lonDeg: number, latDeg: number): number {
  return discBedMetres(discBedLevel(options, lonDeg, latDeg))
}

class Builder {
  readonly out: Float32Array
  row = 0
  private readonly s: Spec
  private readonly sinLon: Float64Array
  private readonly cosLon: Float64Array
  constructor(readonly options: DiscBedOptions) {
    this.s = specOf(options)
    const W = options.width
    this.out = new Float32Array(W * options.height)
    this.sinLon = new Float64Array(W); this.cosLon = new Float64Array(W)
    for (let x = 0; x < W; x++) {
      const lon = (-180 + (x + .5) * 360 / W) * Math.PI / 180
      this.sinLon[x] = Math.sin(lon); this.cosLon[x] = Math.cos(lon)
    }
  }
  get done() { return this.row >= this.options.height }
  step() {
    const {width: W, height: H} = this.options, y = this.row++
    const lat = (90 - (y + .5) * 180 / H) * Math.PI / 180, cl = Math.cos(lat), sl = Math.sin(lat)
    const {s, out, sinLon, cosLon} = this
    for (let x = 0, i = y * W; x < W; x++, i++) out[i] = discBedMetres(levelAt(s, sinLon[x] * cl, sl, cosLon[x] * cl))
  }
}

/**
 * The generated bed of an ocean or forest disc world, synchronously: elevation in metres per cell (row 0 north,
 * column 0 at -180 deg), positive land, negative sea. Pure CPU, deterministic for (seed, biome, textureScale, size,
 * lattice). 256 x 128 took ~7 ms warm, ~14 ms cold on a desktop CPU (docs/disc-bed.md); use buildDiscBed off a gesture.
 */
export function createDiscBed(options: DiscBedOptions): Float32Array {
  const builder = new Builder(options)
  while (!builder.done) builder.step()
  return builder.out
}

export interface DiscBedBuildOptions {
  signal?: AbortSignal
  /** Work per slice before yielding, milliseconds; default 4. */
  sliceMs?: number
  /** How to yield between slices; default a macrotask (setTimeout 0), so input and frames run in between. */
  yieldTo?: () => Promise<unknown>
}

const macrotask = () => new Promise<void>(resolve => setTimeout(resolve, 0))

/** createDiscBed in time slices: never runs longer than about `sliceMs` (plus one row) without yielding. */
export async function buildDiscBed(options: DiscBedOptions, build: DiscBedBuildOptions = {}): Promise<Float32Array> {
  const builder = new Builder(options)
  const slice = Number.isFinite(build.sliceMs) && build.sliceMs! > 0 ? build.sliceMs! : 4
  const yieldTo = build.yieldTo ?? macrotask
  const {signal} = build
  while (!builder.done) {
    signal?.throwIfAborted()
    const start = performance.now()
    do builder.step()
    while (!builder.done && performance.now() - start < slice)
    if (!builder.done) await yieldTo()
  }
  signal?.throwIfAborted()
  return builder.out
}
