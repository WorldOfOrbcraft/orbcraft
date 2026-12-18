import {globalCellIndex} from '../core/globalCell'
import type {PlanetForces} from './planetForces'
import {materialModel, type PlanetMaterialModel} from './planetForces/materials'
import {WET_M} from './planetForces/wet'

/** Instantaneous model values in one cell. A coastal sample never blends dry
 * land with a neighbouring water column. Neither imagery nor display gain enters. */
export interface ForceProbe {
  readonly index: number
  /** Cell centre and angular extents in degrees. */
  readonly lon: number
  readonly lat: number
  readonly widthDeg: number
  readonly heightDeg: number
  readonly terrainChangeM: number
  readonly fluid: PlanetMaterialModel['fluid']
  /** Thickness of the simulated layer, including residual liquid below the wetting threshold. */
  readonly depthM: number
  /** Signed departure from the local reference surface max(ground, local water datum).
   * Null on dry ground. For a global gas layer this is an equivalent height. */
  readonly levelChangeM: number | null
  /** Change against the supplied water bed, when known. */
  readonly shore: 'flooded' | 'exposed' | null
  /** Horizontal water speed from the staggered flow, m/s. Null on dry ground or when unavailable. */
  readonly waterSpeedMps?: number | null
  readonly windEastMps: number
  readonly windNorthMps: number
  readonly windSpeedMps: number
  readonly temperatureChangeK: number
  /** Absolute seismic speed in the published field, saturated at 1 m/s. */
  readonly shakeMps: number
}

type ProbeField = Pick<PlanetForces, 'width' | 'height' | 'material' | 'heightDelta' | 'water' | 'wave' | 'waterSpeedMps' |
  'shoreline' | 'windEast' | 'windNorth' | 'heat' | 'heatScaleK' | 'shake'>

/** Read the cell containing an east-positive longitude and a latitude in degrees. */
export function readForceProbe(field: ProbeField, lon: number, lat: number): ForceProbe | null {
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lat) > 90) return null
  const {width, height} = field
  const i = globalCellIndex(lon, lat, width, height)
  const widthDeg = 360 / width, heightDeg = 180 / height
  const {fluid} = materialModel(field.material)
  const depthM = field.water[i], change = field.shoreline?.cells[i]
  const east = field.windEast[i], north = field.windNorth[i]
  return {
    index: i, lon: -180 + (i % width + .5) * widthDeg, lat: 90 - (Math.floor(i / width) + .5) * heightDeg,
    widthDeg, heightDeg, terrainChangeM: field.heightDelta[i], fluid, depthM,
    levelChangeM: fluid && depthM > WET_M ? field.wave[i] : null,
    waterSpeedMps: fluid === 'water' && depthM > WET_M ? field.waterSpeedMps?.[i] ?? null : null,
    shore: change === 1 ? 'flooded' : change === -1 ? 'exposed' : null,
    windEastMps: east, windNorthMps: north, windSpeedMps: Math.hypot(east, north),
    temperatureChangeK: field.heat[i] * field.heatScaleK, shakeMps: field.shake[i],
  }
}

/** Short labels for a host's simulation panel. Omit values that round to
 * zero. Keep the unrounded reading available for analysis and export. */
export function formatForceProbe(probe: ForceProbe | null, language: 'zh' | 'en'): string {
  if (!probe) return ''
  const p = probe, zh = language === 'zh'
  const parts: string[] = []
  function show(label: string, x: number | null, unit: string, signed = true, places = 2) {
    if (x === null || !Number.isFinite(x)) return
    const value = +x.toFixed(Math.abs(x) >= 100 ? 0 : Math.abs(x) >= 10 ? 1 : places)
    if (value) parts.push(label + ' ' + (signed && value > 0 ? '+' : '') + value + ' ' + unit)
  }
  if (p.shore === 'exposed') parts.push(zh ? '退水' : 'Exposed')
  if (p.shore === 'flooded') show(zh ? '淹水深' : 'Flood depth', p.depthM, 'm', false)
  else if (p.fluid === 'water') show(zh ? '水位偏差' : 'Water level Δ', p.levelChangeM, 'm')
  else if (p.fluid === 'lava') show(zh ? '熔岩液位偏差' : 'Lava level Δ', p.levelChangeM, 'm')
  else if (p.fluid) show(zh ? '等效层高偏差' : 'Layer height Δ', p.levelChangeM, 'm')
  show(zh ? '水流速度' : 'Current speed', p.waterSpeedMps ?? null, 'm/s', false)
  show(zh ? '地形变化' : 'Terrain Δ', p.terrainChangeM, 'm')
  show(zh ? '风速' : 'Wind', p.windSpeedMps, 'm/s', false, 1)
  show(zh ? '温差' : 'Temperature Δ', p.temperatureChangeK, 'K', true, 1)
  if (p.shakeMps >= 1) parts.push(zh ? '地动速度 ≥1 m/s' : 'Ground speed ≥1 m/s')
  else show(zh ? '地动速度' : 'Ground speed', p.shakeMps, 'm/s', false, 3)
  return parts.join(' · ')
}
