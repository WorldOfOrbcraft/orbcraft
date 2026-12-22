// Edits of a content pack (0.49): regions, lines, points, labels, relations and timeline entries as `EditOp`s for an
// `EditSession` over the pack (`createPackSession`). Each builder reads the pack for what the edit replaces and changes
// nothing; applying the edit makes the new pack. Paths follow `PACK_KEYS`: entities by ref, everything else by id,
// places by index.
import type {LineString, MultiPolygon, Polygon, Position} from '../core/geojson'
import type {LonLat} from '../core/types'
import {PACK_KEYS, applyDocOps, getAt, insertOp, removeOp, setOp, type DocOp, type DocPath} from '../content/docPath'
import {stampProvenance} from '../content/fieldProvenance'
import type {AgeInterval, ContentEntity, ContentEvent, ContentPack, ContentRelation, LocalizedText, PlaceRef, ProvenanceStamp, Region, RegionAssignment} from '../content/types'
import {EditSession, flattenEdit, replayEditJournal, type EditJournal, type EditOp, type EditSessionOptions} from './session'

/** What an edit of a pack is about. */
export type EditKind = 'region' | 'line' | 'point' | 'label' | 'relation' | 'timeline'

const LABEL_FIELDS = new Set(['name', 'title', 'label', 'aliases', 'names'])
const TIME_FIELDS = new Set(['time', 'datings', 'phases'])
/**
 * What a path of a pack is about: a region's boundary or the region (`region`), a place's line or point, a name or
 * title (`label`), a relation, a time or a dated item (`timeline`). Undefined for the rest (sources, claims, the pack's
 * own fields). A place is a line when its geometry is one (reads `pack` when given; else by the path alone, a point).
 */
export function editKindOf(path: DocPath, pack?: ContentPack): EditKind | undefined {
  const [collection, , field, sub] = path
  if (collection === 'regionLayers') {
    if (path.length >= 4 && field === 'regions') return path[4] === 'name' ? 'label' : 'region'
    if (field === 'title') return 'label'
    return 'region'
  }
  if (collection === 'regionAssignments') return 'timeline'
  if (collection === 'relations') return field !== undefined && TIME_FIELDS.has(field as string) ? 'timeline' : 'relation'
  if (collection === 'events') return field !== undefined && LABEL_FIELDS.has(field as string) ? 'label' : 'timeline'
  if (collection === 'entities') {
    if (field === 'places') {
      if (path[4] === 'label') return 'label'
      if (typeof sub === 'number' && pack) {
        const place = getAt(pack, path.slice(0, 4), PACK_KEYS) as PlaceRef | undefined
        const type = place?.geometry?.type
        if (type === 'Polygon' || type === 'MultiPolygon') return 'region'
        if (type === 'LineString' || type === 'MultiLineString') return 'line'
      }
      return 'point'
    }
    if (field !== undefined && LABEL_FIELDS.has(field as string)) return 'label'
    if (field !== undefined && TIME_FIELDS.has(field as string)) return 'timeline'
  }
  return undefined
}
/** The kinds an edit touches, in the order met. */
export function editKinds(edit: EditOp | readonly EditOp[], pack?: ContentPack): EditKind[] {
  const out: EditKind[] = []
  for (const op of flattenEdit(edit)) {const kind = editKindOf(op.path, pack); if (kind && !out.includes(kind)) out.push(kind)}
  return out
}

/** An edit session over a content pack, with the pack's key fields. */
export function createPackSession(pack: ContentPack, options: Omit<EditSessionOptions<ContentPack>, 'keys'> = {}): EditSession<ContentPack> {
  return new EditSession(pack, {...options, keys: PACK_KEYS})
}
/** `replayEditJournal` for a journal of a pack session: replays on `pack` with the pack's key fields. */
export function replayPackJournal(pack: ContentPack, journal: EditJournal, options: Omit<EditSessionOptions<ContentPack>, 'keys'> = {}): EditSession<ContentPack> {
  return replayEditJournal(pack, journal, {...options, keys: PACK_KEYS})
}

const group = (label: string, ops: readonly EditOp[]): EditOp => ops.length === 1 && ops[0].op !== 'group' ? ops[0] : {op: 'group', label, ops}
const layerPath = (layer: string): DocPath => ['regionLayers', layer]
const regionPath = (layer: string, region: string): DocPath => ['regionLayers', layer, 'regions', region]
const entityPath = (ref: string): DocPath => ['entities', ref]
function need<T>(pack: ContentPack, path: DocPath, what: string): T {
  const value = getAt(pack, path, PACK_KEYS)
  if (value === undefined) throw new RangeError(`No ${what} ${path.map(String).join('/')}`)
  return value as T
}

// Regions ------------------------------------------------------------------------------------------------------------

/** Adds a region to a layer (at `index`, default the end). */
export function addRegion(pack: ContentPack, layer: string, region: Region, index?: number): EditOp {
  need(pack, layerPath(layer), 'region layer')
  if (getAt(pack, regionPath(layer, region.id), PACK_KEYS) !== undefined) throw new RangeError(`Layer ${layer} has a region ${region.id} already`)
  return insertOp(pack, [...layerPath(layer), 'regions'], region, index, PACK_KEYS)
}
export function removeRegion(pack: ContentPack, layer: string, region: string): EditOp {
  return removeOp(pack, regionPath(layer, region), PACK_KEYS)
}
/** Sets a region's boundary as it is (for edits that keep shared borders, see `splitPackRegion` and the others of `./regionEdits`). */
export function setRegionGeometry(pack: ContentPack, layer: string, region: string, geometry: Polygon | MultiPolygon): EditOp {
  need(pack, regionPath(layer, region), 'region')
  return setOp(pack, [...regionPath(layer, region), 'geometry'], geometry, PACK_KEYS)
}

// Points and lines: places of entities --------------------------------------------------------------------------------

function addPlace(pack: ContentPack, ref: string, place: ContentEntity['places'] extends (infer P)[] | undefined ? P : never): EditOp {
  need(pack, entityPath(ref), 'entity')
  return insertOp(pack, [...entityPath(ref), 'places'], place, undefined, PACK_KEYS)
}
/** Adds a point (a place at `position`) to an entity. */
export function addPoint(pack: ContentPack, ref: string, position: LonLat, place: Omit<PlaceRef, 'kind' | 'position' | 'geometry'> & {time?: AgeInterval; claims?: string[]} = {}): EditOp {
  return addPlace(pack, ref, {kind: 'place', position: [position[0], position[1]], ...place})
}
/** Moves the anchor of an entity's place (its point, or where its line's label goes). */
export function movePoint(pack: ContentPack, ref: string, place: number, position: LonLat): EditOp {
  need(pack, [...entityPath(ref), 'places', place], 'place')
  return setOp(pack, [...entityPath(ref), 'places', place, 'position'], [position[0], position[1]], PACK_KEYS)
}
/** Adds a line (a place with a LineString; its anchor `position` defaults to the first vertex) to an entity. */
export function addLine(pack: ContentPack, ref: string, coordinates: readonly Position[], place: Omit<PlaceRef, 'kind' | 'position' | 'geometry'> & {position?: LonLat; time?: AgeInterval; claims?: string[]} = {}): EditOp {
  if (coordinates.length < 2) throw new RangeError('A line needs two vertices')
  const geometry: LineString = {type: 'LineString', coordinates: coordinates.map(p => [p[0], p[1]])}
  const {position, ...rest} = place
  return addPlace(pack, ref, {kind: 'place', position: position ?? [coordinates[0][0], coordinates[0][1]], geometry, ...rest})
}
/** Replaces the vertices of an entity's line. */
export function setLineCoordinates(pack: ContentPack, ref: string, place: number, coordinates: readonly Position[]): EditOp {
  const found = need<PlaceRef>(pack, [...entityPath(ref), 'places', place], 'place')
  if (found.geometry?.type !== 'LineString') throw new RangeError(`Place ${place} of ${ref} is not a LineString`)
  if (coordinates.length < 2) throw new RangeError('A line needs two vertices')
  return setOp(pack, [...entityPath(ref), 'places', place, 'geometry', 'coordinates'], coordinates.map(p => [p[0], p[1]]), PACK_KEYS)
}
export function removePlace(pack: ContentPack, ref: string, place: number): EditOp {
  const places = need<unknown[]>(pack, [...entityPath(ref), 'places'], 'places of')
  // The last place goes with its list, so that undo gives back a pack without one.
  if (places.length === 1 && place === 0) return setOp(pack, [...entityPath(ref), 'places'], undefined, PACK_KEYS)
  return removeOp(pack, [...entityPath(ref), 'places', place], PACK_KEYS)
}

// Labels ------------------------------------------------------------------------------------------------------------

/** What a label belongs to: an entity's name, an event's title, a region's name, a layer's title or a place's label. */
export type LabelTarget = {entity: string} | {event: string} | {region: readonly [layer: string, region: string]} | {layer: string} | {place: readonly [ref: string, index: number]}
function labelPath(target: LabelTarget): DocPath {
  if ('entity' in target) return [...entityPath(target.entity), 'name']
  if ('event' in target) return ['events', target.event, 'title']
  if ('region' in target) return [...regionPath(target.region[0], target.region[1]), 'name']
  if ('layer' in target) return [...layerPath(target.layer), 'title']
  return [...entityPath(target.place[0]), 'places', target.place[1], 'label']
}
/**
 * Sets a label's text in one language. English is required by `LocalizedText`: a label that has none yet takes the
 * text in English too. An empty text removes the language (not English).
 */
export function setLabel(pack: ContentPack, target: LabelTarget, text: string, language: keyof LocalizedText = 'en'): EditOp {
  const path = labelPath(target)
  const owner = getAt(pack, path.slice(0, -1), PACK_KEYS)
  if (owner === undefined) throw new RangeError(`No ${path.slice(0, -1).map(String).join('/')}`)
  const current = getAt(pack, path, PACK_KEYS) as LocalizedText | undefined
  if (!current) {
    if (!text) throw new RangeError('A new label needs a text')
    return setOp(pack, path, language === 'en' ? {en: text} : {en: text, [language]: text}, PACK_KEYS)
  }
  if (!text) {
    if (language === 'en') throw new RangeError('The English text of a label cannot be removed')
    return setOp(pack, [...path, language], undefined, PACK_KEYS)
  }
  return setOp(pack, [...path, language], text, PACK_KEYS)
}

// Relations ---------------------------------------------------------------------------------------------------------

export function addRelation(pack: ContentPack, relation: ContentRelation, index?: number): EditOp {
  if (getAt(pack, ['relations', relation.id], PACK_KEYS) !== undefined) throw new RangeError(`A relation ${relation.id} exists already`)
  return insertOp(pack, ['relations'], relation, index, PACK_KEYS)
}
export function removeRelation(pack: ContentPack, id: string): EditOp {
  return removeOp(pack, ['relations', id], PACK_KEYS)
}
/** Changes a relation's type or ends. */
export function setRelation(pack: ContentPack, id: string, change: Partial<Pick<ContentRelation, 'type' | 'from' | 'to'>>): EditOp {
  need(pack, ['relations', id], 'relation')
  return group('relation', (['type', 'from', 'to'] as const).filter(k => change[k] !== undefined).map(k => setOp(pack, ['relations', id, k], change[k], PACK_KEYS)))
}

// Timeline ----------------------------------------------------------------------------------------------------------

export function addTimelineEntry(pack: ContentPack, event: ContentEvent, index?: number): EditOp {
  if (getAt(pack, ['events', event.id], PACK_KEYS) !== undefined) throw new RangeError(`An event ${event.id} exists already`)
  return insertOp(pack, ['events'], event, index, PACK_KEYS)
}
export function removeTimelineEntry(pack: ContentPack, id: string): EditOp {
  return removeOp(pack, ['events', id], PACK_KEYS)
}
/** What has a time: an event, an entity, a relation or a region assignment. */
export type TimeTarget = {event: string} | {entity: string} | {relation: string} | {assignment: string}
/** Sets (or, with undefined, removes) the time of an item. An event's time cannot be removed. */
export function setTime(pack: ContentPack, target: TimeTarget, time: AgeInterval | undefined): EditOp {
  const path: DocPath = 'event' in target ? ['events', target.event] : 'entity' in target ? entityPath(target.entity) : 'relation' in target ? ['relations', target.relation] : ['regionAssignments', target.assignment]
  need(pack, path, 'item')
  if (!time && ('event' in target || 'assignment' in target)) throw new RangeError('An event or assignment needs a time')
  if (time && !(time.older >= time.younger)) throw new RangeError('older must not be younger than younger')
  return setOp(pack, [...path, 'time'], time, PACK_KEYS)
}
/** Adds a region assignment (who holds a region when). */
export function addAssignment(pack: ContentPack, assignment: RegionAssignment): EditOp {
  if (getAt(pack, ['regionAssignments', assignment.id], PACK_KEYS) !== undefined) throw new RangeError(`An assignment ${assignment.id} exists already`)
  return insertOp(pack, ['regionAssignments'], assignment, undefined, PACK_KEYS)
}

// Generic and provenance --------------------------------------------------------------------------------------------

/** Sets any field of the pack (undefined removes it). */
export function setPackField(pack: ContentPack, path: DocPath, value: unknown): EditOp {
  return setOp(pack, path, value, PACK_KEYS)
}

/** The item a path of a pack is in (an entity, event, relation, region layer or region) and the field within it. */
export function provenanceItemOf(path: DocPath): {item: DocPath; field: string} | undefined {
  const [collection] = path
  let depth = 0
  if (collection === 'entities' || collection === 'events' || collection === 'relations') depth = 2
  else if (collection === 'regionLayers') depth = path[2] === 'regions' && path.length >= 4 ? 4 : 2
  if (!depth || path.length < depth) return undefined
  return {item: path.slice(0, depth), field: path.slice(depth).map(String).join('.')}
}

/**
 * The edit with the provenance of what it changes recorded: `stamp` on each field it sets (by the field's dotted path,
 * `name.zh`) of an entity, event, relation, region layer or region, and as the item's own stamp on each item it adds.
 * Removed items and fields get none. A group of the edit and the provenance edits, undone as one.
 */
export function withProvenance(pack: ContentPack, edit: EditOp, stamp: ProvenanceStamp): EditOp {
  const ops = flattenEdit(edit)
  const after = applyDocOps(pack, ops, {keys: PACK_KEYS})
  const fields = new Map<string, {item: DocPath; fields: Set<string> | null}>()
  for (const op of ops) {
    const address = provenanceItemOf(op.path)
    if (address) {
      if (address.field === 'provenance' || address.field.startsWith('provenance.')) continue
      const id = address.item.map(String).join('\u0000')
      const entry = fields.get(id) ?? {item: address.item, fields: new Set<string>()}
      fields.set(id, entry)
      if (!address.field) {if (op.op === 'insert' || op.op === 'set') entry.fields = null}
      else if (entry.fields && !(op.op === 'set' && op.value === undefined)) entry.fields.add(address.field)
      continue
    }
    // A collection set whole (the first relation of a pack that had none): each of its items is added.
    if (op.op === 'set' && Array.isArray(op.value)) for (const element of op.value as {id?: unknown; ref?: unknown}[]) {
      const key = op.path.length === 1 && op.path[0] === 'entities' ? element?.ref : element?.id
      const inner = typeof key === 'string' ? provenanceItemOf([...op.path, key]) : undefined
      if (inner && inner.field === '') fields.set(inner.item.map(String).join('\u0000'), {item: inner.item, fields: null})
    }
  }
  const extra: DocOp[] = []
  let state = after
  for (const {item, fields: names} of fields.values()) {
    const current = getAt(state, item, PACK_KEYS) as {provenance?: ContentEntity['provenance']} | undefined
    if (!current) continue
    if (names && !names.size) continue
    const stamped = stampProvenance(current, stamp, names ? [...names] : undefined)
    const op = setOp(state, [...item, 'provenance'], stamped.provenance, PACK_KEYS)
    extra.push(op)
    state = applyDocOps(state, [op], {keys: PACK_KEYS})
  }
  return extra.length ? {op: 'group', ...(edit.op === 'group' && edit.label !== undefined ? {label: edit.label} : {}), ops: [edit, ...extra]} : edit
}
