// The load-bearing connection graph and splitting a body when connections break (layer: physics).
//
// A rigid body made of parts splits along the components of its remaining connections. Each piece keeps the old
// body's velocity field: its centre moves at v + ω × (c_i − c) and it spins at ω. That is the same motion of the same
// mass, so mass, linear momentum and angular momentum are conserved exactly (up to rounding).
import type {Sym3, Vec3} from './contract'
import {massPropertiesTs, type MassPart} from './mass'
import {add, cross, rotate, sub} from './math'
import type {RigidBody} from './rigid'
import {components, type GraphEdge} from './components'

export {components, type GraphEdge} from './components'

/** Nodes reachable from `root` over the kept edges. */
export function reachable(root: number, nodeCount: number, edges: readonly GraphEdge[], keep?: (edge: GraphEdge, index: number) => boolean): Set<number> {
  const label = components(nodeCount, edges, keep), out = new Set<number>()
  for (let i = 0; i < nodeCount; i++) if (label[i] === label[root]) out.add(i)
  return out
}

export interface SplitPiece {
  body: RigidBody
  /** Indices of the parts in this piece. */
  parts: number[]
  /** Body-frame offset of the new centre from the old one: part positions in the piece's frame are old ones minus this. */
  shiftM: Vec3
}

/**
 * Split a rigid body whose parts (positions in its body frame, relative to its centre of mass) fall into the groups
 * `label[part]`. Each piece keeps the orientation and velocity field of the original.
 */
export function splitBody(body: RigidBody, parts: readonly MassPart[], label: ArrayLike<number>): SplitPiece[] {
  const groups = new Map<number, number[]>()
  for (let i = 0; i < parts.length; i++) {
    const g = label[i]
    if (!groups.has(g)) groups.set(g, [])
    groups.get(g)!.push(i)
  }
  return [...groups.values()].map(members => {
    const mp = massPropertiesTs(members.map(i => parts[i]))
    const offset = rotate(body.orientation, mp.centreM)
    return {
      parts: members, shiftM: mp.centreM,
      body: {...body, massKg: mp.massKg, inertia: mp.inertia as Sym3, positionM: add(body.positionM, offset),
        velocityMps: add(body.velocityMps, cross(body.angularVelocityRps, offset)), angularVelocityRps: [...body.angularVelocityRps] as Vec3,
        orientation: [...body.orientation] as typeof body.orientation},
    }
  })
}

/** Part positions relative to a new centre (for the pieces of splitBody). */
export function shiftParts(parts: readonly MassPart[], shiftM: Vec3): MassPart[] {
  return parts.map(p => ({...p, positionM: sub(p.positionM, shiftM)}))
}
