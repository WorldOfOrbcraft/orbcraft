import {surfaceBatch} from './surface'
import {RAD} from '../core/angles'
import type {SurfaceLayer} from '../core/scene'
import {createProjection} from '../core/projection'
import {defaultRasterCache, visitProjectedPixels, type PixelInverse, type RasterProjectionCache} from './projectedPixels'
import type {Camera, Planet, ProjectionId, Viewport} from '../core/types'
import {prepareKernel} from '../native/kernels'
import {hasWasm} from '../native/compute'
import {sampleElevation, type ElevationGrid} from '../core/elevationGrid'
import {writeShadedElevationColor, elevationPalette, packElevationPalette, type ElevationPalette} from './paletteColors'
import {hillshadeFactor, packHillshade, RELIEF_HILLSHADE, type HillshadeStyle} from './hillshade'
export interface TerrainStyle {
  seaLevelM: number; exaggeration: number; hillshade: boolean
  /** A registered palette name or stops (default 'relief'), see registerElevationPalette. */
  palette?: string | ElevationPalette
  /** Light and bounds when `hillshade` is on (default RELIEF_HILLSHADE). */
  hillshadeStyle?: HillshadeStyle
  /** Shade below sea level too when hillshade is on (default false). The CPU uses TypeScript for this mode. */
  shadeSea?: boolean
}
export const DEFAULT_TERRAIN_STYLE: Readonly<TerrainStyle> = {seaLevelM: 0, exaggeration: 1, hillshade: true}
export interface TerrainFrame {
  id: number; camera: Camera; projection: ProjectionId; viewport: Viewport
  width: number; height: number; planet: Planet; style: TerrainStyle
  /** 0.40: 'fast' takes the approximate pixel inverse, within 10⁻⁹° of the default 'exact' (`PixelInverse`); 0.41: or
   * pass a method (`fastInverse` from `./terrain/fast-inverse`), which a bundle carries only where it is named. */
  inverse?: PixelInverse
}
/** Which implementation shades terrain: the WASM kernel (default where
 * WebAssembly exists) or the TypeScript fallback. For underwater hillshade,
 * 'auto' selects TypeScript and 'wasm' throws. The shared modes follow one contract
 * (tests/unit/raster-contract.spec.ts: equal within one byte). */
export type TerrainBackend = import('../native/compute').KernelBackend
export interface TerrainShadeOptions extends Partial<TerrainStyle> {radiusM: number}

interface Shader {points: Float64Array; colors: Uint8Array | Uint8ClampedArray; run(count: number): void}
function terrainShader(grid: ElevationGrid, style: Partial<TerrainStyle>, radiusM: number, capacity: number, reuseGrid: boolean, backend: TerrainBackend): Shader {
  const stops = elevationPalette(style.palette), light = style.hillshadeStyle ?? RELIEF_HILLSHADE
  const sea = style.seaLevelM ?? 0, exaggeration = style.exaggeration ?? 1, hillshade = style.hillshade ?? true
  const shadeSea = hillshade && (style.shadeSea ?? false)
  if (shadeSea && backend === 'wasm') throw new Error('The WASM terrain shader does not support underwater hillshade; use auto or ts')
  if (backend === 'ts' || backend === 'auto' && (shadeSea || !hasWasm())) {
    const points = new Float64Array(2 * capacity), colors = new Uint8ClampedArray(4 * capacity)
    const shadePoint = pointShader(grid, packElevationPalette(stops), light, sea, exaggeration, hillshade, shadeSea, radiusM, colors)
    return {points, colors, run(count) {for (let i = 0; i < count; i++) shadePoint(points[2 * i], points[2 * i + 1], 4 * i)}}
  }
  const header = 10 + 4 * stops.length
  const {wasm, args} = prepareKernel(grid, 0, header + 2 * capacity, 4 * capacity, reuseGrid)
  args.set(grid.bounds)
  packHillshade(light, args.subarray(4, 10))
  packElevationPalette(stops, args.subarray(10, header))
  return {
    points: args.subarray(header),
    colors: new Uint8Array(wasm.memory.buffer, wasm.rgba_ptr(), 4 * capacity),
    run: count => wasm.shade(grid.width, grid.height, grid.noData ?? NaN, radiusM, sea, exaggeration, hillshade, count, stops.length),
  }
}

/** Central difference; one-sided at the edge of coverage. */
const slope = (height: number, low: number | null, high: number | null, run: number) =>
  low !== null && high !== null ? (high - low) / (2 * run) : low !== null ? (height - low) / run : high !== null ? (high - height) / run : 0
/** TypeScript fallback of `shade` in native/compute/kernels.rs, operation for operation. */
function pointShader(grid: ElevationGrid, stops: Float64Array, style: Readonly<HillshadeStyle>, sea: number, exaggeration: number, hillshade: boolean, shadeSea: boolean, radiusM: number, out: Uint8ClampedArray) {
  const [west, south, east, north] = grid.bounds, step = (east - west) / (grid.width - 1), stepLat = (north - south) / (grid.height - 1)
  const metres = RAD * radiusM, northSouth = stepLat * metres
  return (lon: number, lat: number, offset: number) => {
    const height = sampleElevation(grid, lon, lat)
    if (height === null) {out[offset] = out[offset + 1] = out[offset + 2] = out[offset + 3] = 0; return}
    let shade = 1
    if (hillshade && (height >= sea || shadeSea)) {
      const eastWest = metres * Math.max(Math.cos(lat * RAD), .02)
      const w = sampleElevation(grid, lon - step, lat), e = sampleElevation(grid, lon + step, lat)
      if (style.slope !== 'east-west') {
        const se = slope(height, w, e, step * eastWest), sn = slope(height, sampleElevation(grid, lon, lat - stepLat), sampleElevation(grid, lon, lat + stepLat), northSouth)
        shade = hillshadeFactor(se * exaggeration, sn * exaggeration, style)
      } else if (w !== null && e !== null) shade = hillshadeFactor((e - w) / (2 * step * eastWest) * exaggeration, 0, style)
    }
    writeShadedElevationColor(stops, height - sea, shade, out, offset)
  }
}

/** Shade body-fixed points (`[lon, lat, lon, lat, …]`, degrees) of a terrain grid
 * to RGBA: transparent outside coverage or where a sample is missing. */
export function shadeTerrainPoints(grid: ElevationGrid, points: ArrayLike<number>, options: TerrainShadeOptions, backend: TerrainBackend = 'auto'): Uint8ClampedArray {
  const total = points.length >> 1, out = new Uint8ClampedArray(4 * total), capacity = Math.max(1, Math.min(4096, total))
  const shader = terrainShader(grid, options, options.radiusM, capacity, false, backend)
  for (let start = 0; start < total; start += capacity) {
    const count = Math.min(capacity, total - start)
    for (let i = 0; i < 2 * count; i++) shader.points[i] = points[2 * start + i]
    shader.run(count)
    for (let i = 0; i < 4 * count; i++) out[4 * start + i] = shader.colors[i]
  }
  return out
}

/** Same camera and inverse clipping as vectors, including the globe limb.
 * Set reuseGrid for immutable revisions (or revisions linked by recordGridEdit).
 * The default also observes direct mutation of a caller-owned values array. */
export function renderTerrain(grid: ElevationGrid | undefined, frame: TerrainFrame, layers: readonly SurfaceLayer[] = [], cache?: RasterProjectionCache, reuseGrid = false, backend: TerrainBackend = 'auto'): Uint8ClampedArray {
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
  const {points, colors, run} = terrainShader(grid, frame.style, frame.planet.radiusM, capacity, reuseGrid, backend)
  const offsets = new Uint32Array(capacity)
  let count = 0
  const point: [number, number] = [0, 0]
  // Four bytes move as one 32-bit word where both sides allow it (0.29): the same bytes in the same order.
  const words = colors.byteOffset % 4 ? undefined : new Uint32Array(colors.buffer, colors.byteOffset, capacity)
  const out = new Uint32Array(rgba.buffer, rgba.byteOffset, rgba.length >>> 2)
  function flush() {
    run(count)
    for (let i = 0; i < count; i++) {
      const offset = offsets[i]
      if (words) out[offset >>> 2] = words[i]
      else {const j = 4 * i; rgba[offset] = colors[j]; rgba[offset + 1] = colors[j + 1]; rgba[offset + 2] = colors[j + 2]; rgba[offset + 3] = colors[j + 3]}
      if (surface) {
        point[0] = points[2 * i]
        point[1] = points[2 * i + 1]
        surface(rgba, offset, point)
      }
    }
    count = 0
  }
  visitProjectedPixels(projection, frame.projection, frame, (offset, p) => {
    points[2 * count] = p[0]
    points[2 * count + 1] = p[1]
    offsets[count++] = offset
    if (count === capacity) flush()
  }, cache, key)
  if (count) flush()
  batch?.finish()
  return rgba
}
