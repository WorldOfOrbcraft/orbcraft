// Long-term cooling of impact melt: a melt sheet in its crater and the magma ocean of a body melted by a giant impact
// (0.49, docs/guides/world.md#physics-thermal-evolution). SI units, temperatures in kelvin.
//
// Melt sheet (`meltSheetCooling`): one-dimensional conduction through the sheet and the rock below it,
//   ∂H/∂t = ∂/∂z (k ∂T/∂z) + q,   H = ρ (c T + L φ(T)),
// the enthalpy method (Voller & Cross 1981; Carslaw & Jaeger 1959, "Conduction of heat in solids", ch. 11), with the
// melt fraction φ rising linearly from the solidus to the liquidus (a step when they are equal). The top radiates as a
// grey body to the sky, εσ(T_s⁴ − T_sky⁴), with T_s from the balance against conduction over the half cell
// (Newton); the bottom of the substrate is held at its starting temperature (or insulated). Explicit Euler in time on
// cell centres (FTCS), Δt = s ρ c Δz² / (3k) with safety s = 0.9: the top cell's conductance is at most 3k/Δz², so
// the scheme is stable and keeps temperatures between their bounds; the latent heat only adds capacity. The error is
// first order in Δt and second in Δz, so O(Δz²) with this Δt; every result carries a Richardson estimate from a
// second run on half the cells (|q_h − q_2h| / 3; the second run costs an eighth of the first) and the energy
// residual of the budget (radiated + lost below − heating + change in enthalpy), which the conservative scheme keeps
// at rounding level. Against the Neumann solution of the one-phase Stefan problem (Carslaw & Jaeger §11.2) the
// solidification front is within 1 % at the default 60 cells (tests/unit/physics-0490.spec.ts).
// The surface temperature is resolved once the conductive skin √(κt) is thicker than a cell (t ≳ Δz²/κ, 54 days for
// a 100 m sheet in 60 cells); before that use `exposedSurfaceK` of `./physics/radiative-cooling`.
// No convection in the melt (a sheet is thin and its viscous melt crusts over: conduction-limited; Onorato et al. 1978,
// "Cooling of the Sudbury melt sheet"), no hydrothermal circulation, no atmosphere, a flat column.
//
// Magma ocean (`magmaOceanCooling`): a well-mixed liquid shell of depth D on a body of radius R_p and gravity g
// (Solomatov 2000, "Fluid dynamics of a terrestrial magma ocean", in Origin of the Earth and Moon, 323; Lebrun et al.
// 2013, JGR Planets 118, 1155). Below the liquidus-to-rheological range the interior convects turbulently and passes
// F = 0.089 k (T − T_s) Ra^(1/3) / D, Ra = α ρ g (T − T_s) D³ / (κ η) (soft-turbulence Nusselt law, Solomatov 2000),
// so F = 0.089 k (T − T_s)^(4/3) (α ρ g / κ η)^(1/3) does not depend on D; the surface radiates that flux,
// εσ(T_s⁴ − T_sky⁴) = F (no atmosphere; a steam atmosphere slows cooling by orders of magnitude, Lebrun et al.), solved
// for T_s by Newton. The shell's heat (sensible c plus latent L dφ/dT over the melting range) changes as
//   M c_eff dT/dt = Q(t) − 4π R_p² F,
// with Q any internal heating (tidal: `./physics/tidal-heating`; radiogenic), integrated by explicit adaptive
// Bogacki–Shampine RK3(2) steps with a local error per step under `tolerance` (default 10⁻⁶ K/K); `errorK` is the sum of
// the accepted local errors, an estimate of the global error. The model ends at the rheological transition, melt
// fraction 0.4 (Solomatov 2000: beyond it the mush flows as a solid and this law no longer holds).
// Layers: conduction, radiation and the enthalpy budget are physics; the Nusselt law is an empirical scaling; the
// material values are authored typical values. Limits: one temperature for the whole ocean (no adiabat, no
// crystallization from the bottom), no crust on the ocean, no atmosphere or sunlight, no compositional evolution.

import {STEFAN_BOLTZMANN} from './contract'

export interface MeltMaterial {
  /** kg/m³ */
  readonly densityKgM3: number
  /** J/(kg K) */
  readonly heatCapacity: number
  /** J/kg released between the liquidus and the solidus. */
  readonly latentHeat: number
  /** W/(m K) */
  readonly conductivity: number
  readonly solidusK: number
  readonly liquidusK: number
  /** 0 to 1 */
  readonly emissivity: number
  /** Volume expansion coefficient, 1/K (magma ocean only). */
  readonly thermalExpansion: number
  /** Dynamic viscosity of the liquid, Pa s (magma ocean only). */
  readonly viscosityPas: number
}

/** Basalt melt: the density, heat capacity, latent heat, conductivity, solidus and emissivity of `BASALT_COOLING`
 * (Lesher & Spera 2015; Harris 2013), liquidus 1500 K, α = 3 × 10⁻⁵ /K, η = 100 Pa s (authored typical values). */
export const BASALT_MELT: MeltMaterial = Object.freeze({
  densityKgM3: 2800, heatCapacity: 1200, latentHeat: 4e5, conductivity: 2, solidusK: 1350, liquidusK: 1500, emissivity: .95,
  thermalExpansion: 3e-5, viscosityPas: 100,
})

/** Peridotite magma ocean: solidus 1400 K (Hirschmann 2000, 1120 °C at 1 bar), liquidus 2000 K, ρ = 3300 kg/m³,
 * c = 1200 J/(kg K), L = 4 × 10⁵ J/kg, k = 2 W/(m K), α = 5 × 10⁻⁵ /K, η = 0.1 Pa s (Solomatov 2000; Lebrun et al. 2013). */
export const PERIDOTITE_MELT: MeltMaterial = Object.freeze({
  densityKgM3: 3300, heatCapacity: 1200, latentHeat: 4e5, conductivity: 2, solidusK: 1400, liquidusK: 2000, emissivity: .95,
  thermalExpansion: 5e-5, viscosityPas: .1,
})

function resolveMaterial(base: MeltMaterial, over: Partial<MeltMaterial> | undefined): MeltMaterial {
  const m = {...base, ...over}
  if (!Object.values(m).every(Number.isFinite) || !(m.densityKgM3 > 0 && m.heatCapacity > 0 && m.latentHeat >= 0 && m.conductivity > 0 &&
      m.solidusK > 0 && m.liquidusK >= m.solidusK && m.emissivity > 0 && m.emissivity <= 1 && m.thermalExpansion > 0 && m.viscosityPas > 0))
    throw new RangeError('Melt material needs positive density, heat capacity, conductivity, solidus, expansion and viscosity, a liquidus at or above the solidus, a non-negative latent heat and an emissivity in (0, 1]')
  return m
}

/** Melt fraction at T of a linear melting range (a step at the solidus when the range is empty). */
const meltAt = (m: MeltMaterial, T: number) => m.liquidusK > m.solidusK ? Math.min(1, Math.max(0, (T - m.solidusK) / (m.liquidusK - m.solidusK))) : T > m.solidusK ? 1 : 0

/** Temperature and melt fraction of a specific enthalpy h = c T + L φ (J/kg). */
function stateOf(m: MeltMaterial, h: number): [number, number] {
  const {heatCapacity: c, latentHeat: L, solidusK: Ts, liquidusK: Tl} = m
  if (h <= c * Ts) return [h / c, 0]
  if (h >= c * Tl + L) return [(h - L) / c, 1]
  if (Tl > Ts) {
    const T = (h + L * Ts / (Tl - Ts)) / (c + L / (Tl - Ts))
    return [T, (T - Ts) / (Tl - Ts)]
  }
  return [Ts, L > 0 ? (h - c * Ts) / L : 0]
}

/** Surface temperature where εσ(T⁴ − T_sky⁴) = G (T_in − T), G a conductance (W/m²K); Newton from T_in. */
function radiativeSurface(Tin: number, G: number, es: number, sky4: number) {
  if (!(Tin ** 4 > sky4)) return Tin
  let T = Tin
  for (let i = 0; i < 50; i++) {
    const f = es * (T ** 4 - sky4) - G * (Tin - T), step = f / (4 * es * T ** 3 + G)
    T -= step
    if (Math.abs(step) < 1e-12 * Tin) break
  }
  return Math.min(Tin, Math.max(Math.sqrt(Math.sqrt(sky4)), T))
}

// ---- Melt sheet ----------------------------------------------------------------------------------------------------------

export interface MeltSheetOptions {
  /** Sheet thickness, m (Collins et al. eq. 31: `craterScaling(...).meltSheetThicknessM`). */
  thicknessM: number
  /** Starting temperature of the sheet, K. */
  temperatureK: number
  /** Default `BASALT_MELT`. Used for the sheet and the substrate. */
  material?: Partial<MeltMaterial>
  /** Rock below the sheet that the column includes, m. Default twice the sheet. */
  substrateThicknessM?: number
  /** Starting (and bottom) temperature of the substrate, K. Default 300. */
  substrateK?: number
  /** Effective sky temperature, K. Default 0 (no back radiation). */
  skyK?: number
  /** Hold the top at this temperature instead of radiating (for validation against conduction solutions). */
  surfaceK?: number
  /** Bottom of the column: 'fixed' at `substrateK` (default) or 'insulated'. */
  bottom?: 'fixed' | 'insulated'
  /** Cells across the sheet. Default 60. */
  cells?: number
  /** Internal heating in the whole column, W/m³. Default 0. */
  heatingWm3?: number
  /** Stop time, s. Default: when no melt is left (at most 10¹⁶ s). */
  endSeconds?: number
  /** Skip the half-resolution run of the error estimate. Default false. */
  skipErrorEstimate?: boolean
}

export interface MeltSheetState {
  seconds: number
  /** Radiating (or held) surface temperature, K. */
  surfaceK: number
  /** Molten thickness Σ φ Δz over the column, m. */
  moltenThicknessM: number
  /** Melt left over the starting melt, 0 to 1. */
  meltFraction: number
  /** Depth of the first cell with melt, m (the solid crust); the column depth when none is left. */
  crustThicknessM: number
  /** Flux leaving the top, W/m². */
  fluxWm2: number
  /** Hottest cell, K. */
  maxK: number
}

export interface MeltSheetCooling {
  /** State at t seconds (linear between steps; clamped to [0, endSeconds]). */
  at(seconds: number): MeltSheetState
  /** First time no melt is left, s; Infinity if not within the run. */
  readonly solidifiedS: number
  /** First time the surface falls to `kelvin`, s (Infinity if not within the run). */
  secondsTo(kelvin: number): number
  readonly endSeconds: number
  readonly steps: number
  readonly timeStepS: number
  readonly cellM: number
  /** |budget residual| / starting enthalpy of the column. */
  readonly energyResidual: number
  /** Richardson estimates from the half-resolution run: solidification time (s) and largest melt-fraction difference
   * over the run (absent with `skipErrorEstimate`). */
  readonly error?: {solidifiedS: number, meltFraction: number}
}

interface SheetRun {
  t: Float64Array, surface: Float64Array, molten: Float64Array, crust: Float64Array, flux: Float64Array, maxK: Float64Array
  n: number, solidified: number, dt: number, dz: number, residual: number, melt0: number, columnM: number
}

function runSheet(o: MeltSheetOptions, m: MeltMaterial, cells: number): SheetRun {
  const {thicknessM: h0, temperatureK: T0} = o
  const sub = o.substrateThicknessM ?? 2 * h0, Tsub = o.substrateK ?? 300, sky4 = (o.skyK ?? 0) ** 4, q = o.heatingWm3 ?? 0
  const dz = h0 / cells, nSub = Math.round(sub / dz), N = cells + nSub
  const {densityKgM3: rho, heatCapacity: c, conductivity: k, emissivity: eps} = m
  const es = eps * STEFAN_BOLTZMANN, fixedTop = o.surfaceK, insulated = o.bottom === 'insulated'
  const dt = .9 * rho * c * dz * dz / (3 * k)
  const H = new Float64Array(N), T = new Float64Array(N), phi = new Float64Array(N), flux = new Float64Array(N + 1)
  const hOf = (Tk: number) => c * Tk + m.latentHeat * meltAt(m, Tk)
  for (let i = 0; i < N; i++) {H[i] = rho * hOf(i < cells ? T0 : Tsub); [T[i], phi[i]] = stateOf(m, H[i] / rho)}
  let melt0 = 0
  for (let i = 0; i < N; i++) melt0 += phi[i] * dz
  const end = o.endSeconds ?? 1e16
  // Records: one per step, grown as needed.
  let cap = 1024
  let rec = {t: new Float64Array(cap), surface: new Float64Array(cap), molten: new Float64Array(cap), crust: new Float64Array(cap), flux: new Float64Array(cap), maxK: new Float64Array(cap)}
  let n = 0, t = 0, solidified = Infinity, radiated = 0, below = 0, heated = 0
  let E0 = 0
  for (let i = 0; i < N; i++) E0 += H[i] * dz
  const record = (surfaceK: number, top: number) => {
    if (n === cap) {
      cap *= 2
      const grow = (a: Float64Array) => {const b = new Float64Array(cap); b.set(a); return b}
      rec = {t: grow(rec.t), surface: grow(rec.surface), molten: grow(rec.molten), crust: grow(rec.crust), flux: grow(rec.flux), maxK: grow(rec.maxK)}
    }
    let molten = 0, crust = -1, maxK = 0
    for (let i = 0; i < N; i++) {molten += phi[i] * dz; if (crust < 0 && phi[i] > 0) crust = i * dz; if (T[i] > maxK) maxK = T[i]}
    rec.t[n] = t; rec.surface[n] = surfaceK; rec.molten[n] = molten; rec.crust[n] = crust < 0 ? N * dz : crust; rec.flux[n] = top; rec.maxK[n] = maxK
    n++
    return molten
  }
  const topFlux = (): [number, number] => {
    if (fixedTop !== undefined) return [fixedTop, 2 * k * (T[0] - fixedTop) / dz]
    const Ts = radiativeSurface(T[0], 2 * k / dz, es, sky4)
    return [Ts, es * (Ts ** 4 - sky4)]
  }
  let [Ts, top] = topFlux()
  record(Ts, top)
  const maxSteps = 5e7
  for (let step = 0; step < maxSteps && t < end; step++) {
    const d = Math.min(dt, end - t)
    // Downward flux through face i (into cell i from above); the top face carries the flux leaving upward.
    flux[0] = -top
    for (let i = 1; i < N; i++) flux[i] = k * (T[i - 1] - T[i]) / dz
    flux[N] = insulated ? 0 : 2 * k * (T[N - 1] - Tsub) / dz
    for (let i = 0; i < N; i++) {H[i] += d * ((flux[i] - flux[i + 1]) / dz + q); [T[i], phi[i]] = stateOf(m, H[i] / rho)}
    radiated += d * top; below += d * flux[N]; heated += d * q * N * dz
    t += d
    ;[Ts, top] = topFlux()
    const molten = record(Ts, top)
    if (molten <= 0 && o.endSeconds === undefined) {solidified = t; break}
    if (molten <= 0 && solidified === Infinity) solidified = t
  }
  let E = 0
  for (let i = 0; i < N; i++) E += H[i] * dz
  const residual = Math.abs(E0 + heated - radiated - below - E) / E0
  return {t: rec.t, surface: rec.surface, molten: rec.molten, crust: rec.crust, flux: rec.flux, maxK: rec.maxK, n, solidified, dt, dz, residual, melt0, columnM: N * dz}
}

function sheetAt(r: SheetRun, seconds: number): MeltSheetState {
  const s = Math.min(Math.max(seconds, 0), r.t[r.n - 1])
  // Uniform steps except the last: index by the step length.
  let i = Math.min(r.n - 2, Math.max(0, Math.floor(s / r.dt)))
  while (i > 0 && r.t[i] > s) i--
  while (i < r.n - 2 && r.t[i + 1] < s) i++
  const j = Math.min(i + 1, r.n - 1), w = r.t[j] > r.t[i] ? (s - r.t[i]) / (r.t[j] - r.t[i]) : 0
  const lerp = (a: Float64Array) => a[i] + (a[j] - a[i]) * w
  const molten = lerp(r.molten)
  return {seconds: s, surfaceK: lerp(r.surface), moltenThicknessM: molten, meltFraction: r.melt0 > 0 ? molten / r.melt0 : 0,
    crustThicknessM: lerp(r.crust), fluxWm2: lerp(r.flux), maxK: lerp(r.maxK)}
}

/**
 * Cooling of a melt sheet over its substrate by conduction and radiation (see the module notes). The step count grows
 * as the square of `cells` and does not depend on the thickness (about 2100 steps at the default 60 for a sheet that
 * freezes, 76 % of its cost; the error run adds the rest).
 */
export function meltSheetCooling(options: MeltSheetOptions): MeltSheetCooling {
  const m = resolveMaterial(BASALT_MELT, options.material)
  const cells = options.cells ?? 60
  const {thicknessM: h, temperatureK: T0} = options
  if (![h, T0, cells].every(Number.isFinite) || !(h > 0 && T0 > 0 && cells >= 4 && Number.isInteger(cells)) ||
      !(options.substrateThicknessM === undefined || options.substrateThicknessM >= 0 && Number.isFinite(options.substrateThicknessM)) ||
      !(options.substrateK === undefined || options.substrateK > 0) || !(options.skyK === undefined || options.skyK >= 0) ||
      !(options.surfaceK === undefined || options.surfaceK > 0) || !(options.heatingWm3 === undefined || Number.isFinite(options.heatingWm3)) ||
      !(options.endSeconds === undefined || options.endSeconds > 0))
    throw new RangeError('Melt sheet needs a positive thickness and temperature, an integer cell count of at least 4 and valid substrate, sky, surface, heating and end')
  const run = runSheet(options, m, cells)
  let error: MeltSheetCooling['error']
  if (!options.skipErrorEstimate) {
    const coarse = runSheet(options, m, Math.max(2, Math.round(cells / 2)))
    let worst = 0
    for (let i = 0; i < run.n; i += Math.max(1, Math.floor(run.n / 256))) {
      const s = run.t[i], a = sheetAt(run, s).meltFraction, b = sheetAt(coarse, s).meltFraction
      worst = Math.max(worst, Math.abs(a - b))
    }
    error = {solidifiedS: Number.isFinite(run.solidified) && Number.isFinite(coarse.solidified) ? Math.abs(run.solidified - coarse.solidified) / 3 : Infinity,
      meltFraction: worst / 3}
  }
  return {
    at: seconds => sheetAt(run, seconds),
    solidifiedS: run.solidified,
    secondsTo(kelvin) {
      for (let i = 0; i < run.n; i++) if (run.surface[i] <= kelvin) {
        if (i === 0) return 0
        const a = run.surface[i - 1], b = run.surface[i]
        return run.t[i - 1] + (run.t[i] - run.t[i - 1]) * (a - kelvin) / (a - b)
      }
      return Infinity
    },
    endSeconds: run.t[run.n - 1], steps: run.n - 1, timeStepS: run.dt, cellM: run.dz, energyResidual: run.residual,
    ...(error ? {error} : {}),
  }
}

// ---- Magma ocean ---------------------------------------------------------------------------------------------------------

export interface MagmaOceanOptions {
  /** Depth of the molten shell, m. */
  depthM: number
  /** Radius of the body, m. */
  planetRadiusM: number
  /** Surface gravity, m/s². */
  gravityMs2: number
  /** Starting temperature of the ocean, K. */
  temperatureK: number
  /** Default `PERIDOTITE_MELT`. */
  material?: Partial<MeltMaterial>
  /** Effective sky temperature, K. Default 0. */
  skyK?: number
  /** Internal heating of the shell, W (a number or a function of time): tidal, radiogenic. Default 0. */
  heatingW?: number | ((seconds: number) => number)
  /** Melt fraction of the rheological transition, where the run ends. Default 0.4 (Solomatov 2000). */
  rheologicalFraction?: number
  /** Stop time, s. Default 10¹⁶ (about 300 Myr). */
  endSeconds?: number
  /** Local error per step over the temperature. Default 10⁻⁶. */
  tolerance?: number
}

export interface MagmaOceanState {
  seconds: number
  /** Ocean (interior) temperature, K. */
  temperatureK: number
  /** Radiating surface temperature, K. */
  surfaceK: number
  meltFraction: number
  /** Surface flux, W/m². */
  fluxWm2: number
  /** Internal heating, W. */
  heatingW: number
}

export interface MagmaOceanCooling {
  at(seconds: number): MagmaOceanState
  /** When the melt fraction reaches `rheologicalFraction`, s; Infinity if not within the run (e.g. heating holds it). */
  readonly rheologicalTransitionS: number
  /** First time the interior falls to `kelvin`, s. */
  secondsTo(kelvin: number): number
  readonly endSeconds: number
  readonly steps: number
  /** Sum of the accepted local error estimates, K. */
  readonly errorK: number
  /** Mass of the shell, kg. */
  readonly massKg: number
}

/** Cooling of a convecting magma ocean through its radiating surface (see the module notes). */
export function magmaOceanCooling(options: MagmaOceanOptions): MagmaOceanCooling {
  const m = resolveMaterial(PERIDOTITE_MELT, options.material)
  const {depthM: D, planetRadiusM: Rp, gravityMs2: g, temperatureK: T0} = options
  const phiC = options.rheologicalFraction ?? .4, end = options.endSeconds ?? 1e16, tol = options.tolerance ?? 1e-6, sky = options.skyK ?? 0
  if (![D, Rp, g, T0, phiC, end, tol, sky].every(Number.isFinite) || !(D > 0 && Rp >= D && g > 0 && T0 > 0 && phiC >= 0 && phiC < 1 && end > 0 && tol > 0 && sky >= 0))
    throw new RangeError('Magma ocean needs a positive depth no deeper than the radius, positive gravity, temperature, end and tolerance, a rheological fraction in [0, 1) and a non-negative sky')
  const heating = typeof options.heatingW === 'function' ? options.heatingW : (() => {const q = options.heatingW ?? 0; return () => q})()
  const {densityKgM3: rho, heatCapacity: c, latentHeat: L, conductivity: k, emissivity: eps, thermalExpansion: alpha, viscosityPas: eta} = m
  const mass = rho * 4 / 3 * Math.PI * (Rp ** 3 - (Rp - D) ** 3), area = 4 * Math.PI * Rp * Rp
  const kappa = k / (rho * c), es = eps * STEFAN_BOLTZMANN, sky4 = sky ** 4
  const B = .089 * k * Math.cbrt(alpha * rho * g / (kappa * eta))
  const range = m.liquidusK - m.solidusK
  const capacity = (T: number) => c + (range > 0 && T > m.solidusK && T < m.liquidusK ? L / range : 0)
  /** Surface where εσ(T_s⁴ − T_sky⁴) = B (T − T_s)^(4/3): the left rises and the right falls in T_s, so bisect then Newton. */
  const surfaceOf = (T: number) => {
    if (!(T > sky)) return T
    let lo = sky, hi = T
    for (let i = 0; i < 60; i++) {
      const mid = .5 * (lo + hi)
      if (es * (mid ** 4 - sky4) > B * (T - mid) ** (4 / 3)) hi = mid; else lo = mid
      if (hi - lo < 1e-10 * T) break
    }
    return .5 * (lo + hi)
  }
  const fluxOf = (T: number) => {const Ts = surfaceOf(T); return {Ts, F: es * (Ts ** 4 - sky4)}}
  const rate = (t: number, T: number) => (heating(t) - area * fluxOf(T).F) / (mass * capacity(T))
  const melt = (T: number) => meltAt(m, T)
  const ts: number[] = [0], Tv: number[] = [T0]
  let t = 0, T = T0, h = Math.min(end, 1), errorK = 0, steps = 0, transition = melt(T0) <= phiC ? 0 : Infinity
  let k1 = rate(t, T)
  // Bogacki–Shampine 3(2) with first-same-as-last.
  while (t < end && transition === Infinity && steps < 1e7) {
    h = Math.min(h, end - t)
    const k2 = rate(t + h / 2, T + h / 2 * k1), k3 = rate(t + .75 * h, T + .75 * h * k2)
    const next = T + h * (2 / 9 * k1 + 1 / 3 * k2 + 4 / 9 * k3)
    const k4 = rate(t + h, next)
    const err = Math.abs(h * (-5 / 72 * k1 + 1 / 12 * k2 + 1 / 9 * k3 - 1 / 8 * k4))
    const scale = tol * Math.max(T, 1)
    if (err <= scale || h < 1e-6) {
      const prevT = T, prevt = t
      t += h; T = next; k1 = k4; errorK += err; steps++
      ts.push(t); Tv.push(T)
      if (melt(T) <= phiC && melt(prevT) > phiC) {
        // Linear crossing of the melt fraction within the step.
        const target = range > 0 ? m.solidusK + phiC * range : m.solidusK
        transition = prevt + (t - prevt) * (prevT - target) / (prevT - T)
      }
      if (Math.abs(k1) * Math.max(t, 1) < 1e-12 * T && t > 1) break
    }
    h *= Math.min(5, Math.max(.2, .9 * Math.cbrt(scale / Math.max(err, 1e-300))))
  }
  const at = (seconds: number): MagmaOceanState => {
    const s = Math.min(Math.max(seconds, 0), ts[ts.length - 1])
    let lo = 0, hi = ts.length - 1
    while (hi - lo > 1) {const mid = (lo + hi) >> 1; if (ts[mid] <= s) lo = mid; else hi = mid}
    const w = ts[hi] > ts[lo] ? (s - ts[lo]) / (ts[hi] - ts[lo]) : 0, Tk = Tv[lo] + (Tv[hi] - Tv[lo]) * w
    const {Ts, F} = fluxOf(Tk)
    return {seconds: s, temperatureK: Tk, surfaceK: Ts, meltFraction: melt(Tk), fluxWm2: F, heatingW: heating(s)}
  }
  return {
    at,
    rheologicalTransitionS: transition,
    secondsTo(kelvin) {
      if (T0 <= kelvin) return 0
      for (let i = 1; i < ts.length; i++) if (Tv[i] <= kelvin) return ts[i - 1] + (ts[i] - ts[i - 1]) * (Tv[i - 1] - kelvin) / (Tv[i - 1] - Tv[i])
      return Infinity
    },
    endSeconds: ts[ts.length - 1], steps, errorK, massKg: mass,
  }
}
