import {attachPanZoomGestures, createCameraUrl, mapCameras, mountCameraView} from '../../dist/view-interact.js'
import type {Camera} from '../../src/core/types'

// 0.26.0 lib-view (docs/view-0260.md): the gestures on an <svg> element with a hit area inside it, the one-finger pan,
// and the camera in the URL, for tests/browser/svg-gestures.spec.ts. Uses dist (bun run build:lib).
const NS = 'http://www.w3.org/2000/svg'
const svg = document.createElementNS(NS, 'svg')
svg.setAttribute('width', '400'); svg.setAttribute('height', '300'); svg.setAttribute('tabindex', '0')
svg.style.cssText = 'position:absolute;left:0;top:0;touch-action:none'
const area = document.createElementNS(NS, 'rect')
area.setAttribute('x', '100'); area.setAttribute('y', '100'); area.setAttribute('width', '200'); area.setAttribute('height', '100'); area.setAttribute('fill', '#369')
svg.append(area)
document.body.append(svg)
const log = {clicks: 0, pans: [] as [number, number][], zooms: [] as number[], active: [] as boolean[]}
let zoom = 1
area.addEventListener('click', () => {log.clicks++})
attachPanZoomGestures(svg, {
  zoom: () => zoom, onZoom: next => {zoom = next; log.zooms.push(next)}, onPan: (dx, dy) => {log.pans.push([dx, dy])},
  onActive: active => {log.active.push(active)}, reducedMotion: () => true,
})

// The camera in the URL, on a canvas-less view over the same page.
const url = createCameraUrl({delayMs: 30, limits: {min: 0, max: 8}})
const host = document.createElement('div')
host.style.cssText = 'position:absolute;left:0;top:320px;width:400px;height:300px;touch-action:none'
document.body.append(host)
const first: Camera = url.read() ?? {longitude: 10, latitude: 5, zoom: 1}
const view = mountCameraView(host, {model: mapCameras('equirectangular'), camera: first, limits: {min: 0, max: 8}, url, inertia: false, reducedMotion: () => true, render() {}})
declare global {
  interface Window {svgGestures: {log: typeof log; zoom(): number; view: typeof view; first: Camera}}
}
window.svgGestures = {log, zoom: () => zoom, view, first}
