import type {ClassLayer} from '../core/scene'
import type {IllustrativeClimate} from './climate'

/** Köppen-Geiger types in class-id order: id = index + 1 (0 = ocean or unclassified). */
export const KOPPEN_TYPES = ['Af', 'Am', 'Aw', 'BWh', 'BWk', 'BSh', 'BSk', 'Csa', 'Csb', 'Csc', 'Cwa', 'Cwb', 'Cwc', 'Cfa', 'Cfb', 'Cfc',
  'Dsa', 'Dsb', 'Dsc', 'Dsd', 'Dwa', 'Dwb', 'Dwc', 'Dwd', 'Dfa', 'Dfb', 'Dfc', 'Dfd', 'ET', 'EF'] as const
export type KoppenType = typeof KOPPEN_TYPES[number]

/** Conventional Köppen colours (as used by Beck et al. 2018, Sci. Data 5:180214); replaceable. */
export const KOPPEN_COLORS: Readonly<Record<KoppenType, string>> = {
  Af: '#0000ff', Am: '#0078ff', Aw: '#46aafa', BWh: '#ff0000', BWk: '#ff9696', BSh: '#f5a500', BSk: '#ffdc64',
  Csa: '#ffff00', Csb: '#c8c800', Csc: '#969600', Cwa: '#96ff96', Cwb: '#64c864', Cwc: '#329632',
  Cfa: '#c8ff50', Cfb: '#64ff50', Cfc: '#32c800', Dsa: '#ff00ff', Dsb: '#c800c8', Dsc: '#963296', Dsd: '#966496',
  Dwa: '#aaafff', Dwb: '#5a78dc', Dwc: '#4b50b4', Dwd: '#320087', Dfa: '#00ffff', Dfb: '#37c8ff', Dfc: '#007d7d', Dfd: '#00465f',
  ET: '#b2b2b2', EF: '#666666',
}

export interface KoppenOptions {
  /** Test the polar group (warmest month <= 10 °C) before the arid group. Default false: B is tested first. */
  polarFirst?: boolean
}

/** Köppen-Geiger type from twelve monthly mean temperatures (°C) and precipitation totals (mm),
 * with the thresholds of Peel, Finlayson & McMahon (2007), Hydrol. Earth Syst. Sci. 11, 1633
 * (Table 1). `summerFirst` says that months 0-5 are the summer half (true for the northern
 * hemisphere when month 0 starts at the vernal equinox). */
export function koppenType(temperatureC: ArrayLike<number>, precipitationMm: ArrayLike<number>, summerFirst: boolean, options: KoppenOptions = {}): KoppenType {
  if (temperatureC.length !== 12 || precipitationMm.length !== 12) throw RangeError('Köppen classification needs twelve monthly values')
  let mat = 0, map = 0, hot = -Infinity, cold = Infinity, warmMonths = 0, dry = Infinity
  let summerDry = Infinity, summerWet = -Infinity, winterDry = Infinity, winterWet = -Infinity, summerTotal = 0, winterTotal = 0
  for (let m = 0; m < 12; m++) {
    const t = temperatureC[m], p = precipitationMm[m], summer = (m < 6) === summerFirst
    mat += t / 12; map += p
    hot = Math.max(hot, t); cold = Math.min(cold, t); dry = Math.min(dry, p)
    if (t > 10) warmMonths++
    if (summer) {summerDry = Math.min(summerDry, p); summerWet = Math.max(summerWet, p); summerTotal += p}
    else {winterDry = Math.min(winterDry, p); winterWet = Math.max(winterWet, p); winterTotal += p}
  }
  const threshold = winterTotal >= .7 * map ? 2 * mat : summerTotal >= .7 * map ? 2 * mat + 28 : 2 * mat + 14
  const polar = (): KoppenType => hot > 0 ? 'ET' : 'EF'
  if (options.polarFirst && hot <= 10) return polar()
  if (map < 10 * threshold) return `B${map < 5 * threshold ? 'W' : 'S'}${mat >= 18 ? 'h' : 'k'}` as KoppenType
  if (cold >= 18) return dry >= 60 ? 'Af' : dry >= 100 - map / 25 ? 'Am' : 'Aw'
  if (hot <= 10) return polar()
  const group = cold > 0 ? 'C' : 'D'
  const season = summerDry < 40 && summerDry < winterWet / 3 ? 's' : winterDry < summerWet / 10 ? 'w' : 'f'
  const heat = hot >= 22 ? 'a' : warmMonths >= 4 ? 'b' : group === 'D' && cold < -38 ? 'd' : 'c'
  return `${group}${season}${heat}` as KoppenType
}

function classGrid(climate: IllustrativeClimate, classify: (i: number) => number) {
  const n = climate.width * climate.height, values = new Float32Array(n)
  for (let i = 0; i < n; i++) values[i] = climate.land[i] ? classify(i) : 0
  return {width: climate.width, height: climate.height, bounds: [...climate.bounds] as IllustrativeClimate['bounds'], values}
}

export interface ClassLayerStyle<K extends string> {id?: string; opacity?: number; colors?: Partial<Record<K, string>>}

function colorsById<K extends string>(names: readonly K[], defaults: Readonly<Record<K, string>>, overrides: Partial<Record<K, string>> = {}) {
  const colors: Record<number, string> = {}
  names.forEach((name, index) => {colors[index + 1] = overrides[name] ?? defaults[name]})
  return colors
}

/** Köppen classes of an illustrative climate (needs 12 periods) as a `ClassLayer`; ocean is 0 and drawn transparent. */
export function koppenLayer(climate: IllustrativeClimate, style: ClassLayerStyle<KoppenType> & KoppenOptions = {}): ClassLayer {
  if (climate.periods !== 12) throw RangeError('Köppen classification needs a climate with 12 periods')
  const n = climate.width * climate.height, t = new Float64Array(12), p = new Float64Array(12)
  const grid = classGrid(climate, i => {
    for (let m = 0; m < 12; m++) {t[m] = climate.temperatureC[m * n + i]; p[m] = climate.precipitationMm[m * n + i]}
    const row = Math.floor(i / climate.width), latitude = climate.bounds[3] - row * (climate.bounds[3] - climate.bounds[1]) / (climate.height - 1)
    return KOPPEN_TYPES.indexOf(koppenType(t, p, latitude >= 0, style)) + 1
  })
  return {id: style.id ?? 'koppen', kind: 'classes', grid, colors: colorsById(KOPPEN_TYPES, KOPPEN_COLORS, style.colors), opacity: style.opacity ?? 1}
}

/** Biomes of a simplified Whittaker-style diagram, in class-id order (id = index + 1). */
export const WHITTAKER_BIOMES = ['tundra', 'boreal-forest', 'temperate-grassland-desert', 'temperate-woodland-shrubland', 'temperate-seasonal-forest',
  'temperate-rainforest', 'subtropical-desert', 'tropical-seasonal-forest-savanna', 'tropical-rainforest'] as const
export type WhittakerBiome = typeof WHITTAKER_BIOMES[number]

export const WHITTAKER_COLORS: Readonly<Record<WhittakerBiome, string>> = {
  'tundra': '#c1e1dd', 'boreal-forest': '#a5c790', 'temperate-grassland-desert': '#fcd57a', 'temperate-woodland-shrubland': '#d16e3f',
  'temperate-seasonal-forest': '#97b669', 'temperate-rainforest': '#75a95e', 'subtropical-desert': '#dcbb50',
  'tropical-seasonal-forest-savanna': '#a09700', 'tropical-rainforest': '#317a22',
}

/** Rectangular thresholds approximating Whittaker's biome diagram. These are illustrative
 * author defaults, not the published polygon boundaries; every value can be changed. */
export interface WhittakerThresholds {
  /** Below this mean annual temperature (°C): tundra. Default -5. */
  tundraBelowC: number
  /** Below this (and above tundra): boreal forest. Default 3. */
  borealBelowC: number
  /** At or above this: tropical biomes. Default 20. */
  tropicalFromC: number
  /** Annual precipitation (cm) below which boreal land is tundra. Default 20. */
  borealMinCm: number
  /** Temperate precipitation limits (cm): grassland/desert below the first, woodland below the second, seasonal forest below the third, rainforest above. Defaults 40, 80, 200. */
  temperateCm: [number, number, number]
  /** Tropical limits (cm): desert below the first, seasonal forest/savanna below the second. Defaults 50, 250. */
  tropicalCm: [number, number]
}

export const DEFAULT_WHITTAKER_THRESHOLDS: Readonly<WhittakerThresholds> = {tundraBelowC: -5, borealBelowC: 3, tropicalFromC: 20, borealMinCm: 20, temperateCm: [40, 80, 200], tropicalCm: [50, 250]}

export function whittakerBiome(meanTemperatureC: number, annualPrecipitationCm: number, thresholds: Partial<WhittakerThresholds> = {}): WhittakerBiome {
  const t = {...DEFAULT_WHITTAKER_THRESHOLDS, ...thresholds}, p = annualPrecipitationCm
  if (meanTemperatureC < t.tundraBelowC) return 'tundra'
  if (meanTemperatureC < t.borealBelowC) return p < t.borealMinCm ? 'tundra' : 'boreal-forest'
  if (meanTemperatureC < t.tropicalFromC) return p < t.temperateCm[0] ? 'temperate-grassland-desert' : p < t.temperateCm[1] ? 'temperate-woodland-shrubland' : p < t.temperateCm[2] ? 'temperate-seasonal-forest' : 'temperate-rainforest'
  return p < t.tropicalCm[0] ? 'subtropical-desert' : p < t.tropicalCm[1] ? 'tropical-seasonal-forest-savanna' : 'tropical-rainforest'
}

export function whittakerLayer(climate: IllustrativeClimate, style: ClassLayerStyle<WhittakerBiome> & {thresholds?: Partial<WhittakerThresholds>} = {}): ClassLayer {
  const grid = classGrid(climate, i => WHITTAKER_BIOMES.indexOf(whittakerBiome(climate.meanTemperatureC[i], climate.annualPrecipitationMm[i] / 10, style.thresholds)) + 1)
  return {id: style.id ?? 'whittaker', kind: 'classes', grid, colors: colorsById(WHITTAKER_BIOMES, WHITTAKER_COLORS, style.colors), opacity: style.opacity ?? 1}
}
