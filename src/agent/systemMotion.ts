import type {SystemBody} from './systemTypes'

export function activeAt(body:SystemBody,time:number) {
  return time >= (body.startS ?? 0) && (body.endS === undefined || time < body.endS)
}

/** Absolute sample times allow audio previews to truncate a clip without retiming the track. */
export function position(body:SystemBody,time:number): [number,number,number] {
  const track=body.track
  if (!track) return [body.x+time*body.vx,body.y+time*body.vy,body.z+time*body.vz]
  if (time < track[0][0]) return [track[0][1],track[0][2],track[0][3]]
  let lo=0, hi=track.length-1
  while (hi-lo>1) {
    const mid=(lo+hi)>>>1
    if (track[mid][0]<=time) lo=mid
    else hi=mid
  }
  const a=track[lo], b=track[hi]
  if (time>=b[0]) return [b[1],b[2],b[3]]
  const f=(time-a[0])/(b[0]-a[0])
  return [a[1]+f*(b[1]-a[1]),a[2]+f*(b[2]-a[2]),a[3]+f*(b[3]-a[3])]
}
