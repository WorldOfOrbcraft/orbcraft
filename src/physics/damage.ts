// Damage, fatigue and permanent deformation of connections (layer: authored rules on physics loads).
//
// Demand: the larger of |axial stress| / yield and |shear stress| / (shear ratio × yield), both at the connection's
// temperature. Past yield, a share (`plasticity`) of the elastic stretch beyond the yield point stays as a permanent
// offset (fed back to solveLoads as initial strain and to permanentShape), and health drops by `overloadDamage` per
// unit of excess demand. At the ultimate stress the connection breaks. Fatigue: half cycles of the axial stress are
// counted between turning points and summed by Miner's rule against the material's S–N curve; a sum of 1 breaks it.
// A field's relief (field.ts) is taken off the demand here, once, and nowhere else.
import type {Vec3} from './contract'
import type {EdgeLoad} from './loads'
import {add, scale} from './math'
import {cyclesToFailure, getMaterial, ultimateAt, yieldAt, type Material} from './materials'

export interface ConnectionState {
  health: number
  plasticOffsetM: Vec3
  /** Miner's sum. */
  fatigue: number
  /** Last turning point and current value of the axial stress (Pa), and its direction (1 up, −1 down, 0 unknown). */
  turnPa: number
  stressPa: number
  trend: number
  broken: boolean
}
export const freshConnection = (): ConnectionState => ({health: 1, plasticOffsetM: [0, 0, 0], fatigue: 0, turnPa: 0, stressPa: 0, trend: 0, broken: false})

export interface ConnectionLoad {
  load: EdgeLoad
  areaM2: number
  material: string | Material
  /** Unit direction a → b (frame of the load solve), and the spring stiffnesses used there. */
  axis: Vec3
  axialStiffnessNpm: number
  shearStiffnessNpm: number
  temperatureK?: number
}
const material = (m: string | Material) => typeof m === 'string' ? getMaterial(m) : m

export function connectionDemand(c: ConnectionLoad): number {
  const m = material(c.material), y = yieldAt(m, c.temperatureK)
  if (!(y > 0)) return Infinity
  return Math.max(Math.abs(c.load.axialN) / c.areaM2 / y, c.load.shearMagnitudeN / c.areaM2 / (m.shearYieldRatio * y))
}

export type DamageEvent = {edge: number; kind: 'yield' | 'break' | 'fatigue'}

/** New states after one load case. `relief[i]`: demand a field carries at connection i. Inputs are not modified. */
export function updateConnections(states: readonly ConnectionState[], loads: readonly ConnectionLoad[],
  options: {relief?: readonly number[]; overloadDamage?: number} = {}): {states: ConnectionState[]; events: DamageEvent[]} {
  const events: DamageEvent[] = [], k = options.overloadDamage ?? 0.25
  const next = states.map((s, i): ConnectionState => {
    if (s.broken) return {...s, plasticOffsetM: [...s.plasticOffsetM] as Vec3}
    const c = loads[i], m = material(c.material)
    const demand = connectionDemand(c), carried = demand - Math.max(0, Math.min(options.relief?.[i] ?? 0, demand))
    const f = demand > 0 ? carried / demand : 0
    const out: ConnectionState = {...s, plasticOffsetM: [...s.plasticOffsetM] as Vec3}
    // Fatigue: a reversal closes a half cycle from the previous turning point.
    const sigma = c.load.axialN * f / c.areaM2, change = sigma - s.stressPa
    const dir = Math.abs(change) > 1e-9 * m.yieldStrengthPa ? Math.sign(change) : 0
    if (dir && s.trend && dir !== s.trend) {
      const amplitude = Math.abs(s.stressPa - s.turnPa) / 2
      out.fatigue += 0.5 / cyclesToFailure(m, amplitude)
      out.turnPa = s.stressPa
    }
    if (dir) out.trend = dir
    out.stressPa = sigma
    if (carried > 1) {
      const elastic = add(scale(c.axis, c.load.axialN * f / c.axialStiffnessNpm), scale(c.load.shearN, f / c.shearStiffnessNpm))
      out.plasticOffsetM = add(out.plasticOffsetM, scale(elastic, (1 - 1 / carried) * m.plasticity))
      out.health = Math.max(0, out.health - k * (carried - 1))
      events.push({edge: i, kind: 'yield'})
    }
    const y = yieldAt(m, c.temperatureK)
    if (carried * y >= ultimateAt(m, c.temperatureK) || out.health <= 0) {out.broken = true; out.health = 0; events.push({edge: i, kind: 'break'})}
    else if (out.fatigue >= 1) {out.broken = true; out.health = 0; events.push({edge: i, kind: 'fatigue'})}
    return out
  })
  return {states: next, events}
}
