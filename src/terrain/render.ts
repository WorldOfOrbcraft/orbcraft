import {surfaceBatch} from './surface'
import type {SurfaceLayer} from '../core/scene'
import {createProjection} from '../core/projection'
import {defaultRasterCache, visitProjectedPixels, type RasterProjectionCache} from './projectedPixels'
import type {Camera, Planet, ProjectionId, Viewport} from '../core/types'
import {prepareKernel} from '../native/kernels'
import type {ElevationGrid} from './grid'
export interface TerrainStyle {seaLevelM: number; exaggeration: number; hillshade: boolean}
export const DEFAULT_TERRAIN_STYLE: Readonly<TerrainStyle> = {seaLevelM: 0, exaggeration: 1, hillshade: true}
export interface TerrainFrame {
  id: number; camera: Camera; projection: ProjectionId; viewport: Viewport
  width: number; height: number; planet: Planet; style: TerrainStyle
}
/** Same camera and inverse clipping as vectors, including the globe limb.
 * Set reuseGrid for immutable revisions (or revisions linked by recordGridEdit).
 * The default also observes direct mutation of a caller-owned values array. */
export function renderTerrain(grid: ElevationGrid | undefined, frame: TerrainFrame, layers: readonly SurfaceLayer[] = [], cache?: RasterProjectionCache, reuseGrid = false): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(frame.width * frame.height * 4)
  const projection = createProjection(frame.projection, frame.camera, frame.viewport)
  const batch=layers.length?surfaceBatch(rgba,layers):undefined
  const surface=batch?.paint
  cache ??= defaultRasterCache(frame.projection)
  const key = cache && JSON.stringify([frame.camera.latitude, frame.camera.longitude, frame.camera.zoom])
  if (!grid) {
    if (surface) visitProjectedPixels(projection, frame.projection, frame, (offset, p) => surface(rgba, offset, p), cache, key)
    batch?.finish()
    return rgba
  }
  // Keep projection/clipping in D3. Send only visible coordinates in bounded
  // batches and composite surface layers over the resulting terrain pixels.
  const capacity = Math.min(4096, frame.width * frame.height)
  const {wasm, args} = prepareKernel(grid, 0, 4 + 2 * capacity, 4 * capacity, reuseGrid)
  args.set(grid.bounds)
  const colors = new Uint8Array(wasm.memory.buffer, wasm.rgba_ptr(), 4 * capacity)
  const offsets = new Uint32Array(capacity)
  let count = 0
  function flush() {
    wasm.shade(grid!.width, grid!.height, grid!.noData ?? NaN, frame.planet.radiusM, frame.style.seaLevelM,
      frame.style.exaggeration, frame.style.hillshade, count)
    const point: [number, number] = [0, 0]
    for (let i = 0; i < count; i++) {
      const offset = offsets[i]
      for (let c = 0; c < 4; c++) rgba[offset + c] = colors[4 * i + c]
      if (surface) {
        point[0] = args[4 + 2 * i]
        point[1] = args[5 + 2 * i]
        surface(rgba, offset, point)
      }
    }
    count = 0
  }
  visitProjectedPixels(projection, frame.projection, frame, (offset, p) => {
    args[4 + 2 * count] = p[0]
    args[5 + 2 * count] = p[1]
    offsets[count++] = offset
    if (count === capacity) flush()
  }, cache, key)
  if (count) flush()
  batch?.finish()
  return rgba
}
