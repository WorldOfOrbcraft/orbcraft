import {AgentFault, record, type AgentData} from './contracts'
import {prepareSystem} from './system'

function identities(initialBodies:unknown) {
  if (!Array.isArray(initialBodies)) throw new AgentFault('invalid_input','Expected initial bodies')
  const originals = new Map<number, {name: string; color: string}>()
  const names = new Set<string>()
  for (const value of initialBodies) {
    record(value, 'initial body')
    if (!Number.isSafeInteger(value.id) || (value.id as number) < 0 || typeof value.name !== 'string' ||
        !value.name.trim() || value.name.length > 96 || names.has(value.name) ||
        typeof value.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(value.color) || originals.has(value.id as number))
      throw new AgentFault('invalid_input', 'Invalid collision initial body identity')
    originals.set(value.id as number, {name: value.name, color: value.color})
    names.add(value.name)
  }
  return (id:number, replacement=false) => {
    let identity = replacement ? undefined : originals.get(id)
    if (!identity) {
      const base = replacement ? `Merged ${id}` : `Fragment ${id}`
      let name = base, suffix = 1
      while (names.has(name)) name = `${base} (${suffix++})`
      names.add(name)
      const color = '#' + ((Math.imul(id, 0x9e3779b1) >>> 8) & 0xffffff).toString(16).padStart(6, '0')
      identity = {name, color: originals.get(id)?.color ?? color}
    }
    return identity
  }
}

/** Convert one physical snapshot to a stationary, renderable system scene. */
export function collisionFrame(snapshot: unknown, initialBodies: unknown, span: unknown, profile: unknown): AgentData {
  record(snapshot, 'collision snapshot')
  if (!Array.isArray(snapshot.bodies)) throw new AgentFault('invalid_input','Expected snapshot bodies')
  const identify = identities(initialBodies)
  const ids = new Set<number>()
  const bodies = snapshot.bodies.map((value: unknown) => {
    record(value, 'snapshot body')
    if (!Number.isSafeInteger(value.id) || (value.id as number) < 0 || ids.has(value.id as number))
      throw new AgentFault('invalid_input', 'Invalid collision snapshot body id')
    const id = value.id as number
    ids.add(id)
    const identity = identify(id)
    return {...identity, radius: value.radius, x: value.x, y: value.y, z: value.z, vx: 0, vy: 0, vz: 0}
  })
  const scene = {profile, span, bodies}
  // Reuse the authoritative system limits; never discard unrenderable bodies.
  prepareSystem(scene)
  return scene
}

type Sample = [number,number,number,number]
type Life = {name:string;color:string;radius:number;startS:number;endS?:number;track:Sample[]}

type State = {id:number;radius:number;x:number;y:number;z:number}
type Contact = {timeS:number;beforeSample:number;kind:string;incoming:State[];outgoing:State[];fragments:State[]}

// Float32 is the time resolution shared with GLB. A later state at the
// same representable instant replaces the earlier one, never a duplicate key.
function key(life:Life,t:number,{x,y,z}:State) {
  const track = life.track, last = track[track.length-1]
  if (last && Math.fround(last[0]) === Math.fround(t)) {
    last[1]=x; last[2]=y; last[3]=z
  } else track.push([t,x,y,z])
}

/** Merge the ordered contact log and snapshots in a single pass. */
export function collisionPlayback(snapshots:unknown[],summary:AgentData,span:unknown):AgentData {
  const identify = identities(summary.initialBodies)
  const fps = 24, stride = Math.max(1,Math.round(4*fps/snapshots.length))
  const duration = snapshots.length*stride/fps
  const lastTime = (snapshots.length-1)*stride/fps
  const events = summary.events as Contact[]
  const bodies:Life[] = []
  const live = new Map<number,Life>()
  function begin(state:State,t:number,merged=false) {
    const life:Life = {...identify(state.id,merged),radius:state.radius,startS:t,track:[]}
    live.set(state.id,life)
    bodies.push(life)
    key(life,t,state)
  }
  function current(id:number) {
    const life = live.get(id)
    if (!life) throw new AgentFault('invalid_input','Collision recording has inconsistent body identities')
    return life
  }
  let next = 0
  for (const [i,raw] of snapshots.entries()) {
    const t = i*stride/fps
    const snapshot = raw as {timeS:number;bodies:State[]}
    if (!i) {
      for (const state of snapshot.bodies) begin(state,0)
      continue
    }
    // A contact at the start of a step can share the previous sample's
    // timestamp. Respect solver order even when the two times round alike.
    while (next < events.length && events[next].beforeSample === i) {
      const e = events[next]
      const at = e.timeS/(summary.durationS as number)*lastTime
      const time = Math.min(t,Math.max((i-1)*stride/fps,at))
      for (const state of e.incoming) {
        const life = current(state.id)
        key(life,time,state)
        if (e.kind !== 'bounce') {
          life.endS = time
          live.delete(state.id)
        }
      }
      if (e.kind === 'bounce') {
        for (const state of e.outgoing) key(current(state.id),time,state)
      } else {
        for (const state of e.kind === 'merge' ? e.outgoing : e.fragments)
          begin(state,time,e.kind === 'merge')
      }
      next++
    }
    for (const state of snapshot.bodies) key(current(state.id),t,state)
  }
  // Coincident contacts can consume an intermediate product immediately.
  // Such products remain in the event log but have no display interval.
  const visible = bodies.filter(b=>b.endS===undefined || Math.fround(b.startS)<Math.fround(b.endS))
  if (visible.length > 64)
    throw new AgentFault('invalid_input','Playback exceeds 64 body lifetimes. Select a single sample instead.')
  for (const {track} of live.values()) {
    const [,x,y,z] = track[track.length-1]
    track.push([duration,x,y,z])
  }
  return {profile:summary.profile,span,bodies:visible,duration,fps}
}
