import type {ElevationGridView} from '../core/types'
import {resolveHillshadeGrid, type HillshadeGridOptions} from './hillshade'
import {elevationPalette, packElevationPalette, writeShadedElevationColor, type ElevationPalette} from './paletteColors'

export interface ShadeElevationGridOptions extends HillshadeGridOptions {
  /** A registered palette name or stops (default 'relief'), coloured by elevation − `seaLevelM`. */
  palette?: string | ElevationPalette
  /** Default 0. */
  seaLevelM?: number
  /** Shade values below sea level too (default false, as `renderTerrain`). */
  shadeSea?: boolean
  /** Shade at all (default true). */
  hillshade?: boolean
}

export function resolveGridShade(grid: ElevationGridView, options: HillshadeGridOptions) {
  const resolved = resolveHillshadeGrid(grid, options)
  if (grid.values.length !== grid.width * grid.height) throw new RangeError('hillshadeGrid: values do not match width × height')
  return resolved
}

export function colorElevationGrid(grid: ElevationGridView, options: ShadeElevationGridOptions,
  hillshade: (grid: ElevationGridView, options: HillshadeGridOptions) => ArrayLike<number>): Uint8ClampedArray {
  const {width, height, values, noData} = grid, count = width * height
  const stops = packElevationPalette(elevationPalette(options.palette)), sea = options.seaLevelM ?? 0
  const shade = options.hillshade === false ? null : hillshade(grid, options), shadeSea = options.shadeSea ?? false
  const out = new Uint8ClampedArray(4 * count)
  for (let i = 0; i < count; i++) {
    const h = values[i]
    if (!Number.isFinite(h) || h === noData) continue
    const s = shade && (shadeSea || h >= sea) ? shade[i] : 1
    writeShadedElevationColor(stops, h - sea, s, out, 4 * i)
  }
  return out
}
