// Source strength of the seismic field (seismic.ts) from the physics of the event (docs/sim-realism-0280.md).
//
// The field is a 2-D membrane: vertical ground displacement w and velocity w_t of long-period surface waves at the
// reference period T = 100 s. Its kinetic energy is (1/2) rho H integral(w_t^2 dA) with rho the crust density and H the
// depth over which a Rayleigh wave of that period carries its energy, taken as the inverse wavenumber c T / (2 pi)
// (56 km for 3.5 km/s). A source is a velocity impulse. It is set by its integral S = integral(dv dA) (m^3/s), which
// fixes the far-field amplitude, so a source narrower than the grid spreads over more cells without growing louder.
// S comes from the radiated energy E_s spread over the physical source area A: dv = sqrt(2 E_s / (rho H A)) and
// S = dv A = sqrt(2 E_s A / (rho H)).
//
// Radiated energy:
// - fault slip: E_s = M0 / (2 x 10^4) (Kanamori 1977, the ratio behind the moment magnitude), with the seismic moment
//   M0 = mu L W D. The rupture width W is the seismogenic thickness over the sine of the dip (Scholz 2002), capped at
//   L / 2. The rigidity is mu = rho (c / 0.92)^2, from the Rayleigh speed c of a Poisson solid.
// - impact: E_s = 1e-4 E_k (Schultz and Gault 1975; Collins, Melosh and Marcus 2005, eq. 40). The impactor kinetic
//   energy E_k is inverted from the final crater diameter with the pi-group scaling of Collins et al. 2005 (eqs. 21,
//   22 and 27) at 45 degrees, for a 3000 kg/m^3 impactor arriving at sqrt(v_esc^2 + (12 km/s)^2).
// Every quantity is SI. The constants describe typical events; a single event can differ by an order of magnitude.

/** Reference period of the seismic field, s (1 / REFERENCE_HZ in seismic.ts). */
export const SEISMIC_REFERENCE_PERIOD_S = 100
/** Radiated energy over seismic moment (Kanamori 1977). */
export const ENERGY_PER_MOMENT = 5e-5
/** Share of an impactor's kinetic energy radiated as seismic waves (Schultz and Gault 1975). */
export const IMPACT_SEISMIC_EFFICIENCY = 1e-4
/** Encounter speed at infinity of an impactor, m/s (Earth-crossing asteroids; gives 16.4 km/s at Earth). */
export const IMPACTOR_INFINITY_MS = 12000
/** Impactor bulk density, kg/m^3 (stony asteroid). */
export const IMPACTOR_DENSITY = 3000
/** Seismogenic thickness (m) and dip (deg) of the two fault kinds the gestures make (Scholz 2002). */
export const THRUST_FAULT = {thicknessM: 50000, dipDeg: 15}
export const NORMAL_FAULT = {thicknessM: 15000, dipDeg: 60}

export interface SeismicMedium {
  /** Crust density, kg/m^3. */
  density: number
  /** Rayleigh-wave speed, m/s. */
  speedMs: number
}

/** Energy-carrying depth of the reference surface wave, m: the inverse wavenumber c T / (2 pi). */
export const energyDepthM = (m: SeismicMedium) => m.speedMs * SEISMIC_REFERENCE_PERIOD_S / (2 * Math.PI)

/** Shear modulus, Pa, from the Rayleigh speed of a Poisson solid (c_R = 0.92 c_S). */
export const rigidityPa = (m: SeismicMedium) => m.density * (m.speedMs / .92) ** 2

/**
 * Narrowest source half-width the field should be given, m: half the reference wavelength c T / 2. The field stands
 * for waves of 100 s and longer; a source narrower than this would radiate the shorter waves that a fine grid carries
 * and a coarse one cannot, so the far field of one event would depend on the resolution.
 */
export const bandWidthM = (m: SeismicMedium) => m.speedMs * SEISMIC_REFERENCE_PERIOD_S / 2

/** Moment magnitude of a seismic moment in N m (IASPEI 2013). */
export const momentMagnitude = (momentNm: number) => 2 / 3 * (Math.log10(momentNm) - 9.1)

export interface FaultRupture {
  lengthM: number
  widthM: number
  slipM: number
  momentNm: number
  energyJ: number
  magnitude: number
}

/** Rupture of length L with slip D on a fault of the given seismogenic thickness and dip. */
export function faultRupture(m: SeismicMedium, lengthM: number, slipM: number, fault = THRUST_FAULT): FaultRupture {
  const widthM = Math.min(lengthM / 2, fault.thicknessM / Math.sin(fault.dipDeg * Math.PI / 180))
  const momentNm = rigidityPa(m) * lengthM * widthM * slipM
  return {lengthM, widthM, slipM, momentNm, energyJ: ENERGY_PER_MOMENT * momentNm, magnitude: momentMagnitude(momentNm)}
}

export interface ImpactorEstimate {
  /** Transient crater diameter, m. */
  transientM: number
  /** Impactor diameter, m. */
  diameterM: number
  /** Impact speed, m/s. */
  speedMs: number
  /** Kinetic energy, J. */
  energyJ: number
  /** Seismic energy, J. */
  seismicJ: number
}

/**
 * Impactor that makes a final crater of diameter D (m) on a target of density `targetDensity` at gravity g, with the
 * simple-to-complex transition at `transitionM` (Collins, Melosh and Marcus 2005, eqs. 21, 22 and 27, inverted).
 */
export function impactorForCrater(D: number, g: number, radiusM: number, targetDensity: number, transitionM: number): ImpactorEstimate {
  const transientM = D <= transitionM ? D / 1.25 : (D * transitionM ** .13 / 1.17) ** (1 / 1.13)
  const speedMs = Math.sqrt(2 * g * radiusM + IMPACTOR_INFINITY_MS ** 2)
  const k = 1.161 * Math.cbrt(IMPACTOR_DENSITY / targetDensity) * speedMs ** .44 * g ** -.22 * Math.cbrt(Math.SQRT1_2)
  const diameterM = (transientM / k) ** (1 / .78)
  const energyJ = .5 * IMPACTOR_DENSITY * Math.PI / 6 * diameterM ** 3 * speedMs * speedMs
  return {transientM, diameterM, speedMs, energyJ, seismicJ: IMPACT_SEISMIC_EFFICIENCY * energyJ}
}

/** Velocity integral S = integral(dv dA), m^3/s, of a source radiating `energyJ` from `areaM2` of ground. */
export function sourceIntegral(m: SeismicMedium, energyJ: number, areaM2: number) {
  if (!(energyJ > 0) || !(areaM2 > 0)) return 0
  return Math.sqrt(2 * energyJ * areaM2 / (m.density * energyDepthM(m)))
}

/** Kinetic energy, J, of ground velocities `wt` (m/s) over cells of `area` (m^2 per row of width W). */
export function fieldKineticJ(m: SeismicMedium, wt: ArrayLike<number>, area: ArrayLike<number>, W: number) {
  let e = 0
  for (let i = 0; i < wt.length; i++) e += wt[i] * wt[i] * area[(i / W) | 0]
  return .5 * m.density * energyDepthM(m) * e
}

/**
 * Fastest ground velocity an elastic wave can carry, m/s: the particle velocity sigma / (rho c) at which its stress
 * reaches the strength of the crust. A stronger source breaks rock instead of radiating more (rock 26 m/s, ice 1.9 m/s).
 */
export const elasticLimitMs = (m: SeismicMedium, strengthPa: number) => strengthPa > 0 ? strengthPa / (m.density * m.speedMs) : Infinity

/**
 * Scales source weights so their velocities integrate to S: dv_i = S w_i / sum(w_j A_j), each at most `maxMs`. Writes
 * `dv` of each source in place, in m/s; sources with no weight keep zero.
 */
export function scaleSources<S extends {i: number; dv: number}>(sources: S[], integral: number, area: ArrayLike<number>, W: number, maxMs = Infinity) {
  let sum = 0, top = 0
  for (const s of sources) {sum += s.dv * area[(s.i / W) | 0]; if (s.dv > top) top = s.dv}
  let k = sum > 0 && integral > 0 ? integral / sum : 0
  if (k * top > maxMs) k = maxMs / top
  for (const s of sources) s.dv *= k
  return sources
}

/**
 * Removes the area-weighted mean of a field on the grid. The membrane equation leaves the uniform (degree 0) part
 * of w and w_t without a restoring force: a source with a net velocity integral would lift the whole surface without
 * end, and a planet carries no such zero-frequency mode. The discrete Laplacian of a constant is zero and its fluxes
 * sum to zero, so every other mode is untouched.
 */
export function removeMean(field: ArrayLike<number> & {[i: number]: number}, area: ArrayLike<number>, W: number) {
  let sum = 0, total = 0
  const H = field.length / W
  for (let y = 0; y < H; y++) {
    let row = 0
    for (let i = y * W; i < (y + 1) * W; i++) row += field[i]
    sum += row * area[y]; total += W * area[y]
  }
  const mean = sum / total
  if (mean !== 0 && mean === mean) for (let i = 0; i < field.length; i++) field[i] -= mean
  return mean
}
