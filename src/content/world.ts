import {EARTH_RADIUS_M} from '../core/physicalConstants'
import {centralAngle} from '../core/sphereMath'
import type {LonLat} from '../core/types'
import {earthTimeSystem, timeSystemOf} from './calendar'
import {createRegistry, type ContentProfile, type ContentRegistry} from './registry'
import {coreProfile, deepTimeProfile, humanHistoryProfile} from './profiles'
import type {ChronoScale, ContentPack, LocalizedText, TimeAxis, TimeSystem, WorldFrame} from './types'

/**
 * A world is the unit every site instantiates: its frames (where things are), its time system
 * (when they are), its vocabulary registry (what they are) and optional chrono scales. Earth
 * history, deep time and fictional settings are all worlds; none of them carries records.
 */
export interface WorldDefinition {
  id: string
  title: LocalizedText
  nature: 'earth' | 'fictional'
  frames: readonly WorldFrame[]
  /** Frame used when a record names none. */
  primaryFrame: string
  time: TimeSystem
  registry: ContentRegistry
  scales?: readonly ChronoScale[]
  /** Statement shown with the world, e.g. a fan-project disclaimer. */
  notice?: LocalizedText
}
export interface WorldOptions {
  id: string
  title: LocalizedText
  nature?: 'earth' | 'fictional'
  frames: readonly WorldFrame[]
  primaryFrame?: string
  time?: TimeSystem | TimeAxis
  profiles: readonly ContentProfile[]
  /** Accept types, kinds and roles missing from the profiles. */
  open?: boolean
  scales?: readonly ChronoScale[]
  notice?: LocalizedText
}

export function defineWorld(options: WorldOptions): WorldDefinition {
  if (!options.frames.length) throw new RangeError('A world needs at least one frame')
  const ids = new Set<string>()
  for (const frame of options.frames) {
    if (ids.has(frame.id)) throw new RangeError(`Duplicate frame ${frame.id}`)
    ids.add(frame.id)
    if (frame.shape === 'sphere' && frame.radiusStatus !== 'unknown' && !(frame.radiusM! > 0)) throw new RangeError(`Sphere frame ${frame.id} needs a positive radiusM or radiusStatus 'unknown'`)
    if (frame.shape === 'sphere' && frame.radiusStatus === 'unknown' && frame.radiusM !== undefined) throw new RangeError(`Sphere frame ${frame.id} has radiusStatus 'unknown' but a radiusM`)
    if (frame.shape === 'inertial' && !(frame.center && frame.axes)) throw new RangeError(`Inertial frame ${frame.id} needs a center and axes`)
    if (frame.shape === 'plane' && !(frame.extent && frame.extent[2] > frame.extent[0] && frame.extent[3] > frame.extent[1])) throw new RangeError(`Plane frame ${frame.id} needs an extent [west, south, east, north]`)
    if (frame.shape === 'schematic' && (frame.nature !== 'illustrative' || frame.radiusM !== undefined)) throw new RangeError(`Schematic frame ${frame.id} is illustrative and has no radiusM`)
  }
  for (const frame of options.frames) if (frame.parent && !ids.has(frame.parent.frame)) throw new RangeError(`Frame ${frame.id} names unknown parent ${frame.parent.frame}`)
  const primaryFrame = options.primaryFrame ?? options.frames[0].id
  if (!ids.has(primaryFrame)) throw new RangeError(`Unknown primary frame ${primaryFrame}`)
  return {
    id: options.id, title: options.title, nature: options.nature ?? 'fictional', frames: options.frames, primaryFrame,
    time: timeSystemOf(options.time ?? earthTimeSystem), registry: createRegistry(options.profiles, {open: options.open}),
    scales: options.scales, notice: options.notice,
  }
}

/** Mean Earth radius (IUGG), metres. */
export {EARTH_RADIUS_M}
export const earthFrame: WorldFrame = {id: 'earth', label: {en: 'Earth (present-day coordinates)', zh: '地球（现代坐标）'}, shape: 'sphere', radiusM: EARTH_RADIUS_M, nature: 'measured'}

/**
 * Earth as a world instance. Homo uses the human-history profile, Evo the deep-time profile;
 * both share the frame and time system, so their packs merge without conversion.
 */
export function earthWorld(options: {id?: string; title?: LocalizedText; profiles?: readonly ContentProfile[]; scales?: readonly ChronoScale[]; open?: boolean; frames?: readonly WorldFrame[]} = {}): WorldDefinition {
  return defineWorld({
    id: options.id ?? 'earth', title: options.title ?? {en: 'Earth', zh: '地球'}, nature: 'earth',
    frames: [earthFrame, ...(options.frames ?? [])], primaryFrame: 'earth', time: earthTimeSystem,
    profiles: options.profiles ?? [coreProfile, deepTimeProfile, humanHistoryProfile], scales: options.scales, open: options.open,
  })
}

export function frameOf(world: WorldDefinition, id: string | undefined): WorldFrame | undefined {
  return world.frames.find(f => f.id === (id ?? world.primaryFrame))
}
/** Surface radius in metres, or undefined when the frame is not a sphere or the radius is unknown. */
export function frameRadiusM(frame: WorldFrame): number | undefined {
  return frame.shape === 'sphere' && frame.radiusStatus !== 'unknown' ? frame.radiusM : undefined
}
/** Ground distance in metres between two positions of a frame; throws when the frame has no metric scale. */
export function frameDistanceM(frame: WorldFrame, a: LonLat, b: LonLat, metresPerUnit?: number): number {
  if (frame.shape === 'schematic') throw new RangeError(`Frame ${frame.id} is schematic: it has no distances`)
  if (frame.shape === 'plane') {
    if (!(metresPerUnit! > 0)) throw new RangeError(`Plane frame ${frame.id}: pass metresPerUnit for distances`)
    return Math.hypot(b[0] - a[0], b[1] - a[1]) * metresPerUnit!
  }
  const radius = frameRadiusM(frame)
  if (radius === undefined) throw new RangeError(`Frame ${frame.id} has no known surface radius`)
  return centralAngle(a, b) * radius
}

/** The world's frames and time system as pack fields, so a pack is self-describing. */
export function worldPackFields(world: WorldDefinition): Pick<ContentPack, 'world' | 'frames' | 'timeAxis'> {
  return {world: world.id, frames: [...world.frames], timeAxis: {kind: 'system', system: world.time}}
}
