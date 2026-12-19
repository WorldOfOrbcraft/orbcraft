import {recordGridEdit, type ElevationGrid, type GridRun} from '../core/elevationGrid'
import {renderTerrain} from '../terrain/render'
import {RasterProjectionCache} from '../terrain/projectedPixels'
import type {SurfaceLayer} from '../core/scene'
import type {TerrainMessage} from './terrainEngine'
import {layerGrids} from '../core/scene'
import {projectionDefinition} from '../core/projection'
import {extendedProjectionIds} from '../core/projectionIds'
import {serveWorkerRpc} from './workerRpc'
import type {TerrainResult} from './terrainEngine'
let grid: ElevationGrid | undefined
let pendingRuns: GridRun[] = []
let layers: readonly SurfaceLayer[] = []
const projectionCache = new RasterProjectionCache()
type RenderFrame = Extract<TerrainMessage, {type: 'render'}>['frame']
function keep(message: TerrainMessage) {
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
  }
}
async function render(frame: RenderFrame): Promise<TerrainResult> {
  // The worker has its own registry: a projection of /projections is loaded here when a frame first asks for it,
  // so that only pages that draw one fetch the catalogue. A custom projection is unknown here and fails the frame.
  if (!projectionDefinition(frame.projection) && (extendedProjectionIds as readonly string[]).includes(frame.projection)) {
    const {registerExtendedProjections} = await import('../projections/index')
    registerExtendedProjections()
  }
  if (pendingRuns.length) {
    grid = recordGridEdit({...grid!}, grid!, pendingRuns)
    pendingRuns = []
  }
  const rgba = renderTerrain(grid, frame, layers, projectionCache, true)
  return {type: 'frame', id: frame.id, width: frame.width, height: frame.height, rgba}
}
// 0.23.0 (audit group 18): served by serveWorkerRpc, in arrival order, so that state sent before a frame is the state
// it draws (a projection import no longer lets a later grid overtake the frame waiting for it).
serveWorkerRpc<TerrainMessage, TerrainResult>(message => render((message as Extract<TerrainMessage, {type: 'render'}>).frame), {
  serial: true,
  decode: message => {
    const m = message as TerrainMessage & {id?: number}
    if (m.type === 'render' && typeof m.id === 'number') return {id: m.id, request: m}
    return {id: 0, notify: true, request: m}
  },
  notify: message => keep(message as TerrainMessage),
  transfer: result => [(result as TerrainResult).rgba.buffer],
  encodeReply: reply => reply.error !== undefined ? {type: 'error', id: reply.id, message: reply.error} : {...(reply.data as TerrainResult), id: reply.id},
  errorMessage: error => String(error),
})
