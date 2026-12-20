// Phase change and thermal transport of an impact melt body, in SI units (seconds, metres, kelvin, joules, pascals).
// Separate from `cooling.ts` (single melting point, radiative cooling of one fragment): this module owns
//  - a validated three-phase material (solid, liquid, vapour) with two latent heats;
//  - a boiling point that follows pressure (Clausius–Clapeyron with a constant latent heat);
//  - a reversible specific enthalpy with a melting plateau and a boiling plateau;
//  - heat budgets across the plateaus;
//  - conduction links, a radiative boundary budget, a stable explicit timestep;
//  - a conservative conduction-graph step with an energy ledger, an inventory of stored latent heat,
//    and the quasi-static Stefan melt depth as an analytic check.
// Illustrative-grade thermodynamics: energy conservation and the Stefan–Boltzmann law are physics, the material tables are
// rounded handbook values and the constant-latent-heat boiling curve is an approximation (see `docs/impact/phase.md`).
// Inputs are never mutated; a step returns new node objects.
import {STEFAN_BOLTZMANN} from '../contract'

/** Atmospheric pressure used as the default reference of a boiling point, Pa. */
export const STANDARD_PRESSURE_PA = 101325

// ---- 1. Materials with two latent heats ------------------------------------------------------------------------------

export interface PhaseMaterialSpec {
  name?: string
  /** Specific heat of the solid, liquid and vapour, J/(kg K). */
  solidHeatCapacityJPerKgK: number
  liquidHeatCapacityJPerKgK: number
  vaporHeatCapacityJPerKgK: number
  /** Melting point, K (taken as pressure independent), and latent heat of fusion, J/kg. */
  meltingK: number
  fusionJPerKg: number
  /** One measured boiling point, K, at `boilingReferencePa` (default `STANDARD_PRESSURE_PA`). */
  boilingReferenceK: number
  boilingReferencePa?: number
  /** Latent heat of vaporisation, J/kg, held constant with temperature and pressure. */
  vaporizationJPerKg: number
  /** Specific gas constant of the vapour, R/M, J/(kg K). */
  specificGasConstantJPerKgK: number
  /** Critical temperature, K. When given, pressures whose boiling point reaches it are rejected. */
  criticalK?: number
}

export interface PhaseMaterial extends Readonly<Omit<PhaseMaterialSpec, 'name' | 'boilingReferencePa'>> {
  readonly name: string
  readonly boilingReferencePa: number
}

const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0

/** Reasons a material spec is not usable; empty when it is. Does not throw. */
export function checkPhaseMaterial(spec: PhaseMaterialSpec): string[] {
  const issues: string[] = []
  const need = (key: keyof PhaseMaterialSpec, value: unknown) => { if (!positive(value)) issues.push(`${key} must be a finite number above 0`) }
  need('solidHeatCapacityJPerKgK', spec?.solidHeatCapacityJPerKgK)
  need('liquidHeatCapacityJPerKgK', spec?.liquidHeatCapacityJPerKgK)
  need('vaporHeatCapacityJPerKgK', spec?.vaporHeatCapacityJPerKgK)
  need('meltingK', spec?.meltingK)
  need('fusionJPerKg', spec?.fusionJPerKg)
  need('boilingReferenceK', spec?.boilingReferenceK)
  need('vaporizationJPerKg', spec?.vaporizationJPerKg)
  need('specificGasConstantJPerKgK', spec?.specificGasConstantJPerKgK)
  if (spec?.boilingReferencePa !== undefined) need('boilingReferencePa', spec.boilingReferencePa)
  if (spec?.criticalK !== undefined) need('criticalK', spec.criticalK)
  if (!issues.length) {
    if (!(spec.boilingReferenceK > spec.meltingK)) issues.push('boilingReferenceK must exceed meltingK')
    if (spec.criticalK !== undefined && !(spec.criticalK > spec.boilingReferenceK)) issues.push('criticalK must exceed boilingReferenceK')
  }
  return issues
}

/** A frozen, validated copy of `spec`. Throws a `RangeError` listing every problem; use `checkPhaseMaterial` to look first. */
export function phaseMaterial(spec: PhaseMaterialSpec): PhaseMaterial {
  const issues = checkPhaseMaterial(spec)
  if (issues.length) throw new RangeError(`invalid phase material: ${issues.join('; ')}`)
  return Object.freeze({...spec, name: spec.name ?? 'material', boilingReferencePa: spec.boilingReferencePa ?? STANDARD_PRESSURE_PA})
}

/** Water: rounded handbook values (ice 2.09, liquid 4.186, steam 2.01 kJ/(kg K); fusion 333.55 kJ/kg at 273.15 K;
 * vaporisation 2.256 MJ/kg at 373.15 K, 101325 Pa; R/M = 461.5 J/(kg K); critical point 647.096 K). Not an equation of state. */
export const WATER_PHASE: PhaseMaterial = /* @__PURE__ */ phaseMaterial({
  name: 'water', solidHeatCapacityJPerKgK: 2090, liquidHeatCapacityJPerKgK: 4186, vaporHeatCapacityJPerKgK: 2010,
  meltingK: 273.15, fusionJPerKg: 333550, boilingReferenceK: 373.15, boilingReferencePa: STANDARD_PRESSURE_PA,
  vaporizationJPerKg: 2.256e6, specificGasConstantJPerKgK: 461.5, criticalK: 647.096
})

// ---- 2. Pressure-dependent boiling -----------------------------------------------------------------------------------

/** Boiling point, K, at `pressurePa` from the integrated Clausius–Clapeyron relation with constant latent heat:
 * 1/Tb = 1/T0 − (R/M)/L · ln(P/P0). NaN for a non-positive or non-finite pressure; Infinity when the formula has no
 * finite root (very high pressure). Exact at the reference point. */
export function boilingPoint(material: PhaseMaterial, pressurePa: number = material.boilingReferencePa): number {
  if (!positive(pressurePa)) return NaN
  const inverse = 1 / material.boilingReferenceK - material.specificGasConstantJPerKgK / material.vaporizationJPerKg * Math.log(pressurePa / material.boilingReferencePa)
  return inverse > 0 ? 1 / inverse : Infinity
}

/** Saturation pressure, Pa, at `temperatureK`: the inverse of `boilingPoint`. NaN for a non-positive temperature. */
export function vaporPressure(material: PhaseMaterial, temperatureK: number): number {
  if (!positive(temperatureK)) return NaN
  return material.boilingReferencePa * Math.exp(material.vaporizationJPerKg / material.specificGasConstantJPerKgK * (1 / material.boilingReferenceK - 1 / temperatureK))
}

/** Pressures, Pa, for which a liquid exists in this model: above the saturation pressure at the melting point (below it the
 * liquid range vanishes and sublimation, not modelled, takes over) and below the saturation pressure at `criticalK`
 * (Infinity when no critical temperature is given). Bounds are exclusive. */
export function pressureRange(material: PhaseMaterial): {minPa: number, maxPa: number} {
  return {minPa: vaporPressure(material, material.meltingK), maxPa: material.criticalK === undefined ? Infinity : vaporPressure(material, material.criticalK)}
}

// ---- 3. Reversible enthalpy with two plateaus ------------------------------------------------------------------------

/** Enthalpy landmarks and plateau temperatures of one material at one pressure. Specific enthalpy h is counted from solid at
 * the melting point (h = 0), so cold solid is negative. */
export interface PhaseThresholds {
  pressurePa: number
  meltK: number
  boilK: number
  /** h at the end of the melting plateau (= fusion heat), start of boiling plateau and end of boiling plateau, J/kg. */
  meltEndJPerKg: number
  boilStartJPerKg: number
  boilEndJPerKg: number
}

/** Landmarks at `pressurePa`. Throws a `RangeError` outside `pressureRange` (no liquid, or supercritical). */
export function phaseThresholds(material: PhaseMaterial, pressurePa: number = material.boilingReferencePa): PhaseThresholds {
  const boilK = boilingPoint(material, pressurePa)
  const above = Number.isFinite(boilK) && boilK > material.meltingK, below = material.criticalK === undefined ? Number.isFinite(boilK) : boilK < material.criticalK
  if (!(above && below)) throw new RangeError(`no liquid–vapour plateau at ${pressurePa} Pa for ${material.name}: boiling point ${boilK} K is outside (${material.meltingK}, ${material.criticalK ?? 'finite'}) K`)
  const meltEnd = material.fusionJPerKg, boilStart = meltEnd + material.liquidHeatCapacityJPerKgK * (boilK - material.meltingK)
  return {pressurePa, meltK: material.meltingK, boilK, meltEndJPerKg: meltEnd, boilStartJPerKg: boilStart, boilEndJPerKg: boilStart + material.vaporizationJPerKg}
}

export type PhaseName = 'solid' | 'melting' | 'liquid' | 'boiling' | 'vapor'

export interface PhaseState {
  phase: PhaseName
  temperatureK: number
  solidFraction: number
  liquidFraction: number
  vaporFraction: number
  enthalpyJPerKg: number
}

/** A point on the enthalpy curve. `latentFraction`, 0 to 1, picks the place on a plateau when the temperature equals the
 * melting or boiling point (fraction melted, or fraction vaporised); ignored elsewhere. Default 0. */
export interface PhasePoint {temperatureK: number, latentFraction?: number}

function enthalpyOf(material: PhaseMaterial, th: PhaseThresholds, temperatureK: number, fraction: number): number {
  if (temperatureK < th.meltK) return material.solidHeatCapacityJPerKgK * (temperatureK - th.meltK)
  if (temperatureK === th.meltK) return th.meltEndJPerKg * fraction
  if (temperatureK < th.boilK) return th.meltEndJPerKg + material.liquidHeatCapacityJPerKgK * (temperatureK - th.meltK)
  if (temperatureK === th.boilK) return th.boilStartJPerKg + material.vaporizationJPerKg * fraction
  return th.boilEndJPerKg + material.vaporHeatCapacityJPerKgK * (temperatureK - th.boilK)
}

function temperatureOf(material: PhaseMaterial, th: PhaseThresholds, h: number): number {
  if (h <= 0) return Math.max(0, th.meltK + h / material.solidHeatCapacityJPerKgK)
  if (h <= th.meltEndJPerKg) return th.meltK
  if (h <= th.boilStartJPerKg) return th.meltK + (h - th.meltEndJPerKg) / material.liquidHeatCapacityJPerKgK
  if (h <= th.boilEndJPerKg) return th.boilK
  return th.boilK + (h - th.boilEndJPerKg) / material.vaporHeatCapacityJPerKgK
}

/** Specific enthalpy, J/kg, of a point at `pressurePa`. NaN for a non-finite or negative temperature, or a latent fraction
 * outside 0..1. Throws like `phaseThresholds` for an impossible pressure. */
export function enthalpyAt(material: PhaseMaterial, point: PhasePoint, pressurePa: number = material.boilingReferencePa): number {
  const fraction = point.latentFraction ?? 0, T = point.temperatureK
  if (!(Number.isFinite(T) && T >= 0) || !(fraction >= 0 && fraction <= 1)) return NaN
  return enthalpyOf(material, phaseThresholds(material, pressurePa), T, fraction)
}

function stateOf(material: PhaseMaterial, th: PhaseThresholds, h: number): PhaseState {
  const temperatureK = temperatureOf(material, th, h)
  if (h <= 0) return {phase: 'solid', temperatureK, solidFraction: 1, liquidFraction: 0, vaporFraction: 0, enthalpyJPerKg: h}
  if (h < th.meltEndJPerKg) { const f = h / th.meltEndJPerKg; return {phase: 'melting', temperatureK, solidFraction: 1 - f, liquidFraction: f, vaporFraction: 0, enthalpyJPerKg: h} }
  if (h <= th.boilStartJPerKg) return {phase: 'liquid', temperatureK, solidFraction: 0, liquidFraction: 1, vaporFraction: 0, enthalpyJPerKg: h}
  if (h < th.boilEndJPerKg) { const g = (h - th.boilStartJPerKg) / (th.boilEndJPerKg - th.boilStartJPerKg); return {phase: 'boiling', temperatureK, solidFraction: 0, liquidFraction: 1 - g, vaporFraction: g, enthalpyJPerKg: h} }
  return {phase: 'vapor', temperatureK, solidFraction: 0, liquidFraction: 0, vaporFraction: 1, enthalpyJPerKg: h}
}

/** Phase, temperature and mass fractions at specific enthalpy `h`. The inverse of `enthalpyAt`: on a plateau the temperature
 * is the plateau temperature and the fractions say where on it. A solid colder than 0 K is clamped to 0 K (not reversible
 * there). NaN enthalpy gives NaN temperature and fractions. */
export function stateFromEnthalpy(material: PhaseMaterial, enthalpyJPerKg: number, pressurePa: number = material.boilingReferencePa): PhaseState {
  if (!Number.isFinite(enthalpyJPerKg)) return {phase: 'solid', temperatureK: NaN, solidFraction: NaN, liquidFraction: NaN, vaporFraction: NaN, enthalpyJPerKg}
  return stateOf(material, phaseThresholds(material, pressurePa), enthalpyJPerKg)
}

// ---- 4. Heat budgets across the plateaus -----------------------------------------------------------------------------

/** Heat, J/kg, to go from one point to another, latent plateaus included; negative when cooling, antisymmetric, and exactly
 * the difference of `enthalpyAt`. NaN if either point is invalid. */
export function heatBetween(material: PhaseMaterial, from: PhasePoint, to: PhasePoint, pressurePa: number = material.boilingReferencePa): number {
  return enthalpyAt(material, to, pressurePa) - enthalpyAt(material, from, pressurePa)
}

/** The state after adding `heatJPerKg` (negative to remove) to `from`: the state of enthalpy h(from) + heat. */
export function applyHeat(material: PhaseMaterial, from: PhasePoint | PhaseState, heatJPerKg: number, pressurePa: number = material.boilingReferencePa): PhaseState {
  const start = 'enthalpyJPerKg' in from ? from.enthalpyJPerKg : enthalpyAt(material, from, pressurePa)
  return stateFromEnthalpy(material, start + heatJPerKg, pressurePa)
}

// ---- 5. Conduction links ---------------------------------------------------------------------------------------------

/** Thermal conductance of a slab, W/K: k·A/L. NaN unless all three are positive and finite. */
export function slabConductance(conductivityWpmK: number, areaM2: number, lengthM: number): number {
  return positive(conductivityWpmK) && positive(areaM2) && positive(lengthM) ? conductivityWpmK * areaM2 / lengthM : NaN
}

/** Conductance of conductances in series, W/K: 1/Σ(1/g). 0 if any is 0, NaN if any is negative or non-finite or none are given. */
export function seriesConductance(...conductancesWpK: number[]): number {
  if (!conductancesWpK.length || conductancesWpK.some(g => !(g >= 0) || !Number.isFinite(g))) return NaN
  if (conductancesWpK.includes(0)) return 0
  return 1 / conductancesWpK.reduce((sum, g) => sum + 1 / g, 0)
}

// ---- 6. Radiative boundary budget ------------------------------------------------------------------------------------

export interface RadiativeBoundary {
  areaM2: number
  /** Emissivity = absorptivity of the surface, 0 to 1 (grey body). */
  emissivity: number
  /** Temperature of the surroundings the surface sees, K. */
  environmentK: number
  /** Extra absorbed flux that does not depend on the body (sunlight, plume heating), W/m², default 0. */
  absorbedWm2?: number
}

/** Net radiative power into a surface at `temperatureK`, W: absorbedWm2·A + εσA(Tenv⁴ − T⁴). Positive heats the body. */
export function radiativeBoundaryPower(boundary: RadiativeBoundary, temperatureK: number): number {
  const es = boundary.emissivity * STEFAN_BOLTZMANN * boundary.areaM2
  return (boundary.absorbedWm2 ?? 0) * boundary.areaM2 + es * (boundary.environmentK ** 4 - temperatureK ** 4)
}

/** Temperature at which the net radiative power is zero, K: (Tenv⁴ + absorbed/(εσ))^¼. NaN when the surface does not emit. */
export function radiativeEquilibriumK(boundary: RadiativeBoundary): number {
  if (!(boundary.emissivity > 0)) return NaN
  return (boundary.environmentK ** 4 + (boundary.absorbedWm2 ?? 0) / (boundary.emissivity * STEFAN_BOLTZMANN)) ** .25
}

// ---- Graph of nodes --------------------------------------------------------------------------------------------------

export interface PhaseNode {
  massKg: number
  material: PhaseMaterial
  /** Specific enthalpy, J/kg, counted from solid at the melting point (see `PhaseThresholds`). The conserved variable. */
  enthalpyJPerKg: number
  /** Pressure the node boils at, Pa. Default the material's reference pressure. Fixed during a step. */
  pressurePa?: number
  /** Radiative exchange with the surroundings, if the node has an outer surface. */
  boundary?: RadiativeBoundary
}

export interface ConductionLink {a: number, b: number, conductanceWpK: number}
export interface PhaseGraph {nodes: readonly PhaseNode[], links: readonly ConductionLink[]}

/** A node at a given temperature (and place on a plateau when exactly at a phase-change temperature). */
export function phaseNode(spec: {massKg: number, material: PhaseMaterial, temperatureK: number, latentFraction?: number, pressurePa?: number, boundary?: RadiativeBoundary}): PhaseNode {
  const h = enthalpyAt(spec.material, {temperatureK: spec.temperatureK, latentFraction: spec.latentFraction}, spec.pressurePa)
  if (!Number.isFinite(h)) throw new RangeError('invalid node temperature or latent fraction')
  const node: PhaseNode = {massKg: spec.massKg, material: spec.material, enthalpyJPerKg: h}
  if (spec.pressurePa !== undefined) node.pressurePa = spec.pressurePa
  if (spec.boundary) node.boundary = spec.boundary
  return node
}

/** Reasons a graph cannot be stepped; empty when it can. Does not throw. */
export function checkPhaseGraph(graph: PhaseGraph): string[] {
  const issues: string[] = [], n = graph.nodes.length
  graph.nodes.forEach((node, i) => {
    if (!positive(node.massKg)) issues.push(`node ${i}: massKg must be a finite number above 0`)
    if (!Number.isFinite(node.enthalpyJPerKg)) issues.push(`node ${i}: enthalpyJPerKg must be finite`)
    try { phaseThresholds(node.material, node.pressurePa) } catch (error) { issues.push(`node ${i}: ${(error as Error).message}`) }
    const b = node.boundary
    if (b) {
      if (!positive(b.areaM2)) issues.push(`node ${i}: boundary areaM2 must be above 0`)
      if (!(b.emissivity >= 0 && b.emissivity <= 1)) issues.push(`node ${i}: boundary emissivity must be 0 to 1`)
      if (!(Number.isFinite(b.environmentK) && b.environmentK >= 0)) issues.push(`node ${i}: boundary environmentK must be 0 or above`)
      if (b.absorbedWm2 !== undefined && !Number.isFinite(b.absorbedWm2)) issues.push(`node ${i}: boundary absorbedWm2 must be finite`)
    }
  })
  graph.links.forEach((link, i) => {
    if (!Number.isInteger(link.a) || !Number.isInteger(link.b) || link.a < 0 || link.b < 0 || link.a >= n || link.b >= n) issues.push(`link ${i}: node index out of range`)
    else if (link.a === link.b) issues.push(`link ${i}: connects a node to itself`)
    if (!(link.conductanceWpK >= 0) || !Number.isFinite(link.conductanceWpK)) issues.push(`link ${i}: conductanceWpK must be finite and not negative`)
  })
  return issues
}

// ---- 9. Inventory of stored heat -------------------------------------------------------------------------------------

export interface ThermalInventory {
  massKg: number
  /** Σ m·h, J, from solid at melting point. Conserved by conduction; changes only through the boundary. */
  enthalpyJ: number
  /** Latent heat held by the mass that is no longer solid, J. */
  fusionStoredJ: number
  /** Latent heat held by the vapour, J. */
  vaporizationStoredJ: number
  /** enthalpyJ − fusionStoredJ − vaporizationStoredJ, J. */
  sensibleJ: number
  solidKg: number
  liquidKg: number
  vaporKg: number
}

/** Totals over nodes: enthalpy split into sensible and latent parts, mass by phase. Does not mutate. */
export function thermalInventory(nodes: readonly PhaseNode[]): ThermalInventory {
  const out: ThermalInventory = {massKg: 0, enthalpyJ: 0, fusionStoredJ: 0, vaporizationStoredJ: 0, sensibleJ: 0, solidKg: 0, liquidKg: 0, vaporKg: 0}
  for (const node of nodes) {
    const s = stateFromEnthalpy(node.material, node.enthalpyJPerKg, node.pressurePa), m = node.massKg
    out.massKg += m; out.enthalpyJ += m * node.enthalpyJPerKg
    out.fusionStoredJ += m * node.material.fusionJPerKg * (1 - s.solidFraction)
    out.vaporizationStoredJ += m * node.material.vaporizationJPerKg * s.vaporFraction
    out.solidKg += m * s.solidFraction; out.liquidKg += m * s.liquidFraction; out.vaporKg += m * s.vaporFraction
  }
  out.sensibleJ = out.enthalpyJ - out.fusionStoredJ - out.vaporizationStoredJ
  return out
}

// ---- 7/8. Stable timestep and conservative step ----------------------------------------------------------------------

interface Prepared {
  n: number
  m: Float64Array
  th: PhaseThresholds[]
  /** Smallest heat capacity a node can show, J/K: m·min(c_solid, c_liquid, c_vapor). Plateaus only help. */
  cMin: Float64Array
  /** Sum of link conductances at each node, W/K. */
  gLinks: Float64Array
  /** Enthalpies at the radiative equilibrium temperature from below and above, J/kg (NaN without emitting boundary). */
  hEqLow: Float64Array
  hEqHigh: Float64Array
  tEq: Float64Array
}

function prepare(graph: PhaseGraph): Prepared {
  const issues = checkPhaseGraph(graph)
  if (issues.length) throw new RangeError(`invalid phase graph: ${issues.slice(0, 5).join('; ')}${issues.length > 5 ? `; and ${issues.length - 5} more` : ''}`)
  const n = graph.nodes.length
  const p: Prepared = {n, m: new Float64Array(n), th: [], cMin: new Float64Array(n), gLinks: new Float64Array(n), hEqLow: new Float64Array(n).fill(NaN), hEqHigh: new Float64Array(n).fill(NaN), tEq: new Float64Array(n).fill(NaN)}
  graph.nodes.forEach((node, i) => {
    const mat = node.material, th = phaseThresholds(mat, node.pressurePa)
    p.th.push(th); p.m[i] = node.massKg
    p.cMin[i] = node.massKg * Math.min(mat.solidHeatCapacityJPerKgK, mat.liquidHeatCapacityJPerKgK, mat.vaporHeatCapacityJPerKgK)
    if (node.boundary && node.boundary.emissivity > 0) {
      const t = radiativeEquilibriumK(node.boundary)
      p.tEq[i] = t; p.hEqLow[i] = enthalpyOf(mat, th, t, 0); p.hEqHigh[i] = enthalpyOf(mat, th, t, 1)
    }
  })
  for (const link of graph.links) { p.gLinks[link.a] += link.conductanceWpK; p.gLinks[link.b] += link.conductanceWpK }
  return p
}

function stableDt(graph: PhaseGraph, p: Prepared, temperatures: Float64Array, safety: number): number {
  let dt = Infinity
  for (let i = 0; i < p.n; i++) {
    let g = p.gLinks[i]
    const b = graph.nodes[i].boundary
    if (b && b.emissivity > 0) {
      // |d(net power)/dT| = 4εσA·T³ is largest at the hotter end of the interval between T and the equilibrium temperature.
      const hot = Math.max(temperatures[i], p.tEq[i])
      g += 4 * b.emissivity * STEFAN_BOLTZMANN * b.areaM2 * hot ** 3
    }
    if (g > 0) dt = Math.min(dt, p.cMin[i] / g)
  }
  return dt * safety
}

function temperaturesOf(graph: PhaseGraph, p: Prepared, h: Float64Array, out: Float64Array): Float64Array {
  for (let i = 0; i < p.n; i++) out[i] = temperatureOf(graph.nodes[i].material, p.th[i], h[i])
  return out
}

function checkSafety(safety: number) {
  if (!(safety > 0 && safety <= 1)) throw new RangeError('safety must be in (0, 1]')
}

/** Largest explicit timestep, s, for which a conduction-and-radiation step keeps every node between its neighbours and its
 * radiative equilibrium (a discrete maximum principle): `safety · min_i C_i / (Σ_links G + 4εσA·T³)`, with C_i the smallest
 * heat capacity the node can show (a latent plateau only adds capacity). `safety` in (0, 1], default 0.5. Infinity when
 * nothing couples the nodes. Throws a `RangeError` for an invalid graph. */
export function stablePhaseTimestep(graph: PhaseGraph, safety = .5): number {
  checkSafety(safety)
  const p = prepare(graph), h = Float64Array.from(graph.nodes, node => node.enthalpyJPerKg)
  return stableDt(graph, p, temperaturesOf(graph, p, h, new Float64Array(p.n)), safety)
}

export interface PhaseStepOptions {
  /** Fraction of the stable timestep to use, (0, 1]. Default 0.5. */
  safety?: number
  /** Most substeps one call may take. Default 1,000,000. */
  maxSubsteps?: number
}

/** Energy account of a step. All terms in J. Conduction between nodes moves heat without changing the total. */
export interface PhaseLedger {
  /** Σ|q| over links and substeps: heat moved between nodes (a transport diagnostic, not a source or sink). */
  conductedJ: number
  /** Radiation taken in and given off through boundaries, after any limit at the radiative equilibrium. */
  absorbedJ: number
  emittedJ: number
  /** Σ m·Δh over the nodes. */
  enthalpyChangeJ: number
  /** enthalpyChangeJ − (absorbedJ − emittedJ): zero up to rounding. */
  closureErrorJ: number
}

export interface PhaseStepResult {
  nodes: PhaseNode[]
  graph: PhaseGraph
  /** Time actually advanced, s; less than requested only when `truncated`. */
  elapsedS: number
  substeps: number
  truncated: boolean
  ledger: PhaseLedger
}

/** Advance the graph by `dtS` seconds with explicit substeps no longer than `stablePhaseTimestep`. Each link moves the same
 * heat out of one node and into the other, so conduction conserves Σ m·h exactly in exact arithmetic; the only other energy
 * path is the radiative boundary, and the ledger closes against it. A radiating node never crosses its equilibrium
 * temperature within a substep. Returns new nodes (inputs untouched), with the same materials, pressures and boundaries.
 * Throws a `RangeError` for an invalid graph, a negative `dtS` or a bad option. */
export function stepPhaseGraph(graph: PhaseGraph, dtS: number, options: PhaseStepOptions = {}): PhaseStepResult {
  const safety = options.safety ?? .5, maxSubsteps = options.maxSubsteps ?? 1_000_000
  checkSafety(safety)
  if (!(dtS >= 0) || !Number.isFinite(dtS)) throw new RangeError('dtS must be a finite number of seconds, 0 or more')
  if (!(maxSubsteps >= 1)) throw new RangeError('maxSubsteps must be at least 1')
  const p = prepare(graph), n = p.n, nodes = graph.nodes
  const h = Float64Array.from(nodes, node => node.enthalpyJPerKg), h0 = Float64Array.from(h)
  const T = new Float64Array(n), dE = new Float64Array(n)
  const ledger: PhaseLedger = {conductedJ: 0, absorbedJ: 0, emittedJ: 0, enthalpyChangeJ: 0, closureErrorJ: 0}
  let remaining = dtS, substeps = 0
  while (remaining > 0 && substeps < maxSubsteps) {
    temperaturesOf(graph, p, h, T)
    const step = Math.min(stableDt(graph, p, T, safety), remaining)
    dE.fill(0)
    for (const link of graph.links) {
      const q = link.conductanceWpK * (T[link.a] - T[link.b]) * step
      dE[link.a] -= q; dE[link.b] += q; ledger.conductedJ += Math.abs(q)
    }
    for (let i = 0; i < n; i++) {
      const b = nodes[i].boundary
      if (!b) continue
      const es = b.emissivity * STEFAN_BOLTZMANN * b.areaM2
      const inW = (b.absorbedWm2 ?? 0) * b.areaM2 + es * b.environmentK ** 4, outW = es * T[i] ** 4
      let scale = 1
      if (es > 0) {
        // Limit the transfer at the equilibrium temperature: never carry the node past it. Heating stops where the plateau at
        // the equilibrium temperature begins, cooling where it ends, because the net power is zero from there on.
        const net = (inW - outW) * step, room = net > 0 ? (p.hEqLow[i] - h[i]) * p.m[i] : (h[i] - p.hEqHigh[i]) * p.m[i]
        if (net !== 0 && Math.abs(net) > room) scale = Math.max(0, room) / Math.abs(net)
      }
      dE[i] += (inW - outW) * step * scale
      ledger.absorbedJ += inW * step * scale; ledger.emittedJ += outW * step * scale
    }
    for (let i = 0; i < n; i++) h[i] += dE[i] / p.m[i]
    remaining = step >= remaining ? 0 : remaining - step
    substeps++
  }
  let change = 0
  for (let i = 0; i < n; i++) change += p.m[i] * (h[i] - h0[i])
  ledger.enthalpyChangeJ = change
  ledger.closureErrorJ = change - (ledger.absorbedJ - ledger.emittedJ)
  const result = nodes.map((node, i) => ({...node, enthalpyJPerKg: h[i]}))
  return {nodes: result, graph: {nodes: result, links: graph.links}, elapsedS: dtS - remaining, substeps, truncated: remaining > 0, ledger}
}

// ---- 10. Analytic check of the melt front ----------------------------------------------------------------------------

/** Stefan number c·ΔT/L of a melt: sensible heat over latent heat. The quasi-static front below holds when it is well under 1. NaN for bad input. */
export function stefanNumber(liquidHeatCapacityJPerKgK: number, superheatK: number, latentJPerKg: number): number {
  return positive(liquidHeatCapacityJPerKgK) && Number.isFinite(superheatK) && superheatK >= 0 && positive(latentJPerKg) ? liquidHeatCapacityJPerKgK * superheatK / latentJPerKg : NaN
}

/** Melt depth, m, below a wall held at `wallK` over solid at its melting point `meltK`, in the quasi-static (small Stefan
 * number) limit: s = √(2 k (Twall − Tm) t / (ρ L)), with k the conductivity of the liquid. 0 when the wall is not hotter than
 * the melting point or no time has passed; NaN for bad input. A reference for tests and sanity checks, not a solver. */
export function quasiStaticMeltDepth(spec: {conductivityWpmK: number, densityKgM3: number, latentJPerKg: number, wallK: number, meltK: number}, seconds: number): number {
  if (!positive(spec.conductivityWpmK) || !positive(spec.densityKgM3) || !positive(spec.latentJPerKg) || !Number.isFinite(spec.wallK) || !Number.isFinite(spec.meltK) || !(seconds >= 0) || !Number.isFinite(seconds)) return NaN
  const excess = spec.wallK - spec.meltK
  return excess > 0 ? Math.sqrt(2 * spec.conductivityWpmK * excess * seconds / (spec.densityKgM3 * spec.latentJPerKg)) : 0
}
