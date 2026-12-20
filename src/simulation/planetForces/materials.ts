// Material archetypes of the planet-force simulation (docs/planet-forces.md).
//
// A material names the kind of body a gesture acts on: what its solid surface is made of (and so how strong it
// is, how fast seismic waves run and what crater forms), which liquid fills ground below sea level, whether the
// whole surface is a fluid with no solid at all, and whether there is air to blow. Values are representative of
// one Solar System archetype each and documented with their source; they are defaults, and every number that
// a caller knows better (surface gravity, rotation, time-lapse) can be passed in through `tuning`.
import {materialSurface} from './thermalScale'
import {EARTH_RADIUS_M, GRAVITATIONAL_CONSTANT} from '../../core/physicalConstants'

export type PlanetMaterial = 'ocean' | 'rock' | 'ice' | 'magma' | 'gas' | 'star'
export const PLANET_MATERIALS: readonly PlanetMaterial[] = /* @__PURE__ */ Object.freeze(['ocean', 'rock', 'ice', 'magma', 'gas', 'star'])

export interface PlanetAir {
  /** Near-surface density, kg/m^3 (wind stress on a liquid). */
  readonly densityKgM3: number
  /** Speed of the horizontally travelling pressure pulse of a blast (Lamb wave), m/s. */
  readonly pulseSpeedMs: number
  /** Depth of the layer a hot surface warms, m (sets the thermal-low pressure deficit). */
  readonly boundaryLayerM: number
  readonly temperatureK: number
  /** Share of a surface temperature excess the boundary-layer air takes up. */
  readonly heatCoupling: number
}

export interface PlanetMaterialModel {
  readonly material: PlanetMaterial
  /** What fills ground below sea level ('water', 'lava'), or the whole surface layer ('gas', 'plasma'); null: none. */
  readonly fluid: 'water' | 'lava' | 'gas' | 'plasma' | null
  /** True when there is no solid surface: terrain never changes and the fluid layer covers everything. */
  readonly globalFluid: boolean
  readonly fluidDensityKgM3: number
  /** Equivalent depth of a global fluid layer for its fastest surface gravity mode, m (gas and star). */
  readonly equivalentDepthM: number
  readonly crustDensityKgM3: number
  /** Stress the crust supports; the tallest relief it holds is strength / (density * g). */
  readonly strengthPa: number
  /** Simple-to-complex crater transition diameter at 9.81 m/s^2, m (scaled by 9.81 / g). */
  readonly craterTransitionM: number
  /** Surface (Rayleigh) wave speed of the solid, m/s; 0 for a body without a solid surface. */
  readonly seismicSpeedMs: number
  /** Quality factor of those waves (amplitude decays as exp(-pi f t / Q)). */
  readonly seismicQ: number
  /** Temperature excess represented by heat = 1, kelvin. */
  readonly heatScaleK: number
  readonly surfaceTempK: number
  /** Areal heat capacity of the cooling surface layer, J/(m^2 K): solid ground, or the radiating gas column. */
  readonly layerHeatCapacity: number
  /** Areal heat capacity at the full mixed depth of a liquid (water or lava), J/(m^2 K). */
  readonly fluidHeatCapacity: number
  /** Air at the surface, or null for an airless body. */
  readonly air: PlanetAir | null
  /** Sidereal rotation rate, rad/s (Coriolis parameter 2 omega sin latitude). */
  readonly rotationRadS: number
  /** 'tropical': fed by warm water, killed by land; 'dry': spins down; 'persistent': long-lived vortices; 'none'. */
  readonly storms: 'tropical' | 'dry' | 'persistent' | 'none'
}

/** Maximum depth participating in the thermal budget of each liquid column, metres. */
export const MIXED_DEPTH_M = {water: 50, lava: 10} as const

const EARTH_AIR: PlanetAir = {densityKgM3: 1.225, pulseSpeedMs: 310, boundaryLayerM: 1000, temperatureK: 288, heatCoupling: .02}

/**
 * ocean: Earth. Granite-basalt crust (2700 kg/m^3; relief limit 2.5e8 Pa / (rho g) = 9.4 km, Everest 8.8 km);
 * crater transition 3.2 km (2 km sedimentary to 4 km crystalline targets); Rayleigh waves 3.5 km/s, Q 150 at
 * 50-100 s periods; seawater 1025 kg/m^3 over a 50 m mixed layer; Lamb-wave pulse 310 m/s (Hunga Tonga 2022).
 * rock: a dry rocky body with thin air (Mars: 0.02 kg/m^3, 240 m/s, 210 K, rotation 7.088e-5).
 * ice: icy crust (Ganymede, Europa): ice 920 kg/m^3, relief to ~1.5 km (3e6 Pa), transition 2.5 km at 1.43 m/s^2,
 * Rayleigh 1.7 km/s, surface 100 K, airless, Europa's rotation.
 * magma: lava world: 2700 kg/m^3 lava in the lowlands over a hot, weaker crust, surface 1000 K, airless.
 * gas: Jupiter: equivalent depth 8 km gives the 450 m/s rings of the Shoemaker-Levy 9 impacts; H2 air.
 * star: the Sun: equivalent depth 3.3e3 km gives ~30 km/s surface ripples (sunquakes travel 10-100 km/s).
 */
const MODELS: Record<PlanetMaterial, Omit<PlanetMaterialModel, 'material'>> = {
  ocean: {
    ...materialSurface.ocean, globalFluid: false, fluidDensityKgM3: 1025, equivalentDepthM: 0, crustDensityKgM3: 2700, strengthPa: 2.5e8,
    craterTransitionM: 3200, seismicSpeedMs: 3500, seismicQ: 150,
    layerHeatCapacity: 2.7e6, fluidHeatCapacity: 1025 * 3990 * MIXED_DEPTH_M.water, air: EARTH_AIR, rotationRadS: 7.2921e-5, storms: 'tropical',
  },
  rock: {
    ...materialSurface.rock, globalFluid: false, fluidDensityKgM3: 0, equivalentDepthM: 0, crustDensityKgM3: 2900, strengthPa: 2.5e8,
    craterTransitionM: 3200, seismicSpeedMs: 3500, seismicQ: 150,
    layerHeatCapacity: 2.7e6, fluidHeatCapacity: 0,
    air: {densityKgM3: .02, pulseSpeedMs: 240, boundaryLayerM: 1000, temperatureK: 210, heatCoupling: .02}, rotationRadS: 7.088e-5, storms: 'dry',
  },
  ice: {
    ...materialSurface.ice, globalFluid: false, fluidDensityKgM3: 0, equivalentDepthM: 0, crustDensityKgM3: 920, strengthPa: 3e6,
    craterTransitionM: 2500 * 1.43 / 9.81, seismicSpeedMs: 1700, seismicQ: 300,
    layerHeatCapacity: 920 * 2050, fluidHeatCapacity: 0, air: null, rotationRadS: 2.048e-5, storms: 'none',
  },
  magma: {
    ...materialSurface.magma, globalFluid: false, fluidDensityKgM3: 2700, equivalentDepthM: 0, crustDensityKgM3: 2900, strengthPa: 1e8,
    craterTransitionM: 3200, seismicSpeedMs: 3000, seismicQ: 50,
    layerHeatCapacity: 2.7e6, fluidHeatCapacity: 2700 * 1200 * MIXED_DEPTH_M.lava, air: null, rotationRadS: 7.2921e-5, storms: 'none',
  },
  gas: {
    ...materialSurface.gas, globalFluid: true, fluidDensityKgM3: .17, equivalentDepthM: 8000, crustDensityKgM3: 0, strengthPa: 0,
    craterTransitionM: 0, seismicSpeedMs: 0, seismicQ: 1,
    layerHeatCapacity: 14300 * 1e5 / 25, fluidHeatCapacity: 0,
    air: {densityKgM3: .17, pulseSpeedMs: 900, boundaryLayerM: 27000, temperatureK: 165, heatCoupling: 1}, rotationRadS: 1.7585e-4, storms: 'persistent',
  },
  star: {
    ...materialSurface.star, globalFluid: true, fluidDensityKgM3: 2e-4, equivalentDepthM: 3.3e6, crustDensityKgM3: 0, strengthPa: 0,
    craterTransitionM: 0, seismicSpeedMs: 0, seismicQ: 1,
    layerHeatCapacity: 8.4e7, fluidHeatCapacity: 0,
    air: {densityKgM3: 2e-4, pulseSpeedMs: 8000, boundaryLayerM: 1.5e5, temperatureK: 5772, heatCoupling: 1}, rotationRadS: 2.865e-6, storms: 'persistent',
  },
}

export function materialModel(material: PlanetMaterial): PlanetMaterialModel {
  return {material, ...MODELS[material]}
}

export const EARTH_GRAVITY = 9.81
const EARTH_BULK = 5514

/**
 * Mean density of a body of the material and radius, kg/m^3. Rocky bodies compress with size: 3300 + 2214
 * (R / R_earth)^1.5 gives Earth 5514, Venus 5350 (true 5243), Mars 4160 (3933), Moon 3616 (3344). Icy bodies
 * 1940 (Ganymede), gas giants 1326 (Jupiter), stars 1408 (the Sun).
 */
export function bulkDensity(material: PlanetMaterial, radiusM: number) {
  switch (material) {
    case 'ice': return 1940
    case 'gas': return 1326
    case 'star': return 1408
    default: return 3300 + 2214 * Math.min(4, radiusM / EARTH_RADIUS_M) ** 1.5
  }
}

/**
 * Surface gravity g = (4/3) pi G rho R. Rocky bodies are scaled so that the Earth radius gives exactly 9.81 m/s^2.
 * Moon radius: 1.75 (true 1.62); Mars radius: 3.94 (3.72); Ganymede radius: 1.43 (1.43); Jupiter: 25.9 (24.8 at
 * the equator, 25.9 as GM / R^2); the Sun: 274. Pass `tuning.gravity` when the true value is known.
 */
export function surfaceGravity(material: PlanetMaterial, radiusM: number) {
  if (material === 'ice' || material === 'gas' || material === 'star')
    return 4 / 3 * Math.PI * GRAVITATIONAL_CONSTANT * bulkDensity(material, radiusM) * radiusM
  return EARTH_GRAVITY * (radiusM / EARTH_RADIUS_M) * bulkDensity(material, radiusM) / EARTH_BULK
}
