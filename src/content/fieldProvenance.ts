import type {Confidence, ContentPack, LocalizedText, Provenance, ProvenanceStamp} from './types'

/**
 * Provenance of items and fields (0.49, `Provenance`): where an entity, event, relation, region layer or region, or one
 * of their fields, comes from, when, how firmly held and recorded by whom. Plain data on the item; these functions
 * read it, write it without changing their input, and check it.
 */

type WithProvenance = {provenance?: Provenance}
const CONFIDENCE_RANK: Readonly<Record<Confidence, number>> = {contested: 0, low: 1, medium: 2, high: 3}
/** Confidence levels from the weakest. */
export const PROVENANCE_CONFIDENCES: readonly Confidence[] = ['contested', 'low', 'medium', 'high']
/** Words for the levels, for badges. */
export const PROVENANCE_CONFIDENCE_LABELS: Readonly<Record<Confidence, LocalizedText>> = {
  high: {en: 'high confidence', zh: '可信度高'}, medium: {en: 'medium confidence', zh: '可信度中'},
  low: {en: 'low confidence', zh: '可信度低'}, contested: {en: 'contested', zh: '有争议'},
}
/** A confidence as a number to compare (contested 0 … high 3), -1 when there is none or it is not a known level. */
export function provenanceRank(confidence: string | undefined): number {
  return confidence !== undefined && Object.prototype.hasOwnProperty.call(CONFIDENCE_RANK, confidence) ? CONFIDENCE_RANK[confidence as Confidence] : -1
}

const STAMP_KEYS = ['source', 'date', 'confidence', 'by', 'note'] as const
function merge(under: ProvenanceStamp | undefined, over: ProvenanceStamp | undefined): ProvenanceStamp | undefined {
  if (!under) return over && {...over}
  if (!over) return pick(under)
  const out: ProvenanceStamp = pick(under)
  for (const key of STAMP_KEYS) if (over[key] !== undefined) (out as Record<string, unknown>)[key] = over[key]
  return out
}
function pick(stamp: ProvenanceStamp): ProvenanceStamp {
  const out: ProvenanceStamp = {}
  for (const key of STAMP_KEYS) if (stamp[key] !== undefined) (out as Record<string, unknown>)[key] = stamp[key]
  return out
}
function empty(stamp: ProvenanceStamp | undefined) {return !stamp || STAMP_KEYS.every(key => stamp[key] === undefined)}

/**
 * The provenance of an item (`field` left out) or of one of its fields: the stamp of the longest path listed in
 * `provenance.fields` that is the field or holds it (`name.zh` falls back to `name`), over the item's own stamp, value
 * by value. Undefined when nothing is recorded.
 */
export function provenanceOf(item: unknown, field?: string): ProvenanceStamp | undefined {
  const provenance = typeof item === 'object' && item !== null ? (item as WithProvenance).provenance : undefined
  if (!provenance || typeof provenance !== 'object') return undefined
  const own = empty(provenance) ? undefined : provenance
  if (field === undefined || !provenance.fields) return own && pick(own)
  let path = field
  for (;;) {
    const stamp = Object.prototype.hasOwnProperty.call(provenance.fields, path) ? provenance.fields[path] : undefined
    if (stamp) return merge(own, stamp)
    const dot = path.lastIndexOf('.')
    if (dot < 0) return own && pick(own)
    path = path.slice(0, dot)
  }
}

/** The fields of an item that have a stamp of their own, sorted. */
export function provenanceFields(item: WithProvenance): string[] {
  return Object.keys(item.provenance?.fields ?? {}).sort()
}

/**
 * The item with `stamp` recorded for `fields` (paths in the item, dotted), or for the item itself when `fields` is
 * left out. A field's stamp replaces the one it had; the stamps of its sub-fields are dropped, since they described
 * values it replaces. The input is not changed.
 */
export function stampProvenance<T extends WithProvenance>(item: T, stamp: ProvenanceStamp, fields?: readonly string[]): T {
  const prior = item.provenance ?? {}
  if (!fields) {
    const {fields: kept} = prior
    return {...item, provenance: {...pick(stamp), ...(kept ? {fields: kept} : {})}}
  }
  const next: Record<string, ProvenanceStamp> = {...prior.fields}
  for (const field of fields) {
    for (const key of Object.keys(next)) if (key.startsWith(field + '.')) delete next[key]
    next[field] = pick(stamp)
  }
  return {...item, provenance: {...prior, fields: next}}
}

const DATE = /^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01])(T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d+)?)?(Z|[+-]([01]\d|2[0-3]):?[0-5]\d)?)?)?)?$/
/** Whether a text is a provenance date: an ISO 8601 year, month, day, or day and time. */
export function isProvenanceDate(text: unknown): text is string {
  if (typeof text !== 'string' || !DATE.test(text)) return false
  if (text.length < 10) return true
  const [y, m, d] = text.slice(0, 10).split('-').map(Number)
  return d <= new Date(Date.UTC(y, m, 0)).getUTCDate()
}

interface Problem {path: string; message: string}
function stampProblems(path: string, stamp: unknown, sources: ReadonlySet<string>, out: Problem[]) {
  if (typeof stamp !== 'object' || stamp === null || Array.isArray(stamp)) {out.push({path, message: 'provenance must be an object'}); return}
  const s = stamp as ProvenanceStamp
  if (s.source !== undefined && !sources.has(s.source)) out.push({path, message: `unknown source ${s.source}`})
  if (s.date !== undefined && !isProvenanceDate(s.date)) out.push({path, message: `date ${String(s.date)} is not an ISO 8601 date`})
  if (s.confidence !== undefined && provenanceRank(s.confidence) < 0) out.push({path, message: `unknown confidence ${String(s.confidence)}`})
  if (s.by !== undefined && typeof s.by !== 'string') out.push({path, message: 'by must be a string'})
}
/**
 * Checks the provenance of every item that has one: known sources, ISO dates, known confidence levels, and field
 * stamps whose first key is a field of the item. Part of `validateContentPack`; a pack without provenance has none.
 */
export function provenanceProblems(pack: ContentPack): Problem[] {
  const out: Problem[] = []
  let sources: Set<string> | undefined
  const check = (path: string, item: {provenance?: Provenance} & object) => {
    const provenance = item.provenance
    if (provenance === undefined) return
    sources ??= new Set(pack.sources.map(s => s.id))
    stampProblems(`${path}/provenance`, provenance, sources, out)
    const fields = provenance?.fields
    if (fields === undefined) return
    if (typeof fields !== 'object' || fields === null || Array.isArray(fields)) {out.push({path: `${path}/provenance`, message: 'fields must be an object'}); return}
    for (const [field, stamp] of Object.entries(fields)) {
      stampProblems(`${path}/provenance/fields/${field}`, stamp, sources, out)
      const head = field.split('.')[0]
      if (!head || head === 'provenance') out.push({path: `${path}/provenance/fields/${field}`, message: 'not a field of the item'})
      else if (!Object.prototype.hasOwnProperty.call(item, head)) out.push({path: `${path}/provenance/fields/${field}`, message: `the item has no field ${head}`})
    }
  }
  for (const entity of pack.entities ?? []) check(`entities/${entity.ref}`, entity)
  for (const event of pack.events ?? []) check(`events/${event.id}`, event)
  for (const relation of pack.relations ?? []) check(`relations/${relation.id}`, relation)
  for (const layer of pack.regionLayers ?? []) {
    check(`regionLayers/${layer.id}`, layer)
    for (const region of layer.regions) check(`regionLayers/${layer.id}/regions/${region.id}`, region)
  }
  return out
}
