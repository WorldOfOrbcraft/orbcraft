// Physically based planet rendering (0.49, docs/guides/realism.md): the optics shared by the natural disc program,
// its Canvas fallback and the Three globe. Every feature is opt-in; without it each renderer draws its 0.48 output.
import type {AtmosphereScattering} from '../atmosphereScattering'
import type {OceanSurface} from './ocean'
import type {NightEmission} from './night'
import type {CloudLayer} from './clouds'

export {AIR, CO2, N2, EARTH_GAS, MARS_GAS, MARS_ATMOSPHERE, gasAtmosphere, rayleighCrossSection, rayleighScattering, rayleighOpticalDepth,
  scaleHeightM, surfaceRefractivity, type Aerosol, type GasProperties, type PlanetGas} from './gas'
export {coxMunkSlopes, fresnelDielectric, oceanGlint, oceanGLSL, oceanUniforms, whitecapCoverage, WHITECAP_REFLECTANCE, type OceanSurface} from './ocean'
export {addNightEmission, checkEmissionMask, CITY_LIGHT_RADIANCE, createEmissionMask, nightGLSL, nightUniforms, type EmissionMask, type NightEmission} from './night'
export {cloudAlbedo, cloudLayerGLSL, cloudOpticalDepth, cloudUniforms, type CloudLayer} from './clouds'
export {cpuAirScatter, cpuAirSegment, cpuAirSunTransmittance, prepareCpuAir, type CpuAir} from './airCpu'
export {AIR_GROUND_SPLIT, airGroundGLSL, cpuAirScatterGround} from './airGround'
export {eclipseLight, eclipseLightGLSL, limbDarkenedOverlap, SOLAR_LIMB_DARKENING} from '../eclipseLight'
export {EARTH_ATMOSPHERE, EARTH_ATMOSPHERE_FULL, type AtmosphereScattering} from '../atmosphereScattering'
export type {CasterAtmosphere, EclipseOptions} from '../eclipse'

/**
 * The physical options of a planet disc (`PlanetDisc.realism`). Setting it switches the disc to physical photometry:
 * Lambert light in the display convention (a white surface under a zenith sun has radiance 1), no wrap or night fill,
 * and no illustrative halo or haze, so the night side is dark except for what emits or is lit there. Each field then
 * adds one feature; an omitted field leaves that part of the picture as the natural material draws it.
 */
export interface PlanetRealism {
  /** Planet radius in metres: the air's and the cloud deck's heights scale with it. */
  readonly radiusM: number
  /** Rayleigh and Mie scattering: limb, twilight, aerial perspective and reddened sunlight (`EARTH_ATMOSPHERE`, `MARS_ATMOSPHERE`, `gasAtmosphere`). */
  readonly air?: AtmosphereScattering
  /** Cox–Munk glint, exact Fresnel, whitecaps and, with `air`, the sky reflected by the sea, where the disc has water. */
  readonly ocean?: OceanSurface
  /** City lights or thermal glow from a mask. */
  readonly night?: NightEmission
  /** A two-stream cloud deck at a height: cloud-top reflectance, transmitted ground light and displaced shadows. */
  readonly clouds?: CloudLayer
  /**
   * Display exposure: radiance is multiplied by it before the tone curve (an authored setting). Default 1, a white
   * surface under the noon sun near full scale. A night side by city light needs about 10⁴, a totally eclipsed Moon
   * about 10³–10⁴, as a camera would.
   */
  readonly exposure?: number
}

/** Throws a RangeError unless the options are usable. */
export function checkRealism(realism: PlanetRealism) {
  if (!(realism.radiusM > 0 && Number.isFinite(realism.radiusM))) throw RangeError('Realism needs the planet radius in metres')
  if (realism.exposure !== undefined && !(realism.exposure > 0 && Number.isFinite(realism.exposure))) throw RangeError('The exposure must be finite and positive')
}
