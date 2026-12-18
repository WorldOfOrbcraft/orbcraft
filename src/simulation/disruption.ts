// Outcome of a collision between gravity-dominated bodies (docs/sim-realism-0280.md), after Leinhardt and Stewart 2012,
// "Collisions between gravity-dominated bodies. I. Outcome regimes and scaling laws", ApJ 745:79. Equation numbers
// below are theirs.
//
// Units are the caller's, as in collisions.ts: `gravity` in L^3/(M s^2), masses M, radii L, speeds L/s. Specific
// energies come out in L^2/s^2.
//
// - Q_R = mu v^2 / (2 M_tot), the specific impact energy in the centre-of-mass frame (eq. 1).
// - Q*_RD for equal masses and a head-on impact is c* (4/5) pi rho_1 G R_C1^2 (eq. 28), with R_C1 the radius of the
//   combined mass at density rho_1. c* = 1.9 and mu_bar = 0.36 describe strengthless planets (their sec. 4.2).
// - Unequal masses: Q*_RD times ((1 + gamma)^2 / (4 gamma))^(2 / (3 mu_bar) - 1), gamma = m_p / m_t (eq. 23).
// - Oblique impacts: only the interacting part of the projectile couples (eqs. 11 and 12), Q'*_RD = Q*_RD
//   (mu / mu_alpha)^(2 - 3 mu_bar / 2) (eq. 15).
// - Largest remnant: M_lr / M_tot = 1 - Q_R / (2 Q'*_RD) below 1.8 Q'*_RD (eq. 5), 0.1 (Q_R / (1.8 Q'*_RD))^-1.5
//   above it (eq. 44, super-catastrophic).
// - Merging below the mutual escape speed; grazing impacts (b > R_t / (R_t + R_p)) below the disruption threshold
//   are hit-and-run (their sec. 2.2). Debris follows a cumulative power law N(>D) ~ D^-2.85 (their eq. 32 slope).
// The law has a scatter of about a factor 2 in Q*_RD. It does not hold for bodies held together by material strength
// (below about 1 km), where Q*_RD rises again as size falls.

export interface DisruptionOptions {
  /** c* of the gravity regime. Default 1.9 (strengthless planets). */
  cStar?: number
  /** Velocity exponent mu_bar. Default 0.36. */
  muBar?: number
  /**
   * Reference density rho_1 in caller units, M / L^3 (1000 kg/m^3 in SI reproduces the published fits). Default: the
   * pair's own bulk density, which raises Q*_RD by (rho / rho_1)^(1/3), 1.7 for rocky planets.
   */
  density?: number
  /**
   * Mutual escape speed in L/s, replacing sqrt(2 G M / (R_t + R_p)) for the merge test and the debris speed (0.30,
   * docs/sim-0300.md §5). For scenes whose gravity is authored rather than G M / r (v_esc ≈ 0 there merges nothing).
   */
  escapeSpeed?: number
  /**
   * Report the largest remnant as `impact.remnant` (the first fragment) when the outcome singles one out; a collision
   * stepper then keeps it as a solid body even with `fragments: 'passive'` (docs/sim-0300.md §5). Default false.
   */
  remnant?: boolean
  /**
   * Who decides whether a contact breaks (0.31, docs/sim-0310.md §3). `'law'` (default, the 0.30 behaviour): the
   * regimes above. `'speed'`: the speed rules of the solver (`splitSpeed`, `merge`) decide, exactly as without
   * `disruption`, and a shatter takes only its mass shares from the law, a largest remnant of
   * `largestRemnantFraction(Q_R, Q'*_RD)` and power-law debris; fragment speeds keep the `ejecta` energy. The impact's
   * `disruption` then carries the law's regime for information and that fraction, also for a merge regime.
   */
  outcome?: 'law' | 'speed'
}

export type DisruptionRegime = 'merge' | 'hit-and-run' | 'partial' | 'erosion' | 'supercatastrophic'

export interface DisruptionOutcome {
  regime: DisruptionRegime
  /** Q_R, L^2/s^2. */
  specificEnergy: number
  /** Q'*_RD for this mass ratio and angle, L^2/s^2. */
  threshold: number
  /** Largest remnant over the total mass, 0..1; 1 for a merge and for hit-and-run. */
  largestFraction: number
  /** Mutual escape speed at contact, L/s. */
  escapeSpeed: number
  /** Impact parameter b = sin(angle from the line of centres), 0..1. */
  impactParameter: number
}

const CSTAR = 1.9, MU_BAR = .36, SUPER = 1.8, ETA = -1.5

/**
 * Largest remnant over the total mass from the specific impact energy and the catastrophic threshold, without the
 * merge and hit-and-run regimes: 1 − Q_R / (2 Q'*_RD) below 1.8 Q'*_RD (eq. 5), 0.1 (Q_R / (1.8 Q'*_RD))^-1.5 above
 * (eq. 44), clamped to 0..1 (0.31, docs/sim-0310.md §3).
 */
export function largestRemnantFraction(specificEnergy: number, threshold: number): number {
  const x = specificEnergy / threshold, largest = x < SUPER ? 1 - x / 2 : .1 * (x / SUPER) ** ETA
  return Math.min(1, Math.max(0, largest))
}

export function disruptionOutcome(gravity: number, m1: number, r1: number, m2: number, r2: number, speed: number,
  normalSpeed: number, options: DisruptionOptions = {}): DisruptionOutcome {
  const cStar = options.cStar ?? CSTAR, muBar = options.muBar ?? MU_BAR
  const [mt, rt, mp, rp] = m1 >= m2 ? [m1, r1, m2, r2] : [m2, r2, m1, r1]
  const M = mt + mp, mu = mt * mp / M
  const rho1 = options.density ?? M / (4 / 3 * Math.PI * (rt ** 3 + rp ** 3))
  const rc1 = Math.cbrt(3 * M / (4 * Math.PI * rho1))
  const gamma = mp / mt
  const ratio = Math.min(1, Math.max(0, normalSpeed / (speed || 1)))
  const b = Math.sqrt(1 - ratio * ratio)
  const l = (rt + rp) * (1 - b)
  const alpha = l < 2 * rp ? Math.min(1, (3 * rp * l * l - l ** 3) / (4 * rp ** 3)) : 1
  const muAlpha = alpha * mp * mt / (alpha * mp + mt)
  const qHead = cStar * .8 * Math.PI * rho1 * gravity * rc1 * rc1 * ((1 + gamma) ** 2 / (4 * gamma)) ** (2 / (3 * muBar) - 1)
  const threshold = alpha > 0 ? qHead * (mu / muAlpha) ** (2 - 1.5 * muBar) : Infinity
  const specificEnergy = mu * speed * speed / (2 * M)
  const escapeSpeed = options.escapeSpeed ?? Math.sqrt(2 * gravity * M / (rt + rp))
  const x = specificEnergy / threshold
  const largest = x < SUPER ? 1 - x / 2 : .1 * (x / SUPER) ** ETA
  const base = {specificEnergy, threshold, escapeSpeed, impactParameter: b}
  if (!(speed > escapeSpeed)) return {regime: 'merge', largestFraction: 1, ...base}
  if (b > rt / (rt + rp) && x < 1) return {regime: 'hit-and-run', largestFraction: 1, ...base}
  const regime: DisruptionRegime = x >= SUPER ? 'supercatastrophic' : largest * M >= mt ? 'partial' : 'erosion'
  return {regime, largestFraction: Math.min(1, Math.max(0, largest)), ...base}
}

/**
 * Mass shares (summing to 1) of the largest remnant and up to `count - 1` debris pieces. Debris masses follow the
 * cumulative power law N(>m) ~ m^-0.95 (N(>D) ~ D^-2.85), m_k ~ k^-1.05. A piece never outweighs the remnant: excess
 * mass moves down the list. When `count` pieces cannot hold the debris under that cap the shares end equal, and the
 * remnant is then no longer singled out (more pieces are needed for a super-catastrophic outcome).
 */
export function debrisShares(largestFraction: number, count: number): number[] {
  const lr = Math.min(1, Math.max(0, largestFraction)), rest = 1 - lr, n = Math.max(1, Math.floor(count))
  if (!(rest > 1e-12) || n === 1) return [1]
  const k = n - 1, w = Array.from({length: k}, (_, j) => (j + 1) ** (-1 / .95))
  let total = 0
  for (const v of w) total += v
  const share = w.map(v => rest * v / total)
  if (k * lr < rest) return Array(n).fill(1 / n)
  // water-filling under the cap lr: clip the largest pieces and spread their excess over the others by weight
  for (let pass = 0; pass < k; pass++) {
    let excess = 0, free = 0
    for (let j = 0; j < k; j++) if (share[j] > lr) {excess += share[j] - lr; share[j] = lr}
    if (!(excess > 1e-15)) break
    for (let j = 0; j < k; j++) if (share[j] < lr) free += w[j]
    for (let j = 0; j < k; j++) if (share[j] < lr) share[j] += excess * w[j] / free
  }
  return [lr, ...share]
}
