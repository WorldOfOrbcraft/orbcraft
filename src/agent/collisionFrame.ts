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

/** Internal solver snapshots only. Give every sample at least one output frame. */
export function collisionPlayback(snapshots:unknown[],initialBodies:unknown,span:unknown,profile:unknown):AgentData {
  const identify = identities(initialBodies)
  const fps = 24, stride = Math.max(1,Math.round(4*fps/snapshots.length))
  const duration = snapshots.length*stride/fps
  const bodies:Life[] = []
  const live = new Map<number,Life>()
  const seen = new Set<number>()
  for (const [i,raw] of snapshots.entries()) {
    const t = i*stride/fps
    const snapshot = raw as {bodies:{id:number;radius:number;x:number;y:number;z:number}[]}
    seen.clear()
    for (const {id,radius,x,y,z} of snapshot.bodies) {
      seen.add(id)
      let life = live.get(id)
      if (!life || life.radius !== radius) {
        if (bodies.length >= 64)
          throw new AgentFault('invalid_input','Playback exceeds 64 body lifetimes. Select a single sample instead.')
        if (life) life.endS = t
        life = {...identify(id,!!life),radius,startS:t,track:[]}
        if (i) life.track.push([0,x,y,z])
        live.set(id,life)
        bodies.push(life)
      }
      life.track.push([t,x,y,z])
    }
    for (const [id,life] of live) if (!seen.has(id)) {
      life.endS = t
      live.delete(id)
    }
  }
  for (const {track} of bodies) {
    const [,x,y,z] = track[track.length-1]
    track.push([duration,x,y,z])
  }
  return {profile,span,bodies,duration,fps}
}
