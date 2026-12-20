// Optically thick grey radiation diffusion with matter exchange, in SI units (metres, seconds, kelvin, joules, kilograms).
// One radiation group (grey): the radiation energy density E (J/m³) diffuses through a graph of cells and exchanges energy
// with the matter of each cell. The module owns
//  - radiation constants, grey opacity laws (constant, power law, Kramers, Thomson, sums) and optical depth;
//  - flux limiters (Levermore–Pomraning, Larsen n=2, sum, max) that keep the flux under c·E;
//  - cells and links (slab or spherical-shell builders), symmetric face conductances and Marshak boundaries;
//  - an implicit, conservative step: backward Euler with a lagged flux limiter and a Picard iteration on the matter
//    energy, the radiation solve being a symmetric M-matrix solved by Jacobi-preconditioned conjugate gradients;
//  - an energy ledger that closes to rounding, and analytic checks.
// Matter is either a constant heat capacity or a `PhaseMaterial` of `./phase`: melting, boiling and the latent plateaus are
// not redefined here, the specific enthalpy of `phase.ts` is the matter energy. The surface boundary of a phase graph
// (`RadiativeBoundary`) is a matter surface and stays in `phase.ts`; the boundary here is a Marshak face of the radiation field.
// Illustrative-grade: grey, Eddington-type closure through the limiter, no matter motion, no radiation pressure force,
// no scattering anisotropy. Inputs are never mutated; steps return new nodes.
import {STEFAN_BOLTZMANN} from '../contract'
import {enthalpyAt, phaseThresholds, stateFromEnthalpy, type PhaseMaterial} from './phase'

/** Speed of light in vacuum, m/s (exact). */
export const SPEED_OF_LIGHT = 299792458
/** Radiation constant a = 4σ/c, J/(m³ K⁴). */
export const RADIATION_CONSTANT = 4 * STEFAN_BOLTZMANN / SPEED_OF_LIGHT

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const positive = (v: unknown): v is number => finite(v) && v > 0
const nonNegative = (v: unknown): v is number => finite(v) && v >= 0

// ---- 1. Radiation quantities -----------------------------------------------------------------------------------------

/** Equilibrium radiation energy density a·T⁴, J/m³. NaN for a negative or non-finite temperature. */
export function radiationEnergyDensity(temperatureK: number): number {
  return nonNegative(temperatureK) ? RADIATION_CONSTANT * temperatureK ** 4 : NaN
}
/** Radiation temperature (E/a)^¼, K. NaN for a negative or non-finite energy density. */
export function radiationTemperature(energyJPerM3: number): number {
  return nonNegative(energyJPerM3) ? (energyJPerM3 / RADIATION_CONSTANT) ** .25 : NaN
}
/** Isotropic radiation pressure E/3, Pa. */
export function radiationPressure(energyJPerM3: number): number {
  return nonNegative(energyJPerM3) ? energyJPerM3 / 3 : NaN
}
/** Blackbody surface flux σT⁴, W/m². */
export function blackbodyFlux(temperatureK: number): number {
  return nonNegative(temperatureK) ? STEFAN_BOLTZMANN * temperatureK ** 4 : NaN
}

// ---- 2. Grey opacity -------------------------------------------------------------------------------------------------

export interface OpacityBounds {
  /** Lowest opacity returned, m²/kg. Keeps a cell from becoming a vacuum. */
  floorM2PerKg?: number
  /** Highest opacity returned, m²/kg. */
  capM2PerKg?: number
}
/** A grey opacity law in m²/kg for density in kg/m³ and temperature in K. */
export type OpacitySpec = OpacityBounds & (
  | {kind: 'constant', kappaM2PerKg: number}
  | {kind: 'powerLaw', kappa0: number, densityExponent: number, temperatureExponent: number}
  /** Bound-free plus free-free Kramers law with textbook coefficients (see `docs/impact/radDiffusion.md`). */
  | {kind: 'kramers', hydrogenMassFraction: number, metalMassFraction: number, heliumMassFraction?: number}
  /** Electron scattering 0.02·(1 + X) m²/kg. */
  | {kind: 'thomson', hydrogenMassFraction: number}
  | {kind: 'sum', terms: readonly OpacitySpec[]}
)

/** Kramers coefficients converted to SI (cgs 4.3e25 and 3.7e22 times 1e-4). Leading-order textbook values. */
export const KRAMERS_BOUND_FREE_SI = 4.3e21
export const KRAMERS_FREE_FREE_SI = 3.7e18
/** Thomson scattering opacity of fully ionised hydrogen, m²/kg (0.2 cm²/g). */
export const THOMSON_HYDROGEN_M2_PER_KG = .02

const MAX_OPACITY_DEPTH = 8

/** Reasons an opacity spec is unusable; empty when it is. Does not throw. */
export function checkOpacity(spec: OpacitySpec, depth = 0): string[] {
  const issues: string[] = []
  if (!spec || typeof spec !== 'object') return ['opacity spec is missing']
  if (depth > MAX_OPACITY_DEPTH) return ['opacity sum nested too deeply']
  if (spec.floorM2PerKg !== undefined && !nonNegative(spec.floorM2PerKg)) issues.push('floorM2PerKg must be 0 or above')
  if (spec.capM2PerKg !== undefined && !positive(spec.capM2PerKg)) issues.push('capM2PerKg must be above 0')
  if (spec.floorM2PerKg !== undefined && spec.capM2PerKg !== undefined && spec.floorM2PerKg > spec.capM2PerKg) issues.push('floorM2PerKg exceeds capM2PerKg')
  const fraction = (key: string, v: unknown) => { if (!(finite(v) && v >= 0 && v <= 1)) issues.push(`${key} must be 0 to 1`) }
  switch (spec.kind) {
    case 'constant': if (!nonNegative(spec.kappaM2PerKg)) issues.push('kappaM2PerKg must be 0 or above'); break
    case 'powerLaw':
      if (!nonNegative(spec.kappa0)) issues.push('kappa0 must be 0 or above')
      if (!finite(spec.densityExponent) || !finite(spec.temperatureExponent)) issues.push('exponents must be finite')
      break
    case 'kramers':
      fraction('hydrogenMassFraction', spec.hydrogenMassFraction); fraction('metalMassFraction', spec.metalMassFraction)
      if (spec.heliumMassFraction !== undefined) fraction('heliumMassFraction', spec.heliumMassFraction)
      if (!issues.length && spec.hydrogenMassFraction + spec.metalMassFraction + (spec.heliumMassFraction ?? 0) > 1 + 1e-12) issues.push('mass fractions exceed 1')
      break
    case 'thomson': fraction('hydrogenMassFraction', spec.hydrogenMassFraction); break
    case 'sum':
      if (!Array.isArray(spec.terms) || !spec.terms.length) issues.push('sum needs at least one term')
      else for (const t of spec.terms) issues.push(...checkOpacity(t, depth + 1))
      break
    default: issues.push(`unknown opacity kind ${(spec as {kind?: unknown}).kind}`)
  }
  return issues
}

function rawOpacity(spec: OpacitySpec, rho: number, T: number): number {
  switch (spec.kind) {
    case 'constant': return spec.kappaM2PerKg
    case 'powerLaw': return spec.kappa0 * rho ** spec.densityExponent * T ** spec.temperatureExponent
    case 'kramers': {
      const X = spec.hydrogenMassFraction, Z = spec.metalMassFraction, Y = spec.heliumMassFraction ?? Math.max(0, 1 - X - Z)
      return (1 + X) * (KRAMERS_BOUND_FREE_SI * Z + KRAMERS_FREE_FREE_SI * (X + Y)) * rho * T ** -3.5
    }
    case 'thomson': return THOMSON_HYDROGEN_M2_PER_KG * (1 + spec.hydrogenMassFraction)
    case 'sum': { let s = 0; for (const t of spec.terms) s += evaluateOpacity(t, rho, T); return s }
  }
}

/** Grey opacity, m²/kg, at density and temperature, after the floor and cap. NaN for a non-positive density or
 * temperature or a spec `checkOpacity` rejects. */
export function evaluateOpacity(spec: OpacitySpec, densityKgM3: number, temperatureK: number): number {
  if (!positive(densityKgM3) || !positive(temperatureK) || checkOpacity(spec).length) return NaN
  let k = rawOpacity(spec, densityKgM3, temperatureK)
  if (spec.floorM2PerKg !== undefined) k = Math.max(k, spec.floorM2PerKg)
  if (spec.capM2PerKg !== undefined) k = Math.min(k, spec.capM2PerKg)
  return k
}

/** Rosseland-type total extinction coefficient κ_R·ρ, 1/m, of a grey cell: absorption plus scattering. */
export function extinctionCoefficient(densityKgM3: number, absorption: OpacitySpec, scattering: OpacitySpec | undefined, temperatureK: number): number {
  const ka = evaluateOpacity(absorption, densityKgM3, temperatureK), ks = scattering ? evaluateOpacity(scattering, densityKgM3, temperatureK) : 0
  return densityKgM3 * (ka + ks)
}

// ---- 3. Optical depth ------------------------------------------------------------------------------------------------

/** Optical depth κρL of a uniform path. NaN unless all three are finite and not negative. */
export function opticalDepth(kappaM2PerKg: number, densityKgM3: number, lengthM: number): number {
  return nonNegative(kappaM2PerKg) && nonNegative(densityKgM3) && nonNegative(lengthM) ? kappaM2PerKg * densityKgM3 * lengthM : NaN
}
/** Photon mean free path 1/(κρ), m. Infinity for no opacity, NaN for bad input. */
export function meanFreePathM(kappaM2PerKg: number, densityKgM3: number): number {
  if (!nonNegative(kappaM2PerKg) || !nonNegative(densityKgM3)) return NaN
  const s = kappaM2PerKg * densityKgM3
  return s > 0 ? 1 / s : Infinity
}
/** Diffusion time over a thickness of optical depth `tau`: L²/D = 3·τ·L/c, s. An order-of-magnitude estimate. */
export function diffusionTimeS(tau: number, lengthM: number): number {
  return nonNegative(tau) && nonNegative(lengthM) ? 3 * tau * lengthM / SPEED_OF_LIGHT : NaN
}
/** Diffusion coefficient c/(3κρ), m²/s of the unlimited diffusion approximation. */
export function diffusionCoefficient(kappaM2PerKg: number, densityKgM3: number): number {
  return positive(kappaM2PerKg) && positive(densityKgM3) ? SPEED_OF_LIGHT / (3 * kappaM2PerKg * densityKgM3) : NaN
}

/** Authored thresholds: below `OPTICALLY_THIN_TAU` free streaming dominates, from `OPTICALLY_THICK_TAU` up diffusion holds. */
export const OPTICALLY_THIN_TAU = .1
export const OPTICALLY_THICK_TAU = 10
export type OpticalRegime = 'thin' | 'transition' | 'thick' | 'invalid'
export function opticalRegime(tau: number): OpticalRegime {
  if (!nonNegative(tau)) return 'invalid'
  return tau < OPTICALLY_THIN_TAU ? 'thin' : tau >= OPTICALLY_THICK_TAU ? 'thick' : 'transition'
}

export interface OpticalLayer {thicknessM: number, densityKgM3: number, kappaM2PerKg: number}
export interface OpticalProfile {
  /** Optical depth from the first layer's inner face to each interface: n + 1 values starting at 0. */
  cumulative: number[]
  total: number
}
/** Cumulative optical depth through layers listed from inside to outside. Throws a `RangeError` for a bad layer. */
export function opticalDepthProfile(layers: readonly OpticalLayer[]): OpticalProfile {
  const cumulative = [0]
  for (const [i, l] of layers.entries()) {
    const t = opticalDepth(l.kappaM2PerKg, l.densityKgM3, l.thicknessM)
    if (!Number.isFinite(t)) throw new RangeError(`layer ${i}: thickness, density and opacity must be finite and not negative`)
    cumulative.push(cumulative[i]! + t)
  }
  return {cumulative, total: cumulative[layers.length]!}
}
/** Depth below the outer face, m, at which the optical depth seen from outside reaches `tau` (default 2/3, the photosphere).
 * `reached` is false when the whole path is thinner; the depth is then the full thickness. */
export function photosphereDepthM(layers: readonly OpticalLayer[], tau = 2 / 3): {depthM: number, reached: boolean} {
  let remaining = tau, depth = 0
  for (let i = layers.length - 1; i >= 0; i--) {
    const l = layers[i]!, t = opticalDepth(l.kappaM2PerKg, l.densityKgM3, l.thicknessM)
    if (!Number.isFinite(t)) throw new RangeError(`layer ${i}: thickness, density and opacity must be finite and not negative`)
    if (t >= remaining) return {depthM: depth + (t > 0 ? l.thicknessM * remaining / t : 0), reached: true}
    remaining -= t; depth += l.thicknessM
  }
  return {depthM: depth, reached: false}
}

// ---- 4. Flux limiters ------------------------------------------------------------------------------------------------

export type FluxLimiterKind = 'diffusion' | 'sum' | 'max' | 'larsen' | 'levermore-pomraning'
export const FLUX_LIMITERS: readonly FluxLimiterKind[] = Object.freeze(['diffusion', 'sum', 'max', 'larsen', 'levermore-pomraning'] as const)

/** Dimensionless gradient R = |∇E|/(σE), σ = κρ in 1/m. The flux is F = −(cλ(R)/σ)∇E. NaN for σ ≤ 0. */
export function gradientParameter(gradientJPerM4: number, extinctionPerM: number, energyJPerM3: number): number {
  if (!finite(gradientJPerM4) || !positive(extinctionPerM) || !nonNegative(energyJPerM3)) return NaN
  const g = Math.abs(gradientJPerM4)
  if (g === 0) return 0
  return energyJPerM3 > 0 ? g / (extinctionPerM * energyJPerM3) : Infinity
}
/** Limiter λ(R): 1/3 at R = 0 for every kind, about 1/R for large R so that |F| ≤ cE. */
export function fluxLimiter(kind: FluxLimiterKind, R: number): number {
  if (!(R >= 0)) return NaN
  if (R === Infinity) return kind === 'diffusion' ? 1 / 3 : 0
  switch (kind) {
    case 'diffusion': return 1 / 3
    case 'sum': return 1 / (3 + R)
    case 'max': return 1 / Math.max(3, R)
    case 'larsen': return 1 / Math.sqrt(9 + R * R)
    case 'levermore-pomraning': return (2 + R) / (6 + 3 * R + R * R)
    default: return NaN
  }
}
/** Flux over free streaming, |F|/(cE) = λ(R)·R. At most 1 for every limiter but `diffusion`. */
export function fluxFraction(kind: FluxLimiterKind, R: number): number {
  if (!(R >= 0)) return NaN
  if (R === Infinity) return kind === 'diffusion' ? Infinity : 1
  return fluxLimiter(kind, R) * R
}
/** Limited diffusion coefficient cλ(R)/σ, m²/s. */
export function limitedDiffusionCoefficient(kind: FluxLimiterKind, extinctionPerM: number, gradientJPerM4: number, energyJPerM3: number): number {
  const R = gradientParameter(gradientJPerM4, extinctionPerM, energyJPerM3)
  return Number.isNaN(R) ? NaN : SPEED_OF_LIGHT * fluxLimiter(kind, R) / extinctionPerM
}

// ---- 5. Matter, cells and graphs -------------------------------------------------------------------------------------

export type MatterSpec =
  | {kind: 'constant', heatCapacityJPerKgK: number}
  /** Specific energy is the specific enthalpy of `phase.ts` (from solid at the melting point), at a fixed pressure. */
  | {kind: 'phase', material: PhaseMaterial, pressurePa?: number}

interface MatterModel {
  temperature(e: number): number
  slope(e: number): number
  /** J/(kg K), scale of the matter energy. */
  reference: number
}

function compileMatter(spec: MatterSpec): MatterModel {
  if (spec.kind === 'constant') {
    const c = spec.heatCapacityJPerKgK
    return {temperature: e => e / c, slope: () => 1 / c, reference: c}
  }
  const m = spec.material, p = spec.pressurePa
  return {
    temperature: e => stateFromEnthalpy(m, e, p).temperatureK,
    // On a plateau the slope is 0; the Picard iteration then takes chords, so the first guess uses the phase beyond it.
    slope: e => {
      const s = stateFromEnthalpy(m, e, p).phase
      return 1 / (s === 'solid' ? m.solidHeatCapacityJPerKgK : s === 'vapor' || s === 'boiling' ? m.vaporHeatCapacityJPerKgK : m.liquidHeatCapacityJPerKgK)
    },
    reference: m.liquidHeatCapacityJPerKgK
  }
}

export function checkMatter(spec: MatterSpec): string[] {
  if (!spec || typeof spec !== 'object') return ['matter spec is missing']
  if (spec.kind === 'constant') return positive(spec.heatCapacityJPerKgK) ? [] : ['heatCapacityJPerKgK must be above 0']
  if (spec.kind === 'phase') {
    if (!spec.material) return ['phase matter needs a material']
    if (spec.pressurePa !== undefined && !positive(spec.pressurePa)) return ['pressurePa must be above 0']
    try { phaseThresholds(spec.material, spec.pressurePa) } catch (e) { return [(e as Error).message] }
    return []
  }
  return [`unknown matter kind ${(spec as {kind?: unknown}).kind}`]
}

/** Specific matter energy, J/kg, at a temperature: c·T for constant matter, the specific enthalpy of `phase.ts` for a phase
 * material (`latentFraction` places a point exactly on a plateau). NaN for a bad temperature. */
export function matterEnergyJPerKg(matter: MatterSpec, temperatureK: number, latentFraction = 0): number {
  if (!nonNegative(temperatureK) || checkMatter(matter).length) return NaN
  return matter.kind === 'constant' ? matter.heatCapacityJPerKgK * temperatureK : enthalpyAt(matter.material, {temperatureK, latentFraction}, matter.pressurePa)
}
/** Matter temperature, K, at specific energy `e`. */
export function matterTemperatureK(matter: MatterSpec, energyJPerKg: number): number {
  return finite(energyJPerKg) && !checkMatter(matter).length ? compileMatter(matter).temperature(energyJPerKg) : NaN
}

export interface RadNode {
  volumeM3: number
  densityKgM3: number
  matter: MatterSpec
  /** Specific matter energy, J/kg (see `MatterSpec`). */
  matterEnergyJPerKg: number
  /** Radiation energy density, J/m³. */
  radiationJPerM3: number
  absorption: OpacitySpec
  scattering?: OpacitySpec
  /** Constant external power per volume, W/m³, into the radiation or the matter during a step. */
  radiationSourceWm3?: number
  matterSourceWm3?: number
}
export interface RadNodeSpec {
  volumeM3: number
  densityKgM3: number
  temperatureK: number
  /** Radiation temperature, K. Default `temperatureK` (local thermal equilibrium). */
  radiationK?: number
  latentFraction?: number
  matter: MatterSpec
  absorption: OpacitySpec
  scattering?: OpacitySpec
  radiationSourceWm3?: number
  matterSourceWm3?: number
}

/** A cell at a matter and radiation temperature. Throws a `RangeError` for bad input. */
export function radNode(spec: RadNodeSpec): RadNode {
  const issues: string[] = []
  if (!positive(spec.volumeM3)) issues.push('volumeM3 must be above 0')
  if (!positive(spec.densityKgM3)) issues.push('densityKgM3 must be above 0')
  if (!positive(spec.temperatureK)) issues.push('temperatureK must be above 0')
  if (spec.radiationK !== undefined && !nonNegative(spec.radiationK)) issues.push('radiationK must be 0 or above')
  if (spec.latentFraction !== undefined && !(spec.latentFraction >= 0 && spec.latentFraction <= 1)) issues.push('latentFraction must be 0 to 1')
  issues.push(...checkMatter(spec.matter), ...checkOpacity(spec.absorption).map(s => `absorption: ${s}`))
  if (spec.scattering) issues.push(...checkOpacity(spec.scattering).map(s => `scattering: ${s}`))
  if (issues.length) throw new RangeError(`invalid radiation node: ${issues.join('; ')}`)
  const node: RadNode = {
    volumeM3: spec.volumeM3, densityKgM3: spec.densityKgM3, matter: spec.matter,
    matterEnergyJPerKg: matterEnergyJPerKg(spec.matter, spec.temperatureK, spec.latentFraction),
    radiationJPerM3: radiationEnergyDensity(spec.radiationK ?? spec.temperatureK),
    absorption: spec.absorption
  }
  if (spec.scattering) node.scattering = spec.scattering
  if (spec.radiationSourceWm3 !== undefined) node.radiationSourceWm3 = spec.radiationSourceWm3
  if (spec.matterSourceWm3 !== undefined) node.matterSourceWm3 = spec.matterSourceWm3
  return node
}

/** A face between two cells. `distanceM` is centre to centre; `fractionA` is the share of it inside cell `a` (default 1/2). */
export interface RadLink {a: number, b: number, areaM2: number, distanceM: number, fractionA?: number}
/** An outer face of one cell. `radiationK` is the temperature of the radiation outside (default 0, vacuum); the face is a
 * Marshak condition. `distanceM` is from the cell centre to the face. */
export interface RadBoundary {node: number, areaM2: number, distanceM: number, radiationK?: number}
export interface RadGraph {nodes: readonly RadNode[], links: readonly RadLink[], boundaries?: readonly RadBoundary[]}

export type RadCell = Omit<RadNodeSpec, 'volumeM3'>
export interface FaceSpec {radiationK?: number}

export interface SlabSpec {
  cells: number
  lengthM: number
  /** Cross-section, m². Default 1. */
  areaM2?: number
  cell: RadCell | ((index: number, centreM: number) => RadCell)
  /** A face is insulating unless given; `{}` is vacuum outside, `{radiationK}` a radiation bath. */
  left?: FaceSpec
  right?: FaceSpec
}
/** A uniform slab of `cells` cells in a row. */
export function slabGraph(spec: SlabSpec): RadGraph {
  if (!Number.isInteger(spec.cells) || spec.cells < 1 || !positive(spec.lengthM) || (spec.areaM2 !== undefined && !positive(spec.areaM2))) throw new RangeError('slab needs a positive integer cell count, length and area')
  const n = spec.cells, dx = spec.lengthM / n, A = spec.areaM2 ?? 1
  const nodes: RadNode[] = [], links: RadLink[] = [], boundaries: RadBoundary[] = []
  for (let i = 0; i < n; i++) nodes.push(radNode({...(typeof spec.cell === 'function' ? spec.cell(i, (i + .5) * dx) : spec.cell), volumeM3: A * dx}))
  for (let i = 0; i + 1 < n; i++) links.push({a: i, b: i + 1, areaM2: A, distanceM: dx})
  const face = (node: number, f: FaceSpec | undefined) => { if (f) boundaries.push({node, areaM2: A, distanceM: dx / 2, ...(f.radiationK !== undefined ? {radiationK: f.radiationK} : {})}) }
  face(0, spec.left); face(n - 1, spec.right)
  return {nodes, links, boundaries}
}

export interface RadialSpec {
  /** Shell edges, m, increasing, first ≥ 0. n + 1 edges make n shells. */
  radiiM: readonly number[]
  cell: RadCell | ((index: number, radiusM: number) => RadCell)
  inner?: FaceSpec
  outer?: FaceSpec
}
/** Concentric spherical shells. A zero first edge is the centre; an `inner` face needs a positive first edge. */
export function radialGraph(spec: RadialSpec): RadGraph {
  const r = spec.radiiM
  if (r.length < 2 || !r.every(finite) || r[0]! < 0 || r.some((v, i) => i > 0 && !(v > r[i - 1]!))) throw new RangeError('radii must be increasing, finite, with a first edge of 0 or more')
  if (spec.inner && !(r[0]! > 0)) throw new RangeError('an inner face needs a positive first radius')
  const n = r.length - 1, mid = (i: number) => (r[i]! + r[i + 1]!) / 2
  const nodes: RadNode[] = [], links: RadLink[] = [], boundaries: RadBoundary[] = []
  for (let i = 0; i < n; i++) nodes.push(radNode({...(typeof spec.cell === 'function' ? spec.cell(i, mid(i)) : spec.cell), volumeM3: 4 / 3 * Math.PI * (r[i + 1]! ** 3 - r[i]! ** 3)}))
  for (let i = 0; i + 1 < n; i++) {
    const d = mid(i + 1) - mid(i)
    links.push({a: i, b: i + 1, areaM2: 4 * Math.PI * r[i + 1]! ** 2, distanceM: d, fractionA: (r[i + 1]! - mid(i)) / d})
  }
  if (spec.inner) boundaries.push({node: 0, areaM2: 4 * Math.PI * r[0]! ** 2, distanceM: mid(0) - r[0]!, ...(spec.inner.radiationK !== undefined ? {radiationK: spec.inner.radiationK} : {})})
  if (spec.outer) boundaries.push({node: n - 1, areaM2: 4 * Math.PI * r[n]! ** 2, distanceM: r[n]! - mid(n - 1), ...(spec.outer.radiationK !== undefined ? {radiationK: spec.outer.radiationK} : {})})
  return {nodes, links, boundaries}
}

/** Matter temperature of a node, K. */
export function radNodeTemperatureK(node: RadNode): number { return matterTemperatureK(node.matter, node.matterEnergyJPerKg) }
/** Radiation temperature of a node, K. */
export function radNodeRadiationK(node: RadNode): number { return radiationTemperature(node.radiationJPerM3) }

/** Reasons a graph cannot be stepped; empty when it can. Does not throw. */
export function checkRadGraph(graph: RadGraph): string[] {
  const issues: string[] = [], n = graph.nodes.length
  graph.nodes.forEach((node, i) => {
    if (!positive(node.volumeM3)) issues.push(`node ${i}: volumeM3 must be above 0`)
    if (!positive(node.densityKgM3)) issues.push(`node ${i}: densityKgM3 must be above 0`)
    if (!nonNegative(node.radiationJPerM3)) issues.push(`node ${i}: radiationJPerM3 must be 0 or above`)
    if (!finite(node.matterEnergyJPerKg)) issues.push(`node ${i}: matterEnergyJPerKg must be finite`)
    for (const k of ['radiationSourceWm3', 'matterSourceWm3'] as const) if (node[k] !== undefined && !finite(node[k])) issues.push(`node ${i}: ${k} must be finite`)
    const mi = checkMatter(node.matter), ai = checkOpacity(node.absorption), si = node.scattering ? checkOpacity(node.scattering) : []
    issues.push(...mi.map(s => `node ${i}: ${s}`), ...ai.map(s => `node ${i}: absorption ${s}`), ...si.map(s => `node ${i}: scattering ${s}`))
    if (!mi.length && !ai.length && !si.length && finite(node.matterEnergyJPerKg) && positive(node.densityKgM3)) {
      const T = compileMatter(node.matter).temperature(node.matterEnergyJPerKg)
      if (!positive(T)) issues.push(`node ${i}: matter temperature must be above 0`)
      else if (!(extinctionCoefficient(node.densityKgM3, node.absorption, node.scattering, T) > 0)) issues.push(`node ${i}: extinction must be above 0 (use floorM2PerKg)`)
    }
  })
  graph.links.forEach((l, i) => {
    if (!Number.isInteger(l.a) || !Number.isInteger(l.b) || l.a < 0 || l.b < 0 || l.a >= n || l.b >= n) issues.push(`link ${i}: node index out of range`)
    else if (l.a === l.b) issues.push(`link ${i}: connects a node to itself`)
    if (!positive(l.areaM2) || !positive(l.distanceM)) issues.push(`link ${i}: areaM2 and distanceM must be above 0`)
    if (l.fractionA !== undefined && !(l.fractionA > 0 && l.fractionA < 1)) issues.push(`link ${i}: fractionA must be between 0 and 1`)
  })
  ;(graph.boundaries ?? []).forEach((b, i) => {
    if (!Number.isInteger(b.node) || b.node < 0 || b.node >= n) issues.push(`boundary ${i}: node index out of range`)
    if (!positive(b.areaM2) || !positive(b.distanceM)) issues.push(`boundary ${i}: areaM2 and distanceM must be above 0`)
    if (b.radiationK !== undefined && !nonNegative(b.radiationK)) issues.push(`boundary ${i}: radiationK must be 0 or above`)
  })
  return issues
}

export interface OpticalAudit {
  /** Optical thickness of each link, σ_face·distance. */
  linkTau: number[]
  minLinkTau: number
  maxLinkTau: number
  /** Links thinner than `OPTICALLY_THIN_TAU`: there the limiter, not diffusion, sets the flux. */
  thinLinks: number[]
  /** Share of links at or above `OPTICALLY_THICK_TAU`. */
  thickFraction: number
}
/** Optical thickness of every link of a graph at its current matter temperatures. Throws a `RangeError` for an invalid graph. */
export function graphOpticalAudit(graph: RadGraph): OpticalAudit {
  const issues = checkRadGraph(graph)
  if (issues.length) throw new RangeError(`invalid radiation graph: ${issues.slice(0, 5).join('; ')}`)
  const sigma = graph.nodes.map(n => extinctionCoefficient(n.densityKgM3, n.absorption, n.scattering, radNodeTemperatureK(n)))
  const linkTau = graph.links.map(l => l.distanceM * faceExtinction(sigma[l.a]!, sigma[l.b]!, l.fractionA ?? .5))
  const thinLinks: number[] = []
  linkTau.forEach((t, i) => { if (t < OPTICALLY_THIN_TAU) thinLinks.push(i) })
  return {
    linkTau, minLinkTau: linkTau.length ? Math.min(...linkTau) : NaN, maxLinkTau: linkTau.length ? Math.max(...linkTau) : NaN, thinLinks,
    thickFraction: linkTau.length ? linkTau.filter(t => t >= OPTICALLY_THICK_TAU).length / linkTau.length : 0
  }
}

// ---- 6. Face conductances and boundaries -----------------------------------------------------------------------------

/** Extinction at a face: the harmonic mean weighted by the distance share of each cell (mean free paths add in series). */
function faceExtinction(sA: number, sB: number, fractionA: number): number { return 1 / (fractionA / sA + (1 - fractionA) / sB) }

/** Power conductance K, m³/s, of a face: the power from a to b is K·(E_a − E_b). Symmetric, so one link moves the same
 * energy out of one cell and into the other. The limiter sees the gradient of the face (E_b − E_a)/d against its mean E. */
function faceConductance(kind: FluxLimiterKind, sA: number, sB: number, fractionA: number, Ea: number, Eb: number, areaM2: number, distanceM: number): number {
  const s = faceExtinction(sA, sB, fractionA), R = gradientParameter((Eb - Ea) / distanceM, s, (Ea + Eb) / 2)
  return areaM2 * SPEED_OF_LIGHT * fluxLimiter(kind, R) / (s * distanceM)
}
/** Conductance of a Marshak face, m³/s: A / (δ/D + 2/c), the cell's limited diffusion in series with the surface condition
 * F = (c/2)(E_wall − E_outside). At most A·c/2, whatever the opacity. */
function boundaryConductance(kind: FluxLimiterKind, sigma: number, E: number, Eout: number, areaM2: number, distanceM: number): number {
  const R = gradientParameter((E - Eout) / distanceM, sigma, (E + Eout) / 2), D = SPEED_OF_LIGHT * fluxLimiter(kind, R) / sigma
  return areaM2 / (distanceM / D + 2 / SPEED_OF_LIGHT)
}

export interface RadConductances {
  /** One entry per link, m³/s. */
  links: number[]
  /** One entry per boundary, m³/s. */
  boundaries: number[]
  /** Extinction coefficient σ of each node at its matter temperature, 1/m. */
  extinctionPerM: number[]
}
/** Conductances of the current state, for inspection and checks. Throws a `RangeError` for an invalid graph. */
export function radConductances(graph: RadGraph, limiter: FluxLimiterKind = 'levermore-pomraning'): RadConductances {
  if (!FLUX_LIMITERS.includes(limiter)) throw new RangeError(`unknown flux limiter ${limiter}`)
  const issues = checkRadGraph(graph)
  if (issues.length) throw new RangeError(`invalid radiation graph: ${issues.slice(0, 5).join('; ')}`)
  const sigma = graph.nodes.map(n => extinctionCoefficient(n.densityKgM3, n.absorption, n.scattering, radNodeTemperatureK(n)))
  return {
    extinctionPerM: sigma,
    links: graph.links.map(l => faceConductance(limiter, sigma[l.a]!, sigma[l.b]!, l.fractionA ?? .5, graph.nodes[l.a]!.radiationJPerM3, graph.nodes[l.b]!.radiationJPerM3, l.areaM2, l.distanceM)),
    boundaries: (graph.boundaries ?? []).map(b => boundaryConductance(limiter, sigma[b.node]!, graph.nodes[b.node]!.radiationJPerM3, radiationEnergyDensity(b.radiationK ?? 0), b.areaM2, b.distanceM))
  }
}

// ---- 7. Matter–radiation exchange ------------------------------------------------------------------------------------

/** Time for the matter temperature to relax towards a fixed radiation field, c_v/(4cκ_a·a·T³), s. */
export function matterRelaxationTimeS(heatCapacityJPerKgK: number, absorptionM2PerKg: number, temperatureK: number): number {
  return positive(heatCapacityJPerKgK) && positive(absorptionM2PerKg) && positive(temperatureK) ? heatCapacityJPerKgK / (4 * SPEED_OF_LIGHT * absorptionM2PerKg * RADIATION_CONSTANT * temperatureK ** 3) : NaN
}
/** Time for the radiation energy to relax towards equilibrium with matter, 1/(cκ_aρ), s. */
export function radiationRelaxationTimeS(absorptionM2PerKg: number, densityKgM3: number): number {
  return positive(absorptionM2PerKg) && positive(densityKgM3) ? 1 / (SPEED_OF_LIGHT * absorptionM2PerKg * densityKgM3) : NaN
}

/** Temperature, K, at which a closed zone with `totalEnergyJPerM3` (radiation plus ρ·e of the matter, per volume) is in
 * equilibrium: a·T⁴ + ρ·e(T) = U. On a latent plateau it is the plateau temperature. NaN when U is below the energy of
 * 0 K or the input is bad. */
export function equilibriumTemperature(spec: {totalEnergyJPerM3: number, densityKgM3: number, matter: MatterSpec}): number {
  const U = spec.totalEnergyJPerM3, rho = spec.densityKgM3
  if (!finite(U) || !positive(rho) || checkMatter(spec.matter).length) return NaN
  const low = (T: number) => RADIATION_CONSTANT * T ** 4 + rho * matterEnergyJPerKg(spec.matter, T, 0)
  const high = (T: number) => RADIATION_CONSTANT * T ** 4 + rho * matterEnergyJPerKg(spec.matter, T, 1)
  if (U < low(0)) return NaN
  let hi = Math.max(1, (Math.abs(U) / RADIATION_CONSTANT) ** .25)
  for (let i = 0; i < 200 && high(hi) < U; i++) hi *= 2
  let lo = 0
  for (let i = 0; i < 200 && hi - lo > 1e-15 * hi; i++) {
    const mid = (lo + hi) / 2
    if (U > high(mid)) lo = mid
    else if (U < low(mid)) hi = mid
    else return mid
  }
  return (lo + hi) / 2
}

// ---- 8. Stable conservative step -------------------------------------------------------------------------------------

export interface RadStepOptions {
  /** Default 'levermore-pomraning'. */
  limiter?: FluxLimiterKind
  /** Picard tolerance on the relative change of energy between iterations. Default 1e-8. */
  tolerance?: number
  /** Most Picard iterations per step. Default 60. */
  maxIterations?: number
  /** Relative residual of the conjugate-gradient solve. Default 1e-12. */
  linearTolerance?: number
}

/** Energy account of a step or run, J. */
export interface RadLedger {
  radiationChangeJ: number
  matterChangeJ: number
  totalChangeJ: number
  /** Energy that entered / left through boundary faces. */
  boundaryInJ: number
  boundaryOutJ: number
  radiationSourceJ: number
  matterSourceJ: number
  /** Net energy from matter to radiation (emission minus absorption). */
  exchangeJ: number
  /** Σ|K·ΔE|·dt over links: energy moved between cells (a transport diagnostic, neither source nor sink). */
  transportedJ: number
  /** totalChangeJ − (boundaryInJ − boundaryOutJ + sources): zero up to rounding. */
  closureErrorJ: number
  /** Σ V·|exchange taken from the budget − exchange evaluated with the final temperatures|·dt: the unsolved part of the
   * nonlinear coupling, small when the Picard iteration converged. */
  consistencyErrorJ: number
}
const emptyLedger = (): RadLedger => ({radiationChangeJ: 0, matterChangeJ: 0, totalChangeJ: 0, boundaryInJ: 0, boundaryOutJ: 0, radiationSourceJ: 0, matterSourceJ: 0, exchangeJ: 0, transportedJ: 0, closureErrorJ: 0, consistencyErrorJ: 0})
function addLedger(into: RadLedger, add: RadLedger) { for (const k of Object.keys(into) as (keyof RadLedger)[]) into[k] += add[k] }

export interface RadStepResult {
  /** False when the step did not converge or left the physical range; the graph is then the input, unchanged. */
  ok: boolean
  reason?: string
  graph: RadGraph
  nodes: RadNode[]
  elapsedS: number
  iterations: number
  linearIterations: number
  /** Largest per-cell change of energy as a share of the cell's energy scale, 0 to 1. */
  relativeChange: number
  minRadiationJPerM3: number
  minTemperatureK: number
  ledger: RadLedger
}

function solveSpd(n: number, la: Int32Array, lb: Int32Array, K: Float64Array, diag: Float64Array, rhs: Float64Array, x: Float64Array, tol: number, maxIter: number) {
  const r = new Float64Array(n), z = new Float64Array(n), p = new Float64Array(n), ap = new Float64Array(n)
  const apply = (v: Float64Array, out: Float64Array) => {
    for (let i = 0; i < n; i++) out[i] = diag[i]! * v[i]!
    for (let l = 0; l < la.length; l++) { const a = la[l]!, b = lb[l]!, k = K[l]!; out[a] =out[a]! - k * v[b]!; out[b] = out[b]! - k * v[a]! }
  }
  let bnorm = 0
  for (let i = 0; i < n; i++) bnorm += rhs[i]! * rhs[i]!
  bnorm = Math.sqrt(bnorm)
  if (bnorm === 0) { x.fill(0); return {iterations: 0, residual: 0} }
  apply(x, ap)
  let rz = 0
  for (let i = 0; i < n; i++) { r[i] = rhs[i]! - ap[i]!; z[i] = r[i]! / diag[i]!; p[i] = z[i]!; rz += r[i]! * z[i]! }
  let it = 0, res = 0
  for (; ; it++) {
    res = 0
    for (let i = 0; i < n; i++) res += r[i]! * r[i]!
    res = Math.sqrt(res) / bnorm
    if (res <= tol || it >= maxIter) break
    apply(p, ap)
    let pap = 0
    for (let i = 0; i < n; i++) pap += p[i]! * ap[i]!
    if (!(pap > 0)) break
    const alpha = rz / pap
    let rzNew = 0
    for (let i = 0; i < n; i++) { x[i] = x[i]! + alpha * p[i]!; r[i] = r[i]! - alpha * ap[i]!; z[i] = r[i]! / diag[i]!; rzNew += r[i]! * z[i]! }
    const beta = rzNew / rz
    rz = rzNew
    for (let i = 0; i < n; i++) p[i] = z[i]! + beta * p[i]!
  }
  return {iterations: it, residual: res}
}

function checkStepOptions(o: RadStepOptions) {
  if (o.limiter !== undefined && !FLUX_LIMITERS.includes(o.limiter)) throw new RangeError(`unknown flux limiter ${o.limiter}`)
  if (o.tolerance !== undefined && !(o.tolerance > 0 && o.tolerance < 1)) throw new RangeError('tolerance must be in (0, 1)')
  if (o.linearTolerance !== undefined && !(o.linearTolerance > 0 && o.linearTolerance < 1)) throw new RangeError('linearTolerance must be in (0, 1)')
  if (o.maxIterations !== undefined && !(Number.isInteger(o.maxIterations) && o.maxIterations >= 1)) throw new RangeError('maxIterations must be an integer of at least 1')
}

/** One backward-Euler step of `dtS` seconds. The radiation equation is solved implicitly with the face conductances and the
 * exchange linearised about the current Picard iterate; the matter energy is then fixed by the budget, so total energy is
 * conserved to rounding whatever the iteration reached. Faces are symmetric (one conductance moves the same energy out of
 * one cell and into the other), so pure diffusion obeys a discrete maximum principle at any step size.
 * Throws a `RangeError` for an invalid graph, a negative `dtS` or a bad option; a step that fails to converge returns
 * `ok: false` and the input graph. */
export function stepRadDiffusion(graph: RadGraph, dtS: number, options: RadStepOptions = {}): RadStepResult {
  checkStepOptions(options)
  if (!nonNegative(dtS)) throw new RangeError('dtS must be a finite number of seconds, 0 or more')
  const issues = checkRadGraph(graph)
  if (issues.length) throw new RangeError(`invalid radiation graph: ${issues.slice(0, 5).join('; ')}${issues.length > 5 ? `; and ${issues.length - 5} more` : ''}`)
  const limiter = options.limiter ?? 'levermore-pomraning', tol = options.tolerance ?? 1e-8, maxIt = options.maxIterations ?? 60, linTol = options.linearTolerance ?? 1e-12
  const nodes = graph.nodes, links = graph.links, bnds = graph.boundaries ?? [], n = nodes.length, nl = links.length, nb = bnds.length
  const fail = (reason: string, iterations: number, linearIterations: number): RadStepResult => ({ok: false, reason, graph, nodes: [...nodes], elapsedS: 0, iterations, linearIterations, relativeChange: 0, minRadiationJPerM3: Math.min(...nodes.map(x => x.radiationJPerM3)), minTemperatureK: NaN, ledger: emptyLedger()})
  const a = RADIATION_CONSTANT, c = SPEED_OF_LIGHT
  const model = nodes.map(x => compileMatter(x.matter))
  const V = Float64Array.from(nodes, x => x.volumeM3), rho = Float64Array.from(nodes, x => x.densityKgM3)
  const E0 = Float64Array.from(nodes, x => x.radiationJPerM3), e0 = Float64Array.from(nodes, x => x.matterEnergyJPerKg)
  const Sr = Float64Array.from(nodes, x => x.radiationSourceWm3 ?? 0), Sm = Float64Array.from(nodes, x => x.matterSourceWm3 ?? 0)
  const T0 = Float64Array.from(nodes, (_, i) => model[i]!.temperature(e0[i]!))
  if (n === 0 || dtS === 0) return {ok: true, graph, nodes: [...nodes], elapsedS: dtS, iterations: 0, linearIterations: 0, relativeChange: 0, minRadiationJPerM3: n ? Math.min(...E0) : NaN, minTemperatureK: n ? Math.min(...T0) : NaN, ledger: emptyLedger()}
  const la = Int32Array.from(links, l => l.a), lb = Int32Array.from(links, l => l.b)
  const Eout = Float64Array.from(bnds, b => radiationEnergyDensity(b.radiationK ?? 0))
  const Ek = Float64Array.from(E0), ek = Float64Array.from(e0), Tk = Float64Array.from(T0)
  const K = new Float64Array(nl), Kb = new Float64Array(nb), sigma = new Float64Array(n), kA = new Float64Array(n)
  const diag = new Float64Array(n), rhs = new Float64Array(n), E1 = new Float64Array(n), e1 = new Float64Array(n), T1 = new Float64Array(n), Gc = new Float64Array(n), div = new Float64Array(n)
  let converged = false, iterations = 0, linearIterations = 0, relativeChange = 0
  for (let it = 1; it <= maxIt; it++) {
    iterations = it
    for (let i = 0; i < n; i++) {
      const x = nodes[i]!, ka = evaluateOpacity(x.absorption, rho[i]!, Tk[i]!), ks = x.scattering ? evaluateOpacity(x.scattering, rho[i]!, Tk[i]!) : 0
      kA[i] = ka; sigma[i] = rho[i]! * (ka + ks)
      if (!(sigma[i]! > 0) || !Number.isFinite(sigma[i]!)) return fail('extinction is not finite and positive', it, linearIterations)
    }
    for (let l = 0; l < nl; l++) { const k = links[l]!; K[l] = faceConductance(limiter, sigma[k.a]!, sigma[k.b]!, k.fractionA ?? .5, Ek[k.a]!, Ek[k.b]!, k.areaM2, k.distanceM) }
    for (let m = 0; m < nb; m++) { const b = bnds[m]!; Kb[m] = boundaryConductance(limiter, sigma[b.node]!, Ek[b.node]!, Eout[m]!, b.areaM2, b.distanceM) }
    for (let i = 0; i < n; i++) {
      const T = Tk[i]!, cK = c * kA[i]! * rho[i]!, a4T3 = 4 * a * T ** 3, ref = model[i]!.reference * T0[i]!
      const de = ek[i]! - e0[i]!
      const s = Math.abs(de) > 1e-10 * Math.abs(ref) ? (T - T0[i]!) / de : model[i]!.slope(e0[i]!)
      const eta = c * kA[i]! * a4T3 * s * dtS, f = 1 / (1 + eta)
      const P = f * cK, Q = f * cK * (a * T ** 4 + a4T3 * s * (e0[i]! - ek[i]! + dtS * Sm[i]! / rho[i]!))
      diag[i] = V[i]! * (1 / dtS + P)
      rhs[i] = V[i]! * (E0[i]! / dtS + Q + Sr[i]!)
    }
    for (let l = 0; l < nl; l++) { diag[la[l]!] = diag[la[l]!]! + K[l]!; diag[lb[l]!] = diag[lb[l]!]! + K[l]! }
    for (let m = 0; m < nb; m++) { const i = bnds[m]!.node; diag[i] = diag[i]! + Kb[m]!; rhs[i] = rhs[i]! + Kb[m]! * Eout[m]! }
    E1.set(Ek)
    const solved = solveSpd(n, la, lb, K, diag, rhs, E1, linTol, Math.max(200, 8 * n))
    linearIterations += solved.iterations
    if (!(solved.residual <= 1e-9)) return fail('radiation solve did not converge', it, linearIterations)
    // Budget closure: what the radiation lost to the matter is what the matter gained.
    div.fill(0)
    for (let l = 0; l < nl; l++) { const q = K[l]! * (E1[la[l]!]! - E1[lb[l]!]!); div[la[l]!] = div[la[l]!]! + q; div[lb[l]!] = div[lb[l]!]! - q }
    for (let m = 0; m < nb; m++) { const i = bnds[m]!.node; div[i] = div[i]! + Kb[m]! * (E1[i]! - Eout[m]!) }
    let worst = 0
    for (let i = 0; i < n; i++) {
      Gc[i] = (V[i]! * (E1[i]! - E0[i]!) / dtS + div[i]!) / V[i]! - Sr[i]!
      e1[i] = e0[i]! + dtS * (-Gc[i]! + Sm[i]!) / rho[i]!
      T1[i] = model[i]!.temperature(e1[i]!)
      if (!Number.isFinite(T1[i]!) || !Number.isFinite(E1[i]!)) return fail('non-finite state', it, linearIterations)
      if (!(T1[i]! > 0)) return fail('matter temperature not above 0', it, linearIterations)
      const scale = E1[i]! + rho[i]! * model[i]!.reference * T1[i]!
      worst = Math.max(worst, (Math.abs(E1[i]! - Ek[i]!) + rho[i]! * Math.abs(e1[i]! - ek[i]!)) / scale)
    }
    Ek.set(E1); ek.set(e1); Tk.set(T1)
    if (worst <= tol) { converged = true; break }
  }
  if (!converged) return fail('Picard iteration did not converge', iterations, linearIterations)
  let minE = Infinity, maxE = 0, minT = Infinity
  for (let i = 0; i < n; i++) { minE = Math.min(minE, E1[i]!); maxE = Math.max(maxE, E1[i]!); minT = Math.min(minT, T1[i]!) }
  if (minE < -1e-9 * maxE) return fail('negative radiation energy', iterations, linearIterations)
  const ledger = emptyLedger()
  for (let i = 0; i < n; i++) {
    ledger.radiationChangeJ += V[i]! * (E1[i]! - E0[i]!); ledger.matterChangeJ += rho[i]! * V[i]! * (e1[i]! - e0[i]!)
    ledger.radiationSourceJ += V[i]! * Sr[i]! * dtS; ledger.matterSourceJ += V[i]! * Sm[i]! * dtS
    ledger.exchangeJ += V[i]! * Gc[i]! * dtS
    const trueG = c * evaluateOpacity(nodes[i]!.absorption, rho[i]!, T1[i]!) * rho[i]! * (a * T1[i]! ** 4 - E1[i]!)
    ledger.consistencyErrorJ += V[i]! * Math.abs(Gc[i]! - trueG) * dtS
    relativeChange = Math.max(relativeChange, (Math.abs(E1[i]! - E0[i]!) + rho[i]! * Math.abs(e1[i]! - e0[i]!)) / (E0[i]! + E1[i]! + rho[i]! * model[i]!.reference * (T0[i]! + T1[i]!)))
  }
  for (let l = 0; l < nl; l++) ledger.transportedJ += Math.abs(K[l]! * (E1[la[l]!]! - E1[lb[l]!]!)) * dtS
  for (let m = 0; m < nb; m++) {
    const p = Kb[m]! * (E1[bnds[m]!.node]! - Eout[m]!) * dtS
    if (p > 0) ledger.boundaryOutJ += p; else ledger.boundaryInJ -= p
  }
  ledger.totalChangeJ = ledger.radiationChangeJ + ledger.matterChangeJ
  ledger.closureErrorJ = ledger.totalChangeJ - (ledger.boundaryInJ - ledger.boundaryOutJ + ledger.radiationSourceJ + ledger.matterSourceJ)
  const result = nodes.map((x, i) => ({...x, radiationJPerM3: E1[i]!, matterEnergyJPerKg: e1[i]!}))
  return {ok: true, graph: {nodes: result, links: graph.links, ...(graph.boundaries ? {boundaries: graph.boundaries} : {})}, nodes: result, elapsedS: dtS, iterations, linearIterations, relativeChange, minRadiationJPerM3: minE, minTemperatureK: minT, ledger}
}

export interface RadEvolveOptions extends RadStepOptions {
  /** First step, s. Default total/1024. */
  initialStepS?: number
  /** Largest step, s. Default the total. */
  maxStepS?: number
  /** Smallest step before the run gives up, s. Default total·1e-9. */
  minStepS?: number
  /** A step that changes some cell's energy by more than this share (0 to 1) is retried with half the step. Default 0.25. */
  maxRelativeChange?: number
  /** Most step attempts, rejected ones included. Default 100000. */
  maxSteps?: number
}
export interface RadEvolveResult {
  graph: RadGraph
  nodes: RadNode[]
  elapsedS: number
  steps: number
  rejected: number
  truncated: boolean
  reason?: string
  ledger: RadLedger
}

/** Advance by `durationS` with adaptive implicit steps: halve after a failed or too-large step, double after a small one.
 * Throws a `RangeError` for an invalid graph or option. A run that cannot continue returns what it reached, `truncated`. */
export function evolveRadDiffusion(graph: RadGraph, durationS: number, options: RadEvolveOptions = {}): RadEvolveResult {
  checkStepOptions(options)
  if (!nonNegative(durationS)) throw new RangeError('durationS must be a finite number of seconds, 0 or more')
  const cap = options.maxRelativeChange ?? .25, maxSteps = options.maxSteps ?? 100000
  if (!(cap > 0 && cap <= 1)) throw new RangeError('maxRelativeChange must be in (0, 1]')
  for (const [k, v] of [['initialStepS', options.initialStepS], ['maxStepS', options.maxStepS], ['minStepS', options.minStepS]] as const) if (v !== undefined && !positive(v)) throw new RangeError(`${k} must be above 0`)
  const issues = checkRadGraph(graph)
  if (issues.length) throw new RangeError(`invalid radiation graph: ${issues.slice(0, 5).join('; ')}`)
  const maxStep = options.maxStepS ?? durationS, minStep = options.minStepS ?? durationS * 1e-9
  let g = graph, remaining = durationS, dt = Math.min(options.initialStepS ?? durationS / 1024, maxStep), steps = 0, rejected = 0, attempts = 0, truncated = false, reason: string | undefined
  const ledger = emptyLedger()
  while (remaining > 1e-13 * durationS && remaining > 0) {
    if (attempts++ >= maxSteps) { truncated = true; reason = 'step budget exhausted'; break }
    dt = Math.min(dt, remaining)
    if (remaining - dt < .5 * dt) dt = remaining
    const r = stepRadDiffusion(g, dt, options)
    const bad = !r.ok || r.relativeChange > cap
    if (bad && dt > minStep) { rejected++; dt /= 2; continue }
    if (!r.ok) { truncated = true; reason = r.reason; break }
    g = r.graph; remaining -= dt; steps++; addLedger(ledger, r.ledger)
    if (r.relativeChange < cap / 2) dt = Math.min(dt * 2, maxStep)
  }
  return {graph: g, nodes: [...g.nodes], elapsedS: durationS - Math.max(0, remaining), steps, rejected, truncated, ...(reason ? {reason} : {}), ledger}
}

/** One zone with no neighbours, relaxed for `durationS`: the local exchange of matter and radiation alone. */
export function relaxZone(node: RadNode, durationS: number, options: RadEvolveOptions = {}): RadEvolveResult & {node: RadNode} {
  const r = evolveRadDiffusion({nodes: [node], links: []}, durationS, options)
  return {...r, node: r.nodes[0]!}
}

// ---- 9. Energy budget ------------------------------------------------------------------------------------------------

export interface RadBudget {
  volumeM3: number
  massKg: number
  radiationJ: number
  /** Σ ρ·V·e. The zero of the matter energy is that of its model (0 K for constant matter, solid at the melting point for a phase material), so only differences are physical. */
  matterJ: number
  /** Latent heat held by non-solid and vapour mass, J, with the convention of `phase.thermalInventory`. 0 for constant matter. */
  matterLatentJ: number
  matterSensibleJ: number
  totalJ: number
  /** radiationJ / (radiationJ + |matterJ|): a size indicator only, since the zero of the matter energy is a convention. */
  radiationShare: number
  maxTemperatureK: number
  minTemperatureK: number
}
/** Energy inventory of a graph. Does not mutate. Throws a `RangeError` for an invalid graph. */
export function radDiffusionBudget(graph: RadGraph): RadBudget {
  const issues = checkRadGraph(graph)
  if (issues.length) throw new RangeError(`invalid radiation graph: ${issues.slice(0, 5).join('; ')}`)
  const out: RadBudget = {volumeM3: 0, massKg: 0, radiationJ: 0, matterJ: 0, matterLatentJ: 0, matterSensibleJ: 0, totalJ: 0, radiationShare: 0, maxTemperatureK: -Infinity, minTemperatureK: Infinity}
  for (const x of graph.nodes) {
    const m = x.densityKgM3 * x.volumeM3, T = radNodeTemperatureK(x)
    out.volumeM3 += x.volumeM3; out.massKg += m; out.radiationJ += x.radiationJPerM3 * x.volumeM3; out.matterJ += m * x.matterEnergyJPerKg
    if (x.matter.kind === 'phase') {
      const s = stateFromEnthalpy(x.matter.material, x.matterEnergyJPerKg, x.matter.pressurePa)
      out.matterLatentJ += m * (x.matter.material.fusionJPerKg * (1 - s.solidFraction) + x.matter.material.vaporizationJPerKg * s.vaporFraction)
    }
    out.maxTemperatureK = Math.max(out.maxTemperatureK, T); out.minTemperatureK = Math.min(out.minTemperatureK, T)
  }
  out.matterSensibleJ = out.matterJ - out.matterLatentJ
  out.totalJ = out.radiationJ + out.matterJ
  const denom = out.radiationJ + Math.abs(out.matterJ)
  out.radiationShare = denom > 0 ? out.radiationJ / denom : 0
  if (!graph.nodes.length) { out.maxTemperatureK = NaN; out.minTemperatureK = NaN }
  return out
}

// ---- 10. Analytic checks ---------------------------------------------------------------------------------------------

/** Decay rate, 1/s, of the cosine mode `mode` on an insulated slab of length L with diffusion coefficient D: D·(mπ/L)². */
export function cosineDecayRate(diffusionM2PerS: number, lengthM: number, mode: number): number {
  return nonNegative(diffusionM2PerS) && positive(lengthM) && Number.isInteger(mode) && mode >= 0 ? diffusionM2PerS * (mode * Math.PI / lengthM) ** 2 : NaN
}
/** Exact solution of constant-coefficient diffusion on an insulated slab [0, L] from `mean + amplitude·cos(mπx/L)`. */
export function cosineModeSolution(spec: {mean: number, amplitude: number, lengthM: number, mode: number, diffusionM2PerS: number}, xM: number, tS: number): number {
  const rate = cosineDecayRate(spec.diffusionM2PerS, spec.lengthM, spec.mode)
  return Number.isNaN(rate) || !finite(xM) || !nonNegative(tS) ? NaN : spec.mean + spec.amplitude * Math.cos(spec.mode * Math.PI * xM / spec.lengthM) * Math.exp(-rate * tS)
}
/** Exact free-space solution of constant-coefficient diffusion in one dimension from a point release of `energyPerAreaJPerM2`
 * at x = 0, plus a uniform background. */
export function gaussianSolution(spec: {energyPerAreaJPerM2: number, diffusionM2PerS: number, background?: number}, xM: number, tS: number): number {
  if (!nonNegative(spec.energyPerAreaJPerM2) || !positive(spec.diffusionM2PerS) || !finite(xM) || !positive(tS)) return NaN
  const s2 = 2 * spec.diffusionM2PerS * tS
  return (spec.background ?? 0) + spec.energyPerAreaJPerM2 / Math.sqrt(2 * Math.PI * s2) * Math.exp(-xM * xM / (2 * s2))
}
