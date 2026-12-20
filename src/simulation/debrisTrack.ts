/** A tracked body: mass, position and velocity in one unit system; `z`/`vz` default to 0 (planar worlds). */
export interface TrackedPiece {id:number,mass:number,x:number,y:number,z?:number,vx:number,vy:number,vz?:number}
/** The live world as the track reads it: the clock and the list of pieces (not mutated). */
export interface TrackedWorld {time:number,pieces:readonly TrackedPiece[]}

export type TrackPoint = {x:number,y:number,z?:number}
export type PiecesTrack = (time:number) => TrackPoint|undefined
type Vector = {x:number,y:number,z:number}
const finite = (...values:number[]) => values.every(Number.isFinite)

/** Trajectory of a breakup for impact debris: the centre of mass
 * of the pieces it made that still exist, read from the live world, so a breaking shell curves with the orbit instead
 * of drifting in a straight line. The debris asks for the shell's birth once, in the frame that detected the breakup,
 * and afterwards for the current time; a time other than the world's own is extrapolated with the pieces' common
 * velocity, which is the solver's straight drift inside a step. Undefined once every piece is gone.
 *
 * Render-only state, kept per track: the slots of the tracked pieces in the world's list (one pass instead of a scan
 * of every piece per query, with the sums in the same order, so the result is bit for bit the plain scan), and the
 * continuity offset below. A piece that is absorbed or ejected no longer makes the centre jump: the track is carried
 * over from where it was, then follows what is left. Going back in time, or a piece coming back, drops the offset and
 * answers the true centre again. A piece with a non-finite coordinate or no mass is left out of every sum. */
export function piecesTrack(world:()=>TrackedWorld,ids:readonly number[]):PiecesTrack {
  const wanted = [...new Set(ids)]
  const known = new Set(wanted)
  // Slots of the tracked pieces in `pieces`, ascending (the plain scan's order), valid while the list is unchanged.
  let slotList:readonly TrackedPiece[]|undefined,slotLength = 0,slotTime = -Infinity
  let slots:number[] = [],slotIds:number[] = []
  const locate = (pieces:readonly TrackedPiece[],time:number) => {
    if (slotList === pieces && slotLength === pieces.length && time >= slotTime &&
      slots.every((s,k) => pieces[s]?.id === slotIds[k])) { slotTime = time; return }
    slots = [];slotIds = []
    for (let i = 0; i < pieces.length; i++) if (known.has(pieces[i].id)) { slots.push(i);slotIds.push(pieces[i].id) }
    slotList = pieces;slotLength = pieces.length;slotTime = time
  }
  // The last answer: its time, output and common velocity, and the ids it was made of.
  let last:{time:number,at:Vector,velocity:Vector,ids:readonly number[],sum:number}|undefined
  let offset:Vector = {x:0,y:0,z:0}
  return (time:number):TrackPoint|undefined => {
    const data = world()
    locate(data.pieces,data.time)
    let m = 0, x = 0, y = 0, z = 0, vx = 0, vy = 0, vz = 0
    const present:number[] = []
    let sum = 0
    for (const s of slots) {
      const p = data.pieces[s]
      const pz = p.z ?? 0,pvz = p.vz ?? 0
      if (!finite(p.mass,p.x,p.y,pz,p.vx,p.vy,pvz) || !(p.mass > 0)) continue
      m += p.mass; x += p.mass*p.x; y += p.mass*p.y; z += p.mass*pz
      vx += p.mass*p.vx; vy += p.mass*p.vy; vz += p.mass*pvz
      present.push(p.id);sum += p.id
    }
    if (!(m > 0)) return
    const dt = Number.isFinite(time) ? time-data.time : 0
    const raw = {x:(x+vx*dt)/m,y:(y+vy*dt)/m,z:(z+vz*dt)/m}
    const when = Number.isFinite(time) ? time : data.time
    if (last && (last.ids.length !== present.length || last.sum !== sum)) {
      const kept = new Set(last.ids)
      // Forward in time and only pieces lost: carry on from the previous answer. Otherwise the true centre.
      if (when >= last.time && present.length < last.ids.length && present.every(id => kept.has(id))) {
        const ahead = when-last.time
        offset = {x:last.at.x+last.velocity.x*ahead-raw.x,y:last.at.y+last.velocity.y*ahead-raw.y,z:last.at.z+last.velocity.z*ahead-raw.z}
      } else offset = {x:0,y:0,z:0}
    }
    const at = {x:raw.x+offset.x,y:raw.y+offset.y,z:raw.z+offset.z}
    last = {time:when,at,velocity:{x:vx/m,y:vy/m,z:vz/m},ids:present,sum}
    return at
  }
}
