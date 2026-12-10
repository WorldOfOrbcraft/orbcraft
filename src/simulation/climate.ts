import type {Bounds, ElevationGridView} from '../core/types'
import {fillAliasColumn, neighbour, sphereGridGeometry, stepM, type SphereGridGeometry} from './sphereGrid'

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

const rad = Math.PI / 180

function checkOrbit(orbit: OrbitalParameters) {
  const {solarConstantWm2: s, obliquityDeg: o, eccentricity: e, perihelionLongitudeDeg: p} = orbit
  if (!(s >= 0) || !(o >= 0 && o <= 180) || !(e >= 0 && e < 1) || !Number.isFinite(p)) throw RangeError('Invalid orbital parameters')
}

/** 24-hour mean top-of-atmosphere insolation in W/m^2 at a latitude when the planet is at
 * solar longitude `solarLongitudeDeg` (0 = vernal equinox). Physical formula: Berger (1978),
 * J. Atmos. Sci. 35, 2362-2367; Hartmann, Global Physical Climatology (2016), eq. 2.15:
 * Q = S0/pi (a/r)^2 [h0 sin(phi) sin(delta) + cos(phi) cos(delta) sin(h0)],
 * sin(delta) = sin(eps) sin(lambda), cos(h0) = -tan(phi) tan(delta),
 * a/r = (1 + e cos(lambda - varpi)) / (1 - e^2). */
export function dailyInsolation(latitudeDeg: number, solarLongitudeDeg: number, orbit: OrbitalParameters): number {
  checkOrbit(orbit)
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
  const e = orbit.eccentricity, varpi = orbit.perihelionLongitudeDeg * rad
  const anomaly = (v: number) => {const E = 2 * Math.atan(Math.sqrt((1 - e) / (1 + e)) * Math.tan(v / 2)); return E - e * Math.sin(E)}
  const M = anomaly(-varpi) + 2 * Math.PI * fraction
  let E = M
  for (let k = 0; k < 50; k++) {const step = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E)); E -= step; if (Math.abs(step) < 1e-14) break}
  const v = 2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(E / 2), Math.sqrt(1 - e) * Math.cos(E / 2))
  return ((v + varpi) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI)
}

/** Mean insolation over `periods` equal slices of the orbital period, starting at the vernal
 * equinox (so for 12 periods, period 0 begins at the equinox, not on a calendar date). Each
 * slice is averaged with `samples` midpoint samples in time. */
export function periodInsolation(latitudeDeg: number, orbit: OrbitalParameters, periods = 12, samples = 30): number[] {
  checkOrbit(orbit)
  const out: number[] = []
  for (let p = 0; p < periods; p++) {
    let sum = 0
    for (let s = 0; s < samples; s++) sum += insolation(latitudeDeg * rad, solarLongitudeAt((p + (s + .5) / samples) / periods, orbit), orbit)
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
  /** Number of equal periods per orbit. Default 12; Köppen classification needs 12. */
  periods?: number
  /** Planetary albedo. Default 0.3. */
  albedo?: number
  /** Outgoing longwave radiation OLR = A + B T(°C), W/m^2. Defaults A = 203.3, B = 2.09 (North, Cahalan & Coakley 1981, Rev. Geophys. 19). */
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
  /** Period-major: value of period p at node i is `[p * width * height + i]`. °C. */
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
  const forward = [4, 3, 2, 1], backward = [0, 7, 6, 5]
  for (let sweep = 0, changed = true; changed && sweep < 4 * (width + height); sweep++) {
    changed = false
    for (const [directions, dir] of [[forward, 1], [backward, -1]] as const) {
      for (let k = 0; k < height * columns; k++) {
        const index = dir > 0 ? k : height * columns - 1 - k, y = Math.floor(index / columns), x = index % columns, i = y * width + x
        let best = distance[i]
        for (const d of directions) {
          // Neighbours already visited in this sweep.
          const j = neighbour(g, x, y, d)
          if (j >= 0) {const via = distance[j] + stepM(g, y, d); if (via < best) best = via}
        }
        if (best < distance[i]) {distance[i] = best; changed = true}
      }
    }
  }
  fillAliasColumn(g, distance)
  return distance
}

export function illustrativeClimate(grid: ElevationGridView, options: IllustrativeClimateOptions): IllustrativeClimate {
  const {orbit, seaLevelM = 0, periods = 12, albedo = .3, olrA = 203.3, olrB = 2.09, heatTransport = .6, lapseRateKPerM = .0065, oceanSeasonality = .3, landSeasonality = 1, continentalityKm = 800,
    precipitationMmPerYear = 1000, windCells = 3, rainBeltFollow = .5, rechargeKm = 500, rainoutKm = 5000, orographicGain = 1.5, orographicLoss = .6, edgeMoisture = 1} = options
  checkOrbit(orbit)
  if (!Number.isInteger(periods) || periods < 1 || !(olrB > 0) || !(continentalityKm > 0) || !(rechargeKm > 0) || !(rainoutKm > 0) || !Number.isInteger(windCells) || windCells < 1) throw RangeError('Invalid climate options')
  const g = sphereGridGeometry(grid, options.radiusM), {width, height, columns} = g, n = width * height
  const values = grid.values, noData = grid.noData
  const land = new Uint8Array(n)
  for (let i = 0; i < n; i++) {const v = values[i]; land[i] = Number.isFinite(v) && v !== noData && v > seaLevelM ? 1 : 0}
  fillAliasColumn(g, land)

  // Zonal radiative temperature, relaxed towards the global mean by `heatTransport`.
  const radiative = (q: number) => (q * (1 - albedo) - olrA) / olrB
  const bandSteps = 180
  let globalSum = 0, globalWeight = 0
  for (let k = 0; k < bandSteps; k++) {
    const lat = -90 + (k + .5) * 180 / bandSteps, w = Math.cos(lat * rad)
    globalSum += w * radiative(annualMeanInsolation(lat, orbit, 360)); globalWeight += w
  }
  const globalMean = globalSum / globalWeight
  const insolationWm2 = new Float64Array(height * periods), zonal = new Float64Array(height * periods), zonalMean = new Float64Array(height)
  for (let y = 0; y < height; y++) {
    const q = periodInsolation(g.latitude[y], orbit, periods)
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
  const windFromWest = new Int8Array(height), moisture = new Float64Array(n).fill(1)
  const bandWidth = 90 / windCells
  for (let y = 0; y < height; y++) {
    const band = Math.min(windCells - 1, Math.floor(Math.abs(g.latitude[y]) / bandWidth))
    const east = band % 2 === 1 ? 1 : -1
    windFromWest[y] = east
    const stepKm = g.eastM[y] / 1000, row = y * width
    let start = east > 0 ? 0 : columns - 1, m = edgeMoisture, laps = 1
    if (g.wrap) {
      // Begin just downwind of an ocean node and go round twice so the state settles.
      let found = -1
      for (let x = 0; x < columns; x++) if (!land[row + x]) {found = x; break}
      if (found < 0) {m = 0; laps = 2} else {start = found; m = 1; laps = 2}
    }
    let previous = values[row + start]
    for (let k = 0; k < laps * columns; k++) {
      const x = g.wrap ? ((start + east * k) % columns + columns) % columns : start + east * k
      if (x < 0 || x >= columns) break
      const i = row + x, z = land[i] ? Math.max(seaLevelM, values[i]) : seaLevelM
      if (!land[i]) {m += (1 - m) * (1 - Math.exp(-stepKm / rechargeKm)); moisture[i] = 1}
      else {
        const riseKm = Math.max(0, z - previous) / 1000
        moisture[i] = Math.min(3, m * (1 + orographicGain * riseKm))
        m *= Math.exp(-stepKm / rainoutKm) * Math.exp(-orographicLoss * riseKm)
      }
      previous = z
    }
  }

  const temperatureC = new Float32Array(periods * n), precipitationMm = new Float32Array(periods * n)
  const meanTemperatureC = new Float32Array(n), annualPrecipitationMm = new Float32Array(n)
  for (let y = 0; y < height; y++) for (let x = 0; x < columns; x++) {
    const i = y * width + x
    const continentality = land[i] ? 1 - Math.exp(-coastDistanceKm[i] / continentalityKm) : 0
    const seasonality = oceanSeasonality + (landSeasonality - oceanSeasonality) * continentality
    const lift = land[i] ? lapseRateKPerM * Math.max(0, values[i] - seaLevelM) : 0
    for (let p = 0; p < periods; p++) {
      const t = zonalMean[y] + seasonality * (zonal[y * periods + p] - zonalMean[y]) - lift
      const r = scale * profile(g.latitude[y] - rainBeltFollow * subsolar[p]) * moisture[i]
      temperatureC[p * n + i] = t; precipitationMm[p * n + i] = r
      meanTemperatureC[i] += t / periods; annualPrecipitationMm[i] += r
    }
  }
  if (g.wrap) for (let p = 0; p < periods; p++) {fillAliasColumn(g, temperatureC.subarray(p * n, (p + 1) * n)); fillAliasColumn(g, precipitationMm.subarray(p * n, (p + 1) * n))}
  fillAliasColumn(g, meanTemperatureC); fillAliasColumn(g, annualPrecipitationMm)
  return {illustrative: true, width, height, bounds: [...grid.bounds], periods, land, temperatureC, precipitationMm, meanTemperatureC, annualPrecipitationMm, insolationWm2, windFromWest, coastDistanceKm}
}
