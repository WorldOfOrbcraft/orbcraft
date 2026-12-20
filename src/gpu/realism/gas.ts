// Atmospheres from gas properties (0.49, docs/guides/realism.md). The Rayleigh coefficients, scale heights and the
// refractivity a caster's atmosphere bends sunlight with all follow from a few measured gas properties, so a planet
// other than Earth gets its air from its pressure, temperature, gravity and composition instead of from a colour.
//
// Rayleigh cross-section per molecule (Bodhaine et al. 1999, J. Atmos. Ocean. Tech. 16:1854, eq. 2):
//   σ(λ) = 24π³ / (λ⁴ N_s²) · ((n_s² − 1) / (n_s² + 2))² · F_K
// with n_s the refractive index at the reference number density N_s and F_K the King correction factor; the
// scattering coefficient is β = σ·N at the surface number density N = P / (k T). The refractivity n − 1 is
// proportional to number density (Gladstone–Dale), which the surface refractivity uses too.
import type {AtmosphereScattering} from '../atmosphereScattering'

const BOLTZMANN = 1.380649e-23
const GAS_CONSTANT = 8.314462618
const AVOGADRO = 6.02214076e23

/** Optical and bulk properties of a gas, at a stated reference state. */
export interface GasProperties {
  /** n − 1 at the reference state: a constant, or a function of the vacuum wavelength in micrometres. */
  readonly refractivity: number | ((micrometres: number) => number)
  readonly referenceTemperatureK: number
  readonly referencePressurePa: number
  /** King correction factor for depolarisation (≥ 1). */
  readonly kingFactor: number
  /** Mean molar mass, kg/mol. */
  readonly molarMassKgPerMol: number
}

/**
 * Dry air with 450 ppm CO₂: refractivity of Ciddor 1996 (Appl. Opt. 35:1566, eq. 1, standard air at 15 °C and
 * 101 325 Pa), King factor 1.049 at 550 nm (Bates 1984; Bodhaine et al. 1999 table), molar mass 28.9644 g/mol.
 */
export const AIR: GasProperties = /* @__PURE__ */ Object.freeze({
  refractivity: (um: number) => {const s2 = 1 / (um * um); return (5791817 / (238.0185 - s2) + 167909 / (57.362 - s2)) * 1e-8},
  referenceTemperatureK: 288.15, referencePressurePa: 101325, kingFactor: 1.049, molarMassKgPerMol: .0289644,
})

/**
 * Carbon dioxide: n − 1 = 4.49 × 10⁻⁴ at 0 °C and 101 325 Pa (589 nm; CRC Handbook of Chemistry and Physics,
 * "Index of refraction of gases"), taken as constant across the visible; King factor 1.14 (Sneep & Ubachs 2005,
 * J. Quant. Spectrosc. Radiat. Transfer 92:293); 44.01 g/mol.
 */
export const CO2: GasProperties = /* @__PURE__ */ Object.freeze({
  refractivity: 4.49e-4, referenceTemperatureK: 273.15, referencePressurePa: 101325, kingFactor: 1.14, molarMassKgPerMol: .04401,
})

/** Nitrogen: n − 1 = 2.98 × 10⁻⁴ at 0 °C and 101 325 Pa (CRC Handbook, 589 nm), King factor 1.034 (Bates 1984), 28.013 g/mol. */
export const N2: GasProperties = /* @__PURE__ */ Object.freeze({
  refractivity: 2.98e-4, referenceTemperatureK: 273.15, referencePressurePa: 101325, kingFactor: 1.034, molarMassKgPerMol: .028013,
})

/** A gas at a planet's surface. An isothermal column: the temperature sets the scale height. */
export interface PlanetGas {
  readonly gas: GasProperties
  readonly surfacePressurePa: number
  readonly temperatureK: number
  readonly gravityMs2: number
}

/** Earth: US Standard Atmosphere 1976 sea level (101 325 Pa, 288.15 K) and standard gravity. */
export const EARTH_GAS: PlanetGas = /* @__PURE__ */ Object.freeze({gas: AIR, surfacePressurePa: 101325, temperatureK: 288.15, gravityMs2: 9.80665})

/**
 * Mars: CO₂ at the mean surface pressure of about 610 Pa and a column temperature of 210 K, gravity 3.721 m/s²
 * (NASA Mars Fact Sheet). The gas is taken as pure CO₂ (about 95 % by volume).
 */
export const MARS_GAS: PlanetGas = /* @__PURE__ */ Object.freeze({gas: CO2, surfacePressurePa: 610, temperatureK: 210, gravityMs2: 3.721})

function checkGas(g: PlanetGas) {
  const {gas} = g
  if (!(g.surfacePressurePa > 0 && g.temperatureK > 0 && g.gravityMs2 > 0 && gas.referenceTemperatureK > 0 &&
      gas.referencePressurePa > 0 && gas.kingFactor >= 1 && gas.molarMassKgPerMol > 0) ||
      ![g.surfacePressurePa, g.temperatureK, g.gravityMs2].every(Number.isFinite))
    throw new RangeError('Gas parameters must be finite and positive, with a King factor ≥ 1')
}

const refractivityAt = (gas: GasProperties, um: number) => typeof gas.refractivity === 'number' ? gas.refractivity : gas.refractivity(um)

/** Isothermal pressure scale height R T / (M g), metres. */
export function scaleHeightM(g: PlanetGas) {
  checkGas(g)
  return GAS_CONSTANT * g.temperatureK / (g.gas.molarMassKgPerMol * g.gravityMs2)
}

/** Rayleigh cross-section per molecule at a vacuum wavelength in nanometres, m² (Bodhaine et al. 1999, eq. 2). */
export function rayleighCrossSection(gas: GasProperties, wavelengthNm: number) {
  const um = wavelengthNm / 1000, n = 1 + refractivityAt(gas, um), lambda = wavelengthNm * 1e-9
  const Ns = gas.referencePressurePa / (BOLTZMANN * gas.referenceTemperatureK)
  const lorentz = (n * n - 1) / (n * n + 2)
  return 24 * Math.PI ** 3 / (lambda ** 4 * Ns * Ns) * lorentz * lorentz * gas.kingFactor
}

/** Rayleigh scattering coefficients at the surface, m⁻¹, at the given wavelengths (default 680, 550, 440 nm, as the air uniforms). */
export function rayleighScattering(g: PlanetGas, wavelengthsNm: readonly [number, number, number] = [680, 550, 440]): [number, number, number] {
  checkGas(g)
  const N = g.surfacePressurePa / (BOLTZMANN * g.temperatureK)
  return wavelengthsNm.map(l => rayleighCrossSection(g.gas, l) * N) as [number, number, number]
}

/** Vertical Rayleigh optical depth of the whole column at a wavelength: σ · P N_A / (M g). Earth at 550 nm: about 0.097. */
export function rayleighOpticalDepth(g: PlanetGas, wavelengthNm: number) {
  checkGas(g)
  return rayleighCrossSection(g.gas, wavelengthNm) * g.surfacePressurePa * AVOGADRO / (g.gas.molarMassKgPerMol * g.gravityMs2)
}

/** n − 1 at the surface (Gladstone–Dale: proportional to number density), default at 550 nm. */
export function surfaceRefractivity(g: PlanetGas, wavelengthNm = 550) {
  checkGas(g)
  const {gas} = g
  return refractivityAt(gas, wavelengthNm / 1000) * (g.surfacePressurePa / gas.referencePressurePa) * (gas.referenceTemperatureK / g.temperatureK)
}

/** One aerosol layer: its vertical optical depth, scattering asymmetry and single-scattering albedo, all grey. */
export interface Aerosol {
  /** Vertical extinction optical depth of the layer. */
  readonly opticalDepth: number
  /** Density scale height, m. Default: the gas scale height (a well-mixed aerosol). */
  readonly scaleHeightM?: number
  /** Henyey–Greenstein asymmetry, −1..1. */
  readonly asymmetry: number
  /** Single-scattering albedo, 0..1. */
  readonly singleScatteringAlbedo: number
}

/**
 * Scattering parameters (`AtmosphereScattering`) of an isothermal gas column with an optional aerosol layer: Rayleigh
 * coefficients and scale height from the gas, Mie extinction τ/H at the surface, scattering ω₀ τ/H. The shell top is
 * at `topScaleHeights` gas scale heights (default 7.5, Earth's 60 km).
 */
export function gasAtmosphere(g: PlanetGas, aerosol?: Aerosol, topScaleHeights = 7.5): AtmosphereScattering {
  const H = scaleHeightM(g)
  const mieHeightM = aerosol?.scaleHeightM ?? H
  if (aerosol && !(aerosol.opticalDepth >= 0 && mieHeightM > 0 && Math.abs(aerosol.asymmetry) < 1 &&
      aerosol.singleScatteringAlbedo > 0 && aerosol.singleScatteringAlbedo <= 1))
    throw new RangeError('Aerosol needs an optical depth ≥ 0, a positive scale height, |g| < 1 and 0 < ω₀ ≤ 1')
  if (!(topScaleHeights > 0)) throw new RangeError('The shell top must be above the surface')
  const extinction = aerosol ? aerosol.opticalDepth / mieHeightM : 0
  return Object.freeze({
    rayleigh: Object.freeze(rayleighScattering(g)) as unknown as readonly [number, number, number],
    rayleighHeightM: H,
    mie: extinction * (aerosol?.singleScatteringAlbedo ?? 1),
    mieExtinction: aerosol ? 1 / aerosol.singleScatteringAlbedo : 1,
    mieHeightM,
    mieG: aerosol?.asymmetry ?? 0,
    topM: topScaleHeights * Math.max(H, mieHeightM),
  })
}

/**
 * Mars with a typical clear-season dust load: CO₂ Rayleigh scattering from `MARS_GAS` and grey dust of vertical
 * optical depth 0.5 (an authored typical value; rover records span about 0.3 to more than 1 outside storms, e.g.
 * Lemmon et al. 2015, Icarus 251:96), mixed with the gas, asymmetry 0.7 and single-scattering albedo 0.937 (Tomasko et
 * al. 1999, JGR 104:8987, at 965 nm, as used by Vincendon et al. 2007). Grey dust gives the right brightness and
 * forward glow but not the butterscotch daytime sky, whose colour needs a wavelength-dependent dust albedo.
 */
export const MARS_ATMOSPHERE: AtmosphereScattering = /* @__PURE__ */ gasAtmosphere(MARS_GAS, {opticalDepth: .5, asymmetry: .7, singleScatteringAlbedo: .937})
