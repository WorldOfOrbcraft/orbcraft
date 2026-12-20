import type {SurfaceTransport} from './forceGrid'
export {surfaceTransportOf,surfaceTransportOrigin,type SurfaceTransport} from './forceGrid'
import {capturePlanes} from './planetForces/snapshot'
import {EARTH_RADIUS_M} from '../core/physicalConstants'
import {createPlanetForces, PLANET_FORCE_TUNING, type PlanetForces, type PlanetForcesOptions} from './planetForces'
import {advectSweep} from './transport/advect'
import {transportGrid} from './transport/grid'
import {publish, relaxAndEncode, smoothStrain} from './transport/mix'
import {allocateTransport, clearTransport, createTransportState, markWindRows, scanWind} from './transport/state'
import {resolveTransportTuning, transportSubsteps} from './transport/tuning'
// Surface transport: where the pattern on a planet's surface has been carried by the wind (docs/surface-transport.md).
//
// The wind of `PlanetForces` (windEast / windNorth, m/s) moves a texture, such as cloud cover or a gas giant's bands,
// like a passive tracer. For every grid cell this module keeps the point of the reference texture that now lies on the cell
// (its origin) and advances it with the instantaneous wind, so the picture is carried, sheared and wound into spirals by
// whatever the wind really did. There is no stored phase or periodic pattern. A renderer reads the origin back as an
// angular displacement from the cell centre, in the tangent plane, and samples its texture there with the sphere's
// exponential map: source = exp_cell(east * eastUnit + north * northUnit).
//
// This is an ILLUSTRATIVE kinematic model (a displayed tracer), like the winds that drive it. The tracer is passive: it does
// not feed back on the wind, and the mixing law below is a display choice with a stated physical motive, not a calibrated
// turbulence closure.
//
// Numerics (all CPU, double precision inside, Float32 outputs):
//  - The origin is stored as a 3D offset from the cell's own position (origin minus position, zero for an untouched cell), so
//    the antimeridian and both poles need no special case; a back-trajectory that crosses a pole samples the mirrored row
//    (the same physical point, 180 degrees of longitude away). Interpolating offsets, not positions, keeps a pattern that is
//    not displaced exactly in place and removes the poleward bias that interpolating unit vectors on a lat-lon grid has.
//  - Semi-Lagrangian advection of that unit vector along great circles with a midpoint (second order) trajectory and
//    arc-limited substeps; unconditionally stable, so no frame length or wind speed can blow it up.
//  - Mixing: the displacement relaxes to zero (the reference texture is the climatological state, the displacement an anomaly)
//    at 1 / mixTimeS, faster where the origin map minifies the texture beyond the grid's Nyquist limit (shear-enhanced mixing),
//    and is limited to maxDisplacementRad so a bilinearly interpolated displacement texture never crosses the antipode branch.
//  - Heavy state (offsets and candidates, 32 bytes a cell) is allocated once, on the first wind; passes keep their new rows in
//    small row rings shared by every engine instead of second planes. Rows without wind or displacement are skipped.
//
// Layout: this file holds the public API and composes the passes in ./transport/: grid tables shared per size (grid.ts),
// state, sparse row spans and the row ring (state.ts), the advection hot loop (advect.ts), mixing, limits and publication
// (mix.ts), small-angle series (series.ts) and tuning (tuning.ts). docs/transport-hot.md has the measurements, including a
// Rust/WASM sweep that was measured and not kept.

/** Tuning of the transport. Every value is a display choice; defaults are in `SURFACE_TRANSPORT_TUNING`. */
export interface SurfaceTransportTuning {
  /** Model seconds of air transport per animation second. Default: the forces' `airTimeScale` (30 000). */
  timeScale: number
  /** Longest animation interval one `advance` integrates, seconds; longer frames run in slow motion. Default: the forces' value. */
  maxFrameSeconds: number
  /** Background mixing: e-folding time of the displacement, animation seconds (Infinity: none). In model time that is
   * mixTimeS * timeScale, 1.0 day by default: the order of the coherence of a synoptic cloud system. In uniform wind u the
   * displacement settles at u * timeScale * mixTimeS / radius radians. */
  mixTimeS: number
  /** Shear-enhanced mixing: where the origin map minifies the texture by more than this factor per cell (stretching of
   * filaments finer than the grid can show), the excess is mixed away. A rigid rotation has factor 1. Infinity: off. */
  maxStrain: number
  /** e-folding time of that excess, animation seconds. */
  strainTimeS: number
  /** Limit of |displacement|, radians; the displacement is scaled back continuously (default 1.4, 80 degrees). Values are
   * capped at 2: under a wind that saturates the limit everywhere, larger limits let the direction of the displacement
   * wander near the antipode, where the exponential map turns sensitive. */
  maxDisplacementRad: number
  /** Longest back-trajectory per substep, in cells of north-south size (default 1.5). */
  maxArcCells: number
  /** Most substeps per frame (default 16); beyond that the arc per substep grows, which stays stable but smears more. */
  maxSubsteps: number
  /** Winds at or below this speed, m/s, are calm: they move nothing. */
  calmWindMs: number
  /** Displacements below this, radians, snap to exactly 0, and `revision` ignores changes smaller than this. */
  settleRad: number
}

export const SURFACE_TRANSPORT_TUNING: Readonly<SurfaceTransportTuning> = /* @__PURE__ */ Object.freeze({
  timeScale: PLANET_FORCE_TUNING.airTimeScale, maxFrameSeconds: PLANET_FORCE_TUNING.maxFrameSeconds,
  mixTimeS: 3, maxStrain: 2, strainTimeS: 1, maxDisplacementRad: 1.4,
  maxArcCells: 1.5, maxSubsteps: 16, calmWindMs: 1e-3, settleRad: 1e-4,
})

export interface SurfaceTransportOptions extends Partial<SurfaceTransportTuning> {
  width: number
  height: number
  /** Planet radius in metres; default the mean Earth radius. */
  radiusM?: number
}

/** The transport engine on its own: drive it with any wind field (`PlanetForces` or other). */
export interface SurfaceTransportEngine extends SurfaceTransport {
  readonly radiusM: number
  readonly tuning: Readonly<SurfaceTransportTuning>
  /** Advances by animation seconds under the given east and north winds (m/s, one per cell). The wind arrays are only read.
   * Returns true when `east` / `north` were republished. Non-finite or non-positive seconds do nothing. */
  advance(windEast: ArrayLike<number>, windNorth: ArrayLike<number>, seconds: number): boolean
  /** Restores the reference texture (zero displacement) and bumps `revision` once. Array references are kept. */
  reset(): void
  /** Captures the complete transport state. The returned function restores it exactly, any number of times and also after
   * `reset`; like the forces' `checkpoint`, a restore bumps `revision` (revisions are never rolled back). */
  checkpoint(): () => void
}

export interface AdvectedForcesOptions extends PlanetForcesOptions {
  /** Overrides of the transport tuning. `timeScale` and `maxFrameSeconds` follow `tuning.airTimeScale` / `tuning.maxFrameSeconds`. */
  transport?: Partial<SurfaceTransportTuning>
}

export type AdvectedForces = PlanetForces & {readonly transport: SurfaceTransport}

export function createSurfaceTransport(options: SurfaceTransportOptions): SurfaceTransportEngine {
  const {width: W, height: H} = options
  if (!Number.isInteger(W) || !Number.isInteger(H) || W < 4 || H < 2) throw RangeError('width and height must be integers, at least 4 x 2')
  const R = options.radiusM ?? EARTH_RADIUS_M
  if (!Number.isFinite(R) || R <= 0) throw RangeError('radiusM must be a positive number of metres')
  const T = resolveTransportTuning(SURFACE_TRANSPORT_TUNING, options)
  const grid = transportGrid(W, H), N = grid.N, s = createTransportState(grid)
  const calm2 = T.calmWindMs * T.calmWindMs
  const bgRate = Number.isFinite(T.mixTimeS) ? 1 / T.mixTimeS : 0
  const strainOn = Number.isFinite(T.maxStrain)

  function advance(wE: ArrayLike<number>, wN: ArrayLike<number>, seconds: number): boolean {
    if (!(seconds > 0) || !Number.isFinite(seconds)) return false
    if (wE.length < N || wN.length < N) throw RangeError(`wind arrays need ${N} values`)
    const dt = Math.min(seconds, T.maxFrameSeconds)
    const maxS2 = scanWind(s, wE, wN, calm2)
    s.liveWind = maxS2 > 0
    if (!s.liveWind && s.dirtyRows === 0 && s.publishedRows === 0) return false
    allocateTransport(s)
    if (s.liveWind) {
      const tau = dt * T.timeScale, n = transportSubsteps(T, maxS2, tau, R, grid.dLatR)
      markWindRows(s)
      // rows a foot can lie from its cell: the arc of one substep under the fastest (bilinearly interpolated) wind
      const reach = Math.ceil(Math.SQRT2 * Math.sqrt(maxS2) * (tau / n) / R / grid.dLatR) + 3
      for (let k = 0; k < n; k++) advectSweep(s, wE, wN, tau / n, R, calm2, reach)
    }
    if (strainOn) smoothStrain(s, dt, T.maxStrain, T.strainTimeS)
    const maxDelta = relaxAndEncode(s, dt, bgRate, calm2, T, wE, wN)
    const quiet = s.dirtyRows === 0 && !s.liveWind
    if (!(maxDelta >= T.settleRad) && !(quiet && s.publishedRows > 0)) return false
    publish(s)
    return true
  }

  function reset() {
    clearTransport(s)
    s.revision++
  }

  function checkpoint(): () => void {
    const offsets = s.allocated ? capturePlanes(s.ox, s.oy, s.oz) : null
    const restore = capturePlanes(s.east, s.north, s.dLo, s.dHi, s.pLo, s.pHi)
    const flags = {dirtyRows: s.dirtyRows, publishedRows: s.publishedRows, liveWind: s.liveWind}
    return () => {
      if (offsets) offsets()
      else if (s.allocated) {s.ox.fill(0); s.oy.fill(0); s.oz.fill(0)}
      restore()
      for (let y = 0; y < H; y++) {s.rowDirty[y] = s.dLo[y] <= s.dHi[y] ? 1 : 0; s.wLo[y] = W; s.wHi[y] = -1; s.kLo[y] = W; s.kHi[y] = -1}
      s.dirtyRows = flags.dirtyRows; s.publishedRows = flags.publishedRows; s.liveWind = flags.liveWind
      s.revision++
    }
  }

  return {
    width: W, height: H, radiusM: R, tuning: Object.freeze({...T}), east: s.east, north: s.north,
    get revision() {return s.revision},
    get active() {return s.liveWind || s.dirtyRows > 0 || s.publishedRows > 0},
    advance, reset, checkpoint,
  }
}

/** Planet forces whose winds also carry the surface pattern. `step`, `reset` and every field keep the behaviour of
 * `createPlanetForces`; `active` and `changing` include the moving or decaying transport, and
 * `checkpoint` captures the transport with the forces. */
export function createAdvectedForces(options: AdvectedForcesOptions): AdvectedForces {
  const base = createPlanetForces(options)
  const engine = createSurfaceTransport({
    timeScale: base.airTimeScale, maxFrameSeconds: base.maxFrameSeconds,
    ...options.transport, width: base.width, height: base.height, radiusM: base.radiusM,
  })
  // every own property of the forces (dynamic getters such as `active` stay getters), same prototype, then the overrides
  const forces = Object.create(Object.getPrototypeOf(base), Object.getOwnPropertyDescriptors(base)) as PlanetForces & {transport: SurfaceTransport}
  Object.defineProperties(forces, {
    step: {value(seconds: number) {base.step(seconds); engine.advance(base.windEast, base.windNorth, seconds)}, enumerable: true, configurable: true, writable: true},
    reset: {value() {base.reset(); engine.reset()}, enumerable: true, configurable: true, writable: true},
    checkpoint: {value() {
      const restore = base.checkpoint(), restoreTransport = engine.checkpoint()
      return () => {restore(); restoreTransport()}
    }, enumerable: true, configurable: true, writable: true},
    active: {get: () => base.active || engine.active, enumerable: true, configurable: true},
    changing: {get: () => base.changing || engine.active, enumerable: true, configurable: true},
    motion: {value() {
      const m = base.motion()
      if (engine.active) m.active = m.changing = true
      return m
    }, enumerable: true, configurable: true, writable: true},
    transport: {value: engine, enumerable: true, configurable: true},
  })
  return forces
}
