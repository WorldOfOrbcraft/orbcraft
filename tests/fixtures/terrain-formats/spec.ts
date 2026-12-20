// Synthetic, tiny terrain fixtures (no real dataset): the values each committed file holds.
// generate.ts writes the files from these definitions; the unit tests decode the files and compare with them.

/** Heights (metres) of the Terrarium PNG: 6 × 5 pixels, one row per PNG filter type 0..4. */
export const terrariumSize = {width: 6, height: 5}
export const terrariumHeights = Array.from({length: 30}, (_, i) => Math.round((i * 137.25 - 1500 + (i % 7) * 31.5) * 256) / 256)

/** Terrain-RGB RGBA PNG, 3 × 3, pixel 4 transparent (missing). Heights in steps of 0.1 m. */
export const mapboxHeights = [0, 12.3, -45.6, 8848.8, Number.NaN, 100, -10000, 2500.5, 0.1]

/** 16-bit grey heightmap, 4 × 3; sample 0 is nodata; height = sample × 0.25 − 100 (feet in the second test). */
export const grey16Samples = [0, 400, 800, 1200, 1600, 2000, 0, 2800, 3200, 3600, 4000, 65535]

/** COG 1: Int16, 40 × 24, 0.1° pixels from 10°E, 42.4°N, feet, nodata −32768 in a small void. */
export const cogA = {
  width: 40, height: 24, west: 10, north: 42.4, step: 0.1, nodata: -32768,
  value(x: number, y: number): number {
    if (x >= 20 && x < 23 && y >= 10 && y < 12) return -32768
    return Math.round(1000 + 37 * x - 21 * y + ((x * y) % 11) * 5 - 300)
  },
}

/** COG 1's overview, 20 × 12: the mean of each 2 × 2 block of valid pixels, rounded (as GDAL's AVERAGE would). */
export function cogAOverview(x: number, y: number): number {
  const values = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([dx, dy]) => cogA.value(2 * x + dx, 2 * y + dy)).filter(v => v !== cogA.nodata)
  return values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : cogA.nodata
}

/** COG 2: Float32, big-endian, 12 × 10 strips of 4 rows, LZW + floating-point predictor, PixelIsPoint, scale 0.5, offset 10. */
export const cogB = {
  width: 12, height: 10, rowsPerStrip: 4, scale: 0.5, offset: 10,
  value(x: number, y: number): number {return Math.fround(Math.sin(x * 0.7) * 120.5 + y * y * 3.25 - 17.125)},
}

/** COG 3: BigTIFF, Uint16, two planar samples, 8 × 8 tiles, 10 × 9, PackBits. */
export const cogC = {
  width: 10, height: 9, tile: 8,
  value(sample: number, x: number, y: number): number {return sample ? (x * 7 + y * 3) % 5 * 1000 : 30000 + x * 101 + y * 13},
}

/** Quantized mesh: a 3 × 3 vertex grid of tile 1/2/0 (TMS, bounds [0, −90, 90, 0]). */
export const meshTile = {level: 1, x: 2, y: 0, bounds: [0, -90, 90, 0] as [number, number, number, number]}
export const meshMinimum = -100
export const meshMaximum = 900
/** Quantized heights in grid order (row 0 south), before vertices are renumbered by first use. */
export const meshGridHeights = [0, 3276, 6553, 9830, 32767, 13107, 16383, 19660, 22937]
export const meshMetadata = {available: [[{startX: 0, startY: 0, endX: 1, endY: 1}]]}
