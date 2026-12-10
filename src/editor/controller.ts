// A framework-free editor around the pure state: it turns pointer events on any d3 projection into commands, and
// lets a view subscribe to changes. A whole drag is one step of the history.
import type {GeoProjection} from 'd3-geo'
import type {LonLat, Pixel, VectorFeature} from '../core/types'
import {applyCommand, createEditState, execute, redo, undo, type VectorCommand, type VectorEditState, type VectorSelection, type VectorTool} from './vector'
import {pickFeature, pointerToLonLat, segmentPath, snapPointer, type SegmentMode, type SnapOptions, type SnapResult} from './interact'
import {validateFeature, type ValidationIssue} from './validate'

export interface VectorEditorOptions {
  features?: readonly VectorFeature[]
  tool?: VectorTool
  historyLimit?: number
  snap?: SnapOptions
  segments?: SegmentMode
  /** Ids for drawn features. The default counts up from `feature-1`, skipping ids in use. */
  newId?: (features: readonly VectorFeature[]) => string
  /** Style given to drawn features. */
  style?: (kind: 'point' | 'line' | 'polygon') => Omit<VectorFeature, 'id' | 'geometry'>
}
type Drag = {base: VectorEditState; lead: VectorCommand[]; make: (at: LonLat) => VectorCommand; moved: boolean; exclude: SnapOptions['exclude']; target?: LonLat}

export class VectorEditor {
  private value: VectorEditState
  private listeners = new Set<() => void>()
  private drag: Drag | null = null
  /** The snap under the pointer while drawing, for a view to show; null otherwise. */
  hover: SnapResult | null = null
  constructor(private options: VectorEditorOptions = {}) {
    this.value = createEditState(options.features, {tool: options.tool, historyLimit: options.historyLimit})
  }
  get state(): VectorEditState {return this.value}
  getState = (): VectorEditState => this.value
  subscribe = (listener: () => void): (() => void) => {this.listeners.add(listener); return () => this.listeners.delete(listener)}
  private set(next: VectorEditState) {
    if (next === this.value) return
    this.value = next
    for (const listener of this.listeners) listener()
  }
  setOptions(options: Partial<VectorEditorOptions>) {this.options = {...this.options, ...options}}
  setTool(tool: VectorTool) {this.drag = null; this.set({...this.value, tool, draft: [], selection: tool === 'select' ? this.value.selection : null})}
  select(selection: VectorSelection | null) {this.set({...this.value, selection})}
  execute(command: VectorCommand) {this.set(execute(this.value, command))}
  undo() {this.drag = null; this.set(undo(this.value))}
  redo() {this.drag = null; this.set(redo(this.value))}
  get canUndo() {return this.value.past.length > 0}
  get canRedo() {return this.value.future.length > 0}
  issues(): ValidationIssue[] {return this.value.features.flatMap(validateFeature)}

  private snap(projection: GeoProjection, pixel: Pixel, exclude?: SnapOptions['exclude']) {
    return snapPointer(this.value.features, projection, pixel, {...this.options.snap, exclude})
  }
  pointerDown(pixel: Pixel, projection: GeoProjection): void {
    const {tool} = this.value, tolerance = this.options.snap?.tolerancePx ?? 10
    if (tool === 'point') {
      const at = this.snap(projection, pixel)
      if (at) this.execute({type: 'add-feature', feature: this.make('point', {type: 'Point', coordinates: at.position})})
      return
    }
    if (tool === 'line' || tool === 'polygon') {
      const draft = this.value.draft
      // A click on the first vertex closes a polygon, a click on the last ends a line.
      const first = draft.length ? projection(draft[0]) : null, last = draft.length ? projection(draft.at(-1)!) : null
      if (tool === 'polygon' && draft.length >= 3 && first && Math.hypot(first[0] - pixel[0], first[1] - pixel[1]) <= tolerance) return void this.finishDraft(projection)
      if (tool === 'line' && draft.length >= 2 && last && Math.hypot(last[0] - pixel[0], last[1] - pixel[1]) <= tolerance) return void this.finishDraft(projection)
      const at = this.snap(projection, pixel)
      if (at) this.set({...this.value, draft: [...draft, at.position]})
      return
    }
    const hit = pickFeature(this.value.features, projection, pixel, tolerance)
    if (!hit) return this.select(null)
    const featureId = hit.featureId
    if (hit.vertex) {
      const vertex = hit.vertex
      this.select({featureId, vertex})
      this.drag = {base: this.value, lead: [], moved: false, exclude: {featureId, vertex}, make: to => ({type: 'move-vertex', featureId, vertex, to})}
    } else if (hit.edge && hit.position && this.value.selection?.featureId === featureId) {
      // On an edge of the selected feature: insert a vertex there and drag it.
      const vertex = hit.edge, insert: VectorCommand = {type: 'insert-vertex', featureId, vertex, at: hit.position}
      const base = this.value
      this.set({...base, features: applyCommand(base.features, insert), selection: {featureId, vertex}})
      this.drag = {base, lead: [insert], moved: true, exclude: {featureId, vertex}, make: to => ({type: 'move-vertex', featureId, vertex, to})}
    } else {
      this.select({featureId})
      const from = hit.position ?? pointerToLonLat(projection, pixel)
      if (from) this.drag = {base: this.value, lead: [], moved: false, exclude: {featureId}, make: to => ({type: 'move-feature', featureId, from, to})}
    }
  }
  pointerMove(pixel: Pixel, projection: GeoProjection): void {
    const drag = this.drag
    if (!drag) {
      this.hover = this.value.tool === 'select' ? null : this.snap(projection, pixel)
      return
    }
    const at = drag.exclude?.vertex ? this.snap(projection, pixel, drag.exclude)?.position : pointerToLonLat(projection, pixel)
    if (!at) return
    drag.moved = true
    this.set({...this.value, features: applyCommand(drag.base.features, this.dragCommand(drag, at))})
  }
  pointerUp(pixel: Pixel, projection: GeoProjection): void {
    const drag = this.drag
    if (!drag) return
    this.pointerMove(pixel, projection)
    this.drag = null
    if (!drag.moved) return
    const command: VectorCommand = drag.target ? this.dragCommand(drag, drag.target) : {type: 'batch', commands: drag.lead}
    this.set({...execute(drag.base, command), selection: this.value.selection})
  }
  private dragCommand(drag: Drag, at: LonLat): VectorCommand {
    drag.target = at
    const move = drag.make(at)
    return drag.lead.length ? {type: 'batch', commands: [...drag.lead, move]} : move
  }
  /** Ends the line or polygon being drawn and adds it as one step of the history. Returns false (and keeps the draft)
   * when it has too few vertices or its segments cannot be made. */
  finishDraft(projection?: GeoProjection): boolean {
    const {tool} = this.value
    // A double click lands two clicks on one place.
    const draft = this.value.draft.filter((p, i, all) => i === 0 || p[0] !== all[i - 1][0] || p[1] !== all[i - 1][1])
    if (tool !== 'line' && tool !== 'polygon') return false
    if (draft.length < (tool === 'line' ? 2 : 3)) return false
    let points: LonLat[]
    try {points = segmentPath(draft, this.options.segments ?? 'great-circle', projection, tool === 'polygon')} catch {return false}
    const geometry = tool === 'line' ? {type: 'LineString' as const, coordinates: points} : {type: 'Polygon' as const, coordinates: [[...points, points[0]]]}
    this.set({...execute(this.value, {type: 'add-feature', feature: this.make(tool, geometry)}), draft: []})
    return true
  }
  cancelDraft() {this.set({...this.value, draft: []})}
  private make(kind: 'point' | 'line' | 'polygon', geometry: VectorFeature['geometry']): VectorFeature {
    const features = this.value.features
    let id: string
    if (this.options.newId) id = this.options.newId(features)
    else {const used = new Set(features.map(f => f.id)); let n = features.length + 1; while (used.has(`feature-${n}`)) n++; id = `feature-${n}`}
    return {...this.options.style?.(kind), id, geometry}
  }
}

/** Wires pointer events of an element to an editor. `projection()` gives the projection the element shows now; pixels
 * are CSS pixels from the element's top left corner. Returns a function that removes the listeners. */
export function attachVectorEditor(element: HTMLElement, editor: VectorEditor, projection: () => GeoProjection): () => void {
  const at = (event: PointerEvent): Pixel => {const box = element.getBoundingClientRect(); return [event.clientX - box.left, event.clientY - box.top]}
  const down = (event: PointerEvent) => {if (event.button !== 0) return; element.setPointerCapture?.(event.pointerId); editor.pointerDown(at(event), projection())}
  const move = (event: PointerEvent) => editor.pointerMove(at(event), projection())
  const up = (event: PointerEvent) => editor.pointerUp(at(event), projection())
  const dbl = () => editor.finishDraft(projection())
  element.addEventListener('pointerdown', down); element.addEventListener('pointermove', move)
  element.addEventListener('pointerup', up); element.addEventListener('dblclick', dbl)
  return () => {
    element.removeEventListener('pointerdown', down); element.removeEventListener('pointermove', move)
    element.removeEventListener('pointerup', up); element.removeEventListener('dblclick', dbl)
  }
}
