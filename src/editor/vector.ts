// Projection-free vector editing: a plain-data state, commands that return new states and share structure with the
// old ones, and an undo/redo history. Nothing here mutates what it is given.
import type {Geometry, Position} from '../core/geojson'
import type {LonLat, VectorFeature} from '../core/types'
import {fixWinding, checkPosition} from './validate'
import {cross, dot, toLonLat, toVector, type Vec} from './sphere'
import type {EditSurface} from './plane'

/** A vertex of a geometry: `part` of a multi geometry (0 otherwise), `ring` of a polygon (0 otherwise) and `index`
 * among the distinct positions of that ring or line (a polygon ring's closing repeat has no index of its own). */
export interface VertexRef {part: number; ring: number; index: number}
/** The built-in tools, or (0.18.0) the name of a tool of `VectorEditorOptions.tools`. */
export type VectorTool = 'select' | 'point' | 'line' | 'polygon' | (string & {})
export interface VectorSelection {featureId: string; vertex?: VertexRef}
/** Style and label fields a `set-properties` command may change; `undefined` removes a field. */
export type FeatureProperties = Partial<Omit<VectorFeature, 'id' | 'geometry'>>

export type VectorCommand =
  | {type: 'add-feature'; feature: VectorFeature}
  | {type: 'delete-feature'; featureId: string}
  | {type: 'move-vertex'; featureId: string; vertex: VertexRef; to: LonLat}
  /** The new vertex takes `vertex.index`; the vertices from there on move up by one. */
  | {type: 'insert-vertex'; featureId: string; vertex: VertexRef; at: LonLat}
  | {type: 'delete-vertex'; featureId: string; vertex: VertexRef}
  /** Turns every vertex by the rotation of the sphere about its centre that takes `from` to `to`, so shape and size
   * are kept on the sphere wherever the feature goes. On a plane: moves every vertex by `to` − `from`. */
  | {type: 'move-feature'; featureId: string; from: LonLat; to: LonLat}
  | {type: 'set-properties'; featureId: string; properties: FeatureProperties}
  /** Splits a LineString at an interior vertex; the first half keeps the id, the second becomes `newId`. */
  | {type: 'split-line'; featureId: string; vertex: VertexRef; newId: string}
  /** Merges `second` into `first`, which keeps its id and style: two lines that share an end become one LineString,
   * other lines a MultiLineString; polygons a MultiPolygon (parts side by side, no boolean union); points a MultiPoint. */
  | {type: 'merge'; first: string; second: string}
  | {type: 'batch'; commands: readonly VectorCommand[]}
  /**
   * 0.18.0: features whole, as an edit worked them out (`./editor` topology edits: `moveSharedVertex`, `splitRegion`,
   * `dissolveRegions`, a tool of one's own): `replace` takes the place of the feature with its id, `remove` goes, and
   * each of `add` goes in after the feature `after` (at the end without one). Replaced and added geometries are checked
   * and wound as `add-feature` does. Applied in that order; the command is plain data, so it redoes and serializes.
   */
  | {type: 'replace-features'; replace?: readonly VectorFeature[]; remove?: readonly string[]; add?: readonly {feature: VectorFeature; after?: string}[]}

interface HistoryStep {command: VectorCommand; before: readonly VectorFeature[]}
export interface VectorEditState {
  readonly features: readonly VectorFeature[]
  readonly selection: VectorSelection | null
  readonly tool: VectorTool
  /** Positions of a line or polygon being drawn, not yet a feature. */
  readonly draft: readonly LonLat[]
  readonly past: readonly HistoryStep[]
  readonly future: readonly HistoryStep[]
  readonly historyLimit: number
  /** What the positions lie on; absent means the sphere (states made by 0.15.2 have none). On a plane positions
   * are [x, y] in the host's units, not longitude and latitude. */
  readonly surface?: EditSurface
}

export function createEditState(features: readonly VectorFeature[] = [], options: {tool?: VectorTool; historyLimit?: number; surface?: EditSurface} = {}): VectorEditState {
  return {features, selection: null, tool: options.tool ?? 'select', draft: [], past: [], future: [], historyLimit: options.historyLimit ?? 100, surface: options.surface ?? 'sphere'}
}

/** Applies a command to a state and records it for undo; the redo stack is cleared. */
export function execute(state: VectorEditState, command: VectorCommand): VectorEditState {
  const features = applyCommand(state.features, command, state.surface)
  const past = [...state.past, {command, before: state.features}]
  if (past.length > state.historyLimit) past.splice(0, past.length - state.historyLimit)
  return {...state, features, past, future: [], selection: keepSelection(state.selection, features)}
}
export function undo(state: VectorEditState): VectorEditState {
  const step = state.past.at(-1)
  if (!step) return state
  return {...state, features: step.before, past: state.past.slice(0, -1), future: [...state.future, step], selection: keepSelection(state.selection, step.before)}
}
export function redo(state: VectorEditState): VectorEditState {
  const step = state.future.at(-1)
  if (!step) return state
  const features = applyCommand(step.before, step.command, state.surface)
  return {...state, features, future: state.future.slice(0, -1), past: [...state.past, step], selection: keepSelection(state.selection, features)}
}
function keepSelection(selection: VectorSelection | null, features: readonly VectorFeature[]): VectorSelection | null {
  if (!selection) return null
  const feature = features.find(f => f.id === selection.featureId)
  if (!feature) return null
  if (selection.vertex && !vertexAt(feature.geometry, selection.vertex)) return {featureId: selection.featureId}
  return selection
}

/** The features after one command. Untouched features (and untouched parts and rings) are the same objects. */
export function applyCommand(features: readonly VectorFeature[], command: VectorCommand, surface: EditSurface = 'sphere'): readonly VectorFeature[] {
  switch (command.type) {
    case 'batch': return command.commands.reduce((next, each) => applyCommand(next, each, surface), features)
    case 'replace-features': {
      const next = features.slice()
      const checked = (feature: VectorFeature) => {checkGeometry(feature.geometry, surface); return {...feature, geometry: fixWinding(feature.geometry, surface)}}
      for (const feature of command.replace ?? []) next[indexOf(next, feature.id)] = checked(feature)
      for (const id of command.remove ?? []) next.splice(indexOf(next, id), 1)
      for (const {feature, after} of command.add ?? []) {
        if (next.some(f => f.id === feature.id)) throw Error(`Duplicate feature id ${feature.id}`)
        next.splice(after === undefined ? next.length : indexOf(next, after) + 1, 0, checked(feature))
      }
      return next
    }
    case 'add-feature': return applyCommand(features, {type: 'replace-features', add: [{feature: command.feature}]}, surface)
    case 'delete-feature': indexOf(features, command.featureId); return features.filter(f => f.id !== command.featureId)
    case 'set-properties': return replace(features, command.featureId, feature => {
      const next: VectorFeature = {...feature}
      for (const [key, value] of Object.entries(command.properties)) {
        if (key === 'id' || key === 'geometry') throw Error('set-properties cannot change id or geometry')
        if (value === undefined) delete (next as unknown as Record<string, unknown>)[key]
        else (next as unknown as Record<string, unknown>)[key] = value
      }
      return next
    })
    case 'move-vertex': checkPosition(command.to, surface); return editRing(features, command.featureId, command.vertex, surface, (ring, i) => {
      if (i >= ring.length) throw RangeError('No such vertex')
      const next = ring.slice(); next[i] = [command.to[0], command.to[1]]; return next
    })
    case 'insert-vertex': checkPosition(command.at, surface); return editRing(features, command.featureId, command.vertex, surface, (ring, i, kind) => {
      if (kind === 'point') throw Error('A point has no vertices to insert between')
      if (i > ring.length) throw RangeError('No such vertex')
      const next = ring.slice(); next.splice(i, 0, [command.at[0], command.at[1]]); return next
    })
    case 'delete-vertex': return editRing(features, command.featureId, command.vertex, surface, (ring, i, kind) => {
      if (i >= ring.length) throw RangeError('No such vertex')
      if (ring.length - 1 < MINIMUM[kind]) throw Error(`A ${kind} needs at least ${MINIMUM[kind]} vertices`)
      const next = ring.slice(); next.splice(i, 1); return next
    })
    case 'move-feature': {
      checkPosition(command.from, surface); checkPosition(command.to, surface)
      const turn = surface === 'plane' ? translationBetween(command.from, command.to) : rotationBetween(command.from, command.to)
      return replace(features, command.featureId, feature => ({...feature, geometry: mapPositions(feature.geometry, turn)}))
    }
    case 'split-line': {
      const feature = features[indexOf(features, command.featureId)], geometry = feature.geometry
      if (geometry.type !== 'LineString') throw Error('split-line takes a LineString')
      const i = command.vertex.index
      if (command.vertex.part || command.vertex.ring || i < 1 || i >= geometry.coordinates.length - 1) throw RangeError('A line splits at an interior vertex')
      if (features.some(f => f.id === command.newId)) throw Error(`Duplicate feature id ${command.newId}`)
      const at = features.indexOf(feature), {bbox: _, ...rest} = geometry
      const head = {...feature, geometry: {...rest, coordinates: geometry.coordinates.slice(0, i + 1)}}
      const tail = {...feature, id: command.newId, geometry: {...rest, coordinates: geometry.coordinates.slice(i)}}
      return [...features.slice(0, at), head, tail, ...features.slice(at + 1)]
    }
    case 'merge': {
      if (command.first === command.second) throw Error('A feature cannot merge with itself')
      const a = features[indexOf(features, command.first)], b = features[indexOf(features, command.second)]
      const geometry = mergeGeometries(a.geometry, b.geometry)
      return features.filter(f => f !== b).map(f => f === a ? {...a, geometry} : f)
    }
  }
}

const MINIMUM = {point: 1, line: 2, polygon: 3} as const
type Kind = keyof typeof MINIMUM
function indexOf(features: readonly VectorFeature[], id: string) {
  const i = features.findIndex(f => f.id === id)
  if (i < 0) throw Error(`No feature ${id}`)
  return i
}
function replace(features: readonly VectorFeature[], id: string, change: (feature: VectorFeature) => VectorFeature) {
  const i = indexOf(features, id), next = features.slice()
  next[i] = change(features[i])
  return next
}

/** Geometries as parts of rings of positions: the one shape every editable type fits. */
type Parts = Position[][][]
const EDITABLE = ['Point', 'MultiPoint', 'LineString', 'MultiLineString', 'Polygon', 'MultiPolygon']
export function kindOf(geometry: Geometry): Kind {
  if (!EDITABLE.includes(geometry.type)) throw Error(`Cannot edit a ${geometry.type}`)
  return geometry.type.endsWith('Point') ? 'point' : geometry.type.endsWith('LineString') ? 'line' : 'polygon'
}
export function partsOf(geometry: Geometry): Parts {
  switch (geometry.type) {
    case 'Point': return [[[geometry.coordinates]]]
    case 'MultiPoint': return geometry.coordinates.map(p => [[p]])
    case 'LineString': return [[geometry.coordinates]]
    case 'MultiLineString': return geometry.coordinates.map(l => [l])
    case 'Polygon': return [geometry.coordinates]
    case 'MultiPolygon': return geometry.coordinates
    default: throw Error(`Cannot edit a ${geometry.type}`)
  }
}
/** A geometry of the same type with other parts (the inverse of `partsOf`); its `bbox` is dropped. */
export function withParts(geometry: Geometry, parts: Position[][][]): Geometry {
  const {bbox: _, ...rest} = geometry as Geometry & {coordinates: unknown}
  switch (geometry.type) {
    case 'Point': return {...rest, type: 'Point', coordinates: parts[0][0][0]}
    case 'MultiPoint': return {...rest, type: 'MultiPoint', coordinates: parts.map(p => p[0][0])}
    case 'LineString': return {...rest, type: 'LineString', coordinates: parts[0][0]}
    case 'MultiLineString': return {...rest, type: 'MultiLineString', coordinates: parts.map(p => p[0])}
    case 'Polygon': return {...rest, type: 'Polygon', coordinates: parts[0]}
    default: return {...rest, type: 'MultiPolygon', coordinates: parts}
  }
}
/** The distinct vertices of each ring: a polygon ring without its closing repeat. */
export function ringsOf(geometry: Geometry): {part: number; ring: number; positions: Position[]; closed: boolean}[] {
  const closed = kindOf(geometry) === 'polygon'
  return partsOf(geometry).flatMap((rings, part) => rings.map((positions, ring) => ({part, ring, closed, positions: closed ? positions.slice(0, -1) : positions})))
}
export function vertexAt(geometry: Geometry, vertex: VertexRef): LonLat | undefined {
  if (!EDITABLE.includes(geometry.type)) return undefined
  const ring = partsOf(geometry)[vertex.part]?.[vertex.ring]
  if (!ring) return undefined
  const count = kindOf(geometry) === 'polygon' ? ring.length - 1 : ring.length
  return vertex.index >= 0 && vertex.index < count ? ring[vertex.index] as LonLat : undefined
}
function editRing(features: readonly VectorFeature[], id: string, vertex: VertexRef, surface: EditSurface, change: (ring: Position[], index: number, kind: Kind) => Position[]) {
  return replace(features, id, feature => {
    const kind = kindOf(feature.geometry), parts = partsOf(feature.geometry)
    const rings = parts[vertex.part], ring = rings?.[vertex.ring]
    if (!ring || vertex.index < 0 || !Number.isInteger(vertex.index)) throw RangeError('No such vertex')
    const open = kind === 'polygon' ? ring.slice(0, -1) : ring
    const changed = change(open, vertex.index, kind)
    const nextRings = rings.slice(); nextRings[vertex.ring] = kind === 'polygon' ? [...changed, changed[0]] : changed
    const nextParts = parts.slice(); nextParts[vertex.part] = nextRings
    const geometry = withParts(feature.geometry, nextParts)
    return {...feature, geometry: kind === 'polygon' ? fixWinding(geometry, surface) : geometry}
  })
}
function mapPositions(geometry: Geometry, f: (p: LonLat) => LonLat): Geometry {
  return withParts(geometry, partsOf(geometry).map(rings => rings.map(ring => ring.map(p => f(p as LonLat)))))
}
function checkGeometry(geometry: Geometry, surface: EditSurface) {
  const kind = kindOf(geometry)
  for (const {positions} of ringsOf(geometry)) {
    if (positions.length < MINIMUM[kind]) throw Error(`A ${kind} needs at least ${MINIMUM[kind]} vertices`)
    positions.forEach(p => checkPosition(p as LonLat, surface))
  }
  if (kind === 'polygon') for (const rings of partsOf(geometry)) for (const ring of rings) {
    const first = ring[0], last = ring.at(-1)!
    if (first[0] !== last[0] || first[1] !== last[1]) throw Error('A polygon ring must end where it starts')
  }
}
const same = (a: Position, b: Position) => a[0] === b[0] && a[1] === b[1]
function mergeGeometries(a: Geometry, b: Geometry): Geometry {
  const kind = kindOf(a)
  if (kindOf(b) !== kind) throw Error('Only features of the same kind merge')
  const pa = partsOf(a), pb = partsOf(b)
  if (kind === 'point') return {type: 'MultiPoint', coordinates: [...pa, ...pb].map(p => p[0][0])}
  if (kind === 'polygon') return {type: 'MultiPolygon', coordinates: [...pa, ...pb]}
  if (a.type === 'LineString' && b.type === 'LineString') {
    const x = a.coordinates, y = b.coordinates
    if (same(x.at(-1)!, y[0])) return {type: 'LineString', coordinates: [...x, ...y.slice(1)]}
    if (same(x.at(-1)!, y.at(-1)!)) return {type: 'LineString', coordinates: [...x, ...y.slice(0, -1).reverse()]}
    if (same(x[0], y.at(-1)!)) return {type: 'LineString', coordinates: [...y, ...x.slice(1)]}
    if (same(x[0], y[0])) return {type: 'LineString', coordinates: [...y.slice().reverse(), ...x.slice(1)]}
  }
  return {type: 'MultiLineString', coordinates: [...pa, ...pb].map(p => p[0])}
}

/** On a plane: the translation that takes `from` to `to`, so shape, size and orientation are kept. */
export function translationBetween(from: LonLat, to: LonLat): (p: LonLat) => LonLat {
  const dx = to[0] - from[0], dy = to[1] - from[1]
  return p => [p[0] + dx, p[1] + dy]
}

/** The rotation about the centre of the sphere, about the axis normal to both points, that takes `from` to `to`. */
export function rotationBetween(from: LonLat, to: LonLat): (p: LonLat) => LonLat {
  const a = toVector(from), b = toVector(to), axis = cross(a, b), sin = Math.hypot(...axis), cos = dot(a, b)
  if (sin < 1e-12) {
    if (cos > 0) return p => [p[0], p[1]]
    throw Error('Moving a feature to the antipode of where it was taken has no single rotation')
  }
  const k: Vec = [axis[0] / sin, axis[1] / sin, axis[2] / sin]
  return p => {
    // Rodrigues' rotation formula.
    const v = toVector(p), kv = cross(k, v), kd = dot(k, v) * (1 - cos)
    return toLonLat([v[0] * cos + kv[0] * sin + k[0] * kd, v[1] * cos + kv[1] * sin + k[1] * kd, v[2] * cos + kv[2] * sin + k[2] * kd])
  }
}
