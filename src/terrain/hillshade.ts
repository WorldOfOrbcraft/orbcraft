/** One hillshade contract for every backend: this module (TypeScript, used by
 * `detailPixels`), `hillshade` in native/compute/light.rs (the Canvas terrain shader and the grid kernel) and
 * the hillshade uniforms of src/three/material.ts (GLSL).
 *
 *   shade = clamp((up − east·slopeEast − north·slopeNorth) / √(1 + slopeEast² + slopeNorth²), min, max)
 *
 * Slopes are rise over run in metres (east- and north-positive), already scaled
 * by the vertical exaggeration; the light vector need not be normalised, its
 * length sets the contrast. The shade multiplies sRGB colour bytes. */
export interface HillshadeStyle {
  /** Toward the light: east, north, up. */
  light: readonly [number, number, number]
  /** Lower and upper bound of the shade factor. */
  clamp: readonly [number, number]
  /** 'gradient' (default) uses both slopes; 'east-west' is the Canvas behaviour before 0.23. */
  slope?: 'gradient' | 'east-west'
}

/** Canvas and Three terrain default. */
export const RELIEF_HILLSHADE: Readonly<HillshadeStyle> = {light: [1, 0, 1], clamp: [.5, 1.25]}
/** `detailPixels` default (from homo): light from the north-east, softer bounds. */
export const DETAIL_HILLSHADE: Readonly<HillshadeStyle> = {light: [1.5, 1.5, 1], clamp: [.55, 1.2]}

/** A light vector from a compass azimuth (degrees clockwise from north) and an
 * altitude above the horizon; `intensity` scales the contrast. */
export function hillshadeLight(azimuthDeg: number, altitudeDeg: number, intensity = 1): [number, number, number] {
  const az = azimuthDeg * Math.PI / 180, alt = altitudeDeg * Math.PI / 180, horizontal = Math.cos(alt) * intensity
  return [Math.sin(az) * horizontal, Math.cos(az) * horizontal, Math.sin(alt) * intensity]
}

export function hillshadeFactor(slopeEast: number, slopeNorth: number, style: Readonly<HillshadeStyle>): number {
  return hillshadeShade(slopeEast, slopeNorth, style.light[0], style.light[1], style.light[2], style.clamp[0], style.clamp[1])
}

/** `hillshadeFactor` with the style unpacked, for per-pixel loops. */
export function hillshadeShade(slopeEast: number, slopeNorth: number, east: number, north: number, up: number, min: number, max: number): number {
  const shade = (up - east * slopeEast - north * slopeNorth) / Math.sqrt(1 + slopeEast * slopeEast + slopeNorth * slopeNorth)
  return Math.min(max, Math.max(min, shade))
}

/** `[east, north, up, min, max, gradient]`: the layout of the WASM and GLSL backends. */
export function packHillshade(style: Readonly<HillshadeStyle>, out: {[index: number]: number} = new Float64Array(6)) {
  out[0] = style.light[0]; out[1] = style.light[1]; out[2] = style.light[2]
  out[3] = style.clamp[0]; out[4] = style.clamp[1]; out[5] = style.slope === 'east-west' ? 0 : 1
  return out
}

/** How `hillshadeGrid` reads a grid (0.24.0). */
export interface HillshadeGridOptions {
  /** Planet radius in metres: sets the ground distance between nodes. */
  radiusM: number
  /** Light and bounds (default `RELIEF_HILLSHADE`); `hillshadeLight(azimuth, altitude)` gives a light from a compass direction. */
  style?: Readonly<HillshadeStyle>
  /** Vertical exaggeration: both slopes are multiplied by it (default 1). */
  exaggeration?: number
  /**
   * `'node'` (default, the `ElevationGrid` contract): values are nodes spanning the bounds inclusively. `'cell'`:
   * values are pixel centres, the bounds their outer edges (`detailPixels`, GeoTIFF pixel-is-area rasters).
   */
  registration?: 'node' | 'cell'
  /** Columns at the two edges are neighbours across the seam; default: when the grid spans 360° of longitude. */
  wrap?: boolean
  /** Lower bound of cos(latitude) in the east-west spacing, so rows at a pole stay finite (default 0.02). */
  minCosLatitude?: number
  /**
   * `'f32'` (default, realtime): shades are Float32Array, and the WASM/`hillshadeGridF32` kernel reads the values as
   * float32. `'f64'` (offline, 0.52): binary64 end to end, the values read as given (a Float64Array keeps every bit),
   * the shades a Float64Array, always computed by the TypeScript `hillshadeGridInto` (no float32 kernel, so `backend`
   * 'wasm' is refused). See docs/precision/hillshade.md.
   */
  precision?: HillshadePrecision
}
export type HillshadePrecision = 'f32' | 'f64'
/** `hillshadeGridInto`'s inputs, resolved and checked. */
export interface ResolvedHillshadeGrid {style: Readonly<HillshadeStyle>; exaggeration: number; cell: boolean; wrap: boolean; minCos: number}
export function resolveHillshadeGrid(grid: {width: number; height: number; bounds: readonly number[]}, options: HillshadeGridOptions): ResolvedHillshadeGrid {
  if (!(options.radiusM > 0) || !Number.isFinite(options.radiusM)) throw new RangeError('hillshadeGrid needs a positive radiusM')
  const {width, height, bounds} = grid, cell = options.registration === 'cell'
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2 || !(bounds[2] > bounds[0]) || !(bounds[3] > bounds[1])) throw new RangeError('hillshadeGrid needs at least 2 × 2 values and bounds west < east, south < north')
  const wrap = options.wrap ?? bounds[2] - bounds[0] === 360
  if (wrap && !cell && width < 3) throw new RangeError('A wrapped node grid needs at least 3 columns')
  if (options.precision !== undefined && options.precision !== 'f32' && options.precision !== 'f64') throw new RangeError("hillshadeGrid precision must be 'f32' or 'f64'")
  const exaggeration = options.exaggeration ?? 1, minCos = options.minCosLatitude ?? .02
  if (!Number.isFinite(exaggeration) || !(minCos > 0)) throw new RangeError('hillshadeGrid needs a finite exaggeration and a positive minCosLatitude')
  return {style: options.style ?? RELIEF_HILLSHADE, exaggeration, cell, wrap, minCos}
}
/**
 * The shade of every value of a row-major grid (north to south), written to `out` (NaN where the value is missing:
 * not finite or `noData`): central differences in metres on a sphere of `radiusM`, one-sided at an edge or beside a
 * missing value, then `hillshadeShade`. The TypeScript side of `hillshade_grid` in native/compute/hillshade.rs, operation
 * for operation; `hillshadeGrid` (`./terrain`) picks the backend.
 */
export function hillshadeGridInto(values: ArrayLike<number>, width: number, height: number, bounds: readonly number[], noData: number | undefined, radiusM: number, resolved: ResolvedHillshadeGrid, out: {[index: number]: number}, band?: GridBand): void {
  const {light,clamp} = resolved.style
  const shift = band ? band.start * width : 0
  visitGridSlopes(values,width,height,bounds,noData,radiusM,resolved,(i,se,sn,neutral)=>{
    out[i - shift] = neutral ? 1 : hillshadeShade(se,sn,light[0],light[1],light[2],clamp[0],clamp[1])
  },undefined,band)
}

/**
 * Rows `start` to `end` (exclusive) of a grid of `height` rows (0.50, `./terrain/shade-async`): `values` holds rows
 * `start - 1` (when there is one) to `end` (when there is one), from index 0, and `out` receives rows `start` to `end`.
 * Every row keeps the latitude, spacing and neighbours it has in the whole grid, so a band's shades are those of the
 * whole grid's same rows, bit for bit.
 */
export interface GridBand {start: number; end: number}
/** The first row a band's values hold: the row above it, when there is one. */
export const bandFirstRow = (band: GridBand) => Math.max(0, band.start - 1)

/** Shared metre-per-metre differences for a fixed sun and for relightable disc textures.
 * A missing centre reports NaNs. The legacy east-west style requests neutral radiance
 * where one of its two neighbours is missing. An optional water surface clips only
 * valid neighbours, after testing their original values for missing data. */
export function visitGridSlopes(values: ArrayLike<number>, width: number, height: number, bounds: readonly number[],
  noData: number | undefined, radiusM: number, resolved: ResolvedHillshadeGrid,
  emit: (i:number, east:number, north:number, neutral?:boolean)=>void, water?:number, band?: GridBand): void {
  const base = band ? bandFirstRow(band) * width : 0
  const {style, exaggeration, cell, wrap, minCos} = resolved, west = bounds[0], south = bounds[1], east = bounds[2], north = bounds[3]
  const gradient = style.slope !== 'east-west'
  const valid = (v: number) => Number.isFinite(v) && v !== noData
  const metres = radiusM * Math.PI / 180, columns = cell ? width : width - 1, rows = cell ? height : height - 1
  const dy = (north - south) * metres / rows, westOfFirst = cell ? width - 1 : width - 2, eastOfLast = cell ? 0 : 1
  for (let y = band ? band.start : 0, last = band ? band.end : height; y < last; y++) {
    const lat = cell ? north - (y + .5) / height * (north - south) : north - y / rows * (north - south)
    const dx = (east - west) * metres * Math.max(minCos, Math.cos(lat * Math.PI / 180)) / columns, row = y * width
    for (let x = 0; x < width; x++) {
      const i = row + x, h = values[i - base]
      if (!valid(h)) {emit(i, NaN, NaN); continue}
      if (water !== undefined && h <= water) {emit(i, 0, 0); continue}
      const wx = x > 0 ? x - 1 : wrap ? westOfFirst : -1, ex = x + 1 < width ? x + 1 : wrap ? eastOfLast : -1
      let left = wx < 0 ? NaN : values[row + wx - base], right = ex < 0 ? NaN : values[row + ex - base]
      const hasLeft = wx >= 0 && valid(left), hasRight = ex >= 0 && valid(right)
      if (water !== undefined) {left = Math.max(left,water); right = Math.max(right,water)}
      if (!gradient) {
        if (hasLeft && hasRight) emit(i, (right - left) / (2 * dx) * exaggeration, 0)
        else emit(i, 0, 0, true)
        continue
      }
      let up = y > 0 ? values[i - width - base] : NaN, down = y + 1 < height ? values[i + width - base] : NaN
      const hasUp = y > 0 && valid(up), hasDown = y + 1 < height && valid(down)
      if (water !== undefined) {up = Math.max(up,water); down = Math.max(down,water)}
      let se = hasLeft && hasRight ? (right - left) / (2 * dx) : hasLeft ? (h - left) / dx : hasRight ? (right - h) / dx : 0
      let sn = hasDown && hasUp ? (up - down) / (2 * dy) : hasDown ? (h - down) / dy : hasUp ? (up - h) / dy : 0
      if (exaggeration !== 1) {se *= exaggeration; sn *= exaggeration}
      emit(i, se, sn)
    }
  }
}

