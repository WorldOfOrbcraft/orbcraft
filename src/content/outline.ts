import {mergeContentPacks} from './pack'
import {CONTENT_PACK_FORMAT, type ContentPack, type SourcePointer} from './types'

export interface OutlineOptions {
  /** Entity and event summaries stay in the outline unless this is false. */
  summaries?: boolean
  /**
   * Region layers and their assignments stay unless this is false. Boundaries are usually the
   * heaviest part of a pack and travel better as `encodeRegionLayers` output.
   */
  regions?: boolean
  /**
   * The places of entities stay unless this is false. A map of the entities reads them; a list,
   * a search box and a time axis do not, and on a pack of places with histories they are the
   * larger half of the entities.
   */
  places?: boolean
  /**
   * Relations stay unless this is false. Without them the outline cannot say what an item is
   * related to: `fillContentOutline` brings the relations of the chunks it is given.
   */
  relations?: boolean
  /**
   * With true, the datings of events and entities (other published years, side by side) stay, without their claims,
   * so that a chronicle can show disputed years from the outline. They name no evidence there: the full item does.
   * Default false, which leaves them out as before.
   */
  datings?: boolean
  /**
   * 0.19.0: with true, where in a source each entity and name record is found stays in the
   * outline although its claims go: the located links (`ClaimLink.locator`) of the claims an
   * entity names (its own, its places') are added to its `cites`, those of a name record's claims
   * to the record's `cites` (each pointer once, after the item's own). A names-only site shows
   * its one-line "where in the source" from the outline. Default false.
   *
   * Either way, the sources that `cites` point at stay in the outline (pointers, not evidence).
   */
  locators?: boolean
}

type Fields = Record<string, unknown>
/** Own data property, also for a `__proto__` key (as JSON parsing creates it). */
function put(target: Fields, key: string, value: unknown) {
  if (key === '__proto__') Object.defineProperty(target, key, {value, enumerable: true, writable: true, configurable: true})
  else target[key] = value
}
/** A shallow copy without the named fields; other fields keep their order and their values (shared, not copied). */
function without<T extends object>(item: T, omit: readonly string[]): T {
  const out: Fields = {}
  for (const key of Object.keys(item)) if (!omit.includes(key)) put(out, key, (item as Fields)[key])
  return out as T
}
/** The copy with an empty `claims` list where the item had one. */
function unclaimed<T extends object>(item: T, omit: readonly string[] = []): T {
  const out = without(item, omit)
  if ('claims' in item) (out as Fields).claims = []
  return out
}
const bare = <T extends object>(items: readonly T[] | undefined): T[] | undefined => items?.map(item => 'claims' in item ? without(item, ['claims']) : item)
/**
 * 0.17.0: an item whose `placement` names claims or a note, with the placement reduced to its
 * basis (an outline keeps how a thing was placed, not the evidence for it). Others as they are.
 */
function placed<T extends {placement?: import('./types').Placement}>(item: T): T {
  const placement = item.placement
  if (!placement || (placement.claims === undefined && placement.note === undefined)) return item
  const out = without(item, [])
  out.placement = {basis: placement.basis}
  return out
}
const placedAll = <T extends {placement?: import('./types').Placement}>(items: readonly T[] | undefined): T[] | undefined => {
  if (!items?.some(item => item.placement)) return items as T[] | undefined
  return items.map(placed)
}

/**
 * The outline of a pack: every item as a list, a search box, a map or a time axis needs it,
 * without its evidence and long text. Left out are the sources and claims, every reference to
 * them (each `claims` list is emptied), what cannot stand without them (datings, measures,
 * recovery and causes of events; datings stay with `datings: true`), entity `body`, the notes of name records and relation
 * `explanation`. Names, aliases, name records (text, language, standing and edition),
 * summaries, types, times, places, regions, attributes, participants, phases, outcomes, routes,
 * lineage nodes, frames, scales and ephemeris references stay.
 *
 * The outline is marked (`outline.of` names the pack) and is itself a pack: it passes
 * `validateContentPack` when the pack does, with the rules that demand evidence waived. The
 * options leave out more for a first view that does not read it (summaries, regions, the places
 * of entities, relations); what is left out comes back with the full items. Ship it
 * with the first view and fetch the full items on demand, as chunks of `splitContentPack`
 * located through `contentPackManifest`, then combine them with `fillContentOutline`. An
 * outline shows that something exists, never how well it is supported: load the full item
 * before showing evidence. The pack is not modified; kept values are shared with it.
 */
export function outlineContentPack(pack: ContentPack, options: OutlineOptions = {}): ContentPack {
  const summary = options.summaries === false ? ['summary'] : []
  const places = options.places === false ? ['places'] : []
  const datings = options.datings ? [] : ['datings']
  const out: ContentPack = {
    format: CONTENT_PACK_FORMAT, id: `${pack.outline?.of ?? pack.id}#outline`, version: pack.version, producer: pack.producer, generatedAt: pack.generatedAt,
    ...(pack.license !== undefined ? {license: pack.license} : {}), ...(pack.title !== undefined ? {title: pack.title} : {}),
    ...(pack.timeAxis !== undefined ? {timeAxis: pack.timeAxis} : {}), ...(pack.world !== undefined ? {world: pack.world} : {}),
    ...(pack.textPolicy !== undefined ? {textPolicy: pack.textPolicy} : {}),
    outline: {of: pack.outline?.of ?? pack.id},
    sources: [], claims: [],
  }
  if (pack.events) out.events = pack.events.map(event => {
    const item = unclaimed(event, [...datings, 'measures', 'causes', 'recovery', ...summary])
    if (event.datings && !datings.length) item.datings = event.datings.map(dating => unclaimed(dating))
    if (event.phases) item.phases = event.phases.map(phase => phase.measures ? without(phase, ['measures']) : phase)
    if (event.participants) item.participants = bare(event.participants)
    if (event.outcome?.claims) item.outcome = without(event.outcome, ['claims'])
    if (event.placement) item.placement = placed(event).placement
    return item
  })
  if (pack.dispersals) out.dispersals = pack.dispersals.map(dispersal => {
    const item = unclaimed(dispersal)
    item.legs = dispersal.legs.map(leg => {
      const out = unclaimed(leg)
      if (leg.from.placement || leg.to.placement || leg.via?.some(v => v.placement)) {out.from = placed(leg.from); out.to = placed(leg.to); if (leg.via) out.via = placedAll(leg.via)}
      return out
    })
    return item
  })
  if (pack.trees) out.trees = pack.trees.map(tree => {
    const item = without(tree, [])
    item.nodes = tree.nodes.map(node => unclaimed(node))
    if (tree.alternatives) item.alternatives = tree.alternatives.map(alternative => unclaimed(alternative))
    return item
  })
  if (pack.scales) out.scales = pack.scales.slice()
  if (pack.entities) out.entities = pack.entities.map(entity => {
    const item = unclaimed(entity, ['body', ...datings, ...summary, ...places])
    if (entity.datings && !datings.length) item.datings = entity.datings.map(dating => unclaimed(dating))
    if (entity.places && options.places !== false) item.places = placedAll(bare(entity.places))
    if (entity.names) item.names = entity.names.map(name => unclaimed(name, ['note']))
    return item
  })
  if (out.entities && (options.locators || pack.entities?.some(e => e.cites || e.names?.some(n => n.cites)))) citeSources(pack, out, options.locators === true)
  if (pack.relations && options.relations !== false) out.relations = pack.relations.map(relation => unclaimed(relation, ['explanation']))
  if (pack.frames) out.frames = bare(pack.frames)
  if (pack.ephemerides) out.ephemerides = pack.ephemerides.map(ephemeris => unclaimed(ephemeris))
  if (options.regions !== false) {
    if (pack.regionLayers) out.regionLayers = pack.regionLayers.map(layer => {
      const item = unclaimed(layer)
      if (layer.placement) item.placement = placed(layer).placement
      item.regions = placedAll(bare(layer.regions))!
      return item
    })
    if (pack.regionAssignments) out.regionAssignments = pack.regionAssignments.map(assignment => unclaimed(assignment))
  }
  return out
}

/**
 * 0.19.0: adds the located links of the claims of each entity and name record to their `cites`
 * (with `locators`), and keeps the sources that the outline's `cites` point at.
 */
function citeSources(pack: ContentPack, out: ContentPack, locators: boolean) {
  const claims = locators ? new Map((pack.claims ?? []).map(c => [c.id, c])) : undefined
  const cited = new Set<string>()
  // Own pointers, then those of the claims, each source and locator once; the own list when nothing is added.
  const cites = (own: SourcePointer[] | undefined, ids: readonly string[]) => {
    let list = own
    if (claims) {
      const seen = new Set(own?.map(p => p.source + JSON.stringify(p.locator)))
      for (const id of ids) for (const {sourceId, locator} of claims.get(id)?.links ?? []) {
        if (locator && !seen.has(sourceId + JSON.stringify(locator))) {seen.add(sourceId + JSON.stringify(locator)); (list = list === own ? [...own ?? []] : list)!.push({source: sourceId, locator})}
      }
    }
    for (const p of list ?? []) cited.add(p.source)
    return list
  }
  out.entities = out.entities!.map((item, k) => {
    const entity = pack.entities![k]
    const own = cites(entity.cites, [...entity.claims, ...(entity.places ?? []).flatMap(p => p.claims ?? [])])
    const names = item.names?.map((name, i) => {const c = cites(name.cites, entity.names![i].claims); return c === name.cites ? name : {...name, cites: c}})
    return own === item.cites && names?.every((n, i) => n === item.names![i]) !== false ? item : {...item, ...(own ? {cites: own} : {}), ...(names ? {names} : {})}
  })
  if (cited.size) out.sources = (pack.sources ?? []).filter(s => cited.has(s.id))
}

const COLLECTIONS = ['sources', 'claims', 'events', 'dispersals', 'trees', 'scales', 'entities', 'relations', 'frames', 'ephemerides', 'regionLayers', 'regionAssignments'] as const
const keyOf = (name: string, item: unknown): string => name === 'entities' ? (item as {ref: string}).ref : (item as {id: string}).id

export interface FilledOutline {
  pack: ContentPack
  /** Disagreements between the chunks, and chunks of another version than the outline. */
  conflicts: string[]
  /** Items still in outline form. */
  outlined: number
}

/**
 * An outline with the full items of the given packs in place of their outline forms: the
 * chunks of `splitContentPack` fetched so far, or the whole pack. Items keep the order of the
 * outline; items the outline does not have (sources, claims, region layers it left out) follow
 * in the order of the chunks. The result carries the id and version of the outlined pack and
 * stays marked as an outline while any of its items is in outline form; with every chunk it
 * holds the items of the pack again (`comparePackContents` is empty).
 *
 * Pass the outline and all chunks fetched so far each time, not an earlier result: a result
 * does not record which of its items are full. Chunks that disagree with each other are
 * reported as by `mergeContentPacks` (the first wins), as is a chunk of the outlined pack whose
 * version differs from the outline's.
 */
export function fillContentOutline(outline: ContentPack, chunks: readonly ContentPack[]): FilledOutline {
  const of = outline.outline?.of ?? outline.id
  const header: ContentPack = {
    format: CONTENT_PACK_FORMAT, id: outline.id, version: outline.version, producer: outline.producer, generatedAt: outline.generatedAt,
    ...(outline.timeAxis !== undefined ? {timeAxis: outline.timeAxis} : {}), ...(outline.world !== undefined ? {world: outline.world} : {}),
    ...(outline.textPolicy !== undefined ? {textPolicy: outline.textPolicy} : {}),
    sources: [], claims: [],
  }
  const merged = mergeContentPacks(of, [header, ...chunks], outline.generatedAt)
  const conflicts = merged.conflicts
  for (const chunk of chunks) {
    if ((chunk.id === of || chunk.id.startsWith(`${of}#`)) && chunk.version !== outline.version) conflicts.push(`version: ${chunk.id} is ${chunk.version}, the outline is ${outline.version}`)
  }
  const pack: ContentPack = {
    format: CONTENT_PACK_FORMAT, id: of, version: outline.version, producer: outline.producer, generatedAt: outline.generatedAt,
    ...(outline.license !== undefined ? {license: outline.license} : {}), ...(outline.title !== undefined ? {title: outline.title} : {}),
    ...(outline.timeAxis !== undefined ? {timeAxis: outline.timeAxis} : {}), ...(outline.world !== undefined ? {world: outline.world} : {}),
    ...(outline.textPolicy !== undefined ? {textPolicy: outline.textPolicy} : {}),
    sources: [], claims: [],
  }
  let outlined = 0
  for (const name of COLLECTIONS) {
    const base = (outline[name] ?? []) as readonly unknown[], full = (merged.pack[name] ?? []) as readonly unknown[]
    if (!base.length && !full.length) continue
    const fullAt = new Map<string, unknown>()
    for (const item of full) fullAt.set(keyOf(name, item), item)
    const seen = new Set<string>(), items: unknown[] = []
    for (const item of base) {
      const key = keyOf(name, item)
      if (seen.has(key)) continue
      seen.add(key)
      const whole = fullAt.get(key)
      if (whole !== undefined) items.push(whole)
      else {items.push(item); outlined++}
    }
    for (const item of full) if (!seen.has(keyOf(name, item))) items.push(item)
    ;(pack as unknown as Record<string, unknown[]>)[name] = items
  }
  if (outlined) pack.outline = {of}
  return {pack, conflicts, outlined}
}
