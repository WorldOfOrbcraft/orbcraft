// Vector editing on a map and on a globe: the editor knows nothing of either, only the d3 projection shown now.
import {geoGraticule10, geoPath, type GeoProjection} from 'd3-geo'
import {createProjection} from '../src/core/projection'
import type {Camera, LonLat, ProjectionId} from '../src/core/types'
import {VectorEditor, attachVectorEditor, ringsOf, type SegmentMode, type VectorTool} from '../src/editor'

const size = {width: 900, height: 560}
let kind: ProjectionId = 'mercator'
let camera: Camera = {longitude: 0, latitude: 0, zoom: 1.2}
let projection: GeoProjection = createProjection(kind, camera, size)

document.body.style.cssText = 'margin:0;background:#10161c;color:#dde5ea;font:14px system-ui,sans-serif'
const bar = document.createElement('div')
bar.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;padding:8px'
const canvas = document.createElement('canvas')
canvas.width = size.width; canvas.height = size.height
canvas.style.cssText = `display:block;width:${size.width}px;height:${size.height}px;touch-action:none;cursor:crosshair`
const status = document.createElement('div')
status.style.cssText = 'padding:8px;font-size:12px;opacity:.8'
document.body.append(bar, canvas, status)

const editor = new VectorEditor({
  snap: {tolerancePx: 10, graticuleDeg: 10},
  style: tool => tool === 'line' ? {stroke: '#f2c27b', width: 2} : tool === 'polygon' ? {stroke: '#8fd0c4', fill: '#8fd0c433'} : {fill: '#ffdba0'},
})
const button = (label: string, action: () => void, id: string) => {
  const b = document.createElement('button')
  b.textContent = label; b.dataset.action = id; b.onclick = action
  bar.append(b)
  return b
}
for (const tool of ['select', 'point', 'line', 'polygon'] as VectorTool[]) button(tool, () => editor.setTool(tool), `tool-${tool}`)
button('finish', () => editor.finishDraft(projection), 'finish')
button('undo', () => editor.undo(), 'undo')
button('redo', () => editor.redo(), 'redo')
button('delete', () => {const s = editor.state.selection; if (s) editor.execute({type: 'delete-feature', featureId: s.featureId})}, 'delete')
const setProjection = (next: ProjectionId) => {kind = next; projection = createProjection(kind, camera, size); draw()}
button('Mercator', () => setProjection('mercator'), 'mercator')
button('globe', () => setProjection('orthographic'), 'orthographic')
let segments: SegmentMode = 'great-circle'
const segmentButton = button('segments: great-circle', () => {
  segments = segments === 'great-circle' ? 'map-straight' : 'great-circle'
  editor.setOptions({segments}); segmentButton.textContent = `segments: ${segments}`
}, 'segments')
window.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key === 'z') event.shiftKey ? editor.redo() : editor.undo()
  if (event.key === 'Enter') editor.finishDraft(projection)
  if (event.key === 'Escape') editor.cancelDraft()
})

attachVectorEditor(canvas, editor, () => projection)
canvas.addEventListener('pointermove', () => draw())
editor.subscribe(() => draw())

function draw() {
  const context = canvas.getContext('2d')!, path = geoPath(projection, context)
  context.clearRect(0, 0, size.width, size.height)
  context.beginPath(); path({type: 'Sphere'}); context.fillStyle = '#17324a'; context.fill()
  context.beginPath(); path(geoGraticule10()); context.strokeStyle = '#ffffff22'; context.lineWidth = 1; context.stroke()
  const {features, selection, draft} = editor.state
  const project = (p: LonLat) => {let at: [number, number] | null = null; projection.stream({point: (x, y) => {at = [x, y]}, lineStart() {}, lineEnd() {}, polygonStart() {}, polygonEnd() {}, sphere() {}}).point(p[0], p[1]); return at as [number, number] | null}
  for (const feature of features) {
    const selected = selection?.featureId === feature.id
    context.beginPath(); path.pointRadius(5)(feature.geometry)
    if (feature.fill) {context.fillStyle = feature.fill; context.fill()}
    context.strokeStyle = selected ? '#ffffff' : feature.stroke ?? '#ffdba0'; context.lineWidth = selected ? 3 : feature.width ?? 1.5; context.stroke()
    if (!selected) continue
    for (const {positions} of ringsOf(feature.geometry)) for (const p of positions) {
      const at = project(p as LonLat)
      if (at) {context.beginPath(); context.arc(at[0], at[1], 4, 0, 2 * Math.PI); context.fillStyle = '#fff'; context.fill()}
    }
  }
  if (draft.length) {
    context.beginPath(); path({type: 'LineString', coordinates: [...draft, ...(editor.hover ? [editor.hover.position] : [])]})
    context.setLineDash([5, 4]); context.strokeStyle = '#fff'; context.lineWidth = 1.5; context.stroke(); context.setLineDash([])
  }
  if (editor.hover && editor.hover.kind !== 'free') {
    context.beginPath(); context.arc(editor.hover.pixel[0], editor.hover.pixel[1], 6, 0, 2 * Math.PI); context.strokeStyle = '#ffcf5a'; context.stroke()
  }
  const issues = editor.issues()
  status.textContent = `${kind} · tool ${editor.state.tool} · ${features.length} features · undo ${editor.state.past.length} / redo ${editor.state.future.length}` + (issues.length ? ` · ${issues.map(i => `${i.featureId}: ${i.code}`).join(', ')}` : '')
}
draw()

declare global {interface Window {editingDemo: unknown}}
window.editingDemo = {
  editor, setProjection,
  setCamera(next: Camera) {camera = next; setProjection(kind)},
  /** Where a position is drawn, relative to the canvas, or null where it is hidden. */
  pixel(p: LonLat) {const at = projection(p); return at && [at[0], at[1]]},
  canvasBox() {const box = canvas.getBoundingClientRect(); return [box.left, box.top]},
  features: () => JSON.parse(JSON.stringify(editor.state.features)),
}
document.body.dataset.ready = ''
