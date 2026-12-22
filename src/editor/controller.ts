// A framework-free editor around the pure state: it turns pointer events on any d3 projection (or, on a plane, any
// PlaneView) into commands, and lets a view subscribe to changes. A whole drag is one step of the history.
import type {GeoProjection} from 'd3-geo'
import type {LonLat, Pixel, VectorFeature} from '../core/types'
import {applyCommand, createEditState, execute, redo, undo, vertexAt, type VectorCommand, type VectorEditState, type VectorSelection, type VectorTool, type VertexRef} from './vector'
import {createSnapIndex, pickFeature, pointerToLonLat, segmentPath, snapPointer, type EditorProjection, type PickResult, type SegmentMode, type SnapIndex, type SnapOptions, type SnapResult} from './interact'
import {validateFeature, type ValidationIssue} from './validate'
import type {EditSurface} from './plane'
import type {FeatureVertex} from './topology'
import type {Position} from '../core/geojson'

/**
 * 0.18.0: a tool of one's own (`VectorEditorOptions.tools`), chosen with `setTool(name)`. The editor hands it the
 * pointer while it is the tool; it changes the features through `context.editor` (`execute`, `setDraft`, `select`)
 * with commands, so its edits are steps of the history like the built-in tools' and are checked as theirs are
 * (`check`). `splitTool` and `joinTool` of `./editor` are tools of this kind.
 */
export interface EditTool {
  down?(pixel: Pixel, context: EditToolContext): PointerDownResult | void
  move?(pixel: Pixel, context: EditToolContext): void
  up?(pixel: Pixel, context: EditToolContext): void
  /** `finishDraft` (Enter, a double click): end what is being drawn; true when it was ended. */
  finish?(context: EditToolContext): boolean
  /** Another tool was chosen, or the press was cancelled: drop what is in progress. */
  cancel?(editor: VectorEditor): void
}
export interface EditToolContext {
  readonly editor: VectorEditor
  readonly projection: EditorProjection
  readonly surface: EditSurface
  /** The snap under a pixel with the editor's options (and its snap index). */
  snap(pixel: Pixel, exclude?: SnapOptions['exclude']): SnapResult | null
  /** The feature under a pixel, as the select tool finds it. */
  pick(pixel: Pixel): PickResult | null
}
/**
 * 0.18.0: how edits keep features that share vertices together (`VectorEditorOptions.topology`). `sharedTopology` of
 * `./editor` keeps exactly coincident vertices together; a host may give its own (a tolerance, only some layers).
 */
export interface EditTopology {
  /** The vertices that move with one at `position` (the one itself among them). */
  vertices(features: readonly VectorFeature[], position: Position): FeatureVertex[]
  move(features: readonly VectorFeature[], vertices: readonly FeatureVertex[], to: Position): VectorCommand
  insert(features: readonly VectorFeature[], featureId: string, edge: VertexRef, at: Position): VectorCommand
  remove(features: readonly VectorFeature[], vertices: readonly FeatureVertex[]): VectorCommand
}
/** 0.18.0: a problem `check` found in an edit. */
export interface EditProblem {featureId?: string; code: string; message: string; other?: string}
/**
 * 0.18.0: checks the features after an edit; `changed` are the ids of the features the edit replaced or added. Run on
 * every step of the history (not on each step of a drag). `topologyCheck` of `./editor/check` runs `./content`'s
 * topology checks.
 */
export type EditCheck = (features: readonly VectorFeature[], changed: readonly string[]) => readonly EditProblem[]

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
  /** 0.18.0: tools of one's own by name, chosen with `setTool(name)` (see `EditTool`). */
  tools?: Readonly<Record<string, EditTool>>
  /**
   * 0.18.0: how the select tool keeps shared vertices together: with `sharedTopology` a dragged vertex takes every
   * vertex at the same place with it, a vertex put into an edge goes into the same edge of the regions across it, and
   * `deleteSelection` removes a vertex from all of them. Default: none (each feature on its own, as before).
   */
  topology?: EditTopology
  /** 0.18.0: checks each step of the history (see `EditCheck`); what it finds is `problems`. */
  check?: EditCheck
  /** 0.18.0: `reject`: a step in which `check` finds a problem is not taken (the features stay as they were). Default `report`. */
  checkPolicy?: 'report' | 'reject'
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
/** `pixel`: where the press was; the drag moves nothing until the pointer leaves it. `snapTo`: the features the drag
 * snaps to, those of the press (unchanged while it lasts, so one snap index serves the whole drag). */
type Drag = {pixel: Pixel; base: VectorEditState; lead: VectorCommand[]; make: (at: LonLat) => VectorCommand; moved: boolean; exclude: SnapOptions['exclude']; target?: LonLat; snapTo: readonly VectorFeature[]; vertex: boolean}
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
  /** 0.18.0: what `check` found in the last step it saw (empty without `check`). */
  problems: readonly EditProblem[] = []
  /** 0.18.0: the error of the last edit a tool or `deleteSelection` could not make (it was not made); null after one that was. */
  error: Error | null = null
  private index: {features: readonly VectorFeature[]; projection: EditorProjection; index?: SnapIndex} | null = null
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
    this.emit()
  }
  private emit() {for (const listener of this.listeners) listener()}
  /**
   * Takes a step of the history from `base`, checked (`check`): returns false, and leaves the features as in `base`,
   * when it is rejected (`checkPolicy: 'reject'`).
   */
  private commit(base: VectorEditState, command: VectorCommand, extra?: Partial<VectorEditState>): boolean {
    const next = execute(base, command), check = this.options.check
    if (check) {
      const before = new Set(base.features)
      this.problems = check(next.features, next.features.filter(f => !before.has(f)).map(f => f.id))
      if (this.problems.length && this.options.checkPolicy === 'reject') {
        const kept = {...base, selection: this.value.selection, draft: this.value.draft}
        if (kept.features === this.value.features) this.emit(); else this.set(kept)
        return false
      }
    }
    this.set({...next, ...extra})
    return true
  }
  /** 0.18.0: reports an edit that could not be made (see `error`); listeners hear it. */
  fail(error: unknown) {this.error = error instanceof Error ? error : Error(String(error)); this.emit()}
  /** Changes options after construction; `surface`, `features`, `tool` and `historyLimit` are read only then. */
  setOptions(options: Partial<VectorEditorOptions>) {this.options = {...this.options, ...options}}
  setTool(tool: VectorTool) {
    this.toolOf()?.cancel?.(this)
    this.drag = null; this.press = null
    if (tool === 'select') this.setHover(null)
    this.set({...this.value, tool, draft: [], selection: tool === 'select' ? this.value.selection : null})
  }
  select(selection: VectorSelection | null) {this.set({...this.value, selection})}
  /** Takes a step of the history. Throws when the command cannot be applied; 0.18.0: returns false when `check` rejects it. */
  execute(command: VectorCommand): boolean {return this.commit(this.value, command)}
  /** 0.18.0: the positions of what a tool is drawing (`state.draft`), not a step of the history. */
  setDraft(draft: readonly LonLat[]) {this.set({...this.value, draft})}
  /**
   * 0.18.0: deletes what is selected: a vertex (with `topology`, from every feature that shares it), or else the
   * feature. Returns false when nothing is selected or the vertex cannot go (too few would be left: see `error`).
   */
  deleteSelection(): boolean {
    const selection = this.value.selection, topology = this.options.topology
    if (!selection) return false
    try {
      const feature = this.value.features.find(f => f.id === selection.featureId)
      const vertex = selection.vertex, at = feature && vertex ? vertexAt(feature.geometry, vertex) : undefined
      const command: VectorCommand = !vertex ? {type: 'delete-feature', featureId: selection.featureId}
        : topology && at && /LineString|Polygon/.test(feature!.geometry.type) ? topology.remove(this.value.features, topology.vertices(this.value.features, at))
        : {type: 'delete-vertex', featureId: selection.featureId, vertex}
      const done = this.commit(this.value, command, {selection: vertex ? {featureId: selection.featureId} : null})
      this.error = null
      return done
    } catch (error) {this.fail(error); return false}
  }
  private toolOf(): EditTool | undefined {
    const tool = this.value.tool
    return tool === 'select' || tool === 'point' || tool === 'line' || tool === 'polygon' ? undefined : this.options.tools?.[tool]
  }
  private context(projection: EditorProjection): EditToolContext {
    return {editor: this, projection, surface: this.surface, snap: (pixel, exclude) => this.snap(projection, pixel, exclude), pick: pixel => pickFeature(this.value.features, projection, pixel, this.options.snap?.tolerancePx ?? 10, this.surface)}
  }
  undo() {this.drag = null; this.set(undo(this.value))}
  redo() {this.drag = null; this.set(redo(this.value))}
  get canUndo() {return this.value.past.length > 0}
  get canRedo() {return this.value.future.length > 0}
  issues(): ValidationIssue[] {return this.value.features.flatMap(feature => validateFeature(feature, this.surface))}

  private snap(projection: EditorProjection, pixel: Pixel, exclude?: SnapOptions['exclude'], features = this.value.features) {
    return snapPointer(features, projection, pixel, {...this.options.snap, exclude, surface: this.surface, index: this.indexFor(features, projection)})
  }
  /** A snap index of these features under this projection from their second snap on (one snap alone tests them all). */
  private indexFor(features: readonly VectorFeature[], projection: EditorProjection): SnapIndex | undefined {
    const kept = this.index
    if (!kept || kept.features !== features || kept.projection !== projection) {this.index = {features, projection}; return undefined}
    return kept.index ??= createSnapIndex(features, projection, this.surface)
  }
  /** A press of the pointer. On the sphere `projection` is the d3 projection shown now; on a plane, the PlaneView.
   * Returns what the press did, so that a host can tell whether the editor took the gesture (`dragging`) without
   * calling `pickFeature` first; callers that ignore the result see the editor behave as in 0.15.4. */
  pointerDown(pixel: Pixel, projection: EditorProjection, options?: PointerDownOptions): PointerDownResult {
    const tool = this.toolOf()
    if (tool) return tool.down?.(pixel, this.context(projection)) ?? {action: 'none', dragging: false, hit: null}
    if (this.value.tool !== 'select' && this.options.addOn === 'click') {this.press = {pixel, moved: false}; return {action: 'pending', dragging: false, hit: null}}
    return this.add(pixel, projection, options?.keepSelection)
  }
  private add(pixel: Pixel, projection: EditorProjection, keep?: boolean): PointerDownResult {
    const {tool} = this.value, tolerance = this.options.snap?.tolerancePx ?? 10
    const done = (action: PointerDownAction, hit: PickResult | null = null): PointerDownResult => ({action, dragging: DRAGS.includes(action), hit})
    if (tool === 'point') {
      const at = this.snap(projection, pixel)
      if (at) this.commit(this.value, {type: 'add-feature', feature: this.make('point', {type: 'Point', coordinates: at.position})})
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
    // A tool named but not given (VectorEditorOptions.tools) does nothing.
    if (tool !== 'select') return done('none')
    const hit = pickFeature(this.value.features, projection, pixel, tolerance, this.surface)
    if (!hit) {
      if (!(keep ?? this.options.keepSelection)) this.select(null)
      return done('deselect')
    }
    const featureId = hit.featureId, topology = this.options.topology
    // With a topology, a vertex moves with those it shares (lines and polygons; a point is a feature of its own).
    const shared = (features: readonly VectorFeature[], at: Position | null | undefined) => {
      if (!topology || !at) return null
      const found = topology.vertices(features, at)
      return found.length ? found : null
    }
    if (hit.vertex) {
      const vertex = hit.vertex, base = this.value, together = /LineString|Polygon/.test(base.features.find(f => f.id === featureId)!.geometry.type) ? shared(base.features, hit.position) : null
      this.select({featureId, vertex})
      this.drag = together
        ? {pixel, base, lead: [], moved: false, exclude: together, snapTo: base.features, vertex: true, make: to => topology!.move(base.features, together, to)}
        : {pixel, base, lead: [], moved: false, exclude: {featureId, vertex}, snapTo: base.features, vertex: true, make: to => ({type: 'move-vertex', featureId, vertex, to})}
      return done('drag-vertex', hit)
    } else if (hit.edge && hit.position && this.value.selection?.featureId === featureId) {
      // On an edge of the selected feature: insert a vertex there and drag it.
      const vertex = hit.edge, base = this.value
      const insert: VectorCommand = topology ? topology.insert(base.features, featureId, vertex, hit.position) : {type: 'insert-vertex', featureId, vertex, at: hit.position}
      const features = applyCommand(base.features, insert, this.surface), together = shared(features, hit.position)
      this.set({...base, features, selection: {featureId, vertex}})
      this.drag = together
        ? {pixel, base, lead: [insert], moved: true, exclude: together, snapTo: features, vertex: true, make: to => topology!.move(features, together, to)}
        : {pixel, base, lead: [insert], moved: true, exclude: {featureId, vertex}, snapTo: features, vertex: true, make: to => ({type: 'move-vertex', featureId, vertex, to})}
      return done('insert-vertex', hit)
    } else {
      this.select({featureId})
      const from = hit.position ?? this.free(projection, pixel)
      if (from) this.drag = {pixel, base: this.value, lead: [], moved: false, exclude: {featureId}, snapTo: this.value.features, vertex: false, make: to => ({type: 'move-feature', featureId, from, to})}
      return done(from ? 'drag-feature' : 'select', hit)
    }
  }
  private free(projection: EditorProjection, pixel: Pixel) {return pointerToLonLat(projection, pixel, undefined, this.surface)}
  pointerMove(pixel: Pixel, projection: EditorProjection): void {
    const tool = this.toolOf()
    if (tool) {tool.move?.(pixel, this.context(projection)); return}
    const drag = this.drag, press = this.press
    if (press && !press.moved) press.moved = this.beyondClick(press.pixel, pixel)
    if (!drag) {
      this.setHover(this.value.tool === 'select' ? null : this.snap(projection, pixel))
      return
    }
    // A press let go where it was made is a click: it selects (or inserts) and moves nothing. Until 0.15.4 a still click
    // on an edge moved the feature from the place on the edge to the place under the pointer, a step of the history.
    if (!drag.moved && pixel[0] === drag.pixel[0] && pixel[1] === drag.pixel[1]) return
    const at = drag.vertex ? this.snap(projection, pixel, drag.exclude, drag.snapTo)?.position : this.free(projection, pixel)
    if (!at) return
    drag.moved = true
    this.set({...this.value, features: applyCommand(drag.base.features, this.dragCommand(drag, at), this.surface)})
  }
  private beyondClick(a: Pixel, b: Pixel) {return Math.hypot(a[0] - b[0], a[1] - b[1]) > (this.options.clickTolerancePx ?? 4)}
  pointerUp(pixel: Pixel, projection: EditorProjection): void {
    const tool = this.toolOf()
    if (tool) {tool.up?.(pixel, this.context(projection)); return}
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
    if (!this.commit(drag.base, command, {selection: this.value.selection})) this.set({...this.value, features: drag.base.features})
  }
  private dragCommand(drag: Drag, at: LonLat): VectorCommand {
    drag.target = at
    const move = drag.make(at)
    return drag.lead.length ? {type: 'batch', commands: [...drag.lead, move]} : move
  }
  /** Drops a press or drag in progress (the pointer was cancelled or captured elsewhere): a drag's changes are taken
   * back, and nothing enters the history. */
  pointerCancel(): void {
    this.toolOf()?.cancel?.(this)
    const drag = this.drag
    this.press = null; this.drag = null
    if (drag) this.set({...this.value, features: drag.base.features})
  }
  /** The pointer left the view: no hover. */
  pointerLeave(): void {this.setHover(null)}
  /** Ends the line or polygon being drawn and adds it as one step of the history. Returns false (and keeps the draft)
   * when it has too few vertices or its segments cannot be made. */
  finishDraft(projection?: EditorProjection): boolean {
    const custom = this.toolOf()
    if (custom) return !!projection && !!custom.finish?.(this.context(projection))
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
    return this.commit(this.value, {type: 'add-feature', feature: this.make(tool === 'line' ? 'line' : 'polygon', geometry)}, {draft: []})
  }
  cancelDraft() {this.set({...this.value, draft: []})}
  private make(kind: 'point' | 'line' | 'polygon', geometry: VectorFeature['geometry']): VectorFeature {
    return {...this.options.style?.(kind), id: this.newId(), geometry}
  }
  /** 0.18.0: an id for a new feature (`VectorEditorOptions.newId`, or the next free `feature-n`). */
  newId(): string {
    const features = this.value.features
    if (this.options.newId) return this.options.newId(features)
    const used = new Set(features.map(f => f.id)); let n = features.length + 1; while (used.has(`feature-${n}`)) n++
    return `feature-${n}`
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
