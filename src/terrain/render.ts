import {surfacePainter} from './surface'
import type {SurfaceLayer} from '../core/scene'
import {createProjection, invertPoint, visiblePointProjector} from '../core/projection'
import type {Camera, Planet, ProjectionId, Viewport} from '../core/types'
import {sampleElevation, type ElevationGrid} from './grid'
export interface TerrainStyle {seaLevelM: number; exaggeration: number; hillshade: boolean}
export const DEFAULT_TERRAIN_STYLE: Readonly<TerrainStyle> = {seaLevelM: 0, exaggeration: 1, hillshade: true}
export interface TerrainFrame {
  id: number; camera: Camera; projection: ProjectionId; viewport: Viewport
  width: number; height: number; planet: Planet; style: TerrainStyle
}
const colors: [number, [number, number, number]][] = [
  [-6000, [8, 26, 52]], [-2000, [20, 70, 103]], [-1, [55, 123, 151]],
  [0, [91, 135, 95]], [600, [129, 151, 100]], [1800, [151, 129, 95]], [3500, [177, 165, 145]], [6000, [237, 237, 227]],
]
function terrainColor(elevation: number): number[] {
  if (elevation <= colors[0][0]) return colors[0][1]
  for (let i = 1; i < colors.length; i++) {
    const [high, rgb] = colors[i], [low, previous] = colors[i - 1]
    if (elevation <= high) {const t = (elevation - low) / (high - low); return rgb.map((value, c) => previous[c] + (value - previous[c]) * t)}
  }
  return colors.at(-1)![1]
}
function terrainPainter(grid: ElevationGrid, frame: TerrainFrame) {
  const step = (grid.bounds[2] - grid.bounds[0]) / (grid.width - 1)
  return (rgba: Uint8ClampedArray, offset: number, point: [number, number]) => {
    const height = sampleElevation(grid, point[0], point[1])
    if (height === null) return
    let shade = 1
    if (frame.style.hillshade && height >= frame.style.seaLevelM) {
      const west = sampleElevation(grid, point[0] - step, point[1]), east = sampleElevation(grid, point[0] + step, point[1])
      if (west !== null && east !== null) {
        const distance = 2 * step * Math.PI / 180 * frame.planet.radiusM * Math.max(.02, Math.cos(point[1] * Math.PI / 180))
        const slope = (east - west) / distance * frame.style.exaggeration
        shade = Math.max(.5, Math.min(1.25, (1 - slope) / Math.sqrt(1 + slope * slope)))
      }
    }
    const rgb = terrainColor(height - frame.style.seaLevelM)
    rgba[offset] = rgb[0] * shade; rgba[offset + 1] = rgb[1] * shade; rgba[offset + 2] = rgb[2] * shade; rgba[offset + 3] = 255
  }
}

/** Same camera and inverse clipping as vectors, including the globe limb. */
export function renderTerrain(grid: ElevationGrid | undefined, frame: TerrainFrame, layers: readonly SurfaceLayer[] = []): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(frame.width * frame.height * 4)
  const projection = createProjection(frame.projection, frame.camera, frame.viewport)
  const visible = visiblePointProjector(projection)
  const terrain = grid && terrainPainter(grid, frame)
  const surface = layers.length ? surfacePainter(layers) : undefined
  for (let y = 0; y < frame.height; y++) for (let x = 0; x < frame.width; x++) {
    const point = invertPoint(projection, frame.projection, [(x + .5) * frame.viewport.width / frame.width, (y + .5) * frame.viewport.height / frame.height], visible)
    if (!point) continue
    const offset = (y * frame.width + x) * 4
    terrain?.(rgba, offset, point)
    surface?.(rgba, offset, point)
  }
  return rgba
}
