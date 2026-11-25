import type {Bounds, Camera, Planet, VectorLayer} from './types'
import type {ElevationGrid} from '../terrain/grid'
export interface ScalarLayer {id: string; kind: 'scalar'; grid: ElevationGrid; blend?: {grid: ElevationGrid; mix: number}; domain: [number, number]; palette: readonly string[]; opacity: number}
export interface ClassLayer {id: string; kind: 'classes'; grid: ElevationGrid; colors: Readonly<Record<number, string>>; opacity: number}
export interface ImageryGrid {
  width: number
  height: number
  /** Straight-alpha sRGB bytes in row-major RGBA order, north to south. */
  rgba: Uint8Array | Uint8ClampedArray
  /** Bounds of the first and last sample nodes, in degrees. */
  bounds: Bounds
}
export interface ImageryLayer {id: string; kind: 'imagery'; grid: ImageryGrid; opacity: number}
export type SurfaceLayer = ScalarLayer | ClassLayer | ImageryLayer
export function defineImageryGrid(grid: ImageryGrid): ImageryGrid {
  const [west, south, east, north] = grid.bounds
  if (!Number.isInteger(grid.width) || !Number.isInteger(grid.height) || grid.width < 1 || grid.height < 1 ||
      grid.rgba.length !== grid.width * grid.height * 4 || !grid.bounds.every(Number.isFinite) ||
      west >= east || east - west > 360 || south >= north || south < -90 || north > 90) {
    throw Error('Invalid imagery grid dimensions or bounds')
  }
  return grid
}
/** Base and secondary grids in layer order, used to reuse Worker snapshots. */
export function layerGrids(layers: readonly SurfaceLayer[]): ElevationGrid[] {
  return layers.flatMap(layer => layer.kind === 'imagery' ? [] : layer.kind === 'scalar' && layer.blend ? [layer.grid, layer.blend.grid] : [layer.grid])
}
export interface TemporalFrame<T> {time: number; value: T}
export function timeBracket<T>(frames: readonly TemporalFrame<T>[], time: number, interpolate = false): {a: T; b: T; mix: number} | null {
  if (!frames.length || time < frames[0].time || time > frames.at(-1)!.time) return null
  const index = frames.findIndex(frame => frame.time >= time), b = frames[index], a = frames[Math.max(0, index - 1)]
  if (b.time === time) return {a: b.value, b: b.value, mix: 0}
  return {a: a.value, b: interpolate ? b.value : a.value, mix: interpolate ? (time - a.time) / (b.time - a.time) : 0}
}
export interface PlanetScene {planet: Planet; camera: Camera; terrain?: ElevationGrid; vectors: readonly VectorLayer[]; surface: readonly SurfaceLayer[]}
/** Frames are ascending in time. Outside their coverage there is no layer. */
export function temporalScalarLayer(style: Omit<ScalarLayer, 'grid' | 'blend'>, frames: readonly TemporalFrame<ElevationGrid>[], time: number): ScalarLayer | null {
  const bracket = timeBracket(frames, time, true)
  if (!bracket) return null
  return {...style, grid: bracket.a, blend: bracket.mix ? {grid: bracket.b, mix: bracket.mix} : undefined}
}
export interface BackendCapabilities {id: string; label: string; projections: readonly string[]; terrain: boolean; editing: boolean; hostScene: boolean}
export const builtInBackends: readonly BackendCapabilities[] = [
  {id: 'canvas', label: 'Canvas / D3', projections: ['equal-earth', 'mercator', 'orthographic', 'equirectangular', 'natural-earth'], terrain: true, editing: true, hostScene: false},
  {id: 'three', label: 'Three.js / WebGL2', projections: ['globe'], terrain: true, editing: true, hostScene: true},
]
