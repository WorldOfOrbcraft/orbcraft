import type {TerrainBrush} from './brush'

/** Quadratic falloff at a great-circle distance, rounded once per brush application. */
export function brushHeight(value: number, distance: number, brush: TerrainBrush) {
  if (distance >= brush.radiusM) return value
  const delta = brush.strengthM * (1 - distance / brush.radiusM) ** 2, target = (brush.targetM ?? 0) - value
  return Math.fround(value + (brush.mode === 'flatten' ? Math.sign(target) * Math.min(Math.abs(target), delta) : brush.mode === 'raise' ? delta : -delta))
}
