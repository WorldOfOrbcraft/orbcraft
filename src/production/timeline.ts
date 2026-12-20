import type {Recipe, Shot} from './recipe'
import type {ProductionRegistry} from './plugins'
import {rigShot} from './camera'

/** Fraction of the clip. Longitudes are unwrapped, so 0 to 360 is a full eastward orbit. */
export interface CameraKey extends Shot {
  at: number
  easing?: 'linear' | 'smooth'
}

export function validatePath(path: readonly CameraKey[]): CameraKey[] {
  if (!Array.isArray(path) || path.length < 2 || path.length > 1024 || path[0]?.at !== 0 || path.at(-1)?.at !== 1)
    throw RangeError('Camera path must start at 0 and end at 1')
  return path.map((key: CameraKey,i) => {
    if (!key || ![key.at,key.longitude,key.latitude,key.fill].every(Number.isFinite) ||
        (i > 0 && key.at <= path[i-1].at) || Math.abs(key.latitude) > 90 || Math.abs(key.longitude) > 36000 ||
        key.fill < .05 || key.fill > 1 || (key.easing !== undefined && !['linear','smooth'].includes(key.easing)))
      throw RangeError('Invalid camera key at '+i)
    return {...key}
  })
}

export function frameCount(r: Pick<Recipe,'fps'|'seconds'>) {return Math.max(1, Math.round(r.fps*r.seconds))}

/** Built-in `turntable` camera: orbit `turns` times from the recipe's longitude. */
export function turntableShot(r: Recipe, frame: number, count: number): Shot {
  return {longitude:r.longitude+360*r.turns*frame/count, latitude:r.latitude, fill:r.fill}
}
/** Built-in `path` camera: keyframes with linear or smoothstep easing; turntable without keys. */
export function pathShot(r: Recipe, frame: number, count: number): Shot {
  const path = r.path
  if (!path) return turntableShot(r,frame,count)
  const t = frame/Math.max(1,count-1)
  let end = 1
  while (path[end].at < t) end++
  const a = path[end-1], b = path[end]
  const u = (t-a.at)/(b.at-a.at), s = a.easing === 'smooth' ? u*u*(3-2*u) : u
  return {longitude:a.longitude+(b.longitude-a.longitude)*s, latitude:a.latitude+(b.latitude-a.latitude)*s, fill:a.fill+(b.fill-a.fill)*s}
}

/** Built-in `rig` camera: the recipe's camera rig at the frame's time; turntable without a rig. */
export function rigFrameShot(r: Recipe, frame: number, count: number): Shot {
  return r.rig ? rigShot(r.rig, frame/r.fps) : turntableShot(r,frame,count)
}

/** Camera id for a recipe: an explicit `camera`, else `rig`, else `path` when keyframes exist, else `turntable`. */
export function cameraOf(r: Recipe) {return r.camera ?? (r.rig ? 'rig' : r.path ? 'path' : 'turntable')}

/**
 * Shot for one frame. Built-in cameras need no registry; other ids resolve through `plugins`
 * (the scene's registry), so callers that never use custom cameras do not load the registry.
 */
export function shotAt(r: Recipe, frame: number, plugins?: ProductionRegistry): Shot {
  const count = frameCount(r)
  if (!Number.isInteger(frame) || frame < 0 || frame >= count) throw RangeError('Frame outside timeline')
  const id = cameraOf(r)
  const custom = plugins?.get('camera',id)
  if (!custom && id !== 'path' && id !== 'turntable' && id !== 'rig') throw Error('Unknown camera: '+id)
  const shot = custom ? custom.shot(r,frame,count) : id === 'path' ? pathShot(r,frame,count) : id === 'rig' ? rigFrameShot(r,frame,count) : turntableShot(r,frame,count)
  if (![shot.longitude,shot.latitude,shot.fill].every(Number.isFinite) || Math.abs(shot.latitude) > 90 || shot.fill < .05 || shot.fill > 1)
    throw RangeError('Invalid camera shot at frame '+frame)
  return shot
}
