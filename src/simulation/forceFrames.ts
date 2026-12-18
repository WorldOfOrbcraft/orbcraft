/** Transfer a published surface, never the integrator or its state. Each sender
 * has exactly one reader. Frames are ordered deltas relative to its last one. */
import type {PlanetForces} from './planetForces'
import {surfaceTransportOf, type SurfaceTransport} from './forceGrid'

type Metadata = Pick<PlanetForces, 'width' | 'height' | 'radiusM' | 'heatScaleK' | 'gravityMps2' | 'material' | 'revision'>
/** Read-only input to a surface renderer or probe. Arrays are borrowed until the next read. */
export type ForceFrame = Metadata & Pick<PlanetForces,
  'heightDelta' | 'groundElevationM' | 'waterDatumM' | 'heat' | 'wave' | 'water' | 'waterSpeedMps' | 'waterJumpMps' | 'shake' | 'windEast' | 'windNorth' | 'shoreline'> & {
  readonly transport?: SurfaceTransport
}

type Channel = 'heightDelta' | 'groundElevationM' | 'waterDatumM' | 'heat' | 'wave' | 'water' | 'waterSpeedMps' | 'waterJumpMps' | 'shake' | 'windEast' | 'windNorth' |
  'shore' | 'east' | 'north'
type Planes = Partial<Record<Channel, Float32Array>>
// Allow the largest ocean frame, including a bed, a local datum, shoreline and transport.
const MAX_PLANES = 14
/** Which optional water planes a reader wants (0.29, docs/sim-0290.md section 7). A missing key means wanted. */
export interface WaterPlanes {
  /** `waterSpeedMps`, read by probes. */
  speed?: boolean
  /** `waterJumpMps`, read by the foam of the water response. */
  jump?: boolean
}
export interface ForcePacket extends Metadata {
  /** A new grid invalidates every texture cache, even when the sizes and revisions agree. */
  readonly reset: boolean
  readonly sequence: number
  readonly planes: Planes
  readonly shore?: {revision: number; count: number}
  readonly air?: {revision: number; active: boolean}
  /** Present when the publisher was given a selection: the optional water planes the frame carries. */
  readonly currents?: {speed: boolean; jump: boolean}
}

export function forceTransfers(packet: ForcePacket): ArrayBuffer[] {
  return Object.values(packet.planes).map(a => a.buffer as ArrayBuffer)
}

/** Copies only revised channels, into buffers the receiver no longer needs when possible. With a `water` selection,
 * unselected optional water planes are neither read from the field (so their lazy diagnostics are not computed) nor
 * sent; a plane switched on is sent with the next packet even when the wave has not changed. Without a selection the
 * packets are those of 0.28. */
export function createForcePublisher() {
  let source: ForceFrame | undefined, sequence = 0
  let last: ForcePacket | undefined
  const pool: ArrayBuffer[] = []
  // Under a selection: whether the reader holds a plane of the current wave revision.
  let holds = {speed: false, jump: false}
  return (field: ForceFrame, returned: ArrayBuffer[] = [], water?: WaterPlanes): ForcePacket => {
    const {width, height, material, radiusM, gravityMps2, heatScaleK, revision, shoreline} = field
    const transport = surfaceTransportOf(field)
    const n = width * height
    const reset = source !== field || last?.width !== width || last?.height !== height
    if (reset) pool.length = 0
    for (const b of returned) if (b.byteLength === n * 4 && pool.length < MAX_PLANES) pool.push(b)
    const planes: Planes = {}
    function copy(key: Channel, from: Float32Array) {
      if (from.length !== n) throw RangeError('Mismatched force grid: ' + key)
      const data = pool.length ? new Float32Array(pool.pop()!) : new Float32Array(n)
      data.set(from)
      planes[key] = data
    }
    const r = reset ? undefined : last?.revision
    if (r?.terrain !== revision.terrain) {
      copy('heightDelta', field.heightDelta)
      if (field.groundElevationM) copy('groundElevationM', field.groundElevationM)
    }
    if (reset && field.waterDatumM) copy('waterDatumM', field.waterDatumM)
    const moved = r?.wave !== revision.wave
    if (moved) {
      copy('wave', field.wave)
      copy('water', field.water)
    }
    if (!water) {
      if (moved) {
        const speed = field.waterSpeedMps
        if (speed) copy('waterSpeedMps', speed)
        const jump = field.waterJumpMps
        if (jump) copy('waterJumpMps', jump)
      }
      holds = {speed: false, jump: false}
    } else {
      if (reset) holds = {speed: false, jump: false}
      for (const [key, plane] of [['speed', 'waterSpeedMps'], ['jump', 'waterJumpMps']] as const) {
        if (water[key] === false) holds[key] = false
        else if (moved || !holds[key]) {
          const from = field[plane]
          if (from) copy(plane, from)
          holds[key] = !!from
        }
      }
    }
    if (r?.heat !== revision.heat) copy('heat', field.heat)
    if (r?.shake !== revision.shake) copy('shake', field.shake)
    if (r?.wind !== revision.wind) {copy('windEast', field.windEast); copy('windNorth', field.windNorth)}
    if (shoreline && (reset || last?.shore?.revision !== shoreline.revision)) copy('shore', shoreline.cells)
    if (transport && (reset || last?.air?.revision !== transport.revision)) {
      copy('east', transport.east)
      copy('north', transport.north)
    }
    source = field
    const packet: ForcePacket = {
      reset, sequence: ++sequence, width, height, material, radiusM, gravityMps2, heatScaleK,
      revision: {...revision}, planes,
      shore: shoreline && {revision: shoreline.revision, count: shoreline.count},
      air: transport && {revision: transport.revision, active: transport.active},
    }
    if (water) Object.assign(packet, {currents: {...holds}})
    return last = packet
  }
}

/** Reads a complete frame without copying across the main thread. Grid and
 * transport identities survive partial updates, so renderer caches still work.
 * After read(), all displaced arrays may be handed back using recycle(). */
export function createForceReader() {
  let current: ForceFrame | undefined, sequence = 0
  let planes: Planes = {}
  let spare: ArrayBuffer[] = []
  function read(packet: ForcePacket): ForceFrame {
    const {reset, width, height, material, radiusM, gravityMps2, heatScaleK, revision, shore, air} = packet
    if (!Number.isSafeInteger(packet.sequence) || packet.sequence <= sequence ||
        (!reset && (!current || packet.sequence !== sequence + 1))) {
      throw Error('Force frame out of sequence')
    }
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 ||
        (!reset && (width !== current?.width || height !== current.height))) {
      throw RangeError('Invalid force grid dimensions')
    }
    // A delta must carry every plane of a changed quantity. In particular,
    // never combine a new wave surface with the previous depths or currents.
    const n = width * height
    const prev = reset ? undefined : current
    const r = prev?.revision
    const next = {...(prev && planes), ...packet.planes}
    function get(key: Channel, changed: boolean): Float32Array {
      const a = changed ? packet.planes[key] : next[key]
      if (!(a instanceof Float32Array) || a.length !== n) throw RangeError('Missing force plane: ' + key)
      return a
    }
    const wind = r?.wind !== revision.wind, wave = r?.wave !== revision.wave
    const terrain = r?.terrain !== revision.terrain
    const advected = prev?.transport?.revision !== air?.revision
    const transport = air && {width, height, ...air, east: get('east', advected), north: get('north', advected)}
    const frame: ForceFrame = {
      width, height, material, radiusM, gravityMps2, heatScaleK, revision,
      heightDelta: get('heightDelta', terrain),
      groundElevationM: (prev?.groundElevationM || next.groundElevationM) && get('groundElevationM', terrain),
      waterDatumM: (prev?.waterDatumM || next.waterDatumM) && get('waterDatumM', reset),
      wave: get('wave', wave), water: get('water', wave),
      // Under a selection the packet says which planes the frame has; a plane switched on arrives in this packet.
      waterSpeedMps: packet.currents ? packet.currents.speed ? get('waterSpeedMps', wave) : undefined
        : (prev?.waterSpeedMps || next.waterSpeedMps) && get('waterSpeedMps', wave),
      waterJumpMps: packet.currents ? packet.currents.jump ? get('waterJumpMps', wave) : undefined
        : (prev?.waterJumpMps || next.waterJumpMps) && get('waterJumpMps', wave),
      heat: get('heat', r?.heat !== revision.heat), shake: get('shake', r?.shake !== revision.shake),
      windEast: get('windEast', wind), windNorth: get('windNorth', wind),
      shoreline: shore && {...shore, cells: get('shore', prev?.shoreline?.revision !== shore.revision)}, transport,
    }
    // Planes the publisher stopped sending leave the frame and are handed back.
    if (packet.currents && !frame.waterSpeedMps) delete next.waterSpeedMps
    if (packet.currents && !frame.waterJumpMps) delete next.waterJumpMps
    for (const key of Object.keys(planes) as Channel[]) {
      const old = planes[key]!
      if (old !== next[key] && old.length === n && spare.length < MAX_PLANES) spare.push(old.buffer as ArrayBuffer)
    }
    planes = next
    sequence = packet.sequence
    if (reset || !current) current = frame
    else {
      if (transport && current.transport) Object.assign(frame, {transport: Object.assign(current.transport, transport)})
      Object.assign(current, frame)
    }
    return current
  }
  return {
    read,
    recycle() {const out = spare; spare = []; return out},
    get frame() {return current},
  }
}
