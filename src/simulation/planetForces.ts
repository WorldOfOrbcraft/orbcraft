// Interactive planetary forces on a global equirectangular grid (docs/planet-forces.md).
//
// Gestures (impacts, rifts, tsunamis, storms, volcanoes, uplift, erosion, heating, cooling, quakes) act on a body
// of a chosen material, and their consequences follow physical laws rather than drawn patterns: water and other
// fluids move by the nonlinear shallow-water equations with exact volume (planetForces/fluid.ts), the ground
// shakes by surface waves at the material's seismic speed (planetForces/seismic.ts), air moves by Holland storms,
// thermal lows and blast pulses (planetForces/air.ts), heat cools by radiation, convection and evaporation and is
// carried by the medium that holds it, and terrain follows crater, fault and strength scaling laws for the
// planet's gravity. Each process keeps its own time-lapse (model seconds per animation second, `tuning`), which is
// the one deliberate departure from a single physical clock; amplitudes are not exaggerated.
//
// Scope: physically based and dimensionally consistent, but not a validated geophysical model (see the limits in
// the doc). Use the scientific solvers in this folder (ocean, tectonics, erosion, climate) for quantitative work.
//
// Grid: `width` x `height` cell centres, column x at longitude -180 + (x + .5) * 360 / width (west to east), row
// y at latitude 90 - (y + .5) * 180 / height (north to south). Elevations in metres above sea level; the caller's
// array is copied once and never written.
import {RAD, wrapLongitude} from '../core/angles'
import {EARTH_RADIUS_M} from '../core/physicalConstants'
import type {OceanSeeds} from '../terrain/ocean'
import {initialWaters, type WaterBasin} from './planetForces/basins'
export type {WaterBasin} from './planetForces/basins'
import {createThermalLayer} from './planetForces/thermal'
import {createShoreReader,type ShoreChange} from './planetForces/shore'
export type {ShoreChange} from './planetForces/shore'
import {createVents} from './planetForces/vents'
import {capturePlanes} from './planetForces/snapshot'
import {createAir, type Storm} from './planetForces/air'
import {createSurfaceImpact} from './planetForces/impact'
import {createCurrentReader} from './planetForces/current'
import {rowAreas, WET_M} from './planetForces/fluid'
import {checkWavePrecision, createWaveFluid, createWaveSeismic, type WavePrecision} from './planetForces/waveFields'
import {cellIndex, clamp, createForceGrid, forCap, lineFrame, smoothstep, tangentEN} from './planetForces/grid'
import {materialModel, PLANET_MATERIALS, surfaceGravity, type PlanetMaterial} from './planetForces/materials'
import type {SeismicSource} from './planetForces/seismic'
import {bandWidthM, elasticLimitMs, faultRupture, NORMAL_FAULT, removeMean, scaleSources, sourceIntegral, THRUST_FAULT} from './planetForces/seismicSource'

export {PLANET_MATERIALS, bulkDensity, materialModel, surfaceGravity} from './planetForces/materials'
export type {PlanetMaterial, PlanetMaterialModel, PlanetAir} from './planetForces/materials'

export type PlanetForceKind = 'impact' | 'rift' | 'tsunami' | 'storm' | 'volcano' | 'uplift' | 'erode' | 'cool' | 'heat' | 'quake'

export interface PlanetForceEvent {
  kind: PlanetForceKind
  /** East-positive longitude and north-positive latitude of the event centre, degrees. */
  lon: number
  lat: number
  /** Great-circle radius of the footprint in degrees; for line events (rift, tsunami with bearing, quake) the half-length. */
  radiusDeg: number
  /** Non-negative intensity; 1 is a strong but ordinary gesture, the useful range is .1 to 2 (clamped to 0..4). */
  strength: number
  /** Direction in degrees clockwise from north (0 north, 90 east): rift and quake fault strike (a quake ruptures
   * toward it), tsunami travel, uplift ridge axis, storm launch direction. */
  bearingDeg?: number
  /** Storm rotation: +1 counter-clockwise seen from space (northern cyclone), -1 clockwise. Default by hemisphere. */
  spin?: number
}

export interface PlanetForceSample {
  elevationM: number
  heightDelta: number
  wave: number
  windEast: number
  windNorth: number
  heat: number
  shake: number
  /** True where the cell holds liquid (water, lava, or the fluid layer of a gas giant or star). */
  ocean: boolean
  /** Fluid column thickness, metres. */
  water: number
}

export interface PlanetStorm {
  lon: number
  lat: number
  radiusDeg: number
  /** Peak tangential wind, m/s. */
  windMs: number
  spin: number
}

/**
 * Time-lapse and the few constants the physics needs. Time scales are display choices; the rest are physical
 * parameters with sourced defaults. Fields marked "no longer used" are kept so old settings still type-check.
 */
export interface PlanetForceTuning {
  /** Model seconds of fluid (ocean wave) time per animation second. 5000 on Earth: a 4 km deep ocean wave
   * (198 m/s) crosses ~45 degrees in 5 s. Default for other bodies: 5000 (R / R_earth) (198 / sqrt(g H)). */
  waveTimeScale: number
  /** Model seconds of storm and blast time per animation second (30 000 R / R_earth). */
  airTimeScale: number
  /** Model seconds of cooling and heat transport per animation second. */
  heatTimeScale: number
  /** Longest animation interval one step integrates, seconds; longer frames (a hidden tab) run in slow motion. */
  maxFrameSeconds: number
  /** Liquid depth used everywhere when no elevation is given (an aqua-planet), metres. */
  defaultDepthM: number
  /** Surface gravity, m/s^2. Default: from the radius and the material's bulk density (9.81 for Earth). */
  gravity: number
  /** e-fold of fluid velocity for losses the grid does not resolve, model seconds (observed tsunami energy decays
   * over ~1 day in the open Pacific). */
  waveDampingS: number
  /** No longer used: shallow water now loses energy by bed drag (`bottomDrag`). */
  shelfDampingS: number
  /** No longer used: seafloor motion moves the water column with it (coupling 1, the volume is conserved). */
  seafloorCoupling: number
  seafloorCouplingCapM: number
  /** No longer used: cooling follows radiation, convection and evaporation (docs/planet-forces.md). */
  heatLandS: number
  heatOceanS: number
  /** No longer used: blasts travel as pressure pulses. */
  gustS: number
  /** Cap on thermal-low wind speed, m/s. */
  thermalWindMs: number
  /** Seismic time-lapse, expressed as the front speed it gives to 3.5 km/s Rayleigh waves (Earth rock), degrees of
   * arc per animation second. Waves in other materials run at their own speed on the same clock. */
  shakeDegPerS: number
  /** No longer used: seismic waves decay by the material's Q. */
  shakeLifeS: number
  /** Storm decay e-fold over land, and relaxation toward the potential intensity over water, animation seconds. */
  stormLandS: number
  stormOceanS: number
  /** Sidereal rotation, rad/s (Coriolis). Default: the material archetype's (Earth 7.2921e-5). */
  rotationRadPerS: number
  /** Quadratic bed drag coefficient of a liquid (0.0025 for seawater). */
  bottomDrag: number
  /** Display quanta of `changing` (docs/force-rest.md): the smallest change a renderer is assumed to show. Sea-surface
   * height, metres (compared with the shoaled signal of the flow); heat, in units of `heatScaleK`; ground velocity,
   * m/s. They decide only `changing`, never the physics or `active`. */
  displayWaveM: number
  displayHeat: number
  displayShakeMs: number
}

/** What still moves, and whether a renderer would see it (`PlanetForces.motion`). */
export interface PlanetForceMotion {
  /** Some field still evolves physically (`PlanetForces.active`). */
  active: boolean
  /** A step can still change a rendered field by at least its display quantum (`PlanetForces.changing`). */
  changing: boolean
  /** Largest height the remaining fluid motion could raise at the coast (shoaled long-wave amplitude), metres. */
  waveSignalM: number
  /** The fluid is forced by storms (pressure and wind stress on the water). */
  fluidForced: boolean
  /** Largest |heat| in units of `heatScaleK`, and largest ground velocity of seismic waves, m/s. */
  heatPeak: number
  shakePeakMs: number
  /** Storms, blast pulses and erupting vents in progress. */
  storms: number
  blasts: number
  vents: number
}

export const PLANET_FORCE_TUNING: Readonly<PlanetForceTuning> = /* @__PURE__ */ Object.freeze({
  waveTimeScale: 5000, airTimeScale: 30000, heatTimeScale: 10000, maxFrameSeconds: .25,
  defaultDepthM: 4000, gravity: 9.81, waveDampingS: 86400, shelfDampingS: 4000,
  seafloorCoupling: 1, seafloorCouplingCapM: 15000,
  heatLandS: 7, heatOceanS: 2.5, gustS: 1.2, thermalWindMs: 40,
  shakeDegPerS: 28, shakeLifeS: 4, stormLandS: 1.3, stormOceanS: 3,
  rotationRadPerS: 7.2921e-5, bottomDrag: .0025,
  displayWaveM: 1e-3, displayHeat: 1e-3, displayShakeMs: 1e-3,
})

export interface PlanetForcesOptions {
  /** Per-body preference for shallow-water and seismic substeps. 'wasm' falls back without SIMD. */
  backend?: import('../native/compute').KernelBackend
  /** 'offline' keeps the fluid velocities and the seismic displacement and velocity in Float64 with no Float32 cast and
   * ignores `backend` (the native kernels narrow them); 'realtime' (default) stores Float32 and may use the kernels. The
   * bed, the published display arrays and the source elevation stay Float32 in both. Pass `executionProfile(mode).mode`. */
  precision?: WavePrecision
  width: number
  height: number
  elevation?: ArrayLike<number>
  /** Optional ocean anchors in [longitude, latitude] degrees for water worlds.
   * At creation and reset, fill only negative terrain connected to a submerged
   * anchor through cell edges. An empty list starts dry. Omit to fill all
   * negative terrain. Terrain and later inundation are independent of the mask. */
  oceanSeeds?: OceanSeeds
  /** Additional isolated water bodies. Requires explicit oceanSeeds, possibly [].
   * Conflicting levels in a connected basin are invalid at this resolution. */
  waterBasins?: readonly WaterBasin[]
  /** Planet radius in metres; default the mean Earth radius 6 371 008.8 m. */
  radiusM?: number
  /** Body archetype (docs/planet-forces.md); default 'ocean': Earth, with seawater below sea level. */
  material?: PlanetMaterial
  tuning?: Partial<PlanetForceTuning>
}

export interface PlanetForces {
  readonly width: number
  readonly height: number
  readonly radiusM: number
  /** Precision of the wave state this simulation was created with. */
  readonly precision: WavePrecision
  /** Change of elevation from the source, metres (the displayed elevation is source + heightDelta). Always 0 on a
   * body without a solid surface (gas, star). */
  readonly heightDelta: Float32Array
  /** Local still-water reference on a seeded grid. Zero where omitted. Fixed for this field. */
  readonly waterDatumM?: Float32Array
  /** Signed free-surface departure from max(groundElevationM, waterDatumM), metres. Zero on dry ground. */
  readonly wave: Float32Array
  /** Near-surface wind, m/s, east and north components. */
  readonly windEast: Float32Array
  readonly windNorth: Float32Array
  /** Surface temperature excess over the material's surface temperature, in units of `heatScaleK` (1: fresh melt). */
  readonly heat: Float32Array
  /** Ground velocity of seismic waves as a share of 1 m/s, clipped to 0..1. */
  readonly shake: Float32Array
  /** Bumped whenever the matching array changes, so a renderer uploads only what moved. */
  readonly revision: {terrain: number; wave: number; wind: number; heat: number; shake: number}
  /** Applies a gesture now. Returns false (and changes nothing) for an unknown kind or non-finite fields. */
  apply(event: PlanetForceEvent): boolean
  /** Advances by real animation seconds; non-finite or non-positive input does nothing. */
  step(seconds: number): void
  /** Zeroes every field and forgets storms, vents and quakes. Array references are kept. */
  reset(): void
  /** Bilinear sample at a longitude and latitude in degrees, or null for non-finite input. */
  sample(lon: number, lat: number): PlanetForceSample | null
  /** Active storms (a snapshot). */
  storms(): PlanetStorm[]
  /** True while any field is still evolving physically, including motion too small to see (docs/force-rest.md). */
  readonly active: boolean
  /**
   * True while stepping can still change a rendered field by at least its display quantum (`displayWaveM`,
   * `displayHeat`, `displayShakeMs`): a gesture not yet stepped, storms, blasts or vents, heat or shaking above the
   * quanta, or fluid motion whose shoaled signal exceeds `displayWaveM`. Implies `active`. When `active` holds without
   * `changing`, real but sub-quantum evolution remains; a host that stops stepping there pauses it, and any later step
   * resumes it from the same state.
   */
  readonly changing: boolean
  /** The numbers behind `active` and `changing`. */
  motion(): PlanetForceMotion
  /** The material and surface gravity (m/s^2) in use, and the kelvin that heat = 1 stands for. */
  readonly material: PlanetMaterial
  readonly gravityMps2: number
  readonly heatScaleK: number
  /** Model seconds of wind transport per real second, resolved for this body. */
  readonly airTimeScale: number
  /** Longest animation-time interval advanced in one step. */
  readonly maxFrameSeconds: number
  /** Fluid column thickness, metres (water, lava, or a gas giant's or star's weather layer). */
  readonly water: Float32Array
  /** Water only. Depth-averaged horizontal speed at cell centres, m/s. Zero on dry cells.
   * Stable read-only plane refreshed on access after a wave revision. */
  readonly waterSpeedMps?: Float32Array
  /** Water only. Net spherical convergence over one row spacing, m/s, clipped at zero.
   * Zero on dry cells. Same lifetime and wave revision as waterSpeedMps. */
  readonly waterJumpMps?: Float32Array
  /** Current solid bed in metres, including edits. Borrowed read-only, updated in place. Absent on fluid bodies. */
  readonly groundElevationM?: Float32Array
  /** Available only for water on a supplied bed. Stable buffer, updated on access. */
  readonly shoreline?: ShoreChange
  /** Total fluid volume, m^3 (constant except for liquid an impact vaporises: none in this model). */
  fluidVolume(): number
  /**
   * Captures the complete simulation state, rendered or not (fluid velocities, time-step limit, storms, blasts,
   * vents, pending seismic sources). The returned function restores it exactly, any number of times and also after
   * `reset`, so the following steps repeat bit for bit. Revisions are never rolled back: restoring bumps them.
   */
  checkpoint(): () => void
}

const KINDS = new Set<string>(['impact', 'rift', 'tsunami', 'storm', 'volcano', 'uplift', 'erode', 'cool', 'heat', 'quake'])
const MAX_STORMS = 12, HEIGHT_CAP_M = 15000, MAX_SUBSTEPS = 64
const SHAKE_REFERENCE_MS = 1


function peakOf(a: Float32Array) {
  let peak = 0
  for (let i = 0; i < a.length; i++) {const v = a[i] < 0 ? -a[i] : a[i]; if (v > peak) peak = v}
  return peak
}

export function createPlanetForces(options: PlanetForcesOptions): PlanetForces {
  const {width: W, height: H} = options
  if (!Number.isInteger(W) || !Number.isInteger(H) || W < 4 || H < 2 || W * H > 1 << 26) throw RangeError('width and height must be integers, at least 4 x 2')
  const R = options.radiusM ?? EARTH_RADIUS_M
  if (!Number.isFinite(R) || R <= 0) throw RangeError('radiusM must be a positive number of metres')
  const material: PlanetMaterial = options.material ?? 'ocean'
  if (!PLANET_MATERIALS.includes(material)) throw RangeError(`material must be one of ${PLANET_MATERIALS.join(', ')}`)
  const M = materialModel(material)
  const precision = checkWavePrecision(options.precision)
  const given = options.tuning ?? {}
  const T: PlanetForceTuning = {...PLANET_FORCE_TUNING}
  const has = (key: keyof PlanetForceTuning) => Number.isFinite(given[key]) && (key === 'rotationRadPerS' || given[key]! >= 0)
  for (const key of Object.keys(T) as (keyof PlanetForceTuning)[]) if (has(key)) T[key] = given[key]!
  if (!has('gravity')) T.gravity = surfaceGravity(material, R)
  if (!(T.gravity > 0)) T.gravity = surfaceGravity(material, R)
  if (!has('rotationRadPerS')) T.rotationRadPerS = M.rotationRadS
  const gAcc = T.gravity
  const maxFrameSeconds = Math.max(T.maxFrameSeconds, 1e-3)
  const fluidDepthRef = M.globalFluid ? M.equivalentDepthM : T.defaultDepthM
  if (!has('waveTimeScale')) T.waveTimeScale = 5000 * (R / EARTH_RADIUS_M) * Math.sqrt(9.81 * 4000) / Math.sqrt(gAcc * Math.max(fluidDepthRef, 1))
  if (!has('airTimeScale')) T.airTimeScale = 30000 * R / EARTH_RADIUS_M
  // one seismic clock for every material, set by Earth rock (3.5 km/s): slower ice waves are seen to be slower
  const seismicScale = T.shakeDegPerS * RAD * R / 3500
  const N = W * H
  const source = options.elevation
  if (source && source.length !== N) throw RangeError(`elevation has ${source.length} values, expected ${N}`)

  const G = createForceGrid(W, H, R)
  const area = rowAreas(G)
  const {dLat, dLon, dLatR, stride} = G
  // relief the crust can hold: strength / (density g); unlimited for a fluid body (which has no relief)
  const reliefMax = M.strengthPa > 0 ? M.strengthPa / (M.crustDensityKgM3 * gAcc) : Infinity

  // ---- state ------------------------------------------------------------------------------------------
  const base = new Float32Array(N)
  if (source) for (let i = 0; i < N; i++) {const v = Number(source[i]); base[i] = Number.isFinite(v) ? clamp(v, -HEIGHT_CAP_M, HEIGHT_CAP_M) : 0}
  else base.fill(M.fluid === null ? 0 : -T.defaultDepthM)
  // the crust holds at most `reliefMax` beyond the lowest and highest ground it started with
  let lowest = 0, highest = 0
  for (let i = 0; i < N; i++) {if (base[i] < lowest) lowest = base[i]; if (base[i] > highest) highest = base[i]}
  const reliefLow = Math.max(-HEIGHT_CAP_M, lowest - Math.min(reliefMax, HEIGHT_CAP_M)), reliefHigh = Math.min(HEIGHT_CAP_M, highest + Math.min(reliefMax, HEIGHT_CAP_M))
  const heightDelta = new Float32Array(N), wave = new Float32Array(N), water = new Float32Array(N)
  const heat = new Float32Array(N), shake = new Float32Array(N), scratch = new Float32Array(N)
  const wet = new Uint8Array(N)
  const initial = M.fluid === 'water'
    ? initialWaters(W, H, base, source, options.oceanSeeds, options.waterBasins, HEIGHT_CAP_M)
    : undefined
  const datum = initial?.datum ?? 0
  // the bed the fluid sits on: the ground, or for a global fluid a flat floor at the equivalent depth
  const bed = new Float32Array(N)
  const revision = {terrain: 0, wave: 0, wind: 0, heat: 0, shake: 0}
  const fluid = M.fluid ? createWaveFluid(G, {backend:options.backend, gravity: gAcc, rotation: T.rotationRadPerS, density: M.fluidDensityKgM3, drag: T.bottomDrag, dampingS: T.waveDampingS}, precision) : null
  const seismic = M.seismicSpeedMs > 0 && !M.globalFluid ? createWaveSeismic(G, M.seismicSpeedMs, M.seismicQ, precision, options.backend) : null
  const air = createAir(G, M, {gravity: gAcc, rotation: T.rotationRadPerS, stormLandS: T.stormLandS, stormOceanS: T.stormOceanS, maxStorms: MAX_STORMS, thermalCapMs: T.thermalWindMs})
  const vents = createVents(G,M,reliefMax,heightDelta,lift,addHeat)
  let heatLive = false, windLive = false, shakeLive = false, terrainDirty = false
  // a gesture applied since the fluid last stepped: its displacement is not yet measured by the fluid's signal
  let fluidFresh = false, heatPeak = 0, shakePeak = 0

  function rebuildBed() {
    if (M.globalFluid) bed.fill(-M.equivalentDepthM)
    else for (let i = 0; i < N; i++) bed[i] = base[i] + heightDelta[i]
  }
  function publishFluid() {
    if (!fluid) return
    fluid.surface(bed, datum, wave, wet, water)
    revision.wave++
  }
  function restState() {
    rebuildBed()
    if (fluid) {fluid.rest(bed, datum, initial?.connected); publishFluid()}
  }
  restState()
  const current = fluid && M.fluid === 'water' ? createCurrentReader(G, fluid, wet, revision) : undefined
  const shoreline = source && M.fluid==='water' ? createShoreReader(source,wet,revision) : undefined

  // ---- edits -----------------------------------------------------------------------------------------
  /** Adds dh metres to the ground. A liquid column above moves with its floor, so the volume is unchanged. */
  function lift(i: number, dh: number) {
    if (M.globalFluid || !(dh === dh) || dh === 0) return
    const next = clamp(base[i] + heightDelta[i] + dh, reliefLow, reliefHigh) - base[i]
    heightDelta[i] = next
    bed[i] = base[i] + next
    terrainDirty = true
    if (fluid) {
      fluid.bedChanged = true
      // Lowering a dry sill may open a path into a previously isolated basin.
      if (fluid.h[i] > 0 || (dh < 0 && bed[i] < (initial?.highest ?? 0))) fluid.live = true
    }
  }
  const thermal = createThermalLayer(G,M)
  const {boilCap} = thermal
  function addHeat(i: number, h: number) {
    if (!(h > 0)) return
    const cap = wet[i] && M.fluid === 'water' ? boilCap : 1
    const v = heat[i] + h
    heat[i] = v > cap ? Math.max(heat[i], cap) : v
    heatLive = true
  }
  const seismicMedium = {density: M.crustDensityKgM3, speedMs: M.seismicSpeedMs}, seismicCapMs = elasticLimitMs(seismicMedium, M.strengthPa)
  // set while injected ground velocity may carry a degree-0 part (removed in `step`, see seismicSource.ts)
  let seismicMean = false
  function shakeSources(list: SeismicSource[]) {
    if (seismic && list.length) {seismic.add(list); shakeLive = true; seismicMean = true}
  }
  /**
   * Seismic sources along a fault trace: full weight up to `core` from the centre, tapering over `taper` (radians),
   * Gaussian across with e-fold `width`. Both are widened by the reference band (bandWidthM), and the width by no grid
   * clamp beyond 1.5 rows, so the same event radiates the same far field at every resolution from 256 columns. With
   * `speed` (m/s) the rupture starts at the back end and each cell fires as the front reaches it.
   */
  function faultSources(lat: number, lon: number, half: number, bearing: number, width: number, core: number, taper: number, speed = 0) {
    const band = bandWidthM(seismicMedium) / R, ws = Math.max(Math.hypot(width, band), 1.5 * dLatR), tp = taper + band
    const toLine = lineFrame(lat, lon, bearing), src: SeismicSource[] = []
    forCap(G, lat, lon, core + tp + 2 * ws, (i, _d, qx, qy, qz) => {
      const {along, cross} = toLine(qx, qy, qz)
      const end = 1 - smoothstep((Math.abs(along) - core) / tp), u = cross / ws
      if (end <= 0 || u >= 2 || u <= -2) return
      src.push({i, atS: speed > 0 ? (clamp(along, -half, half) + half) * R / speed : 0, dv: end * Math.exp(-u * u)})
    })
    return src
  }
  const impact = createSurfaceImpact({G, area, M, gAcc, reliefMax, fluid, wet, lift, addHeat,
    addBlast: air.addBlast, shakeSources})

  function rift(lat: number, lon: number, half: number, s: number, bearing: number) {
    if (M.globalFluid) return
    const width = Math.max(.08 * half, 1.3 * dLatR), depth = Math.min(1800 * s, .5 * reliefMax)
    const toLine = lineFrame(lat, lon, bearing)
    forCap(G, lat, lon, half + 4 * width, (i, _d, qx, qy, qz) => {
      const {along, cross} = toLine(qx, qy, qz)
      const end = 1 - smoothstep((Math.abs(along) - .85 * half) / (.25 * half))
      if (end <= 0) return
      const u = cross / width
      // graben with flank uplift (shoulders a quarter of the depth)
      lift(i, depth * end * (-Math.exp(-u * u) + .25 * Math.exp(-(((Math.abs(u) - 2.2) / 1) ** 2))))
      addHeat(i, .7 * Math.min(1, s) * end * Math.exp(-u * u * 1.5))
    })
    // the opening ruptures a normal fault along the axis with the slip-length scaling of the quake gesture
    if (!seismic) return
    const L = 2 * half * R, rupture = faultRupture(seismicMedium, L, 3e-5 * L * Math.min(s, 4), NORMAL_FAULT)
    const src = faultSources(lat, lon, half, bearing, .08 * half, .85 * half, .25 * half)
    shakeSources(scaleSources(src, sourceIntegral(seismicMedium, rupture.energyJ, L * rupture.widthM), area, W, seismicCapMs))
  }

  /**
   * Adds a surface displacement to the fluid with zero net volume: troughs are limited to the water present, and
   * the net of what was applied is taken back in proportion to `envelope`, so no water is created or destroyed.
   */
  function displaceFluid(cells: number[], eta: number[], envelope: number[]) {
    if (!fluid) return
    const h = fluid.h, start = cells.map(i => h[i])
    let scale = 0
    for (let j = 0; j < cells.length; j++) {
      const i = cells[j]
      h[i] = Math.max(0, h[i] + eta[j])
      scale += area[(i / W) | 0] * Math.abs(eta[j])
    }
    for (let pass = 0; pass < 6; pass++) {
      let added = 0, room = 0
      for (let j = 0; j < cells.length; j++) added += area[(cells[j] / W) | 0] * (h[cells[j]] - start[j])
      if (!(Math.abs(added) > 1e-12 * scale)) break
      const share = (j: number) => added > 0 ? Math.min(envelope[j], h[cells[j]]) : envelope[j]
      for (let j = 0; j < cells.length; j++) room += area[(cells[j] / W) | 0] * share(j)
      if (!(room > 0)) break
      const fix = added / room
      for (let j = 0; j < cells.length; j++) {const i = cells[j]; h[i] = Math.max(0, h[i] - fix * share(j))}
    }
    fluid.live = true
  }

  function tsunami(lat: number, lon: number, r: number, s: number, bearing: number | undefined) {
    if (!fluid) return
    const h = fluid.h, a = (M.globalFluid ? .0025 * M.equivalentDepthM : 10) * s
    const cells: number[] = [], eta: number[] = [], env: number[] = []
    if (bearing === undefined) {
      // zero-volume ring source (a Ricker profile): the water moves, none is added
      // narrower sources than ~3 cells would run slow by grid dispersion, so they are widened to that
      const w = Math.max(.5 * r, 3 * dLatR)
      forCap(G, lat, lon, r * 2.5, (i, d) => {
        if (h[i] <= WET_M) return
        const q = (d / w) ** 2, e = Math.exp(-q)
        cells.push(i); eta.push(a * (1 - q) * e); env.push(e)
      })
      displaceFluid(cells, eta, env)
      return
    }
    // a pushed front: a crest ahead and a trough behind (zero volume), already moving along the bearing with
    // u = eta sqrt(g / h), the velocity of a wave travelling one way
    const toLine = lineFrame(lat, lon, bearing + 90), w = Math.max(.15 * r, 3 * dLatR), pole = toLine.pole
    const vel = new Map<number, [number, number]>()
    forCap(G, lat, lon, r + 4 * w, (i, _d, qx, qy, qz) => {
      if (h[i] <= WET_M) return
      const {along, cross} = toLine(qx, qy, qz)
      const taper = 1 - smoothstep((Math.abs(along) - .7 * r) / (.3 * r))
      if (taper <= 0) return
      const xi = cross / w
      if (xi > 4 || xi < -4) return // the profile is below 1e-6 of its crest: leave the far water untouched
      const e = Math.exp(-xi * xi)
      const value = a * taper * Math.sqrt(2 * Math.E) * xi * e
      cells.push(i); eta.push(value); env.push(taper * e)
      // travel direction: the surface gradient of `cross`, the pole projected on the tangent plane
      const dot = qx * pole[0] + qy * pole[1] + qz * pole[2]
      const tx = pole[0] - dot * qx, ty = pole[1] - dot * qy, tz = pole[2] - dot * qz, n = Math.hypot(tx, ty, tz) || 1
      const y = (i / W) | 0, x = i - y * W
      const speed = value * Math.sqrt(gAcc / Math.max(h[i], 1)) / n
      vel.set(i, tangentEN(G, x, y, speed * tx, speed * ty, speed * tz))
    })
    displaceFluid(cells, eta, env)
    // face velocities: the mean of the two cells' velocities (cells outside the front count as at rest)
    const east = new Set<number>(), north = new Set<number>()
    for (const i of vel.keys()) {
      const y = (i / W) | 0, x = i - y * W, k = stride[y]
      east.add(i); east.add(y * W + (x - k + W) % W)
      if (y > 0) north.add(i)
      if (y < H - 1) north.add(i + W)
    }
    for (const i of east) {
      const y = (i / W) | 0, x = i - y * W, e = y * W + (x + stride[y]) % W
      fluid.u[i] += .5 * ((vel.get(i)?.[0] ?? 0) + (vel.get(e)?.[0] ?? 0))
    }
    for (const i of north) fluid.v[i] += .5 * ((vel.get(i)?.[1] ?? 0) + (vel.get(i - W)?.[1] ?? 0))
  }

  function volcano(lat: number, lon: number, r: number, s: number) {
    vents.erupt(lat,lon,r,s)
    if (M.globalFluid) return
    const src: SeismicSource[] = []
    forCap(G, lat, lon, r, (i, d) => src.push({i, atS: 0, dv: .2 * Math.min(s, 4) * Math.exp(-((d / r) ** 2))}))
    shakeSources(src)
  }

  function uplift(lat: number, lon: number, r: number, s: number, bearing: number | undefined) {
    if (M.globalFluid) return
    const h = Math.min(1200 * s, .8 * reliefMax)
    if (bearing === undefined) {forCap(G, lat, lon, r * 2, (i, d) => lift(i, h * Math.exp(-((d / (.6 * r)) ** 2)))); return}
    const toLine = lineFrame(lat, lon, bearing), w = Math.max(.3 * r, dLatR)
    forCap(G, lat, lon, r + 3 * w, (i, _d, qx, qy, qz) => {
      const {along, cross} = toLine(qx, qy, qz)
      const end = 1 - smoothstep((Math.abs(along) - .6 * r) / (.4 * r))
      if (end > 0) lift(i, h * end * Math.exp(-((cross / w) ** 2)))
    })
  }

  /** Hillslope diffusion inside the footprint in flux form: material moves downhill, none is created or lost. */
  let erodeWeight: Float64Array | null = null, erodeChange: Float64Array | null = null, erodeMark: Uint8Array | null = null
  function erode(lat: number, lon: number, r: number, s: number) {
    if (M.globalFluid) return
    const weight = erodeWeight ??= new Float64Array(N), change = erodeChange ??= new Float64Array(N)
    const mark = erodeMark ??= new Uint8Array(N)
    const cells: number[] = [], touched: number[] = []
    forCap(G, lat, lon, r, (i, d) => {cells.push(i); weight[i] = Math.min(1, s) * (1 - smoothstep(d / r))})
    if (!cells.length) return
    const east = new Int32Array(cells.length), south = new Int32Array(cells.length)
    const touch = (i: number) => {if (!mark[i]) {mark[i] = 1; touched.push(i)}}
    for (let c = 0; c < cells.length; c++) {
      const i = cells[c], y = (i / W) | 0, x = i - y * W
      east[c] = y * W + (x + 1) % W; south[c] = y < H - 1 ? i + W : -1
      touch(i); touch(east[c]); if (south[c] >= 0) touch(south[c])
    }
    const iterations = clamp(Math.round(r / dLatR / 2), 2, 16)
    for (let it = 0; it < iterations; it++) {
      for (let c = 0; c < cells.length; c++) {
        const i = cells[c], ai = area[(i / W) | 0], wi = weight[i], zi = base[i] + heightDelta[i]
        // each pair exchanged once: east and south neighbours, weighted by the footprint at both ends
        for (let q = 0; q < 2; q++) {
          const j = q ? south[c] : east[c]
          if (j < 0) continue
          const wj = weight[j]
          const w = .2 * Math.min(wi, wj > 0 ? wj : wi * .5)
          if (!(w > 0)) continue
          const aj = area[(j / W) | 0]
          // flux of volume from i to j, written so both sides change by the same volume
          const flux = w * (zi - base[j] - heightDelta[j]) * Math.min(ai, aj)
          change[i] -= flux / ai
          change[j] += flux / aj
        }
      }
      for (const i of touched) {const dh = change[i]; change[i] = 0; if (dh !== 0) lift(i, dh)}
    }
    for (const i of touched) {mark[i] = 0; weight[i] = 0}
  }

  function cool(lat: number, lon: number, r: number, s: number) {
    const k = Math.min(1, s)
    // over water the sea surface can be cooled a few kelvin below normal (upwelling, cold rain); land only to normal
    const cold = 10 / M.heatScaleK
    forCap(G, lat, lon, r * 1.5, (i, d) => {
      const w = k * (1 - smoothstep(d / (1.5 * r)))
      const sea = wet[i] === 1 && M.fluid === 'water'
      heat[i] = sea ? Math.max(-cold, heat[i] * (1 - w) - cold * w) : Math.min(heat[i], heat[i] * (1 - w))
    })
    heatLive = true
  }

  function heatUp(lat: number, lon: number, r: number, s: number) {
    forCap(G, lat, lon, r * 2, (i, d) => addHeat(i, .8 * s * Math.exp(-((d / (.7 * r)) ** 2))))
  }

  function quake(lat: number, lon: number, half: number, s: number, bearing: number) {
    const toLine = lineFrame(lat, lon, bearing)
    const w = Math.max(Math.min(.25 * half, 2.5e5 / R), 1.5 * dLatR)
    if (M.globalFluid) {
      // a fluid body has no fault: the impulse goes into the surface layer as a zero-volume dipole
      const cells: number[] = [], eta: number[] = [], env: number[] = []
      const a = .002 * s * M.equivalentDepthM
      forCap(G, lat, lon, half + 3 * w, (i, _d, qx, qy, qz) => {
        const {along, cross} = toLine(qx, qy, qz)
        const end = 1 - smoothstep((Math.abs(along) - .6 * half) / (.4 * half))
        if (end <= 0) return
        const u = cross / w, e = Math.exp(-u * u)
        cells.push(i); eta.push(a * end * 2.33 * u * e); env.push(end * e)
      })
      displaceFluid(cells, eta, env)
      return
    }
    // thrust fault: slip D = 3e-5 L (rupture length L, a large-earthquake scaling); the hanging wall (left of the
    // strike) rises by up to 0.4 D and the footwall subsides by up to 0.2 D
    const L = 2 * half * R, slip = 3e-5 * L * Math.min(s, 4), u0 = .4 * slip / .686
    forCap(G, lat, lon, half + 3 * w, (i, _d, qx, qy, qz) => {
      const {along, cross} = toLine(qx, qy, qz)
      const end = 1 - smoothstep((Math.abs(along) - .6 * half) / (.4 * half))
      if (end <= 0) return
      const u = cross / w
      lift(i, u0 * end * (u > 0 ? 1 : .5) * u * 1.6 * Math.exp(-u * u))
    })
    // the rupture starts at the back end and runs toward the bearing at 0.9 of the wave speed; it radiates M0 / 2e4
    // (seismicSource.ts), so the far field grows with the moment
    if (!seismic) return
    const rupture = faultRupture(seismicMedium, L, slip, THRUST_FAULT)
    const src = faultSources(lat, lon, half, bearing, Math.min(.25 * half, 2.5e5 / R), .6 * half, .4 * half, .9 * M.seismicSpeedMs)
    shakeSources(scaleSources(src, sourceIntegral(seismicMedium, rupture.energyJ, L * rupture.widthM), area, W, seismicCapMs))
  }

  function apply(event: PlanetForceEvent): boolean {
    if (!event || !KINDS.has(event.kind)) return false
    const {lon, lat, radiusDeg, strength} = event
    if (![lon, lat, radiusDeg, strength].every(Number.isFinite)) return false
    if (event.bearingDeg !== undefined && !Number.isFinite(event.bearingDeg)) return false
    if (event.spin !== undefined && !Number.isFinite(event.spin)) return false
    const la = clamp(lat, -90, 90), lo = wrapLongitude(lon)
    const r = clamp(radiusDeg, Math.max(dLat, dLon) * .75, 90) * RAD
    const s = clamp(strength, 0, 4), b = event.bearingDeg
    if (s === 0) return true
    switch (event.kind) {
      case 'impact': impact(la, lo, r, s); break
      case 'rift': rift(la, lo, r, s, b ?? 0); break
      case 'tsunami': tsunami(la, lo, r, s, b); break
      case 'storm': if (air.addStorm(la, lo, r, s, b, event.spin)) windLive = true; break
      case 'volcano': volcano(la, lo, r, s); break
      case 'uplift': uplift(la, lo, r, s, b); break
      case 'erode': erode(la, lo, r, s); break
      case 'cool': cool(la, lo, r, s); break
      case 'heat': heatUp(la, lo, r, s); break
      case 'quake': quake(la, lo, r, s, b ?? 0); break
    }
    if (terrainDirty) {terrainDirty = false; revision.terrain++}
    if (fluid) {publishFluid(); if (fluid.live) fluidFresh = true}
    heatPeak = peakOf(heat)
    revision.heat++; revision.wind++
    return true
  }

  // ---- time stepping -----------------------------------------------------------------------------------
  const meltFrom = .8
  function stepHeat(dtAnim: number, fresh?: Float32Array) {
    if (!heatLive && !fresh) return
    const seconds = dtAnim * T.heatTimeScale
    if (M.globalFluid) thermal.advect(seconds, heat, scratch, wet, water, air.windEast, air.windNorth)
    else if (fluid) thermal.advect(seconds, heat, scratch, wet, water, fluid.u, fluid.v)
    heatPeak = thermal.exchange(seconds, heat, wet, water, fresh)
    if (heatPeak > meltFrom && !M.globalFluid) relaxMelt(dtAnim)
    heatLive = heatPeak > 0
    revision.heat++
  }

  /** Molten ground cannot hold relief: diffuse the elevation between molten neighbours (volume conserving). */
  function relaxMelt(dtAnim: number) {
    const passes = Math.min(8, Math.max(1, Math.ceil(dtAnim / .02)))
    const phi = (i: number) => smoothstep((heat[i] - meltFrom) / (1 - meltFrom))
    for (let p = 0; p < passes; p++) {
      scratch.fill(0)
      let any = false
      for (let y = 0; y < H; y++) {
        const row = y * W
        for (let x = 0; x < W; x++) {
          const i = row + x
          if (heat[i] <= meltFrom) continue
          const pi = phi(i), zi = bed[i]
          const east = row + (x + 1) % W
          if (heat[east] > meltFrom) {const w = .2 * Math.min(pi, phi(east)) * (dtAnim / passes / .02); const f = w * (zi - bed[east]); scratch[i] -= f; scratch[east] += f; any = true}
          if (y < H - 1 && heat[i + W] > meltFrom) {
            const j = i + W, w = .2 * Math.min(pi, phi(j)) * (dtAnim / passes / .02)
            const f = w * (zi - bed[j]) * Math.min(area[y], area[y + 1])
            scratch[i] -= f / area[y]; scratch[j] += f / area[y + 1]; any = true
          }
        }
      }
      if (!any) return
      for (let i = 0; i < N; i++) if (scratch[i] !== 0) lift(i, scratch[i])
    }
  }

  function step(seconds: number) {
    if (!(seconds > 0) || !Number.isFinite(seconds)) return
    const dt = Math.min(seconds, maxFrameSeconds)
    const fresh = vents.deposit(dt)
    const hadWind = windLive
    windLive = air.update(dt, T.airTimeScale, heat, heatLive, wet, M.fluid === 'water' || M.fluid === 'lava')
    if (windLive || hadWind) revision.wind++
    if (fluid && (fluid.live || air.forcing || terrainDirty)) {
      fluid.step(dt * T.waveTimeScale, bed, air.forcing ? air : null, MAX_SUBSTEPS)
      publishFluid()
      fluidFresh = false
    }
    stepHeat(dt,fresh)
    if (seismic && seismic.live) {
      seismic.step(dt * seismicScale, MAX_SUBSTEPS)
      // no zero-frequency degree-0 mode (seismicSource.ts): without this a source with a net velocity integral would
      // leave the surface drifting, and float32 rounding of that offset would keep the ground trembling. The operator
      // and the damping keep a zero mean at zero, so only steps that fired sources need the pass.
      if (seismicMean && seismic.live) {removeMean(seismic.wt, area, W); removeMean(seismic.w, area, W)}
      seismicMean = seismic.live && seismic.pending > 0
      shakePeak = seismic.shake(shake, SHAKE_REFERENCE_MS) * SHAKE_REFERENCE_MS
      revision.shake++
      shakeLive = seismic.live
    } else if (shakeLive) {shake.fill(0); shakeLive = false; shakePeak = 0; revision.shake++}
    if (terrainDirty) {terrainDirty = false; revision.terrain++}
  }

  function reset() {
    for (const a of [heightDelta, wave, water, heat, shake, scratch]) a.fill(0)
    wet.fill(0)
    vents.reset()
    air.reset(); seismic?.reset()
    heatLive = windLive = shakeLive = terrainDirty = fluidFresh = seismicMean = false
    heatPeak = shakePeak = 0
    restState()
    revision.terrain++; revision.wave++; revision.wind++; revision.heat++; revision.shake++
  }

  function sample(lon: number, lat: number): PlanetForceSample | null {
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null
    const fx = (wrapLongitude(lon) + 180) / dLon - .5, fy = clamp((90 - clamp(lat, -90, 90)) / dLat - .5, 0, H - 1)
    const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0
    const xa = ((x0 % W) + W) % W, xb = (xa + 1) % W, ya = y0 * W, yb = Math.min(y0 + 1, H - 1) * W
    const at = (a: ArrayLike<number>) => (a[ya + xa] * (1 - tx) + a[ya + xb] * tx) * (1 - ty) + (a[yb + xa] * (1 - tx) + a[yb + xb] * tx) * ty
    const delta = at(heightDelta)
    return {
      elevationM: at(base) + delta, heightDelta: delta, wave: at(wave), windEast: at(air.windEast), windNorth: at(air.windNorth),
      heat: at(heat), shake: at(shake), ocean: wet[cellIndex(G, lon, lat)] === 1, water: at(water),
    }
  }

  function checkpoint() {
    const restore = capturePlanes(heightDelta, wave, water, heat, shake, bed, wet)
    const fluidBack = fluid?.snapshot(), seismicBack = seismic?.snapshot(), airBack = air.snapshot()
    const restoreVents = vents.snapshot()
    const flags = {heatLive, windLive, shakeLive, terrainDirty, fluidFresh, heatPeak, shakePeak, seismicMean}
    return () => {
      restore()
      fluidBack?.(); seismicBack?.(); airBack()
      restoreVents()
      ;({heatLive, windLive, shakeLive, terrainDirty, fluidFresh, heatPeak, shakePeak, seismicMean} = flags)
      revision.terrain++; revision.wave++; revision.wind++; revision.heat++; revision.shake++
    }
  }

  const isActive = () => (fluid?.live ?? false) || heatLive || windLive || shakeLive || vents.active || air.busy
  function motion(): PlanetForceMotion {
    const active = isActive()
    const waveSignalM = fluid?.signal ?? 0, fluidForced = !!fluid && air.forcing
    const blasts = air.blasts, shakeOn = shakeLive && (shakePeak > T.displayShakeMs || (seismic?.pending ?? 0) > 0)
    const changing = active && (fluidFresh || waveSignalM > T.displayWaveM || fluidForced || air.storms.length > 0 || blasts > 0 ||
      vents.active || (heatLive && heatPeak > T.displayHeat) || shakeOn)
    return {active, changing, waveSignalM, fluidForced, heatPeak, shakePeakMs: shakePeak, storms: air.storms.length, blasts, vents: vents.count}
  }

  const storms = (): PlanetStorm[] => air.storms.map((st: Storm) => ({lon: st.lon, lat: st.lat, radiusDeg: st.r / RAD, windMs: st.v, spin: st.spin}))
  return {
    width: W, height: H, radiusM: R, precision, heightDelta, wave, windEast: air.windEast, windNorth: air.windNorth, heat, shake, revision,
    material, gravityMps2: gAcc, airTimeScale: T.airTimeScale, maxFrameSeconds, heatScaleK: M.heatScaleK, water,
    groundElevationM: M.globalFluid ? undefined : bed, waterDatumM: initial?.datum,
    apply, step, reset, sample, storms, checkpoint, motion,
    get shoreline() {return shoreline?.()},
    get waterSpeedMps() {return current?.speed()},
    get waterJumpMps() {return current?.jump()},
    fluidVolume: () => fluid ? fluid.volume() : 0,
    get active() {return isActive()},
    get changing() {return motion().changing},
  }
}
