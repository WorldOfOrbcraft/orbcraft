import {mulberry32} from '../../core/random'
// Porous-rock compaction and tensile damage in SI units: pressure Pa, density kg/m3, length m,
// energy J/kg, temperature K. Pressure is positive in compression, tensile stress positive in tension.
// Distension alpha = rho_solid / rho_bulk >= 1 (porosity phi = 1 - 1/alpha), Herrmann P-alpha convention: P = Ps / alpha.
// Compaction follows a quadratic crush curve and is irreversible; cracks grow from a Weibull flaw; a
// cohesive law turns crack opening into lost strength. No deviatoric yield (J2) and no six-lobe scar memory
// (see fractureMemory.ts) live here. Values in `illustrativePorousRock` are authored, uncalibrated, not data.
// No DOM, renderer or game state is referenced; inputs are never mutated.

export interface CrushCurve {
  /** Distension of the virgin material, >= 1 (1 means no pores). */
  alpha0: number
  /** Bulk pressure where pores begin to collapse, Pa (>= 0). */
  elasticPressure: number
  /** Bulk pressure where all pores are gone (alpha = 1), Pa, > elasticPressure. */
  crushPressure: number
}
export interface WeibullFlaws {
  /** Scale strength, Pa: one flaw per reference volume `volume0` activates at this stress. */
  sigma0: number
  /** Weibull modulus (shape), > 0. */
  modulus: number
  /** Reference volume, m3. */
  volume0: number
}
export interface CrackLaw {
  /** Mode-I fracture toughness, Pa*sqrt(m). */
  toughness: number
  /** Geometry factor Y in K = Y sigma sqrt(pi a); 1 for a through crack of half-length a. */
  geometry: number
  /** Terminal (Rayleigh-like) crack speed, m/s. */
  terminalSpeed: number
  /** Subcritical speed at K = Kc, m/s (Charles power law); 0 disables subcritical growth. */
  subcriticalSpeed: number
  /** Subcritical exponent n in v = v0 (K/Kc)^n. */
  subcriticalExponent: number
}
export interface CohesiveLaw {
  /** Peak traction, Pa. */
  strength: number
  /** Initial (penalty) stiffness, Pa/m. */
  stiffness: number
  /** Fracture energy released by full separation, J/m2. */
  fractureEnergy: number
}
export interface PorousMaterial {
  solidDensity: number
  /** Young's modulus of the solid matrix, Pa. */
  solidModulus: number
  poisson: number
  /** Matrix specific heat, J/(kg K). */
  specificHeat: number
  /** Share of irreversible compaction work that becomes matrix heat, [0,1]. */
  heatFraction: number
  crush: CrushCurve
  weibull: WeibullFlaws
  crack: CrackLaw
  cohesive: CohesiveLaw
  /** Volume represented by one material point, m3. */
  volume: number
}

const fin = (v: number, d = 0) => Number.isFinite(v) ? v : d
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

// ---------------------------------------------------------------- 1. P-alpha crush curve
/** Distension on the virgin crush curve at bulk pressure `P`: alpha0 below Pe, 1 above Ps, quadratic between. */
export function crushDistension(c: CrushCurve, P: number): number {
  const p = fin(P)
  if (c.alpha0 <= 1 || p >= c.crushPressure) return 1
  if (p <= c.elasticPressure) return c.alpha0
  const x = (c.crushPressure - p) / (c.crushPressure - c.elasticPressure)
  return 1 + (c.alpha0 - 1) * x * x
}
/** Inverse of `crushDistension`: the bulk pressure that holds distension `alpha` on the virgin curve. */
export function crushCurvePressure(c: CrushCurve, alpha: number): number {
  const a = fin(alpha, c.alpha0)
  if (a >= c.alpha0) return c.elasticPressure
  if (a <= 1) return c.crushPressure
  return c.crushPressure - (c.crushPressure - c.elasticPressure) * Math.sqrt((a - 1) / (c.alpha0 - 1))
}

// ---------------------------------------------------------------- 2. irreversible compaction history
export interface CompactionState {
  /** Current distension, never above the previous value. */
  alpha: number
  /** Largest bulk pressure ever applied, Pa. */
  peakPressure: number
}
export interface CompactionStep {
  state: CompactionState
  /** True when `P` stays below the pressure that holds the current distension: elastic load/unload, no new compaction. */
  elastic: boolean
}
export const virginCompaction = (c: CrushCurve): CompactionState => ({alpha: c.alpha0, peakPressure: 0})
/** Advance the history to bulk pressure `P`: alpha = min(alpha_prev, alpha_crush(P)). Unloading never restores pores. */
export function compactStep(c: CrushCurve, state: CompactionState, P: number): CompactionStep {
  const p = Math.max(0, fin(P))
  const alpha = Math.min(clamp(fin(state.alpha, c.alpha0), 1, c.alpha0), crushDistension(c, p))
  return {state: {alpha, peakPressure: Math.max(fin(state.peakPressure), p)}, elastic: alpha === state.alpha}
}

// ---------------------------------------------------------------- 3. work integral
// F(alpha) = antiderivative of P(alpha) along the crush curve; exact, no quadrature.
function workPotential(c: CrushCurve, alpha: number): number {
  const ps = c.crushPressure, pe = c.elasticPressure
  return ps * alpha - (ps - pe) * (2 / 3) * (alpha - 1) ** 1.5 / Math.sqrt(c.alpha0 - 1)
}
/**
 * Specific compaction work, J/kg of matrix: W = (1/rho_s) * integral of P d(alpha) between two points on the
 * crush curve (alphaFrom >= alphaTo). Closed form; additive across any split of the path.
 */
export function compactionWork(c: CrushCurve, solidDensity: number, alphaFrom: number, alphaTo: number): number {
  if (c.alpha0 <= 1) return 0
  const hi = clamp(fin(alphaFrom, c.alpha0), 1, c.alpha0), lo = clamp(fin(alphaTo, 1), 1, c.alpha0)
  if (hi <= lo) return 0
  return (workPotential(c, hi) - workPotential(c, lo)) / solidDensity
}
/** Trapezoid work along any sampled (P, alpha) path: W = -(1/rho_s) * integral of P d(v/ v_s). Positive for compaction. */
export function pathWork(pressure: readonly number[], alpha: readonly number[], solidDensity: number): number {
  let w = 0
  for (let i = 1; i < Math.min(pressure.length, alpha.length); i++) {
    w += .5 * (fin(pressure[i]) + fin(pressure[i - 1])) * (fin(alpha[i - 1]) - fin(alpha[i]))
  }
  return w / solidDensity
}

// ---------------------------------------------------------------- 4. matrix versus bulk
export const distensionFromPorosity = (phi: number) => 1 / (1 - clamp(fin(phi), 0, .999999))
export const porosityFromDistension = (alpha: number) => 1 - 1 / Math.max(1, fin(alpha, 1))
export const poreBulkDensity = (solidDensity: number, alpha: number) => solidDensity / Math.max(1, fin(alpha, 1))
/** Matrix (solid-skeleton) pressure that corresponds to bulk pressure `P`: Ps = alpha P. */
export const poreMatrixPressure = (P: number, alpha: number) => Math.max(1, fin(alpha, 1)) * fin(P)
/** Bulk pressure carried by matrix pressure `Ps`: P = Ps / alpha. */
export const poreBulkPressure = (Ps: number, alpha: number) => fin(Ps) / Math.max(1, fin(alpha, 1))
/** Elastic bulk modulus of the porous body at fixed distension: K = Ks / alpha. */
export const poreBulkModulus = (solidBulkModulus: number, alpha: number) => solidBulkModulus / Math.max(1, fin(alpha, 1))
/** Elastic bulk sound speed sqrt(K/rho). Under P = Ps/alpha it equals the matrix speed for every alpha (a model property). */
export const poreSoundSpeed = (solidBulkModulus: number, solidDensity: number, alpha: number) =>
  Math.sqrt(poreBulkModulus(solidBulkModulus, alpha) / poreBulkDensity(solidDensity, alpha))

// ---------------------------------------------------------------- 5. pore-collapse heating
export interface PoreHeating {
  /** Irreversible compaction work, J/kg of matrix. */
  work: number
  /** Heat deposited in the matrix, J/kg. */
  heat: number
  /** Temperature rise of the matrix, K. */
  deltaT: number
  /** Heat per bulk volume at the final bulk density, J/m3. */
  heatPerVolume: number
}
/** Heat from collapsing pores between two distensions: heat = eta W, deltaT = heat / cv. Elastic work is excluded. */
export function poreCollapseHeating(m: PorousMaterial, alphaFrom: number, alphaTo: number): PoreHeating {
  const work = compactionWork(m.crush, m.solidDensity, alphaFrom, alphaTo)
  const heat = clamp(fin(m.heatFraction), 0, 1) * work
  return {work, heat, deltaT: heat / m.specificHeat, heatPerVolume: heat * poreBulkDensity(m.solidDensity, Math.min(alphaFrom, alphaTo))}
}

// ---------------------------------------------------------------- 6. Weibull flaw activation
/** Expected number of flaws active at tensile stress `sigma` in volume `V`: N = (V/V0)(sigma/sigma0)^m. */
export const weibullActivated = (w: WeibullFlaws, V: number, sigma: number) =>
  Math.max(0, fin(V)) / w.volume0 * (Math.max(0, fin(sigma)) / w.sigma0) ** w.modulus
/** Probability that at least one flaw in `V` is active at `sigma`: 1 - exp(-N). */
export const weibullFailureProbability = (w: WeibullFlaws, V: number, sigma: number) => -Math.expm1(-weibullActivated(w, V, sigma))
/** Stress at which the weakest flaw of volume `V` has failed with probability p; the size effect is V^(-1/m). */
export function weibullStrength(w: WeibullFlaws, V: number, p: number): number {
  const q = clamp(fin(p), 0, 1 - 1e-15)
  return w.sigma0 * (-Math.log1p(-q) * w.volume0 / V) ** (1 / w.modulus)
}
/**
 * The `count` weakest flaw strengths of a volume `V`, ascending, as a Poisson process in stress:
 * sigma_k = sigma0 (G_k V0 / V)^(1/m) with G_k the k-th arrival of a unit-rate process. Deterministic per seed.
 */
export function flawStrengths(w: WeibullFlaws, V: number, count: number, seed: number): Float64Array {
  const n = Math.max(0, Math.min(1 << 20, Math.trunc(fin(count))))
  const out = new Float64Array(n), rand = mulberry32(Math.trunc(fin(seed)) ^ 0x9e3779b9)
  let g = 0
  for (let k = 0; k < n; k++) {
    g -= Math.log(1 - rand())
    out[k] = w.sigma0 * (g * w.volume0 / V) ** (1 / w.modulus)
  }
  return out
}

// ---------------------------------------------------------------- 7. crack growth
/** Stress intensity K = Y sigma sqrt(pi a) for tensile stress and half-length a; 0 for compression. */
export const stressIntensity = (g: CrackLaw, sigma: number, a: number) =>
  sigma > 0 && a > 0 ? g.geometry * sigma * Math.sqrt(Math.PI * a) : 0
/** Griffith half-length of the flaw that turns critical at tensile stress `sigma`: a = (Kc/(Y sigma))^2 / pi. */
export const griffithFlawSize = (g: CrackLaw, sigma: number) => (g.toughness / (g.geometry * sigma)) ** 2 / Math.PI
/**
 * Crack speed at intensity K: the larger of the Charles subcritical law v0 (K/Kc)^n and the dynamic law
 * vT (1 - (Kc/K)^2) (Freund form), capped at the terminal speed. Continuous at K = Kc.
 */
export function crackSpeed(g: CrackLaw, K: number): number {
  if (!(K > 0)) return 0
  const r = K / g.toughness
  const sub = g.subcriticalSpeed > 0 ? g.subcriticalSpeed * r ** g.subcriticalExponent : 0
  const dyn = r > 1 ? g.terminalSpeed * (1 - 1 / (r * r)) : 0
  return Math.min(g.terminalSpeed, Math.max(sub, dyn))
}
export interface CrackGrowth {
  /** Half-length after the interval, m. */
  length: number
  /** Time actually advanced, s (less than requested only when saturated or out of substeps). */
  elapsed: number
  steps: number
  /** Crack speed at the end, m/s. */
  speed: number
  /** True when the crack reached `maxLength` (the represented element is cut through). */
  saturated: boolean
  /** False when the substep budget ran out before `dt` (very stiff growth). */
  converged: boolean
}
/** Grow a crack under constant tensile stress for `dt`: midpoint substeps, each limited to 5% length growth. */
export function crackGrow(g: CrackLaw, a0: number, sigma: number, dt: number, maxLength = Infinity): CrackGrowth {
  const total = Math.max(0, fin(dt)), s = Math.max(0, fin(sigma))
  let a = Math.max(0, fin(a0)), t = 0, steps = 0
  while (t < total && a < maxLength && steps < 4096) {
    const v = crackSpeed(g, stressIntensity(g, s, a))
    if (v <= 0) {t = total; break}
    const h = Math.min(total - t, .05 * a / v)
    const mid = a + .5 * h * v
    a += h * crackSpeed(g, stressIntensity(g, s, mid))
    t += h
    steps++
  }
  const saturated = a >= maxLength
  if (saturated) a = maxLength
  return {length: a, elapsed: saturated ? t : Math.min(t, total), steps, speed: crackSpeed(g, stressIntensity(g, s, a)), saturated, converged: t >= total || saturated}
}

// ---------------------------------------------------------------- 8. cohesive strength loss
export interface CohesiveOpenings {
  /** Opening at peak traction, m. */
  peak: number
  /** Opening at full separation, m: 2 Gc / strength. */
  critical: number
}
export const cohesiveOpenings = (law: CohesiveLaw): CohesiveOpenings =>
  ({peak: law.strength / law.stiffness, critical: 2 * law.fractureEnergy / law.strength})
/** Traction on the loading envelope: linear to the peak, linear softening to zero at full separation. */
export function cohesiveEnvelope(law: CohesiveLaw, delta: number): number {
  const d = fin(delta), {peak, critical} = cohesiveOpenings(law)
  if (d <= 0) return 0
  if (d <= peak) return law.stiffness * d
  if (d >= critical) return 0
  return law.strength * (critical - d) / (critical - peak)
}
/** Irreversible damage D in [0,1] from the largest opening reached: secant stiffness = (1 - D) K. */
export function cohesiveDamage(law: CohesiveLaw, deltaMax: number): number {
  const d = fin(deltaMax), {peak, critical} = cohesiveOpenings(law)
  if (d <= peak) return 0
  if (d >= critical) return 1
  return 1 - cohesiveEnvelope(law, d) / (law.stiffness * d)
}
/** Fraction of peak traction the interface can still carry after reaching `deltaMax` (1 until softening starts). */
export function cohesiveRetention(law: CohesiveLaw, deltaMax: number): number {
  return fin(deltaMax) <= cohesiveOpenings(law).peak ? 1 : cohesiveEnvelope(law, deltaMax) / law.strength
}
/** Energy dissipated per area, J/m2, after reaching `deltaMax`: area under the envelope minus the recoverable part. Equals Gc at full separation. */
export function cohesiveDissipated(law: CohesiveLaw, deltaMax: number): number {
  const d = Math.min(Math.max(0, fin(deltaMax)), cohesiveOpenings(law).critical), {peak} = cohesiveOpenings(law)
  if (d <= peak) return 0
  const t = cohesiveEnvelope(law, d)
  return .5 * law.strength * peak + .5 * (law.strength + t) * (d - peak) - .5 * t * d
}
export interface CohesiveResult {
  traction: number
  deltaMax: number
  damage: number
}
/** One load/unload step: on the envelope while opening, on the damaged secant when below `deltaMax`; negative opening is elastic contact. */
export function cohesiveLoad(law: CohesiveLaw, deltaMax: number, delta: number): CohesiveResult {
  const d = fin(delta), peak = Math.max(0, fin(deltaMax))
  if (d < 0) return {traction: law.stiffness * d, deltaMax: peak, damage: cohesiveDamage(law, peak)}
  const next = Math.max(peak, d), damage = cohesiveDamage(law, next)
  return {traction: d >= next ? cohesiveEnvelope(law, d) : law.stiffness * (1 - damage) * d, deltaMax: next, damage}
}
/** Fracture energy from toughness (plane strain): G = Kc^2 (1 - nu^2) / E. */
export const griffithEnergy = (toughness: number, modulus: number, poisson: number) => toughness * toughness * (1 - poisson * poisson) / modulus

// ---------------------------------------------------------------- 9. cohesive material point step
export interface PorousPoint {
  alpha: number
  peakPressure: number
  /** Cumulative compaction work, J/kg. */
  work: number
  temperature: number
  /** Half-length of the dominant flaw, m. */
  flawLength: number
  /** Strength of that flaw, Pa. */
  flawStrength: number
  /** Largest crack-face opening reached, m. */
  openingMax: number
  failed: boolean
  time: number
}
export interface PorousLoad {
  /** Bulk pressure, Pa, compression positive. */
  pressure: number
  /** Tensile stress on the flaw, Pa, tension positive. */
  tension: number
  dt: number
}
export interface PorousStepInfo {
  elastic: boolean
  workStep: number
  deltaT: number
  stressIntensity: number
  crackSpeed: number
  /** Crack-face opening at the end of the step, m. */
  opening: number
  damage: number
  retention: number
  /** Tensile traction the cohesive interface can still carry, Pa. */
  tensileCapacity: number
  saturated: boolean
}
/** Material point at rest: virgin distension and the weakest flaw of the point volume (Weibull, seeded) sized by Griffith. */
export function createPorousPoint(m: PorousMaterial, seed: number, temperature = 293.15): PorousPoint {
  const flawStrength = flawStrengths(m.weibull, m.volume, 1, seed)[0]
  return {alpha: m.crush.alpha0, peakPressure: 0, work: 0, temperature, flawLength: griffithFlawSize(m.crack, flawStrength), flawStrength, openingMax: 0, failed: false, time: 0}
}
/**
 * Advance one point by `load`. Order: crush-curve compaction and heating, crack growth from the Weibull flaw
 * under `tension`, crack-face opening 4(1-nu^2) sigma a / (E/alpha) into the cohesive history. Pressure and
 * tension are independent drives; compaction only changes the modulus (E/alpha) through the opening.
 * `failed` is sticky once the opening reaches full separation. Non-finite loads count as zero.
 */
export function stepPorousPoint(m: PorousMaterial, point: PorousPoint, load: PorousLoad): {point: PorousPoint, info: PorousStepInfo} {
  const dt = Math.max(0, fin(load.dt)), sigma = Math.max(0, fin(load.tension))
  const c = compactStep(m.crush, {alpha: point.alpha, peakPressure: point.peakPressure}, load.pressure)
  const workStep = compactionWork(m.crush, m.solidDensity, point.alpha, c.state.alpha)
  const deltaT = clamp(fin(m.heatFraction), 0, 1) * workStep / m.specificHeat
  const element = Math.cbrt(m.volume)
  const grown = crackGrow(m.crack, point.flawLength, sigma, dt, element / 2)
  const modulus = m.solidModulus / c.state.alpha
  const opening = 4 * (1 - m.poisson ** 2) * sigma * grown.length / modulus
  const openingMax = Math.max(point.openingMax, opening)
  const {critical} = cohesiveOpenings(m.cohesive)
  const retention = cohesiveRetention(m.cohesive, openingMax)
  const next: PorousPoint = {
    alpha: c.state.alpha, peakPressure: c.state.peakPressure, work: point.work + workStep, temperature: point.temperature + deltaT,
    flawLength: grown.length, flawStrength: point.flawStrength, openingMax, failed: point.failed || openingMax >= critical, time: point.time + dt
  }
  return {point: next, info: {
    elastic: c.elastic, workStep, deltaT, stressIntensity: stressIntensity(m.crack, sigma, grown.length), crackSpeed: grown.speed, opening,
    damage: cohesiveDamage(m.cohesive, openingMax), retention, tensileCapacity: m.cohesive.strength * retention, saturated: grown.saturated
  }}
}

// ---------------------------------------------------------------- 10. validation, state hygiene, authored preset
/** Human-readable problems with a material; empty when every parameter is physically usable. */
export function porousMaterialIssues(m: PorousMaterial): string[] {
  const out: string[] = []
  const pos = (name: string, v: number) => {if (!(Number.isFinite(v) && v > 0)) out.push(`${name} must be a positive finite number`)}
  pos('solidDensity', m.solidDensity); pos('solidModulus', m.solidModulus); pos('specificHeat', m.specificHeat); pos('volume', m.volume)
  pos('weibull.sigma0', m.weibull.sigma0); pos('weibull.modulus', m.weibull.modulus); pos('weibull.volume0', m.weibull.volume0)
  pos('crack.toughness', m.crack.toughness); pos('crack.geometry', m.crack.geometry); pos('crack.terminalSpeed', m.crack.terminalSpeed)
  pos('cohesive.strength', m.cohesive.strength); pos('cohesive.stiffness', m.cohesive.stiffness); pos('cohesive.fractureEnergy', m.cohesive.fractureEnergy)
  if (!(m.poisson > -1 && m.poisson < .5)) out.push('poisson must lie in (-1, 0.5)')
  if (!(m.heatFraction >= 0 && m.heatFraction <= 1)) out.push('heatFraction must lie in [0, 1]')
  if (!(m.crush.alpha0 >= 1 && Number.isFinite(m.crush.alpha0))) out.push('crush.alpha0 must be >= 1')
  if (!(m.crush.elasticPressure >= 0 && m.crush.crushPressure > m.crush.elasticPressure && Number.isFinite(m.crush.crushPressure))) out.push('crush pressures must satisfy 0 <= elasticPressure < crushPressure')
  if (!(m.crack.subcriticalSpeed >= 0 && m.crack.subcriticalExponent >= 0)) out.push('subcritical speed and exponent must be >= 0')
  if (m.cohesive.stiffness > 0 && m.cohesive.strength > 0 && m.cohesive.fractureEnergy > 0 &&
      cohesiveOpenings(m.cohesive).critical <= cohesiveOpenings(m.cohesive).peak) out.push('cohesive law needs 2 Gc / strength > strength / stiffness')
  return out
}
export function assertPorousMaterial(m: PorousMaterial): PorousMaterial {
  const issues = porousMaterialIssues(m)
  if (issues.length) throw new RangeError(`invalid porous material: ${issues.join('; ')}`)
  return m
}
/** Sanitise an untrusted saved point: wrong shape gives undefined; numbers are clamped to what `m` allows. */
export function normalizePorousPoint(m: PorousMaterial, value: unknown): PorousPoint | undefined {
  if (typeof value !== 'object' || value === null) return
  const v = value as Record<string, unknown>
  const num = (k: string, d: number) => typeof v[k] === 'number' && Number.isFinite(v[k]) ? v[k] as number : d
  const crit = cohesiveOpenings(m.cohesive).critical
  const openingMax = clamp(num('openingMax', 0), 0, crit)
  return {
    alpha: clamp(num('alpha', m.crush.alpha0), 1, m.crush.alpha0), peakPressure: Math.max(0, num('peakPressure', 0)),
    work: Math.max(0, num('work', 0)), temperature: Math.max(0, num('temperature', 293.15)),
    flawLength: Math.max(0, num('flawLength', 0)), flawStrength: Math.max(0, num('flawStrength', 0)), openingMax,
    failed: v.failed === true || openingMax >= crit, time: Math.max(0, num('time', 0))
  }
}
/** Authored, uncalibrated basalt-like rock with 30% porosity. A fresh object each call so overrides never touch a shared copy. */
export function illustrativePorousRock(): PorousMaterial {
  const solidModulus = 70e9, poisson = .25, toughness = 1.5e6
  return {
    solidDensity: 2900, solidModulus, poisson, specificHeat: 800, heatFraction: .8,
    crush: {alpha0: 1 / .7, elasticPressure: 50e6, crushPressure: 1e9},
    weibull: {sigma0: 10e6, modulus: 6, volume0: 1},
    crack: {toughness, geometry: 1, terminalSpeed: 2800, subcriticalSpeed: 1e-2, subcriticalExponent: 30},
    cohesive: {strength: 8e6, stiffness: 1e14, fractureEnergy: griffithEnergy(toughness, solidModulus, poisson)},
    volume: 1e-3
  }
}
