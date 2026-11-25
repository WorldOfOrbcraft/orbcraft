import {gridEditRuns, type ElevationGrid, type GridRun} from '../terrain/grid'
import type {TerrainFrame} from '../terrain/render'
import type {ClassLayer, ImageryGrid, ImageryLayer, ScalarLayer, SurfaceLayer} from '../core/scene'
import {layerGrids} from '../core/scene'
import {LatestFrameScheduler} from './frameScheduler'
type GridRef = ElevationGrid | number
type WorkerLayer = (Omit<ClassLayer, 'grid'> & {grid: GridRef}) |
  (Omit<ImageryLayer, 'grid'> & {grid: ImageryGrid | number}) |
  (Omit<ScalarLayer, 'grid' | 'blend'> & {grid: GridRef; blend?: {grid: GridRef; mix: number}})
export interface TerrainResult {type: 'frame'; id: number; width: number; height: number; rgba: Uint8ClampedArray}
type TerrainReply = TerrainResult | {type: 'error'; id: number; message: string}
export type TerrainMessage = {type: 'grid'; grid: ElevationGrid} | {type: 'clear-grid'} |
  {type: 'patch'; runs: readonly GridRun[]; values: Float32Array} |
  {type: 'layers'; layers: readonly WorkerLayer[]} |
  {type: 'render'; frame: TerrainFrame}
/** One in-flight frame, one latest pending frame; stale responses never paint. */
export class TerrainEngine {
  private worker: Worker
  private frames: LatestFrameScheduler<TerrainFrame, TerrainReply>
  private grid: ElevationGrid | undefined
  private layers: readonly SurfaceLayer[] = []
  constructor(grid: ElevationGrid | undefined, paint: (frame: TerrainResult) => void, fail: (message: string) => void) {
    this.worker = new Worker(new URL('./terrain.worker.ts', import.meta.url), {type: 'module'})
    this.frames = new LatestFrameScheduler({
      send: (id, frame) => this.worker.postMessage({type: 'render', frame: {...frame, id}} satisfies TerrainMessage),
      present: (message, frame) => {
        if (message.type === 'frame') paint({...message, id: frame.id})
        else fail(message.message)
      },
    })
    this.worker.onmessage = (event: MessageEvent<TerrainReply>) => this.frames.complete(event.data.id, event.data)
    this.worker.onerror = event => {this.dispose(); fail(event.message)}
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
      this.worker.postMessage({type: 'patch', runs, values} satisfies TerrainMessage, [values.buffer])
    } else if (grid) this.worker.postMessage({type: 'grid', grid} satisfies TerrainMessage)
    else this.worker.postMessage({type: 'clear-grid'} satisfies TerrainMessage)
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
    this.worker.postMessage({type: 'layers', layers: payload} satisfies TerrainMessage)
    this.layers = layers
  }
  request(frame: TerrainFrame) {this.frames.request(frame)}
  cancelPending() {this.frames.cancel()}
  dispose() {this.frames.dispose(); this.worker.terminate()}
}
