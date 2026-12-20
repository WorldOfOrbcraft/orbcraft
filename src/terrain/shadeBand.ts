// One band of rows of `shadeElevationGrid` (`./terrain/shade`), 0.50: the same hillshade and palette arithmetic, so
// the bands of a grid put together are the whole grid's pixels bit for bit. Run on the page or in
// ./shade.worker.ts by `shadeElevationGridAsync` (`./terrain/shade-async`).
import {bandFirstRow, hillshadeGridInto, type GridBand, type ResolvedHillshadeGrid} from './hillshade'
import {writeShadedElevationColor} from './palette'

/** Everything a band needs, structured-cloneable (the palette packed, the hillshade options resolved). */
export interface ShadeBandJob {
  width: number
  height: number
  bounds: readonly [number, number, number, number]
  noData: number | undefined
  radiusM: number
  resolved: ResolvedHillshadeGrid
  /** `packElevationPalette` of the palette. */
  stops: Float64Array
  seaLevelM: number
  shadeSea: boolean
  hillshade: boolean
  band: GridBand
  /** Rows `bandFirstRow(band)` to `min(height - 1, band.end)` of the grid, row-major from index 0. */
  values: ArrayLike<number>
}

/** RGBA of rows `band.start` to `band.end` (exclusive). */
export function shadeBand(job: ShadeBandJob): Uint8ClampedArray {
  const {width, band, values, noData, stops, seaLevelM: sea, shadeSea} = job
  const count = (band.end - band.start) * width
  // Float32, like `hillshadeGrid`'s output: the colour multiplies the shade as `shadeElevationGrid` reads it.
  const shade = job.hillshade ? new Float32Array(count) : null
  if (shade) hillshadeGridInto(values, width, job.height, job.bounds, noData, job.radiusM, job.resolved, shade, band)
  const out = new Uint8ClampedArray(4 * count), base = (band.start - bandFirstRow(band)) * width
  for (let i = 0; i < count; i++) {
    const h = values[base + i]
    if (!Number.isFinite(h) || h === noData) continue
    const s = shade && (shadeSea || h >= sea) ? shade[i] : 1
    writeShadedElevationColor(stops, h - sea, s, out, 4 * i)
  }
  return out
}
