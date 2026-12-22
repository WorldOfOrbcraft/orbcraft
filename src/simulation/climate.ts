import {chamferDistance} from '../native/grid'
import {climateKernel} from '../native/climate'
import {eccentricAnomaly} from './kepler'
import type {Bounds, ElevationGridView} from '../core/types'
import {fillAliasColumn, sphereGridGeometry, type SphereGridGeometry} from '../core/sphereGrid'
import {RAD as rad} from '../core/angles'

/** Orbit and spin of a world. Every value is explicit: there is no Earth default. */
export interface OrbitalParameters {
  /** Stellar flux at the mean distance (semi-major axis), W/m^2. */
  solarConstantWm2: number
  /** Axial tilt, degrees. */
  obliquityDeg: number
  /** Orbital eccentricity in [0, 1). */
  eccentricity: number
  /** Solar longitude of perihelion, degrees from the vernal (northward) equinox; the true anomaly is lambda - this value. */
  perihelionLongitudeDeg: number
}


function checkOrbit(orbit: OrbitalParameters) {
  const {solarConstantWm2: s, obliquityDeg: o, eccentricity: e, perihelionLongitudeDeg: p} = orbit
  if (!Number.isFinite(s) || !(s >= 0) || !(o >= 0 && o <= 180) || !(e >= 0 && e < 1) || !Number.isFinite(p)) throw RangeError('Invalid orbital parameters')
}

/** 24-hour mean top-of-atmosphere insolation in W/m^2 at a latitude when the planet is at
 * solar longitude `solarLongitudeDeg` (0 = vernal equinox). Physical formula: Berger (1978),
 * J. Atmos. Sci. 35, 2362-2367; Hartmann, Global Physical Climatology (2016), eq. 2.15:
 * Q = S0/pi (a/r)^2 [h0 sin(phi) sin(delta) + cos(phi) cos(delta) sin(h0)],
 * sin(delta) = sin(eps) sin(lambda), cos(h0) = -tan(phi) tan(delta),
 * a/r = (1 + e cos(lambda - varpi)) / (1 - e^2). */
export function dailyInsolation(latitudeDeg: number, solarLongitudeDeg: number, orbit: OrbitalParameters): number {
  checkOrbit(orbit)
  if (!Number.isFinite(latitudeDeg) || Math.abs(latitudeDeg)>90 || !Number.isFinite(solarLongitudeDeg)) throw RangeError('Invalid solar coordinates')
  return insolation(latitudeDeg * rad, solarLongitudeDeg * rad, orbit)
}

function insolation(phi: number, lambda: number, orbit: OrbitalParameters) {
  const e = orbit.eccentricity, sinDelta = Math.sin(orbit.obliquityDeg * rad) * Math.sin(lambda)
  const delta = Math.asin(Math.max(-1, Math.min(1, sinDelta)))
  const distance = (1 + e * Math.cos(lambda - orbit.perihelionLongitudeDeg * rad)) / (1 - e * e)
  const sinPhi = Math.sin(phi), cosPhi = Math.cos(phi), cosDelta = Math.cos(delta)
  const product = sinPhi * sinDelta, cosH = cosPhi * cosDelta === 0 ? (product > 0 ? -Infinity : Infinity) : -product / (cosPhi * cosDelta)
  const h0 = cosH >= 1 ? 0 : cosH <= -1 ? Math.PI : Math.acos(cosH)
  return Math.max(0, orbit.solarConstantWm2 / Math.PI * distance * distance * (h0 * sinPhi * sinDelta + cosPhi * cosDelta * Math.sin(h0)))
}

/** Solar longitude (radians) at a fraction of the orbital period after the vernal equinox (Kepler's equation). */
export function solarLongitudeAt(fraction: number, orbit: OrbitalParameters): number {
  checkOrbit(orbit)
  if (!Number.isFinite(fraction)) throw RangeError('Invalid orbit fraction')
  fraction %= 1
  const e = orbit.eccentricity, varpi = orbit.perihelionLongitudeDeg * rad
  const anomaly = (v: number) => {const E = 2 * Math.atan(Math.sqrt((1 - e) / (1 + e)) * Math.tan(v / 2)); return E - e * Math.sin(E)}
  const M = anomaly(-varpi) + 2 * Math.PI * fraction
  const E = eccentricAnomaly(M,e)
  const v = 2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(E / 2), Math.sqrt(1 - e) * Math.cos(E / 2))
  return ((v + varpi) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI)
}

/** Mean insolation over `periods` equal slices of the orbital period, starting at the vernal
 * equinox (so for 12 periods, period 0 begins at the equinox, not on a calendar date). Each
 * slice is averaged with `samples` midpoint samples in time. */
export function periodInsolation(latitudeDeg: number, orbit: OrbitalParameters, periods = 12, samples = 30): number[] {
  return periodSamples(latitudeDeg,orbit,periods,samples)
}

function periodSamples(latitudeDeg:number,orbit:OrbitalParameters,periods:number,samples:number,cached?:Float64Array){
  checkOrbit(orbit)
  if (!Number.isFinite(latitudeDeg) || Math.abs(latitudeDeg)>90) throw RangeError('Invalid latitude')
  if (!Number.isSafeInteger(periods) || !Number.isSafeInteger(samples) || periods<1 || samples<1 || periods*samples>60000000)
    throw RangeError('Expected positive integer counts and at most 60000000 insolation samples')
  const out: number[] = []
  for (let p = 0; p < periods; p++) {
    let sum = 0
    for (let s = 0; s < samples; s++) sum += insolation(latitudeDeg * rad, cached?.[p*samples+s] ?? solarLongitudeAt((p + (s + .5) / samples) / periods, orbit), orbit)
    out.push(sum / samples)
  }
  return out
}

/** Time-mean insolation over a whole orbit, W/m^2. */
export function annualMeanInsolation(latitudeDeg: number, orbit: OrbitalParameters, samples = 1440): number {
  const values = periodInsolation(latitudeDeg, orbit, 1, samples)
  return values[0]
}

export interface IllustrativeClimateOptions {
  /** Explicit planet radius in metres. */
  radiusM: number
  orbit: OrbitalParameters
  /** Nodes at or below this elevation (and noData/NaN) are ocean. Default 0. */
  seaLevelM?: number
  /** Number of equal periods per orbit. Default 12; KÃ¶ppen classification needs 12. */
  periods?: number
  /** Planetary albedo. Default 0.3. */
  albedo?: number
  /** Outgoing longwave radiation OLR = A + B T(Â°C), W/m^2. Defaults A = 203.3, B = 2.09 (North, Cahalan & Coakley 1981, Rev. Geophys. 19). */
  olrA?: number
  olrB?: number
  /** 0 keeps each latitude at local radiative balance, 1 makes temperature uniform. Default 0.6. Illustrative stand-in for heat transport. */
  heatTransport?: number
  /** Temperature drop with height above sea level, K/m. Default 0.0065. */
  lapseRateKPerM?: number
  /** Fraction of the zonal seasonal swing felt over ocean and deep inland. Defaults 0.3 and 1. */
  oceanSeasonality?: number
  landSeasonality?: number
  /** Distance from the coast over which land reaches full continentality, km (e-folding). Default 800. */
  continentalityKm?: number
  /** Global mean of the zonal precipitation profile before moisture transport, mm/year. Default 1000. */
  precipitationMmPerYear?: number
  /** Circulation cells per hemisphere; bands alternate easterly, westerly, ... from the equator. Default 3. */
  windCells?: number
  /** Fraction of the subsolar latitude by which the rain belts follow the sun. Default 0.5. */
  rainBeltFollow?: number
  /** Ocean moisture recharge e-folding distance, km. Default 500. */
  rechargeKm?: number
  /** Land rain-out e-folding distance, km. Default 5000. */
  rainoutKm?: number
  /** Extra rain per km of rise along the wind, and the moisture lost per km of rise. Defaults 1.5 and 0.6. */
  orographicGain?: number
  orographicLoss?: number
  /** Moisture entering a non-wrapping grid at its upwind edge, 0..1. Default 1. */
  edgeMoisture?: number
}

/** An illustrative climate for an authored world. Only the insolation is physical; the
 * temperature, wind and precipitation fields are a simple tunable model, not a prediction. */
export interface IllustrativeClimate {
  illustrative: true
  width: number
  height: number
  bounds: Bounds
  periods: number
  /** 1 for land nodes. */
  land: Uint8Array
  /** Period-major: value of period p at node i is `[p * width * height + i]`. Â°C. */
  temperatureC: Float32Array
  /** Period-major precipitation in mm per period. */
  precipitationMm: Float32Array
  meanTemperatureC: Float32Array
  annualPrecipitationMm: Float32Array
  /** Top-of-atmosphere insolation per row and period (row-major, `[y * periods + p]`), W/m^2. */
  insolationWm2: Float64Array
  /** Prevailing zonal wind per row: 1 from the west (westerly), -1 from the east. */
  windFromWest: Int8Array
  /** Distance of each land node to the nearest ocean node in km (0 at sea, Infinity without sea). */
  coastDistanceKm: Float32Array
}

/** Shortest distance along the 8-neighbour graph to the nearest source node, metres, by
 * repeated forward and backward chamfer sweeps until nothing changes (exact for the graph). */
export function distanceToSources(g: SphereGridGeometry, source: (i: number) => boolean): Float64Array {
  const {width, height, columns} = g, n = width * height, distance = new Float64Array(n).fill(Infinity)
  for (let y = 0; y < height; y++) for (let x = 0; x < columns; x++) {const i = y * width + x; if (source(i)) distance[i] = 0}
  distance.set(chamferDistance(g,distance))
  fillAliasColumn(g, distance)
  return distance
}

export function illustrativeClimate(grid: ElevationGridView, options: IllustrativeClimateOptions): IllustrativeClimate {
  const {orbit, seaLevelM = 0, periods = 12, albedo = .3, olrA = 203.3, olrB = 2.09, heatTransport = .6, lapseRateKPerM = .0065, oceanSeasonality = .3, landSeasonality = 1, continentalityKm = 800,
    precipitationMmPerYear = 1000, windCells = 3, rainBeltFollow = .5, rechargeKm = 500, rainoutKm = 5000, orographicGain = 1.5, orographicLoss = .6, edgeMoisture = 1} = options
  checkOrbit(orbit)
  if (!(albedo>=0 && albedo<=1 && heatTransport>=0 && heatTransport<=1)) throw RangeError('Expected albedo and heat transport in [0,1]')
  if (!Number.isInteger(periods) || periods < 1 || !(olrB > 0) || !(continentalityKm > 0) || !(rechargeKm > 0) || !(rainoutKm > 0) || !Number.isInteger(windCells) || windCells < 1) throw RangeError('Invalid climate options')
  const g = sphereGridGeometry(grid, options.radiusM), {width, height, columns} = g, n = width * height
  const values = grid.values, noData = grid.noData
  if (values.length!==n) throw RangeError('Grid values do not match its dimensions')
  const m=n*periods
  if (m>60000000) throw RangeError('Climate field too large')
  const land = new Uint8Array(n)
  for (let i = 0; i < n; i++) {const v = values[i]; land[i] = Number.isFinite(v) && v !== noData && v > seaLevelM ? 1 : 0}
  fillAliasColumn(g, land)

  // Zonal radiative temperature, relaxed towards the global mean by `heatTransport`.
  const radiative = (q: number) => (q * (1 - albedo) - olrA) / olrB
  const bandSteps = 180
  const annual=Float64Array.from({length:360},(_,i)=>solarLongitudeAt((i+.5)/360,orbit))
  let globalSum = 0, globalWeight = 0
  for (let k = 0; k < bandSteps; k++) {
    const lat = -90 + (k + .5) * 180 / bandSteps, w = Math.cos(lat * rad)
    globalSum += w * radiative(periodSamples(lat,orbit,1,360,annual)[0]); globalWeight += w
  }
  const globalMean = globalSum / globalWeight
  const longitudes=Float64Array.from({length:periods*30},(_,i)=>solarLongitudeAt((Math.floor(i/30)+(i%30+.5)/30)/periods,orbit))
  const insolationWm2 = new Float64Array(height * periods), zonal = new Float64Array(height * periods), zonalMean = new Float64Array(height)
  for (let y = 0; y < height; y++) {
    const q = periodSamples(g.latitude[y],orbit,periods,30,longitudes)
    for (let p = 0; p < periods; p++) {
      insolationWm2[y * periods + p] = q[p]
      zonal[y * periods + p] = globalMean + (1 - heatTransport) * (radiative(q[p]) - globalMean)
      zonalMean[y] += zonal[y * periods + p] / periods
    }
  }
  const coast = distanceToSources(g, i => !land[i])
  const coastDistanceKm = new Float32Array(n)
  for (let i = 0; i < n; i++) coastDistanceKm[i] = coast[i] / 1000

  // Zonal precipitation: wet rain belt near the equator, wet mid-latitudes, dry subtropics and poles.
  const subsolar = Array.from({length: periods}, (_, p) => {
    let s = 0
    for (let k = 0; k < 8; k++) s += Math.asin(Math.sin(orbit.obliquityDeg * rad) * Math.sin(solarLongitudeAt((p + (k + .5) / 8) / periods, orbit))) / rad
    return s / 8
  })
  const profile = (lat: number) => 1.9 * Math.exp(-((lat / 8) ** 2)) + Math.exp(-(((Math.abs(lat) - 50) / 14) ** 2)) + .25
  let profileSum = 0
  for (let k = 0; k < bandSteps; k++) {const lat = -90 + (k + .5) * 180 / bandSteps; profileSum += Math.cos(lat * rad) * profile(lat)}
  const scale = precipitationMmPerYear / (profileSum / globalWeight) / periods

  // Moisture carried along the prevailing zonal wind of each row.
  const windFromWest=Int8Array.from(g.latitude,lat=>Math.min(windCells-1,Math.floor(Math.abs(lat)/(90/windCells)))%2 ? 1 : -1)
  const rain=Float64Array.from({length:height*periods},(_,i)=>scale*profile(g.latitude[Math.floor(i/periods)]-rainBeltFollow*subsolar[i%periods]))
  // 0.42: the climate kernel's pass in TypeScript, written straight into the f32 fields (the crate's bits, rounded once).
  const temperatureC=new Float32Array(m), precipitationMm=new Float32Array(m), meanTemperatureC=new Float32Array(n), annualPrecipitationMm=new Float32Array(n)
  climateKernel({width,height,columns,periods,sea:seaLevelM,edge:edgeMoisture,recharge:rechargeKm,rainout:rainoutKm,gain:orographicGain,loss:orographicLoss,
    continental:continentalityKm,ocean:oceanSeasonality,landFactor:landSeasonality,lapse:lapseRateKPerM,wind:windFromWest,east:g.eastM,zonal,mean:zonalMean,
    rain,land,elevation:values,coast:coastDistanceKm},temperatureC,precipitationMm,meanTemperatureC,annualPrecipitationMm)
  if (g.wrap) for (let p = 0; p < periods; p++) {fillAliasColumn(g, temperatureC.subarray(p * n, (p + 1) * n)); fillAliasColumn(g, precipitationMm.subarray(p * n, (p + 1) * n))}
  fillAliasColumn(g, meanTemperatureC); fillAliasColumn(g, annualPrecipitationMm)
  return {illustrative: true, width, height, bounds: [...grid.bounds], periods, land, temperatureC, precipitationMm, meanTemperatureC, annualPrecipitationMm, insolationWm2, windFromWest, coastDistanceKm}
}
