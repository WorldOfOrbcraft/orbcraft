import {RAD} from '../../core/angles'
import {floodFill} from '../../terrain/coastEstimate'
import {capRows, cellIndex, clamp, forCap, smoothstep, unitAt, type ForceGrid} from './grid'
import type {FluidLayer} from './fluid'
import type {PlanetMaterialModel} from './materials'
import type {SeismicSource} from './seismic'
import {bandWidthM, elasticLimitMs, impactorForCrater, scaleSources, sourceIntegral} from './seismicSource'

/** Only the wet component containing the impact may supply or receive the initial
 * displacement. Use the cap's bounding window so a tap needs no world-sized queue.
 * A column window straddling ±180° starts west of the seed and wraps only once. */
function wetFootprint(G: ForceGrid, wet: Uint8Array, centre: number, lat: number, lon: number, radius: number) {
  const {W, sinLon, cosLon, sinLat, cosLat} = G
  const [cx, cy, cz] = unitAt(lat, lon)
  const limit = Math.cos(Math.min(Math.PI, radius))
  let top = G.H, bottom = -1, span = 0
  capRows(G, lat, lon, radius, (y, _x, count) => {
    top = Math.min(top, y)
    bottom = Math.max(bottom, y)
    span = Math.max(span, count)
  })
  const width = Math.min(W, span + 2), height = bottom - top + 1
  const start = (centre % W + W - Math.floor(width / 2)) % W
  const local = (i: number) => (Math.floor(i / W) - top) * width + (i % W + W - start) % W
  const {filled} = floodFill(width, height, j => {
    const y = top + Math.floor(j / width), x = (start + j % width) % W
    return wet[y * W + x] === 1 && cosLat[y] * (cosLon[x] * cx + sinLon[x] * cy) + sinLat[y] * cz >= limit
  }, [local(centre)], {wrapX: width === W})
  return (i: number) => filled[local(i)] === 1
}

/** Transient liquid displacement. Use a bowl whose slope reaches zero at its
 * edge. Weight receiving columns by their available water and spherical area.
 * With no connected receiver the cavity cannot release any water. */
function displace(G: ForceGrid, area: Float64Array, fluid: FluidLayer<Float32Array | Float64Array>, lat: number, lon: number,
  rCav: number, depthCap: number, connected?: (i: number) => boolean) {
  const {h} = fluid
  const extent = rCav * 2.4
  const weight = (i: number, d: number) => {
    const u = d / rCav
    if (u <= 1 || (connected && !connected(i))) return 0
    const rim = Math.exp(-(((u - 1.5) / .3) ** 2)) * smoothstep((u - 1) * 2) * smoothstep((2.4 - u) / .6)
    return rim * Math.min(h[i], depthCap)
  }
  let capacity = 0, volume = 0
  forCap(G, lat, lon, extent, (i, d) => {capacity += weight(i, d) * area[Math.floor(i / G.W)]})
  if (!(capacity > 0)) return
  // Don't funnel an entire lake through a single shoal.
  const take = (i: number, d: number) => {
    if (connected && !connected(i)) return 0
    const t = Math.max(0, 1 - (d / rCav) ** 2)
    return Math.min(h[i], depthCap) * t * t
  }
  forCap(G, lat, lon, rCav, (i, d) => {volume += take(i, d) * area[Math.floor(i / G.W)]})
  if (!(volume > 0)) return
  const exchange = Math.min(volume, capacity)
  forCap(G, lat, lon, extent, (i, d) => {
    if (d < rCav) h[i] -= take(i, d) * (exchange / volume)
    else h[i] += weight(i, d) * (exchange / capacity)
  })
  fluid.live = true
}

interface ImpactTarget {
  G: ForceGrid
  area: Float64Array
  M: PlanetMaterialModel
  gAcc: number
  reliefMax: number
  fluid: FluidLayer<Float32Array | Float64Array> | null
  wet: Uint8Array
  lift: (index: number, metres: number) => void
  addHeat: (index: number, excess: number) => void
  addBlast: (lat: number, lon: number, radius: number, strength: number) => void
  shakeSources: (sources: SeismicSource[]) => void
}

/** Couple one instantaneous impact to the shared grid. Inputs are degrees
 * for the centre coordinates, radians for radius and SI units for material data. */
export function createSurfaceImpact({G, area, M, gAcc, reliefMax, fluid, wet, lift, addHeat, addBlast, shakeSources}: ImpactTarget) {
  const {W, R, dLat, dLon} = G
  return function impact(lat: number, lon: number, r: number, s: number) {
    const centre = cellIndex(G, lon, lat)
    const rc = Math.max(r * s ** (1 / 3.4), .75 * Math.max(dLat, dLon) * RAD)
    if (M.globalFluid) {
      if (fluid) displace(G, area, fluid, lat, lon, rc, .05 * Math.min(s, 4) * M.equivalentDepthM)
      forCap(G, lat, lon, rc * 2, (i, d) => addHeat(i, Math.min(1, s) * Math.exp(-((d / rc / .9) ** 2))))
      return
    }
    // Sample the pre-impact column. Measuring it after ejection makes deep
    // water excavate the seabed just as strongly as a strike on dry land.
    const waterDepth = fluid && wet[centre] ? fluid.h[centre] : 0
    if (fluid && waterDepth > 0) {
      const rCav = .8 * rc
      displace(G, area, fluid, lat, lon, rCav, .5 * rc * R, wetFootprint(G, wet, centre, lat, lon, rCav * 2.4))
    }
    // crater morphometry: simple bowls d = 0.2 D, rim 0.036 D; complex craters beyond the transition diameter
    // D_t (scaled by 9.81 / g) grow as d = 0.2 D_t (D / D_t)^0.3, rim 0.036 D_t (D / D_t)^0.4 (Pike 1977)
    const D = 2 * rc * R, Dt = M.craterTransitionM * 9.81 / gAcc, simple = D <= Dt
    // a liquid layer deeper than about a quarter of the crater diameter keeps the floor from being excavated
    // (Gault and Sonett 1982: seafloor craters need water shallower than a few impactor diameters)
    const floorShare = 1 - smoothstep(waterDepth / (.25 * D))
    const depth = floorShare * Math.min(simple ? .2 * D : .2 * Dt * (D / Dt) ** .3, reliefMax)
    const rim = floorShare * Math.min(simple ? .036 * D : .036 * Dt * (D / Dt) ** .4, .5 * reliefMax)
    const peak = simple ? 0 : .25 * depth * Math.min(1, (D / Dt - 1) / 4)
    const p = simple ? 2 : 4
    // inside: bowl (simple) or flat-floored (complex) wall rising to the rim crest; outside: the rim and ejecta
    // blanket thin as (r / R)^-3 (McGetchin et al. 1973). The far blanket is scaled so the volume dug out equals
    // the volume thrown out on this grid (rock is conserved); the crest stays continuous.
    const cells: number[] = [], shape: number[] = [], far: number[] = []
    let dug = 0, apron = 0
    forCap(G, lat, lon, rc * 3, (i, d) => {
      const u = d / rc
      let dh: number, e = 0
      if (u < 1) dh = -depth + (depth + rim) * u ** p + peak * Math.exp(-((u / .15) ** 2))
      else {
        const taper = 1 - smoothstep((u - 2.4) / .6)
        dh = rim * u ** -3 * taper
        e = dh * smoothstep((u - 1) / .5)
      }
      const a = area[(i / W) | 0]
      cells.push(i); shape.push(dh); far.push(e)
      dug += dh * a; apron += e * a
    })
    const k = apron > 0 ? clamp(-dug / apron, -1, 4) : 0
    for (let j = 0; j < cells.length; j++) lift(cells[j], shape[j] + k * far[j])
    forCap(G, lat, lon, rc * 2, (i, d) => addHeat(i, Math.min(1, s) * Math.exp(-((d / rc / .9) ** 2))))
    addBlast(lat, lon, rc, s)
    // seismic ring: 1e-4 of the impactor's kinetic energy, radiated from the transient crater (seismicSource.ts)
    if (M.seismicSpeedMs > 0) {
      const medium = {density: M.crustDensityKgM3, speedMs: M.seismicSpeedMs}
      const hit = impactorForCrater(D, gAcc, R, M.crustDensityKgM3, Dt)
      // the source is widened to the reference band (bandWidthM), so its far field does not depend on the grid
      const re = Math.max(Math.hypot(r * s ** (1 / 3.4), bandWidthM(medium) / R), .75 * Math.max(dLat, dLon) * RAD), src: SeismicSource[] = []
      forCap(G, lat, lon, re * 2, (i, d) => src.push({i, atS: 0, dv: Math.exp(-((d / re) ** 2))}))
      shakeSources(scaleSources(src, sourceIntegral(medium, hit.seismicJ, Math.PI * (hit.transientM / 2) ** 2), area, W, elasticLimitMs(medium, M.strengthPa)))
    }
  }
}
