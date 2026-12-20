// Glow of hot debris cooling by radiation (docs/render-0290.md §5; in orbcraft/physics since 0.31, docs/sim-0310.md §5,
// orbcraft/gpu re-exports it). A display model with physical units: what a
// fragment's surface temperature and incandescence are a given time after it formed, so a renderer can dim it by
// physics instead of an arbitrary exp(−age/τ).
//
// Energy: the fragment (sphere of radius a, density ρ, heat capacity c, latent heat L, melt fraction f) loses heat only
// by grey-body radiation from its surface, εσT_s⁴ per unit area (Stefan–Boltzmann), so its specific enthalpy obeys
// dH/dt = −3εσT_s⁴ / (ρa). Temperature follows H with a plateau at the solidus while the melt fraction freezes.
// Background radiation and sunlight are neglected (T ≫ 300 K), so the model is meant for the incandescent phase.
//
// Two surface models:
//  - 'lumped': the surface is at the bulk temperature (Biot number 4εσT³a/k ≪ 1, spatter and small drops up to about
//    0.1 m for basalt at 1500 K). With f = 0 this has the closed form T = T₀(1 + 9εσT₀³t/(ρca))^(−1/3).
//  - 'crust': a conductive skin over a well-mixed (convecting) interior. The surface balances radiation against the
//    flux a half-space conducts after a step in surface temperature, εσT_s⁴ = k(T_b − T_s)/√(πκt) with κ = k/(ρc)
//    (Carslaw & Jaeger 1959, "Conduction of heat in solids", §2.5; the quasi-steady radiative-boundary approximation).
//    The surface dims in minutes to hours while a large interior stays molten for years, as lava crusts do
//    (Harris 2013, "Thermal remote sensing of active volcanoes", ch. 4).
// Basalt defaults: ρ = 2800 kg/m³, c = 1200 J/(kg K), L = 4 × 10⁵ J/kg, k = 2 W/(m K), solidus 1350 K, ε = 0.95
// (Lesher & Spera 2015, "Thermodynamic and transport properties of silicate melts and magma", Encyclopedia of
// Volcanoes ch. 5; Harris 2013 for the emissivity).
import {thermalRadiance} from './radiation'
import {STEFAN_BOLTZMANN} from './contract'

export interface CoolingMaterial {
  /** kg/m³ */
  readonly densityKgM3: number
  /** J/(kg K) */
  readonly heatCapacity: number
  /** J/kg released while the melt fraction freezes at the solidus. */
  readonly latentHeat: number
  /** W/(m K), for the 'crust' surface. */
  readonly conductivity: number
  /** K */
  readonly solidusK: number
  /** 0 to 1 */
  readonly emissivity: number
}

export const BASALT_COOLING: CoolingMaterial = /* @__PURE__ */ Object.freeze({
  densityKgM3: 2800, heatCapacity: 1200, latentHeat: 4e5, conductivity: 2, solidusK: 1350, emissivity: .95,
})

export interface CoolingFragment {
  /** Temperature when it formed, K (above or at the solidus when it carries melt). */
  readonly temperatureK: number
  /** Radius, m. */
  readonly radiusM: number
  /** Molten mass fraction when it formed, 0 to 1 (default 0), e.g. from the specific impact energy. */
  readonly meltFraction?: number
  /** Material; default `BASALT_COOLING`. */
  readonly material?: Partial<CoolingMaterial>
  /** 'lumped' (default) or 'crust'. */
  readonly surface?: 'lumped' | 'crust'
}

export interface CoolingState {
  /** Seconds since formation. */
  readonly seconds: number
  /** Interior temperature, K. */
  readonly bulkK: number
  /** Radiating surface temperature, K. */
  readonly surfaceK: number
  /** Melt fraction left. */
  readonly melt: number
  /** Radiated flux, W/m². */
  readonly fluxWm2: number
}

export interface CoolingCurve {
  /** State at t seconds (clamped at 0 and at the end of the table). */
  at(seconds: number): CoolingState
  /** Emitted radiance ε·B(T_s) relative to a sunlit white Lambert surface at 1 AU, linear RGB (`thermalRadiance`). */
  glow<T extends Float64Array | Float32Array = Float64Array>(seconds: number, out?: T): T
  /** First time the surface falls to `kelvin`, s; Infinity if it does not within the table. */
  secondsTo(kelvin: number): number
  /** Time span of the table, s. */
  readonly endSeconds: number
}

const START = 1e-3, END = 3e13, STEPS = 2400

/** The 'crust' surface balance εσT_s⁴ = k(T_b − T_s)/√(πκt), solved for T_s by Newton from T_b. */
function crustSurface(Tb: number, t: number, k: number, kappa: number, eps: number) {
  const h = k / Math.sqrt(Math.PI * kappa * t), es = eps * STEFAN_BOLTZMANN
  // εσT⁴ + h(T − T_b) = 0 is increasing and convex in T on (0, T_b]: Newton from T_b converges from above.
  let T = Tb
  for (let i = 0; i < 40; i++) {
    const g = es * T ** 4 + h * (T - Tb), step = g / (4 * es * T ** 3 + h)
    T -= step
    if (Math.abs(step) < 1e-9 * Tb) break
  }
  return Math.max(0, Math.min(Tb, T))
}

/**
 * Surface temperature, K, of freshly exposed material whose interior stays at `bulkK` for `seconds` after exposure:
 * the 'crust' balance of `radiativeCooling` (Carslaw & Jaeger 1959 §2.5) without the interior's own cooling, which is
 * exact while the exposed body is much larger than the thermal skin √(κt) (0.31, docs/sim-0310.md §7). `bulkK` at
 * t ≤ 0. Same material defaults (basalt).
 */
export function exposedSurfaceK(bulkK: number, seconds: number, material: Partial<CoolingMaterial> = {}): number {
  const m = {...BASALT_COOLING, ...material}
  if (!(bulkK > 0 && Number.isFinite(bulkK)) || Number.isNaN(seconds) || !(m.densityKgM3 > 0 && m.heatCapacity > 0 && m.conductivity > 0 && m.emissivity > 0 && m.emissivity <= 1))
    throw new RangeError('Exposed surface needs a positive bulk temperature and material')
  if (!(seconds > 0)) return bulkK
  return crustSurface(bulkK, seconds, m.conductivity, m.conductivity / (m.densityKgM3 * m.heatCapacity), m.emissivity)
}

/**
 * Tabulates one fragment's cooling, log-spaced in time from 1 ms to about a million years (2400 midpoint steps;
 * the lumped curve stays within 0.2 % of the closed form, tests/unit/render-0290.spec.ts). Validates inputs.
 */
export function radiativeCooling(fragment: CoolingFragment): CoolingCurve {
  const m = {...BASALT_COOLING, ...fragment.material}
  const {temperatureK: T0, radiusM: a} = fragment, f0 = fragment.meltFraction ?? 0, crust = fragment.surface === 'crust'
  if (![T0, a, f0, ...Object.values(m)].every(Number.isFinite) || !(T0 > 0) || !(a > 0) || !(f0 >= 0 && f0 <= 1) ||
      !(m.densityKgM3 > 0 && m.heatCapacity > 0 && m.latentHeat >= 0 && m.conductivity > 0 && m.solidusK > 0 && m.emissivity > 0 && m.emissivity <= 1))
    throw new RangeError('Cooling needs finite positive temperature, radius and material, melt fraction and emissivity in [0, 1]')
  const {densityKgM3: rho, heatCapacity: c, latentHeat: L, conductivity: k, solidusK: Ts, emissivity: eps} = m
  const plateau = Math.min(T0, Ts), kappa = k / (rho * c)
  // Specific enthalpy measured from 0 K: sensible heat plus the latent heat of the remaining melt.
  const enthalpyOf = (T: number, melt: number) => c * T + L * melt
  const H0 = enthalpyOf(T0, f0), Hp = c * plateau
  const stateOf = (H: number) => {
    if (H <= Hp) return {T: H / c, melt: 0}
    const above = H - Hp
    if (L > 0 && above <= L * f0) return {T: plateau, melt: above / L}
    return {T: plateau + (above - L * f0) / c, melt: f0}
  }
  const surfaceOf = (Tb: number, t: number) => !crust || t <= 0 ? Tb : crustSurface(Tb, t, k, kappa, eps)
  const rate = (H: number, t: number) => {
    const Ts = surfaceOf(stateOf(H).T, t)
    return -3 * eps * STEFAN_BOLTZMANN * Ts ** 4 / (rho * a)
  }
  const times = new Float64Array(STEPS + 1), H = new Float64Array(STEPS + 1)
  times[0] = 0; H[0] = H0
  const ratio = (END / START) ** (1 / (STEPS - 1))
  let t = 0, h = H0
  for (let i = 1; i <= STEPS; i++) {
    const next = START * ratio ** (i - 1), dt = next - t
    const mid = h + .5 * dt * rate(h, t)
    h = Math.max(0, h + dt * rate(mid, t + .5 * dt))
    t = next
    times[i] = t; H[i] = h
  }
  const enthalpyAt = (seconds: number) => {
    const s = Math.min(Math.max(seconds, 0), END)
    if (s <= times[1]) return H[0] + (H[1] - H[0]) * s / times[1]
    const i = Math.min(STEPS - 1, Math.max(1, Math.floor(Math.log(s / START) / Math.log(ratio)) + 1))
    const w = (Math.log(s) - Math.log(times[i])) / (Math.log(times[i + 1]) - Math.log(times[i]))
    return H[i] + (H[i + 1] - H[i]) * Math.min(1, Math.max(0, w))
  }
  const at = (seconds: number): CoolingState => {
    const s = Math.min(Math.max(seconds, 0), END), {T, melt} = stateOf(enthalpyAt(s)), surface = surfaceOf(T, s)
    return {seconds: s, bulkK: T, surfaceK: surface, melt, fluxWm2: eps * STEFAN_BOLTZMANN * surface ** 4}
  }
  return {
    at,
    glow<T extends Float64Array | Float32Array = Float64Array>(seconds: number, out: T = new Float64Array(3) as T): T {
      thermalRadiance(at(seconds).surfaceK, out)
      for (let i = 0; i < 3; i++) out[i] *= eps
      return out
    },
    secondsTo(kelvin) {
      // The surface only cools, so bisect in log time.
      if (at(0).surfaceK <= kelvin) return 0
      if (at(END).surfaceK > kelvin) return Infinity
      let lo = 0, hi = END
      for (let i = 0; i < 200; i++) {
        const mid = lo > 0 ? Math.sqrt(lo * hi) : Math.min(hi / 2, START)
        if (at(mid).surfaceK > kelvin) lo = mid; else hi = mid
        if (lo > 0 && hi / lo < 1 + 1e-9 || hi < 1e-9) break
      }
      return hi
    },
    endSeconds: END,
  }
}
