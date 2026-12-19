import {geoArea} from 'd3-geo'
import {brushHeight} from './brushHeight'
import type {LonLat, Planet, VectorFeature} from '../core/types'
import {gridEditRuns, recordGridEdit, type ElevationGrid, type GridRun} from '../core/elevationGrid'
import {RAD} from '../core/angles'
import {centralAngle} from '../core/sphereMath'
export interface TerrainBrush {radiusM: number; strengthM: number; mode: 'raise' | 'lower' | 'flatten'; targetM?: number}
export function paintTerrain(grid: ElevationGrid, planet: Planet, center: LonLat, brush: TerrainBrush): ElevationGrid {
  return dab(grid, planet, center, brush)
}
function dab(grid: ElevationGrid, planet: Planet, center: LonLat, brush: TerrainBrush, working?: Float32Array): ElevationGrid {
  if (!(brush.radiusM > 0) || !Number.isFinite(brush.radiusM) || !(brush.strengthM >= 0) || !Number.isFinite(brush.strengthM) ||
      (brush.mode !== 'raise' && brush.mode !== 'lower' && brush.mode !== 'flatten') ||
      (brush.mode === 'flatten' && brush.targetM !== undefined && !Number.isFinite(brush.targetM))) throw Error('Invalid terrain brush')
  const [west, south, east, north] = grid.bounds
  const radians = RAD, step = (east - west) / (grid.width - 1)
  const angularRadius = brush.radiusM / planet.radiusM, latitudeRadius = angularRadius / radians
  const rowStart = Math.max(0, Math.ceil((north - center[1] - latitudeRadius) / (north - south) * (grid.height - 1))), rowEnd = Math.min(grid.height - 1, Math.floor((north - center[1] + latitudeRadius) / (north - south) * (grid.height - 1)))
  const centerLat = center[1] * radians, cosRadius = Math.cos(angularRadius)
  const longitude = west + ((center[0] - west) % 360 + 360) % 360
  const runs: GridRun[] = [], cell: [number, number] = [0, 0]
  let values: Float32Array | undefined
  let minX = grid.width, maxX = -1, minY = grid.height, maxY = -1
  for (let y = rowStart; y <= rowEnd; y++) {
    const latitude = north - y / (grid.height - 1) * (north - south)
    // The spherical law of cosines bounds the longitude search at this latitude.
    // Round the candidate interval outwards and use geodesic distance for inclusion.
    const denominator = Math.cos(centerLat) * Math.cos(latitude * radians)
    const cosine = (cosRadius - Math.sin(centerLat) * Math.sin(latitude * radians)) / denominator
    const extent = angularRadius >= Math.PI || denominator < 1e-8 ? 180 : Math.acos(Math.min(1, Math.max(-1, cosine))) / radians
    const intervals = extent >= 180 ? [[0, grid.width - 1]] : [-360, 0, 360].map(wrap => [
      Math.max(0, Math.floor((longitude + wrap - extent - west) / step)),
      Math.min(grid.width - 1, Math.ceil((longitude + wrap + extent - west) / step)),
    ])
    let scanned = -1
    for (const [first, last] of intervals) {
      for (let x = Math.max(scanned + 1, first); x <= last; x++) {
        const i = y * grid.width + x, value = grid.values[i]
        if (!Number.isFinite(value) || value === grid.noData) continue
        // centralAngle (atan2) rather than d3's geoDistance: 2.5 times faster, as exact, and no array per cell.
        cell[0] = west + x / (grid.width - 1) * (east - west); cell[1] = latitude
        const distance = centralAngle(center, cell) * planet.radiusM
        if (distance >= brush.radiusM) continue
        const next = brushHeight(value, distance, brush)
        if (Object.is(next, value)) continue
        values ??= working ?? grid.values.slice()
        values[i] = next
        const previous = runs.at(-1)
        if (previous && x > 0 && previous.start + previous.count === i) previous.count++
        else runs.push({start: i, count: 1})
        minX = Math.min(minX, x); maxX = Math.max(maxX, x)
        minY = Math.min(minY, y); maxY = Math.max(maxY, y)
      }
      if (first <= last) scanned = Math.max(scanned, last)
    }
  }
  if (!values) return grid
  const result = {...grid, values}
  Object.defineProperty(result, 'dirtyRegion', {value: {x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1}})
  return recordGridEdit(result, grid, runs)
}
interface ChangedRun extends GridRun {before: Float32Array; after: Float32Array}

/** Each preview has a fresh revision. Its samples are mutable until the stroke finishes. */
export class TerrainStroke {
  private preview: ElevationGrid
  private touched: GridRun[] = []
  constructor(private readonly base: ElevationGrid) {this.preview = base}
  paint(planet: Planet, center: LonLat, brush: TerrainBrush) {
    const previous = this.preview
    const working = previous === this.base ? undefined : previous.values
    this.preview = dab(previous, planet, center, brush, working)
    if (previous !== this.preview) {
      for (const run of gridEditRuns(previous, this.preview)!) this.touched.push(run)
    }
    return this.preview
  }
  finish(): ChangedRun[] {
    const merged: GridRun[] = []
    for (const run of this.touched.sort((a, b) => a.start - b.start)) {
      const prior = merged.at(-1)
      if (prior && run.start <= prior.start + prior.count) {
        prior.count = Math.max(prior.count, run.start + run.count - prior.start)
      } else merged.push({...run})
    }
    return merged.map(({start, count}) => ({start, count,
      before: this.base.values.slice(start, start + count), after: this.preview.values.slice(start, start + count)}))
  }
}

export function replayStroke(grid: ElevationGrid, runs: readonly ChangedRun[], direction: 'before' | 'after') {
  const values = grid.values.slice()
  for (const run of runs) values.set(run[direction], run.start)
  return recordGridEdit({...grid, values}, grid, runs)
}

export function draftFeature(id: string, mode: 'point' | 'line' | 'polygon', points: LonLat[], label: string): VectorFeature {
  if (points.length < (mode === 'point' ? 1 : mode === 'line' ? 2 : 3)) throw Error('Not enough vertices')
  let ring = [...points, points[0]]
  if (mode === 'polygon' && geoArea({type: 'Polygon', coordinates: [ring]}) > 2 * Math.PI) ring = [...ring].reverse()
  return {id, label, geometry: mode === 'point' ? {type: 'Point', coordinates: points[0]} : mode === 'line' ? {type: 'LineString', coordinates: points} : {type: 'Polygon', coordinates: [ring]}, stroke: '#e9b974', fill: mode === 'line' ? undefined : mode === 'point' ? '#ffdba0' : '#d39b4d55'}
}
