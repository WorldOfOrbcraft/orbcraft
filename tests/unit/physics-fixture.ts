// Modular machines on a 1 m grid for the physics tests and the benchmark, after DriftRelay's parts table (mass in kg,
// thrust in N). Each part is a 0.956 m cube; neighbouring cells are connected.
import {boxInertia, massProperties, type MassPart, type RigidBody, type CollisionShape, type Vec3} from '../../src/physics'

export const KINDS: Record<string, {massKg: number; thrustN: number}> = {
  core: {massKg: 4, thrustN: 0}, helm: {massKg: 0.8, thrustN: 0}, plate: {massKg: 1.5, thrustN: 0}, beam: {massKg: 0.45, thrustN: 0},
  jet: {massKg: 1.25, thrustN: 105}, field: {massKg: 1.25, thrustN: 0}, cell: {massKg: 1, thrustN: 0}, fin: {massKg: 0.65, thrustN: 0},
  leg: {massKg: 1.1, thrustN: 36}, link: {massKg: 1.15, thrustN: 0},
}
export type Cell = [number, number, number, string]
export const HALF: Vec3 = [0.478, 0.48, 0.478]

export function parts(cells: readonly Cell[]): MassPart[] {
  return cells.map(([x, y, z, k]) => ({massKg: KINDS[k].massKg, positionM: [x, y, z], inertia: boxInertia(KINDS[k].massKg, HALF)}))
}
export function edges(cells: readonly Cell[]): {a: number; b: number}[] {
  const out: {a: number; b: number}[] = []
  for (let i = 0; i < cells.length; i++) for (let j = i + 1; j < cells.length; j++) {
    const d = Math.abs(cells[i][0] - cells[j][0]) + Math.abs(cells[i][1] - cells[j][1]) + Math.abs(cells[i][2] - cells[j][2])
    if (d === 1) out.push({a: i, b: j})
  }
  return out
}
/** One rigid body of all cells, its parts relative to the centre of mass, and a box shape per part. */
export function machine(cells: readonly Cell[], at: Vec3 = [0, 0, 0], body = 0): {body: RigidBody; parts: MassPart[]; shapes: CollisionShape[]; centre: Vec3} {
  const p = parts(cells), mp = massProperties(p, {backend: 'ts'})
  const local = p.map(q => ({...q, positionM: [q.positionM[0] - mp.centreM[0], q.positionM[1] - mp.centreM[1], q.positionM[2] - mp.centreM[2]] as Vec3}))
  return {
    body: {massKg: mp.massKg, inertia: mp.inertia, positionM: [at[0] + mp.centreM[0], at[1] + mp.centreM[1], at[2] + mp.centreM[2]], orientation: [0, 0, 0, 1], velocityMps: [0, 0, 0], angularVelocityRps: [0, 0, 0]},
    parts: local, centre: mp.centreM,
    shapes: local.map(q => ({body, type: 'box' as const, positionM: q.positionM, halfExtentsM: HALF, friction: 0.28, restitution: 0.28})),
  }
}
/** A filled slab of `count` cells (core in the middle), like DriftRelay's largest build. */
export function slab(count: number): Cell[] {
  const cells: Cell[] = [[0, 0, 0, 'core']]
  const side = Math.ceil(Math.sqrt(count)) + 2
  for (let r = 1; cells.length < count; r++)
    for (let j = -r; j <= r && cells.length < count; j++) for (let i = -r; i <= r && cells.length < count; i++)
      if (Math.max(Math.abs(i), Math.abs(j)) === r && Math.abs(i) <= side) cells.push([i, j, 0, 'plate'])
  return cells
}
