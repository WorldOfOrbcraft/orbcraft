import {gridEditRuns, type ElevationGrid, type GridRun} from '../core/elevationGrid'
import type {TerrainFrame} from '../terrain/render'
import type {ClassLayer, ImageryGrid, ImageryLayer, ScalarLayer, SurfaceLayer} from '../core/scene'
import {layerGrids} from '../core/scene'
import {LatestFrameScheduler} from './frameScheduler'
import {WorkerRpc} from './workerRpc'
type GridRef = ElevationGrid | number
type WorkerLayer = (Omit<ClassLayer, 'grid'> & {grid: GridRef}) |
  (Omit<ImageryLayer, 'grid'> & {grid: ImageryGrid | number}) |
  (Omit<ScalarLayer, 'grid' | 'blend'> & {grid: GridRef; blend?: {grid: GridRef; mix: number}})
export interface TerrainResult {type: 'frame'; id: number; width: number; height: number; rgba: Uint8ClampedArray}
type TerrainReply = TerrainResult | {type: 'error'; id: number; message: string}
/** State the worker keeps (sent with `notify`, no reply) and the one request, `render` (a `WorkerRpc` call). */
export type TerrainMessage = {type: 'grid'; grid: ElevationGrid} | {type: 'clear-grid'} |
  {type: 'patch'; runs: readonly GridRun[]; values: Float32Array} |
  {type: 'layers'; layers: readonly WorkerLayer[]} |
  {type: 'render'; frame: TerrainFrame}
/** One in-flight frame, one latest pending frame; stale responses never paint.
 * 0.23.0 (audit group 18): the worker is spoken to through `WorkerRpc` — state as notifications, frames as calls.
 */
export class TerrainEngine {
  private rpc: WorkerRpc<TerrainMessage, TerrainReply>
  private frames: LatestFrameScheduler<TerrainFrame, TerrainReply>
  private grid: ElevationGrid | undefined
  private layers: readonly SurfaceLayer[] = []
  private disposed = false
  constructor(grid: ElevationGrid | undefined, paint: (frame: TerrainResult) => void, fail: (message: string) => void) {
    this.rpc = new WorkerRpc<TerrainMessage, TerrainReply>({
      // A crashed worker has lost its grid and layers: the engine stops rather than start an empty one.
      create: () => this.disposed ? null : new Worker(new URL('./terrain.worker.ts', import.meta.url), {type: 'module'}),
      encode: (id, message) => ({...message, id}),
      decode: message => {
        const reply = message as TerrainReply
        return reply.type === 'error' ? {id: reply.id, error: reply.message} : {id: reply.id, data: reply}
      },
      workerError: event => new Error(event.message),
      terminated: reason => {
        if (this.disposed) return
        this.dispose()
        fail(reason instanceof Error ? reason.message : String(reason))
      },
    })
    this.frames = new LatestFrameScheduler({
      send: (id, frame) => {
        this.rpc.call({type: 'render', frame: {...frame, id}}).then(reply => this.frames.complete(id, reply),
          error => { if (!this.disposed) this.frames.complete(id, {type: 'error', id, message: error instanceof Error ? error.message : String(error)}) })
      },
      present: (message, frame) => {
        if (message.type === 'frame') paint({...message, id: frame.id})
        else fail(message.message)
      },
    })
    this.setGrid(grid)
  }
  setGrid(grid: ElevationGrid | undefined) {
    this.frames.cancel()
    const runs = grid && gridEditRuns(this.grid, grid)
    if (grid && runs) {
      const values = new Float32Array(runs.reduce((size, run) => size + run.count, 0))
      let offset = 0
      for (const {start, count} of runs) {
        values.set(grid.values.subarray(start, start + count), offset)
        offset += count
      }
      this.rpc.notify({type: 'patch', runs, values} satisfies TerrainMessage, [values.buffer])
    } else if (grid) this.rpc.notify({type: 'grid', grid} satisfies TerrainMessage)
    else this.rpc.notify({type: 'clear-grid'} satisfies TerrainMessage)
    this.grid = grid
  }
  setLayers(layers: readonly SurfaceLayer[] = []) {
    if (layers === this.layers || (layers.length === this.layers.length && layers.every((layer, index) => layer === this.layers[index]))) return
    this.frames.cancel()
    const cached = layerGrids(this.layers)
    const imagery = this.layers.filter(layer => layer.kind === 'imagery').map(layer => layer.grid)
    const ref = (grid: ElevationGrid) => {const index = cached.indexOf(grid); return index < 0 ? grid : index}
    const payload = layers.map(layer => {
      if (layer.kind === 'imagery') {
        const index = imagery.indexOf(layer.grid)
        return {...layer, grid: index < 0 ? layer.grid : index}
      }
      if (layer.kind === 'classes') return {...layer, grid: ref(layer.grid)}
      return {...layer, grid: ref(layer.grid), blend: layer.blend && {...layer.blend, grid: ref(layer.blend.grid)}}
    })
    this.rpc.notify({type: 'layers', layers: payload} satisfies TerrainMessage)
    this.layers = layers
  }
  request(frame: TerrainFrame) {this.frames.request(frame)}
  cancelPending() {this.frames.cancel()}
  dispose() {
    if (this.disposed) return
    this.disposed = true
    this.frames.dispose()
    this.rpc.fail(new Error('Terrain engine disposed'))
  }
}
