// Crater scaling: transient and final crater size, depth, morphology and melt of an impact (0.49,
// docs/guides/world.md#physics-crater). SI units; angles in degrees above the horizontal.
//
// Transient crater. Point-source (π-group) scaling (Holsapple 1993, "The scaling of impact processes in planetary
// sciences", Annu. Rev. Earth Planet. Sci. 21, 333): with impactor radius a, mass m, density δ and speed U, a target of
// density ρ and strength Y at gravity g, the apparent crater radius R obeys (Housen & Holsapple 2011, "Ejecta from
// impact craters", Icarus 211, 856, eqs. 10 and 13)
//   gravity:  R (ρ/m)^(1/3) = H₁ (ρ/δ)^((2+μ−6ν)/(3(2+μ))) π₂^(−μ/(2+μ)),   π₂ = g a / U²,
//   strength: R (ρ/m)^(1/3) = H₂ (ρ/δ)^((1−3ν)/3) π₃^(−μ/2),                 π₃ = Y / (ρ U²),
// and the regimes combine as R = (R_g^(−q) + R_s^(−q))^(−1/q), q = (2+μ)/μ: the bracket of Holsapple's combined form,
// so the smaller radius (the process that stops growth first) wins. Constants μ, ν, H₁, H₂ and the ejecta constants of
// `./physics/ejecta` are the rows of Housen & Holsapple 2011 table 3 (`CRATER_TARGETS`). Their rock data are all in
// the strength regime; the gravity H₁ = 0.65 of `rock` is not theirs but chosen so the gravity regime matches
// Collins et al. eq. 21 for a 1 km body at 20 km/s on Earth (within 4 % from 100 m to 10 km bodies, tests).
// The transient diameter at the pre-impact surface is D_tc = 2R sin^(1/3) θ: the angle factor of Collins et al.
// (Chapman & McKinnon 1986), since the π-group data are vertical impacts.
//
// `model: 'collins'` instead uses the gravity-regime fit of the Earth Impact Effects Program (Collins, Melosh & Marcus
// 2005, MAPS 40, 817, eq. 21; Schmidt & Housen 1987): D_tc = 1.161 (δ/ρ)^(1/3) L^0.78 U^0.44 g^−0.22 sin^(1/3) θ (L the
// impactor diameter; 1.365 for water targets).
//
// Transient shape (Collins et al.): depth d_tc = D_tc / 2√2 (eq. 25), volume π D_tc³ / 16√2 (eq. 46), rim height
// D_tc / 14.1 (from eq. 43–46). Maximum excavation depth about a third of d_tc (Melosh 1989, "Impact cratering",
// §5.4).
//
// Final crater (Collins et al.). Simple when D_tc ≤ D_c / 1.25, D_c the simple-to-complex transition, 3.2 km on Earth
// and taken to scale as 1/g elsewhere (Pike 1980; Melosh 1989 ch. 8: about 19 km on the Moon, 8.5 km on Mars):
//   simple:  D_fr = 1.25 D_tc (eq. 22), breccia lens V_br = 0.032 D_fr³ (eq. 23), rim h_fr = 0.07 D_tc⁴ / D_fr³
//            (eq. 48), lens thickness t_br = 2.8 V_br (d_tc + h_fr) / (d_tc D_fr²) (eq. 24), depth d_fr = d_tc + h_fr − t_br
//            (eq. 26);
//   complex: D_fr = 1.17 D_tc^1.13 / D_c^0.13 (eq. 27, McKinnon & Schenk 1985), depth 0.4 km (D_fr / km)^0.3 (eq. 28,
//            Herrick et al. 1997 for Venus, used for Earth: other gravities are not calibrated), rim eq. 48.
// Melt (eq. 30): V_m = 8.9 × 10⁻¹² m³/J · E sin θ for crystalline rock (Pierazzo et al. 1997 granite; about ten times
// more for ice, `meltFactor`), spread over the transient floor as a sheet 4V_m / (π D_tc²) (eq. 31). When V_m exceeds
// the transient volume the crater collapses into a melt province and the final dimensions are not meaningful
// (`meltProvince`, Collins et al.).
// Layers: π-group similarity is physics; the constants are empirical fits; the morphology laws are terrestrial and
// lunar observations. Limits: no layered targets, no target curvature (craters over a tenth of the planet's radius are
// outside the data), no porosity compaction beyond the material rows, no oblique asymmetry.

/** One target material for π-group scaling and the Housen–Holsapple ejecta model. */
export interface CraterTarget {
  /** Bulk density ρ, kg/m³. */
  readonly densityKgM3: number
  /** Strength Y, Pa (0: gravity regime only). */
  readonly strengthPa: number
  /** Velocity exponent μ (1/3 momentum to 2/3 energy scaling). */
  readonly mu: number
  /** Density exponent ν. */
  readonly nu: number
  /** Gravity-regime constant H₁; undefined when the material has no gravity fit. */
  readonly H1?: number
  /** Strength-regime constant H₂; undefined for strengthless materials. */
  readonly H2?: number
  /** Ejection velocity constant C₁ (Housen & Holsapple 2011 eq. 14). */
  readonly C1: number
  /** Ejected mass constant k (eq. 18). */
  readonly k: number
  /** Innermost ejecting position over the impactor radius (eq. 14). */
  readonly n1: number
  /** Outermost ejecting position over the crater radius, gravity and strength regimes (eq. 14). */
  readonly n2Gravity?: number
  readonly n2Strength?: number
  /** Exponent of the slowing near the rim (eq. 14). */
  readonly p: number
  /** Porosity, 0 to 1 (documentation; the constants carry its effect). */
  readonly porosity: number
}

const t = (row: CraterTarget) => Object.freeze(row)
/** Housen & Holsapple 2011 table 3 (cases C1, C2, C3, C4, C6, C7, C8; ν = 0.4, n₁ = 1.2 throughout). `rock`'s H₁ is
 * this module's fit to Collins et al. eq. 21 (see the module notes). */
export const CRATER_TARGETS = Object.freeze({
  water: t({densityKgM3: 1000, strengthPa: 0, mu: .55, nu: .4, H1: .68, C1: 1.5, k: .2, n1: 1.2, n2Gravity: 1.5, p: .5, porosity: 0}),
  rock: t({densityKgM3: 3000, strengthPa: 30e6, mu: .55, nu: .4, H1: .65, H2: 1.1, C1: 1.5, k: .3, n1: 1.2, n2Gravity: 1.5, n2Strength: 1, p: .5, porosity: 0}),
  weaklyCementedBasalt: t({densityKgM3: 2600, strengthPa: .45e6, mu: .46, nu: .4, H2: .38, C1: .18, k: .3, n1: 1.2, n2Strength: 1, p: .3, porosity: .2}),
  sand: t({densityKgM3: 1600, strengthPa: 0, mu: .41, nu: .4, H1: .59, C1: .55, k: .3, n1: 1.2, n2Gravity: 1.3, p: .3, porosity: .35}),
  glassMicrospheres: t({densityKgM3: 1500, strengthPa: 0, mu: .45, nu: .4, H1: .8, C1: 1, k: .5, n1: 1.2, n2Gravity: 1.3, p: .3, porosity: .36}),
  sandFlyAsh: t({densityKgM3: 1500, strengthPa: 4e3, mu: .4, nu: .4, H2: .4, C1: .55, k: .3, n1: 1.2, n2Strength: 1, p: .3, porosity: .45}),
  perliteSand: t({densityKgM3: 1200, strengthPa: 2e3, mu: .35, nu: .4, H2: .81, C1: .6, k: .32, n1: 1.2, n2Strength: 1, p: .2, porosity: .6}),
})
export type CraterTargetName = keyof typeof CRATER_TARGETS

export interface CraterImpact {
  /** Impactor diameter, m. */
  impactorDiameterM: number
  /** Impactor density, kg/m³. */
  impactorDensityKgM3: number
  /** Speed at the surface, m/s (after the atmosphere: `atmosphericEntry(...).groundSpeedMs`). */
  speedMs: number
  /** Angle above the horizontal, degrees (0, 90]. Default 45 (the most probable angle). */
  angleDeg?: number
  /** Surface gravity, m/s². */
  gravityMs2: number
  /** Target: a `CRATER_TARGETS` name or row. Default 'rock'. Its density is overridden by `targetDensityKgM3`. */
  target?: CraterTargetName | CraterTarget
  /** Target density, kg/m³. Default the target row's. */
  targetDensityKgM3?: number
  /** 'pi-group' (default): Housen–Holsapple constants with gravity and strength. 'collins': Collins et al. eq. 21. */
  model?: 'pi-group' | 'collins'
  /** With `model: 'collins'`, a water target (constant 1.365). Default false. */
  water?: boolean
  /** Simple-to-complex transition diameter, m. Default 3200 × 9.81 / g. */
  transitionDiameterM?: number
  /** Melt multiplier over crystalline rock (about 10 for ice, Collins et al.). Default 1. */
  meltFactor?: number
}

export type CraterRegime = 'gravity' | 'strength'
export type CraterMorphology = 'simple' | 'complex'

export interface Crater {
  massKg: number
  energyJ: number
  /** π₂ = g a / U² and π₃ = Y / (ρ U²). */
  pi2: number
  pi3: number
  regime: CraterRegime
  /** Transient diameter at the pre-impact surface, m. */
  transientDiameterM: number
  transientDepthM: number
  transientVolumeM3: number
  /** Rim height of the transient crater, m (D_tc / 14.1). */
  transientRimHeightM: number
  /** Maximum depth from which material is excavated, m. */
  excavationDepthM: number
  transitionDiameterM: number
  morphology: CraterMorphology
  /** Final rim-to-rim diameter, m. */
  finalDiameterM: number
  /** Final depth from rim to floor, m. */
  finalDepthM: number
  /** Final rim height above the pre-impact surface, m. */
  rimHeightM: number
  /** Breccia lens thickness of a simple crater, m (0 for complex craters). */
  brecciaThicknessM: number
  meltVolumeM3: number
  meltMassKg: number
  /** Average thickness of the melt sheet over the transient floor, m. */
  meltSheetThicknessM: number
  /** Melt exceeds the transient volume: a melt province, no topographic crater (Collins et al.). */
  meltProvince: boolean
  /** The resolved target row (with `targetDensityKgM3` applied). */
  target: CraterTarget
}

/** Transient crater radius, m, of the π-group laws (Housen & Holsapple 2011 eqs. 10 and 13, combined). */
function piGroupRadius(target: CraterTarget, a: number, m: number, delta: number, U: number, g: number) {
  const {densityKgM3: rho, mu, nu, H1, H2, strengthPa: Y} = target
  const unit = Math.cbrt(m / rho)
  const Rg = H1 !== undefined && g > 0 ? H1 * unit * (rho / delta) ** ((2 + mu - 6 * nu) / (3 * (2 + mu))) * (g * a / (U * U)) ** (-mu / (2 + mu)) : Infinity
  const Rs = H2 !== undefined && Y > 0 ? H2 * unit * (rho / delta) ** ((1 - 3 * nu) / 3) * (Y / (rho * U * U)) ** (-mu / 2) : Infinity
  if (!Number.isFinite(Rg) && !Number.isFinite(Rs)) throw new RangeError('Crater target needs H1 with gravity or H2 with strength')
  const q = (2 + mu) / mu
  const R = !Number.isFinite(Rs) ? Rg : !Number.isFinite(Rg) ? Rs : (Rg ** -q + Rs ** -q) ** (-1 / q)
  return {R, regime: (Rg <= Rs ? 'gravity' : 'strength') as CraterRegime}
}

/** Resolves a target name or row, with an optional density override. */
export function craterTarget(target: CraterTargetName | CraterTarget = 'rock', densityKgM3?: number): CraterTarget {
  const row = typeof target === 'string' ? CRATER_TARGETS[target] : target
  if (!row) throw new RangeError('Unknown crater target ' + String(target))
  const out = densityKgM3 === undefined ? row : {...row, densityKgM3}
  if (![out.densityKgM3, out.strengthPa, out.mu, out.nu, out.C1, out.k, out.n1, out.p].every(Number.isFinite) || !(out.densityKgM3 > 0 && out.strengthPa >= 0 && out.mu > 0 && out.mu < 1))
    throw new RangeError('Crater target needs a positive density, non-negative strength and mu in (0, 1)')
  return out
}

/** Transient and final crater of one impact (see the module notes). */
export function craterScaling(impact: CraterImpact): Crater {
  const {impactorDiameterM: L, impactorDensityKgM3: delta, speedMs: U, gravityMs2: g} = impact
  const angle = impact.angleDeg ?? 45, meltFactor = impact.meltFactor ?? 1
  if (![L, delta, U, g, angle, meltFactor].every(Number.isFinite) || !(L > 0 && delta > 0 && U > 0 && g > 0 && angle > 0 && angle <= 90 && meltFactor > 0))
    throw new RangeError('Crater scaling needs positive diameter, density, speed, gravity and melt factor and an angle in (0, 90] degrees')
  const target = craterTarget(impact.target, impact.targetDensityKgM3)
  const rho = target.densityKgM3, a = L / 2, m = delta * Math.PI / 6 * L ** 3, E = .5 * m * U * U
  const sin = Math.sin(angle * Math.PI / 180), angleFactor = Math.cbrt(sin)
  const pi2 = g * a / (U * U), pi3 = target.strengthPa / (rho * U * U)
  let Dtc: number, regime: CraterRegime
  if (impact.model === 'collins') {
    Dtc = (impact.water ? 1.365 : 1.161) * Math.cbrt(delta / rho) * L ** .78 * U ** .44 * g ** -.22 * angleFactor
    regime = 'gravity'
  } else {
    const r = piGroupRadius(target, a, m, delta, U, g)
    Dtc = 2 * r.R * angleFactor
    regime = r.regime
  }
  const Dc = impact.transitionDiameterM ?? 3200 * 9.81 / g
  if (!(Dc > 0 && Number.isFinite(Dc))) throw new RangeError('Crater transition diameter must be positive')
  const dtc = Dtc / (2 * Math.SQRT2), Vtc = Math.PI * Dtc ** 3 / (16 * Math.SQRT2)
  const complex = Dtc > Dc / 1.25
  let Dfr: number, dfr: number, hfr: number, tbr = 0
  if (!complex) {
    Dfr = 1.25 * Dtc
    hfr = .07 * Dtc ** 4 / Dfr ** 3
    const Vbr = .032 * Dfr ** 3
    tbr = 2.8 * Vbr * (dtc + hfr) / (dtc * Dfr * Dfr)
    dfr = dtc + hfr - tbr
  } else {
    Dfr = 1.17 * Dtc ** 1.13 / Dc ** .13
    hfr = .07 * Dtc ** 4 / Dfr ** 3
    dfr = 400 * (Dfr / 1000) ** .3
  }
  const Vm = 8.9e-12 * E * sin * meltFactor
  return {massKg: m, energyJ: E, pi2, pi3, regime, transientDiameterM: Dtc, transientDepthM: dtc, transientVolumeM3: Vtc,
    transientRimHeightM: Dtc / 14.1, excavationDepthM: dtc / 3, transitionDiameterM: Dc, morphology: complex ? 'complex' : 'simple',
    finalDiameterM: Dfr, finalDepthM: dfr, rimHeightM: hfr, brecciaThicknessM: tbr, meltVolumeM3: Vm, meltMassKg: Vm * rho,
    meltSheetThicknessM: 4 * Vm / (Math.PI * Dtc * Dtc), meltProvince: Vm > Vtc, target}
}
