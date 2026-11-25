import type {ElevationGrid} from '../terrain/grid'
import type {TerrainFrame} from '../terrain/render'
export interface TerrainResult {type: 'frame'; id: number; width: number; height: number; rgba: Uint8ClampedArray}
/** One in-flight frame, one latest pending frame; stale responses never paint. */
export class TerrainEngine {
  private worker: Worker
  private busy = false
  private latest: TerrainFrame | null = null
  private lastSent = -1
  constructor(grid: ElevationGrid, paint: (frame: TerrainResult) => void, fail: (message: string) => void) {
    this.worker = new Worker(new URL('./terrain.worker.ts', import.meta.url), {type: 'module'})
    this.worker.onmessage = (event: MessageEvent<TerrainResult | {type: 'error'; id: number; message: string}>) => {
      this.busy = false
      const message = event.data
      if (message.id === this.latest?.id) {
        if (message.type === 'frame') paint(message)
        else fail(message.message)
      }
      this.send()
    }
    this.worker.onerror = event => {this.worker.terminate(); fail(event.message)}
    this.worker.postMessage({type: 'grid', grid})
  }
  request(frame: TerrainFrame) {this.latest = frame; this.send()}
  private send() {
    if (this.busy || !this.latest || this.lastSent === this.latest.id) return
    this.busy = true; this.lastSent = this.latest.id
    this.worker.postMessage({type: 'render', frame: this.latest})
  }
  dispose() {this.worker.terminate()}
}
