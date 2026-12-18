// Packs PlanetForces fields into the interleaved arrays the force-field textures upload (docs/disc-field.md).
// Channels are rewritten only when their revision moved, so a quiet planet costs no packing at all.
import {centreIndices} from '../../core/centreIndices'
import type {ForceFrame} from '../../simulation/forceFrames'
import {RAD} from '../../core/angles'
import {packSurfaceMotion} from '../surfaceMotion'
import {surfaceTransportOf} from '../../simulation/forceGrid'
import type {PlanetForces} from '../../simulation/planetForces'
import {FORCE_FIELD_STORMS} from './forceShader'
import {hasWaterPlane, packWaterPlane} from '../waterResponse'

/** Texture A: heightDelta (km), wave (m), heat (0..1), shake (0..1). Texture B: speed (m/s) and signed wetting (wind components for diagnostics), plus inverse flow (radians) on transported bodies. */
export interface ForcePack {
  readonly width: number
  readonly height: number
  /** Source column and row of each texture column and row (identity unless the grid was reduced). */
  readonly columns: Int32Array
  readonly rows: Int32Array
  readonly a: Float32Array
  readonly b: Float32Array
  /** Texture C on water worlds: foam, fluid presence, free-surface slope east and north (thousandths). Empty otherwise. */
  readonly c: Float32Array
  /** Wave revision last packed into `c`, -1 before the first pack. */
  waterRevision: number
  /** Peak foam coverage in `c`. */
  foam: number
  readonly windChannels: 2 | 4
  readonly diagnostics: boolean
  shoreRevision: number
  hasShoreChange: boolean
  transportRevision: number
  transported: boolean
  /** Peak |heightDelta| km, |wave| m, heat, |wind| m/s, shake. */
  readonly peak: Float32Array
  /** Storm slots: centre xyz and radius (radians), then spin, power, seed, 0. */
  readonly storm: Float32Array
  readonly stormInfo: Float32Array
  stormCount: number
  /** Last packed revisions, -1 before the first pack. */
  readonly revision: {terrain: number; wave: number; wind: number; heat: number; shake: number}
  /** Number of channel packs performed, for diagnostics. */
  packs: number
}

export interface ForcePackChange {a: boolean; b: boolean; c: boolean; uniforms: boolean}

/** Texture size for a grid: the grid itself, or a proportional reduction to at most `maxWidth` columns. */
export function forceTextureSize(width: number, height: number, maxWidth: number) {
  const limit = Math.max(4, Math.floor(maxWidth))
  if (width <= limit) return {width, height}
  return {width: limit, height: Math.min(height, Math.max(2, Math.round(height * limit / width)))}
}

export function createForcePack(forces: Pick<ForceFrame, 'width' | 'height'> & Partial<Pick<ForceFrame, 'material' | 'transport'>>, maxWidth = 1024, diagnostics = true): ForcePack {
  const {width, height} = forceTextureSize(forces.width, forces.height, maxWidth)
  const windChannels = surfaceTransportOf(forces) ? 4 : 2
  const columns = centreIndices(0, forces.width, width), rows = centreIndices(0, forces.height, height)
  const slots = diagnostics ? FORCE_FIELD_STORMS * 4 : 0
  return {
    width, height, columns, rows,
    a: new Float32Array(width * height * 4), b: new Float32Array(width * height * windChannels),
    c: new Float32Array(hasWaterPlane(forces) ? width * height * 4 : 0), waterRevision: -1, foam: 0,
    windChannels, diagnostics, shoreRevision: -1, hasShoreChange:false, transportRevision: -1, transported: false,
    peak: new Float32Array(5), storm: new Float32Array(slots), stormInfo: new Float32Array(slots),
    stormCount: 0, revision: {terrain: -1, wave: -1, wind: -1, heat: -1, shake: -1}, packs: 0,
  }
}

function packChannel(pack: ForcePack, source: Float32Array, sourceWidth: number, target: Float32Array, stride: number, offset: number, scale: number) {
  const {width, height, columns, rows} = pack
  let peak = 0
  for (let y = 0; y < height; y++) {
    const row = rows[y] * sourceWidth
    let o = y * width * stride + offset
    for (let x = 0; x < width; x++, o += stride) {
      const v = source[row + columns[x]] * scale
      const value = Number.isFinite(v) ? v : 0
      target[o] = value
      const m = value < 0 ? -value : value
      if (m > peak) peak = m
    }
  }
  pack.packs++
  return peak
}

// Storm centres belong to optional solver diagnostics. The display only needs
// gridded wind and transport, which are available on a published frame.
type PackSource = ForceFrame & Partial<Pick<PlanetForces, 'storms'>>
function packStorms(pack: ForcePack, forces: PackSource) {
  const storms = (forces.storms?.() ?? []).filter(s => Number.isFinite(s.lon) && Number.isFinite(s.lat) && s.radiusDeg > 0 && s.windMs > 0)
  storms.sort((p, q) => q.windMs - p.windMs)
  const count = Math.min(storms.length, FORCE_FIELD_STORMS)
  pack.storm.fill(0)
  pack.stormInfo.fill(0)
  for (let i = 0; i < count; i++) {
    const s = storms[i], lon = s.lon * RAD, lat = s.lat * RAD
    pack.storm.set([Math.sin(lon) * Math.cos(lat), Math.sin(lat), Math.cos(lon) * Math.cos(lat), s.radiusDeg * RAD], i * 4)
    const spin = s.spin < 0 ? -1 : 1
    pack.stormInfo.set([spin, Math.min(1.5, s.windMs / 60), (Math.abs(Math.sin(s.lon * 12.9898 + s.lat * 78.233)) * 43758.5453) % 1, 0], i * 4)
  }
  pack.stormCount = count
}

/**
 * Brings the pack up to date with `forces`, rewriting only channels whose revision moved. Reports which
 * textures and uniforms need uploading. Never writes to `forces`.
 */
export function updateForcePack(pack: ForcePack, forces: PackSource): ForcePackChange {
  const rev = forces.revision, last = pack.revision
  const change: ForcePackChange = {a: false, b: false, c: false, uniforms: false}
  const W = forces.width
  if (rev.terrain !== last.terrain) {pack.peak[0] = packChannel(pack, forces.heightDelta, W, pack.a, 4, 0, .001); last.terrain = rev.terrain; change.a = true}
  if (rev.wave !== last.wave) {pack.peak[1] = packChannel(pack, forces.wave, W, pack.a, 4, 1, 1); last.wave = rev.wave; change.a = true}
  if (rev.heat !== last.heat) {pack.peak[2] = packChannel(pack, forces.heat, W, pack.a, 4, 2, 1); last.heat = rev.heat; change.a = true}
  if (rev.shake !== last.shake) {pack.peak[4] = packChannel(pack, forces.shake, W, pack.a, 4, 3, 1); last.shake = rev.shake; change.a = true}
  const transport = pack.windChannels === 4 ? surfaceTransportOf(forces) : undefined
  const flowRevision = transport?.revision ?? -1
  const shore = pack.diagnostics ? undefined : forces.shoreline
  const shoreRevision = shore?.revision ?? -1
  if (rev.wind !== last.wind || flowRevision !== pack.transportRevision || shoreRevision !== pack.shoreRevision) {
    const {columns, rows, b:data, windChannels:channels, diagnostics:velocity} = pack
    const motion=packSurfaceMotion({data,channels,columns,rows,velocity},forces,transport,shore)
    pack.peak[3] = motion.peak
    pack.transported = motion.displaced
    pack.packs++
    pack.hasShoreChange = !!shore?.count
    pack.shoreRevision = shoreRevision
    pack.transportRevision = flowRevision
    if (pack.diagnostics && rev.wind !== last.wind) packStorms(pack, forces)
    last.wind = rev.wind
    change.b = true
  }
  if (pack.c.length && rev.wave !== pack.waterRevision) {
    pack.foam = packWaterPlane(pack.c, pack.columns, pack.rows, forces)
    pack.waterRevision = rev.wave
    pack.packs++
    change.c = true
  }
  change.uniforms = change.a || change.b || change.c
  return change
}

/** True when the pack holds anything the shader would draw. */
export function forcePackActive(pack: ForcePack) {
  const p = pack.peak
  return pack.hasShoreChange || pack.transported || p[0] > 1e-6 || p[1] > 1e-4 || p[2] > 1e-4 || p[3] > 1e-3 || p[4] > 1e-4
}
