import {recordGridEdit, type ElevationGrid, type GridRun} from '../terrain/grid'
import {renderTerrain} from '../terrain/render'
import {RasterProjectionCache} from '../terrain/projectedPixels'
import type {SurfaceLayer} from '../core/scene'
import type {TerrainMessage} from './terrainEngine'
import {layerGrids} from '../core/scene'
let grid: ElevationGrid | undefined
let pendingRuns: GridRun[] = []
let layers: readonly SurfaceLayer[] = []
const projectionCache = new RasterProjectionCache()
self.onmessage = (event: MessageEvent<TerrainMessage>) => {
  const message = event.data
  if (message.type === 'grid') {grid = message.grid; pendingRuns = []; return}
  if (message.type === 'clear-grid') {grid = undefined; pendingRuns = []; return}
  if (message.type === 'layers') {
    const cached = layerGrids(layers)
    const imagery = layers.filter(layer => layer.kind === 'imagery').map(layer => layer.grid)
    const gridFor = (ref: number | ElevationGrid) => typeof ref === 'number' ? cached[ref] : ref
    layers = message.layers.map(layer => {
      if (layer.kind === 'imagery') return {...layer, grid: typeof layer.grid === 'number' ? imagery[layer.grid] : layer.grid}
      if (layer.kind === 'classes') return {...layer, grid: gridFor(layer.grid)}
      return {...layer, grid: gridFor(layer.grid), blend: layer.blend && {...layer.blend, grid: gridFor(layer.blend.grid)}}
    })
    return
  }
  if (message.type === 'patch') {
    let offset = 0
    for (const {start, count} of message.runs) {
      grid!.values.set(message.values.subarray(offset, offset + count), start)
      pendingRuns.push({start, count})
      offset += count
    }
    return
  }
  const {frame} = message
  try {
    if (pendingRuns.length) {
      grid = recordGridEdit({...grid!}, grid!, pendingRuns)
      pendingRuns = []
    }
    const rgba = renderTerrain(grid, frame, layers, projectionCache, true)
    self.postMessage({type: 'frame', id: frame.id, width: frame.width, height: frame.height, rgba}, {transfer: [rgba.buffer]})
  } catch (error) {self.postMessage({type: 'error', id: frame.id, message: String(error)})}
}
