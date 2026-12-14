import {mountMapView} from '../../dist/view.js'
import type {MapViewState} from '../../src/view/index'
import {panCamera, zoomCamera} from '../../dist/orbcraft.js'
import type {Camera, Pixel} from '../../src/core/types'

// 0.23.0 lib-interact (docs/interact-0230.md): mountMapView's events, recorded, for tests/browser/map-view.spec.ts.
// The map is 400 × 300 CSS pixels at the page's corner; `?gestures=0` mounts it without gestures.
const host = document.createElement('div')
host.tabIndex = 0
host.style.cssText = 'position:absolute;left:0;top:0;width:400px;height:300px;touch-action:none'
document.body.append(host)

const start: Camera = {longitude: 10, latitude: 5, zoom: 1}
const state: MapViewState = {camera: start, projection: 'equirectangular', refineDelayMs: 50, homeCamera: {longitude: -30, latitude: 20, zoom: 2}}
const log = {
  changes: [] as {camera: Camera; inputTime: boolean}[],
  commits: [] as Camera[],
  interactions: [] as boolean[],
  picks: [] as Pixel[],
  hovers: [] as (Pixel | null)[],
  frames: [] as {camera: Camera; interacting: boolean; projection: number}[],
}
let drawn = start
const view = mountMapView(host, {
  getState: () => state,
  gestures: new URLSearchParams(location.search).get('gestures') !== '0',
  render(frame) {
    // Where latitude 60° goes tells which projection drew it.
    log.frames.push({camera: frame.camera, interacting: frame.interacting, projection: frame.projection([0, 60])?.[1] ?? NaN})
    drawn = frame.camera
  },
  onCameraChange(camera, inputTime) {log.changes.push({camera, inputTime: typeof inputTime === 'number'})},
  onCameraCommit(camera) {log.commits.push(camera)},
  onInteractionChange(active) {log.interactions.push(active)},
  onPick(pixel) {log.picks.push(pixel)},
  onHover(pixel) {log.hovers.push(pixel)},
})
const viewport = {width: 400, height: 300}

declare global {
  interface Window {
    mapView: {
      log: typeof log
      state: MapViewState
      view: typeof view
      /** The last camera drawn (kept by `reset`), or the start. */
      camera(): Camera
      reset(): void
      /** `steps` pans of dx, dy one after another (a pan is not additive on every projection). */
      expectPan(from: Camera, dx: number, dy: number, steps?: number): Camera
      expectZoom(from: Camera, delta: number, anchor: Pixel): Camera
      frame(): Promise<void>
    }
  }
}
window.mapView = {
  log, state, view,
  camera: () => drawn,
  reset() {for (const list of Object.values(log)) list.length = 0},
  expectPan(from, dx, dy, steps = 1) {
    let camera = from
    for (let i = 0; i < steps; i++) camera = panCamera(camera, state.projection, viewport, dx, dy, state.zoomLimits)
    return camera
  },
  expectZoom: (from, delta, anchor) => zoomCamera(from, state.projection, viewport, from.zoom + delta, anchor, state.zoomLimits),
  frame: () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
}
