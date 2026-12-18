// Coastal tsunami amplitude from a coarse wave field and sub-grid shelf statistics (0.30, docs/sim-0300.md §7).
//
// On a 128-512 column force grid a continental shelf is one cell or none, so the solver never shoals a long wave and
// its coastal amplitude is low by a factor of 2-4 (docs/sim-realism-0280.md, finding 4). This reads the solver's
// amplitude where the depth is still resolved and carries it to the shelf depth that `cellBathymetry`
// (../terrain/cellBathymetry, docs/terrain-perf-0290.md §1) found inside the coastal cell:
//
// - Upper estimate, Green's law (Green 1838; Lamb 1932 §185): A₂ = A₁ (h₁/h₂)^¼, energy flux kept over a slow change of
//   depth.
// - Lower estimate, transmission over an abrupt step (Lamb 1932 §176): A₂ = A₁ · 2 / (1 + √(h₂/h₁)), for a slope much
//   shorter than the wavelength, where part of the wave is reflected.
// - Run-up, Synolakis (1987) for a solitaryRunup on the cell's mean shelf slope, from the upper estimate; `breaking`
//   marks where that law is an upper bound.
//
// The wave field itself is not changed. Pure function: inputs are never written.
import {RAD} from '../core/angles'
import {greenLawAmplitude, solitaryRunup, type CellBathymetry} from '../terrain/cellBathymetry'

export interface CoastalWaveOptions {
  /** Distance searched around a coastal cell for the resolved source, metres, at least one ring of cells (longitude
   * wraps). It should span the continental slope. Default 150 km. */
  reachM?: number
  /** Depth the estimate is carried to: the cell's shelf depth (`'shelf'`, default), its shallowest wet sample
   * (`'shallowest'`), or a fixed isobath in metres (for example 10). */
  reference?: 'shelf' | 'shallowest' | number
  /**
   * What `amplitude` holds. `'incident'` (default): the arriving wave, used as given. `'peak'`: a running peak that
   * includes the wave reflected by the slope; it is divided by 1 + r first, r = (1 − √(h₂/h₁)) / (1 + √(h₂/h₁)), the
   * standing-wave crest of a step from the source depth h₁ to the target depth h₂ (Lamb 1932 §176). The step estimate
   * is then the peak itself (the surface is continuous over a step).
   */
  amplitude?: 'incident' | 'peak'
}

/** Per-cell estimates in the layout of the statistics; NaN where a cell holds no shelf or no wet source is in reach. */
export interface CoastalWave {
  readonly width: number
  readonly height: number
  /** Amplitude read from the solver at the source cell, m. */
  readonly sourceM: Float32Array
  /** Bed depth of the solver at the source cell, m. */
  readonly sourceDepthM: Float32Array
  /** Index of the source cell, -1 where none. */
  readonly source: Int32Array
  /** Depth the estimate is carried to, m. */
  readonly targetDepthM: Float32Array
  /** Green's law amplitude at the target depth (upper estimate), m. */
  readonly greenM: Float32Array
  /** Step-transmission amplitude (lower estimate), m. */
  readonly stepM: Float32Array
  /** Synolakis run-up from the upper estimate on `slopeToCoast`, m; NaN without a slope. */
  readonly runupM: Float32Array
  /** 1 where the run-up law's breaking limit is exceeded (the run-up is then an upper bound). */
  readonly breaking: Uint8Array
  /** Number of cells with an estimate. */
  readonly cells: number
}

/**
 * Coastal amplitude estimates for every cell whose statistics hold shelf. `amplitude` is the solver's wave amplitude
 * (for example the running peak of the surface elevation the host tracks), `elevation` the bed the solver ran on
 * (metres on the statistics' datum, wet below `stats.seaLevelM`), both in the layout of `stats`.
 *
 * The source is the deepest solver cell within `reachM` (the larger amplitude, then the lower index, on ties): the
 * resolved deep water the long wave arrives from, before the slope. Green's law does not depend on the path, so the
 * estimate depends on the source only through what the solver resolved there. A running peak includes the wave
 * reflected by the slope, up to (1 + r) times the incident one with r = (1 − √(h₂/h₁)) / (1 + √(h₂/h₁)), so it
 * makes both estimates upper ones; an incident amplitude (a crest before the reflection returns) gives the bounds.
 */
export function coastalWave(amplitude: ArrayLike<number>, elevation: ArrayLike<number>, stats: CellBathymetry, options: CoastalWaveOptions = {}): CoastalWave {
  const {width: W, height: H} = stats, n = W * H, reachM = options.reachM ?? 150e3, reference = options.reference ?? 'shelf'
  if (amplitude.length !== n || elevation.length !== n) throw new RangeError(`amplitude and elevation need ${n} cells`)
  if (!(reachM >= 0 && Number.isFinite(reachM))) throw new RangeError('reachM must be finite and non-negative')
  const [west, south, east, north] = stats.bounds, rad = RAD
  const dyM = (north - south) / H * rad * stats.radiusM
  if (typeof reference === 'number' && !(reference > 0 && Number.isFinite(reference))) throw new RangeError('reference depth must be positive')
  const f = () => new Float32Array(n).fill(NaN)
  const sourceM = f(), sourceDepthM = f(), targetDepthM = f(), greenM = f(), stepM = f(), runupM = f()
  const source = new Int32Array(n).fill(-1), breaking = new Uint8Array(n)
  const sea = stats.seaLevelM, peak = options.amplitude === 'peak'
  if (options.amplitude !== undefined && options.amplitude !== 'incident' && !peak) throw new RangeError("amplitude must be 'incident' or 'peak'")
  const depth = (t: number) => sea - elevation[t]
  let cells = 0
  for (let t = 0; t < n; t++) {
    if (!(stats.shelfFraction[t] > 0)) continue
    const target = reference === 'shelf' ? stats.shelfDepthM[t] : reference === 'shallowest' ? stats.shallowestDepthM[t] : reference
    if (!(target > 0)) continue
    const x0 = t % W, y0 = (t / W) | 0
    // Cell size at this latitude; the rings in x and y cover reachM, at least one ring.
    const lat = north - (y0 + .5) * (north - south) / H, dxM = (east - west) / W * rad * stats.radiusM * Math.cos(lat * rad)
    const rx = Math.min(W >> 1, Math.max(1, Math.ceil(reachM / Math.max(dxM, 1e-9)))), ry = Math.max(1, Math.ceil(reachM / dyM))
    let best = -1
    for (let dy = -ry; dy <= ry; dy++) {
      const y = y0 + dy
      if (y < 0 || y >= H) continue
      for (let dx = -rx; dx <= rx; dx++) {
        const c = y * W + (((x0 + dx) % W) + W) % W, h = depth(c), a = amplitude[c]
        if (!(h > 0) || !Number.isFinite(a)) continue
        if (best < 0) {best = c; continue}
        const hb = depth(best), ab = amplitude[best]
        if (h > hb || (h === hb && (a > ab || (a === ab && c < best)))) best = c
      }
    }
    if (best < 0) continue
    const read = Math.abs(amplitude[best]), h = depth(best), transmit = 2 / (1 + Math.sqrt(target / h))
    // transmit = 1 + r: the standing crest of a peak, and the transmission of an incident wave.
    const a = peak ? read / transmit : read
    source[t] = best; sourceM[t] = read; sourceDepthM[t] = h; targetDepthM[t] = target
    greenM[t] = greenLawAmplitude(a, h, target)
    stepM[t] = a * transmit
    const run = solitaryRunup(greenM[t], target, stats.slopeToCoast[t])
    runupM[t] = run.runupM; breaking[t] = Number(run.breaking)
    cells++
  }
  return {width: W, height: H, sourceM, sourceDepthM, source, targetDepthM, greenM, stepM, runupM, breaking, cells}
}
