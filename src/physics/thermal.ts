// Heat (layer: physics): lumped nodes with a heat capacity, conduction along links, convection and radiation to an
// environment at a fixed temperature. Backward Euler (unconditionally stable) with the radiation linearised about the
// temperature at the start of each step; the system is solved by conjugate gradients in the kernel. Fixed nodes keep
// their temperature (a heat sink).
import {HEAT_EDGE_IN, HEAT_NODE_IN, OP_THERMAL, THERMAL_HEADER} from './contract'
import {runPhysics, type PhysicsBackend} from './kernel'
import type {Material} from './materials'

export interface ThermalNode {
  heatCapacityJpK: number
  temperatureK: number
  /** Heat put in (W): waste heat of thrusters, field dissipation… */
  powerW?: number
  /** h A to the environment (W/K). */
  convectionWpK?: number
  /** Emissivity × radiating area (m²). */
  emissivityAreaM2?: number
  fixed?: boolean
}
export interface ThermalLink {a: number; b: number; conductanceWpK: number}

export function stepThermal(problem: {nodes: readonly ThermalNode[]; links?: readonly ThermalLink[]; environmentK: number; dtS: number; steps?: number; tolerance?: number},
  options: {backend?: PhysicsBackend} = {}): {temperaturesK: number[]; heatToEnvironmentJ: number} {
  const {nodes, links = []} = problem, steps = problem.steps ?? 1
  if (!(problem.dtS > 0) || !Number.isSafeInteger(steps) || steps < 0 || !(problem.environmentK >= 0)) throw new RangeError('Invalid thermal step')
  const input = new Float64Array(1 + THERMAL_HEADER + nodes.length * HEAT_NODE_IN + links.length * HEAT_EDGE_IN)
  input.set([OP_THERMAL, nodes.length, links.length, problem.dtS, steps, problem.environmentK, problem.tolerance ?? 1e-12, Math.max(50, 4 * nodes.length)])
  let o = 1 + THERMAL_HEADER
  nodes.forEach((n, i) => {
    const v = [n.heatCapacityJpK, n.temperatureK, n.powerW ?? 0, n.convectionWpK ?? 0, n.emissivityAreaM2 ?? 0, n.fixed ? 1 : 0]
    if (!v.every(Number.isFinite) || !(n.heatCapacityJpK > 0) || !(n.temperatureK >= 0)) throw new RangeError('Invalid thermal node ' + i)
    input.set(v, o); o += HEAT_NODE_IN
  })
  links.forEach((l, i) => {
    if (!(l.conductanceWpK >= 0) || l.a === l.b || !(l.a >= 0 && l.a < nodes.length && l.b >= 0 && l.b < nodes.length)) throw new RangeError('Invalid thermal link ' + i)
    input.set([l.a, l.b, l.conductanceWpK], o); o += HEAT_EDGE_IN
  })
  const r = runPhysics(input, options.backend)
  return {temperaturesK: Array.from(r.subarray(0, nodes.length)), heatToEnvironmentJ: r[nodes.length]}
}

/** Heat capacity of a mass of material (J/K). */
export const heatCapacity = (m: Material, massKg: number) => m.specificHeatJpkgK * massKg
/** Conductance of a bar of material: k A / L (W/K). */
export const conductance = (m: Material, areaM2: number, lengthM: number) => m.conductivityWpmK * areaM2 / lengthM
/** Thermal energy above a reference temperature (J), for energy balances. */
export const thermalEnergy = (nodes: readonly ThermalNode[], temperaturesK: readonly number[], referenceK = 0) =>
  nodes.reduce((sum, n, i) => sum + n.heatCapacityJpK * (temperaturesK[i] - referenceK), 0)
