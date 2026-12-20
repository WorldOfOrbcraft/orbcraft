/**
 * Vertical and horizontal length units of elevation data, and their conversion to metres.
 *
 * The library measures elevations in metres. A raster stored in feet is converted once, when it is read, and the
 * unit it was stored in is kept in its metadata so that a caller can tell what was converted.
 *
 * Exact factors, by definition (not measurement):
 * - International foot: 0.3048 m (the 1959 international yard and pound agreement).
 * - US survey foot: 1200/3937 m (Mendenhall Order of 1893; deprecated by NIST/NOAA in 2022 but still found in US
 *   state-plane rasters and older DEMs).
 * EPSG unit-of-measure codes: 9001 metre, 9002 foot, 9003 US survey foot, 9036 kilometre.
 */
export type LengthUnit = 'metre' | 'kilometre' | 'foot' | 'us-survey-foot'

/** Metres in one unit. */
export const METRES_PER_UNIT: Readonly<Record<LengthUnit, number>> = Object.freeze({
  metre: 1,
  kilometre: 1000,
  foot: 0.3048,
  'us-survey-foot': 1200 / 3937,
})

const EPSG_UNITS: Readonly<Record<number, LengthUnit>> = {9001: 'metre', 9002: 'foot', 9003: 'us-survey-foot', 9036: 'kilometre'}

/** The unit of an EPSG unit-of-measure code (as GeoTIFF's VerticalUnitsGeoKey and ProjLinearUnitsGeoKey store it). */
export function lengthUnitFromEpsg(code: number): LengthUnit | undefined {
  return EPSG_UNITS[code]
}

/** The EPSG unit-of-measure code of a unit. */
export function epsgOfLengthUnit(unit: LengthUnit): number {
  for (const [code, value] of Object.entries(EPSG_UNITS)) if (value === unit) return Number(code)
  throw new TypeError(`Unknown length unit ${String(unit)}`)
}

const ALIASES: Readonly<Record<string, LengthUnit>> = {
  m: 'metre', metre: 'metre', metres: 'metre', meter: 'metre', meters: 'metre',
  km: 'kilometre', kilometre: 'kilometre', kilometres: 'kilometre', kilometer: 'kilometre', kilometers: 'kilometre',
  ft: 'foot', foot: 'foot', feet: 'foot', 'international foot': 'foot', 'international feet': 'foot',
  'us-ft': 'us-survey-foot', ftus: 'us-survey-foot', 'us survey foot': 'us-survey-foot', 'us survey feet': 'us-survey-foot',
  'us-survey-foot': 'us-survey-foot', 'survey foot': 'us-survey-foot', 'survey feet': 'us-survey-foot',
}

/** A unit named in metadata text (`m`, `metres`, `ft`, `feet`, `US survey foot`, `ftUS`, ...), or undefined. */
export function parseLengthUnit(text: string): LengthUnit | undefined {
  return ALIASES[text.trim().toLowerCase().replace(/[_\s]+/g, ' ').replace(/\.$/, '')]
}

/** `value` in `from` expressed in `to`. */
export function convertLength(value: number, from: LengthUnit, to: LengthUnit): number {
  const a = METRES_PER_UNIT[from], b = METRES_PER_UNIT[to]
  if (a === undefined || b === undefined) throw new TypeError(`Unknown length unit ${String(a === undefined ? from : to)}`)
  return from === to ? value : value * a / b
}

/** What is known about the numbers of an elevation raster before it is converted to metres. */
export interface ElevationMetadata {
  /** Unit of the stored values once `scale` and `offset` are applied (default metre). */
  readonly unit?: LengthUnit
  /** Stored value × scale + offset gives the value in `unit` (GDAL's scale and offset). Default 1 and 0. */
  readonly scale?: number
  readonly offset?: number
  /** Stored value that marks a missing sample; compared before scaling. */
  readonly nodata?: number | null
  /** Stored values outside this inclusive range are missing too (e.g. a sensor's saturation codes). */
  readonly validRange?: readonly [min: number, max: number]
  /** Free text such as `EGM2008`, `NAVD88`, `MSL`; carried, never used to shift values. */
  readonly verticalDatum?: string
}

export interface ToMetresOptions extends ElevationMetadata {
  /** Output array (length of the input). Default a new Float32Array. Never the input itself unless passed. */
  readonly out?: Float32Array
}

/**
 * Stored elevations as metres in a new Float32Array: missing samples (nodata, outside the valid range, non-finite)
 * become NaN, then `value × scale + offset` is converted from `unit` to metres. The input is never written.
 */
export function toMetres(values: ArrayLike<number>, options: ToMetresOptions = {}): Float32Array {
  const unit = options.unit ?? 'metre', factor = METRES_PER_UNIT[unit]
  if (factor === undefined) throw new TypeError(`Unknown length unit ${String(unit)}`)
  const scale = options.scale ?? 1, offset = options.offset ?? 0
  if (!Number.isFinite(scale) || !Number.isFinite(offset)) throw new RangeError('Scale and offset must be finite')
  const out = options.out ?? new Float32Array(values.length)
  if (out.length !== values.length) throw new RangeError('Output length differs from the input')
  const nodata = options.nodata ?? null
  // A Float32 raster stores its nodata rounded to float32; compare both spellings.
  const nodata32 = nodata === null ? null : Math.fround(nodata)
  const [min, max] = options.validRange ?? [Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY]
  const a = scale * factor, b = offset * factor
  for (let i = 0; i < values.length; i++) {
    const value = values[i]
    out[i] = !Number.isFinite(value) || value === nodata || value === nodata32 || value < min || value > max ? Number.NaN : value * a + b
  }
  return out
}
