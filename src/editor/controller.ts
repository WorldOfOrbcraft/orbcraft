// A framework-free editor around the pure state: it turns pointer events on any d3 projection (or, on a plane, any
// PlaneView) into commands, and lets a view subscribe to changes. A whole drag is one step of the history.
import type {GeoProjection} from 'd3-geo'
import type {LonLat, Pixel, VectorFeature} from '../core/types'
import {applyCommand, createEditState, execute, redo, undo, type VectorCommand, type VectorEditState, type VectorSelection, type VectorTool} from './vector'
import {pickFeature, pointerToLonLat, segmentPath, snapPointer, type EditorProjection, type PickResult, type SegmentMode, type SnapOptions, type SnapResult} from './interact'
import {validateFeature, type ValidationIssue} from './validate'
import type {EditSurface} from './plane'

export interface VectorEditorOptions {
  features?: readonly VectorFeature[]
  tool?: VectorTool
  historyLimit?: number
  /** What the features lie on, fixed for the life of the editor. `sphere` (default): longitude and latitude in degrees,
   * great-circle edges, the pointer functions take a d3 projection. `plane`: [x, y] in units the host chooses (not
   * degrees, and not checked against any range), straight edges, moving a feature translates it, and the pointer
   * functions take a PlaneView such as d3's geoIdentity. */
  surface?: EditSurface
  snap?: SnapOptions
  /** How segments between clicks run on the sphere (see SegmentMode); on a plane they are straight and this is not read. */
  segments?: SegmentMode
  /** When a draw tool (point, line, polygon) adds its vertex. `press` (default, as in 0.15.2): on pointer down.
   * `click`: on pointer up, and only if the pointer moved no more than `clickTolerancePx` in between, so a host can
   * pan the map with a drag that starts on it while a tool is chosen. The select tool grabs on press either way. */
  addOn?: 'press' | 'click'
  /** How far, in CSS pixels, the pointer may move between down and up and still be a click. Default 4. */
  clickTolerancePx?: number
  /** Ids for drawn features. The default counts up from `feature-1`, skipping ids in use. */
  newId?: (features: readonly VectorFeature[]) => string
  /** Style given to drawn features. */
  style?: (kind: 'point' | 'line' | 'polygon') => Omit<VectorFeature, 'id' | 'geometry'>
  /** Added in 0.15.6: a press of the select tool on nothing leaves the selection as it is and only reports
   * `action: 'deselect'`, for a host that clears the selection itself (or not, when the press starts a pan). Default
   * false: the press clears it, as before. `pointerDown`'s own `keepSelection` overrides this for one press. */
  keepSelection?: boolean
}
/** Added in 0.15.6: options of one press (see `VectorEditor.pointerDown`). */
export interface PointerDownOptions {
  /** Whether a press of the select tool on nothing keeps the selection; default the editor's `keepSelection`. */
  keepSelection?: boolean
}
/** What a press did (see `VectorEditor.pointerDown`):
 * - `drag-vertex`: the select tool grabbed a vertex (or a point), which now follows the pointer.
 * - `insert-vertex`: the select tool pressed an edge of the selected feature; a vertex went in there and follows the pointer.
 * - `drag-feature`: the select tool grabbed a feature (an edge of one not selected, or the inside of a polygon), which
 *   now moves with the pointer.
 * - `select`: the select tool picked a feature but no position lies under the pointer to drag it from.
 * - `deselect`: the select tool pressed nothing; the selection is cleared, unless `keepSelection` (0.15.6) keeps it.
 * - `add`: a draw tool added a point or a draft vertex. `finish`: a press closed a polygon or ended a line.
 * - `pending`: under `addOn: 'click'` a draw tool waits for the release to tell a click from a drag.
 * - `none`: a draw tool found no position under the pointer, or the draft could not be finished. */
export type PointerDownAction = 'drag-vertex' | 'insert-vertex' | 'drag-feature' | 'select' | 'deselect' | 'add' | 'finish' | 'pending' | 'none'
export interface PointerDownResult {
  action: PointerDownAction
  /** True when the press grabbed something that now follows the pointer until `pointerUp` or `pointerCancel`: a host
   * that pans the map on drag should not pan this one. */
  dragging: boolean
  /** What the select tool found under the pointer, the same as `pickFeature` with the editor's tolerance and surface
   * would; null when it found nothing and for the draw tools. */
  hit: PickResult | null
}
const DRAGS: readonly PointerDownAction[] = ['drag-vertex', 'insert-vertex', 'drag-feature']
/** `pixel`: where the press was; the drag moves nothing until the pointer leaves it. */
type Drag = {pixel: Pixel; base: VectorEditState; lead: VectorCommand[]; make: (at: LonLat) => VectorCommand; moved: boolean; exclude: SnapOptions['exclude']; target?: LonLat}
/** A press of a draw tool under `addOn: 'click'`, not yet a click. */
type Press = {pixel: Pixel; moved: boolean}
const sameHover = (a: SnapResult | null, b: SnapResult | null) => a === b || (!!a && !!b && a.kind === b.kind && a.featureId === b.featureId &&
  a.position[0] === b.position[0] && a.position[1] === b.position[1] && a.vertex?.part === b.vertex?.part && a.vertex?.ring === b.vertex?.ring && a.vertex?.index === b.vertex?.index)

export class VectorEditor {
  private value: VectorEditState
  private listeners = new Set<() => void>()
  private hoverListeners = new Set<(hover: SnapResult | null) => void>()
  private drag: Drag | null = null
  private press: Press | null = null
  /** The snap under the pointer while drawing, for a view to show; null otherwise. `subscribeHover` tells when it
   * changes. */
  hover: SnapResult | null = null
  constructor(private options: VectorEditorOptions = {}) {
    this.value = createEditState(options.features, {tool: options.tool, historyLimit: options.historyLimit, surface: options.surface})
  }
  /** What the features lie on (see VectorEditorOptions.surface). */
  get surface(): EditSurface {return this.value.surface ?? 'sphere'}
  get state(): VectorEditState {return this.value}
  getState = (): VectorEditState => this.value
  subscribe = (listener: () => void): (() => void) => {this.listeners.add(listener); return () => this.listeners.delete(listener)}
  /** Calls `listener` with the new hover whenever it changes (another snap target or position, or none), for a view
   * that draws the next segment as the pointer moves. Separate from `subscribe`, whose listeners hear only changes of
   * the state, as before. */
  subscribeHover = (listener: (hover: SnapResult | null) => void): (() => void) => {this.hoverListeners.add(listener); return () => this.hoverListeners.delete(listener)}
  private setHover(next: SnapResult | null) {
    if (sameHover(this.hover, next)) {this.hover = next; return}
    this.hover = next
    for (const listener of this.hoverListeners) listener(next)
  }
  private set(next: VectorEditState) {
    if (next === this.value) return
    this.value = next
    for (const listener of this.listeners) listener()
  }
  /** Changes options after construction; `surface`, `features`, `tool` and `historyLimit` are read only then. */
  setOptions(options: Partial<VectorEditorOptions>) {this.options = {...this.options, ...options}}
  setTool(tool: VectorTool) {
    this.drag = null; this.press = null
    if (tool === 'select') this.setHover(null)
    this.set({...this.value, tool, draft: [], selection: tool === 'select' ? this.value.selection : null})
  }
  select(selection: VectorSelection | null) {this.set({...this.value, selection})}
  execute(command: VectorCommand) {this.set(execute(this.value, command))}
  undo() {this.drag = null; this.set(undo(this.value))}
  redo() {this.drag = null; this.set(redo(this.value))}
  get canUndo() {return this.value.past.length > 0}
  get canRedo() {return this.value.future.length > 0}
  issues(): ValidationIssue[] {return this.value.features.flatMap(feature => validateFeature(feature, this.surface))}

  private snap(projection: EditorProjection, pixel: Pixel, exclude?: SnapOptions['exclude']) {
    return snapPointer(this.value.features, projection, pixel, {...this.options.snap, exclude, surface: this.surface})
  }
  /** A press of the pointer. On the sphere `projection` is the d3 projection shown now; on a plane, the PlaneView.
   * Returns what the press did, so that a host can tell whether the editor took the gesture (`dragging`) without
   * calling `pickFeature` first; callers that ignore the result see the editor behave as in 0.15.4. */
  pointerDown(pixel: Pixel, projection: EditorProjection, options?: PointerDownOptions): PointerDownResult {
    if (this.value.tool !== 'select' && this.options.addOn === 'click') {this.press = {pixel, moved: false}; return {action: 'pending', dragging: false, hit: null}}
    return this.add(pixel, projection, options?.keepSelection)
  }
  private add(pixel: Pixel, projection: EditorProjection, keep?: boolean): PointerDownResult {
    const {tool} = this.value, tolerance = this.options.snap?.tolerancePx ?? 10
    const done = (action: PointerDownAction, hit: PickResult | null = null): PointerDownResult => ({action, dragging: DRAGS.includes(action), hit})
    if (tool === 'point') {
      const at = this.snap(projection, pixel)
      if (at) this.execute({type: 'add-feature', feature: this.make('point', {type: 'Point', coordinates: at.position})})
      return done(at ? 'add' : 'none')
    }
    if (tool === 'line' || tool === 'polygon') {
      const draft = this.value.draft
      // A click on the first vertex closes a polygon, a click on the last ends a line.
      const first = draft.length ? projection(draft[0]) : null, last = draft.length ? projection(draft.at(-1)!) : null
      if (tool === 'polygon' && draft.length >= 3 && first && Math.hypot(first[0] - pixel[0], first[1] - pixel[1]) <= tolerance) return done(this.finishDraft(projection) ? 'finish' : 'none')
      if (tool === 'line' && draft.length >= 2 && last && Math.hypot(last[0] - pixel[0], last[1] - pixel[1]) <= tolerance) return done(this.finishDraft(projection) ? 'finish' : 'none')
      const at = this.snap(projection, pixel)
      if (at) this.set({...this.value, draft: [...draft, at.position]})
      return done(at ? 'add' : 'none')
    }
    const hit = pickFeature(this.value.features, projection, pixel, tolerance, this.surface)
    if (!hit) {
      if (!(keep ?? this.options.keepSelection)) this.select(null)
      return done('deselect')
    }
    const featureId = hit.featureId
    if (hit.vertex) {
      const vertex = hit.vertex
      this.select({featureId, vertex})
      this.drag = {pixel, base: this.value, lead: [], moved: false, exclude: {featureId, vertex}, make: to => ({type: 'move-vertex', featureId, vertex, to})}
      return done('drag-vertex', hit)
    } else if (hit.edge && hit.position && this.value.selection?.featureId === featureId) {
      // On an edge of the selected feature: insert a vertex there and drag it.
      const vertex = hit.edge, insert: VectorCommand = {type: 'insert-vertex', featureId, vertex, at: hit.position}
      const base = this.value
      this.set({...base, features: applyCommand(base.features, insert, this.surface), selection: {featureId, vertex}})
      this.drag = {pixel, base, lead: [insert], moved: true, exclude: {featureId, vertex}, make: to => ({type: 'move-vertex', featureId, vertex, to})}
      return done('insert-vertex', hit)
    } else {
      this.select({featureId})
      const from = hit.position ?? this.free(projection, pixel)
      if (from) this.drag = {pixel, base: this.value, lead: [], moved: false, exclude: {featureId}, make: to => ({type: 'move-feature', featureId, from, to})}
      return done(from ? 'drag-feature' : 'select', hit)
    }
  }
  private free(projection: EditorProjection, pixel: Pixel) {return pointerToLonLat(projection, pixel, undefined, this.surface)}
  pointerMove(pixel: Pixel, projection: EditorProjection): void {
    const drag = this.drag, press = this.press
    if (press && !press.moved) press.moved = this.beyondClick(press.pixel, pixel)
    if (!drag) {
      this.setHover(this.value.tool === 'select' ? null : this.snap(projection, pixel))
      return
    }
    // A press let go where it was made is a click: it selects (or inserts) and moves nothing. Until 0.15.4 a still click
    // on an edge moved the feature from the place on the edge to the place under the pointer, a step of the history.
    if (!drag.moved && pixel[0] === drag.pixel[0] && pixel[1] === drag.pixel[1]) return
    const at = drag.exclude?.vertex ? this.snap(projection, pixel, drag.exclude)?.position : this.free(projection, pixel)
    if (!at) return
    drag.moved = true
    this.set({...this.value, features: applyCommand(drag.base.features, this.dragCommand(drag, at), this.surface)})
  }
  private beyondClick(a: Pixel, b: Pixel) {return Math.hypot(a[0] - b[0], a[1] - b[1]) > (this.options.clickTolerancePx ?? 4)}
  pointerUp(pixel: Pixel, projection: EditorProjection): void {
    const press = this.press
    if (press) {
      // A click adds where the pointer is let go; a drag was the host's.
      this.press = null
      if (!press.moved && !this.beyondClick(press.pixel, pixel)) this.add(pixel, projection)
      return
    }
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
  /** Drops a press or drag in progress (the pointer was cancelled or captured elsewhere): a drag's changes are taken
   * back, and nothing enters the history. */
  pointerCancel(): void {
    const drag = this.drag
    this.press = null; this.drag = null
    if (drag) this.set({...this.value, features: drag.base.features})
  }
  /** The pointer left the view: no hover. */
  pointerLeave(): void {this.setHover(null)}
  /** Ends the line or polygon being drawn and adds it as one step of the history. Returns false (and keeps the draft)
   * when it has too few vertices or its segments cannot be made. */
  finishDraft(projection?: EditorProjection): boolean {
    const {tool} = this.value
    // A double click lands two clicks on one place.
    const draft = this.value.draft.filter((p, i, all) => i === 0 || p[0] !== all[i - 1][0] || p[1] !== all[i - 1][1])
    if (tool !== 'line' && tool !== 'polygon') return false
    if (draft.length < (tool === 'line' ? 2 : 3)) return false
    let points: LonLat[]
    // On a plane an edge is straight between its ends whatever the view: the clicks are the vertices.
    if (this.surface === 'plane') points = draft.map(p => [p[0], p[1]])
    else try {points = segmentPath(draft, this.options.segments ?? 'great-circle', projection as GeoProjection | undefined, tool === 'polygon')} catch {return false}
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

/** Wires pointer events of an element to an editor. `projection()` gives the projection (on a plane, the PlaneView) the
 * element shows now; pixels are CSS pixels from the element's top left corner. Returns a function that removes the
 * listeners. */
export function attachVectorEditor(element: HTMLElement, editor: VectorEditor, projection: () => EditorProjection): () => void {
  const at = (event: PointerEvent): Pixel => {const box = element.getBoundingClientRect(); return [event.clientX - box.left, event.clientY - box.top]}
  const down = (event: PointerEvent) => {if (event.button !== 0) return; element.setPointerCapture?.(event.pointerId); editor.pointerDown(at(event), projection())}
  const move = (event: PointerEvent) => editor.pointerMove(at(event), projection())
  const up = (event: PointerEvent) => editor.pointerUp(at(event), projection())
  const dbl = () => editor.finishDraft(projection())
  const cancel = () => editor.pointerCancel(), leave = () => editor.pointerLeave()
  element.addEventListener('pointerdown', down); element.addEventListener('pointermove', move)
  element.addEventListener('pointerup', up); element.addEventListener('dblclick', dbl)
  element.addEventListener('pointercancel', cancel); element.addEventListener('pointerleave', leave)
  return () => {
    element.removeEventListener('pointerdown', down); element.removeEventListener('pointermove', move)
    element.removeEventListener('pointerup', up); element.removeEventListener('dblclick', dbl)
    element.removeEventListener('pointercancel', cancel); element.removeEventListener('pointerleave', leave)
  }
}
