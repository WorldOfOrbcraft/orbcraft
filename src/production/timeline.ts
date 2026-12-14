import type {Recipe, Shot} from './recipe'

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

export function frameCount(r: Recipe) {return Math.max(1, Math.round(r.fps*r.seconds))}

export function shotAt(r: Recipe, frame: number): Shot {
  const count = frameCount(r)
  if (!Number.isInteger(frame) || frame < 0 || frame >= count) throw RangeError('Frame outside timeline')
  if (!r.path) return {longitude:r.longitude+360*r.turns*frame/count, latitude:r.latitude, fill:r.fill}
  const t = frame/Math.max(1,count-1)
  let end = 1
  while (r.path[end].at < t) end++
  const a = r.path[end-1], b = r.path[end]
  const u = (t-a.at)/(b.at-a.at), s = a.easing === 'smooth' ? u*u*(3-2*u) : u
  return {longitude:a.longitude+(b.longitude-a.longitude)*s, latitude:a.latitude+(b.latitude-a.latitude)*s, fill:a.fill+(b.fill-a.fill)*s}
}
