import {placementLabel, precisionLabel} from './model'
import {claimNatureLabel, nameVerificationLabel} from './names'
import type {ContentRegistry} from './registry'
import type {Claim, ContentEntity, ContentEvent, ContentPack, Dispersal, LocalizedText, Placement, Region, RegionLayer} from './types'

/**
 * Search facets (0.18.0, `/content/search-facets`): values to filter search results by that are not reader text —
 * how an item was placed, whether its names were checked, where its claims are found in their sources, the nature of
 * its claims. They stay out of the full-text index (a reader typing "unverified" finds no 待核 place); a site builds
 * them beside the index, saves them as JSON if it likes, and passes `facetFilter(...)` as a query's `where`.
 *
 * Extension point: a `FacetDefinition` is a name and functions from items to values; pass your own beside or instead
 * of `PROVENANCE_FACETS`. The library is not changed to add one.
 */

export const SEARCH_FACETS_FORMAT = 'orbcraft.facets/v1'

/**
 * Facet values of a pack's items, JSON-safe and compact: `refs` lists each item with a value once, in pack order;
 * `facets[name][value]` the positions in `refs` of the items that have the value, ascending.
 */
export interface SearchFacets {
  format: typeof SEARCH_FACETS_FORMAT
  refs: string[]
  facets: Record<string, Record<string, number[]>>
}
/** The refs that have a value of a facet, in pack order. */
export function facetRefs(facets: SearchFacets, facet: string, value: string): string[] {
  return (facets.facets[facet]?.[value] ?? []).map(i => facets.refs[i])
}

/** What a facet's functions get besides the item. */
export interface FacetContext {
  pack: ContentPack
  /** The pack's claims by id. */
  claim(id: string): Claim | undefined
  /** Claims whose `subject` is the ref. */
  about(ref: string): readonly Claim[]
  /**
   * The claims of an item: those it lists (its own, its places', placements' and names', its legs') and those about
   * its ref; computed once per item and shared by every facet.
   */
  claimsOf(item: ContentEntity | ContentEvent | Dispersal | RegionLayer, layer?: undefined): readonly Claim[]
  claimsOf(item: Region, layer: RegionLayer): readonly Claim[]
}
type Values = Iterable<string> | undefined
/**
 * A facet: its name and, for each kind of item it covers, the values of an item. Items are those that
 * `searchDocumentsOf` makes documents of, with the same refs (a layer or region without `ref` is
 * `regionLayers/<layer>` or `regionLayers/<layer>/<region>`). Return nothing for an item without a value.
 */
export interface FacetDefinition {
  name: string
  entity?(entity: ContentEntity, context: FacetContext): Values
  event?(event: ContentEvent, context: FacetContext): Values
  dispersal?(dispersal: Dispersal, context: FacetContext): Values
  regionLayer?(layer: RegionLayer, context: FacetContext): Values
  region?(region: Region, layer: RegionLayer, context: FacetContext): Values
}

function* bases(...placements: (Placement | undefined)[]): Generator<string> {
  for (const placement of placements) if (placement && typeof placement.basis === 'string') yield placement.basis
}
const regionRef = (layer: RegionLayer, region: Region) => region.ref ?? `regionLayers/${layer.id}/${region.id}`
const layerRef = (layer: RegionLayer) => layer.ref ?? `regionLayers/${layer.id}`
/** A facet over the claims of every item. */
function claimFacet(name: string, values: (claims: readonly Claim[]) => Values): FacetDefinition {
  return {
    name,
    entity: (e, c) => values(c.claimsOf(e)),
    event: (e, c) => values(c.claimsOf(e)),
    dispersal: (d, c) => values(c.claimsOf(d)),
    regionLayer: (l, c) => values(c.claimsOf(l)),
    region: (r, l, c) => values(c.claimsOf(r, l)),
  }
}

/** `placement`: the bases of an item's placements (a region without its own takes its layer's). */
export const placementFacet: FacetDefinition = {
  name: 'placement',
  entity: e => bases(...(e.places ?? []).flatMap(p => [p.placement, ...(p.sections ?? []).map(s => s?.placement)])),
  event: e => bases(e.placement),
  dispersal: d => bases(...d.legs.flatMap(l => [l.from, l.to, ...(l.via ?? [])].map(a => a.placement))),
  regionLayer: l => bases(l.placement),
  region: (r, l) => bases(r.placement ?? l.placement),
}
/** `verification`: the verification states of an entity's names (`verified`, `unverified`); unset names add nothing. */
export const verificationFacet: FacetDefinition = {
  name: 'verification',
  entity: e => (e.names ?? []).map(n => n.verification).filter((v): v is NonNullable<typeof v> => typeof v === 'string'),
}
/** `locator`: the locator kinds of the links of an item's claims (`book`, `game`, `page`, …; a string locator is a `note`, 0.25.0). */
export const locatorFacet: FacetDefinition = /* @__PURE__ */ claimFacet('locator', claims => claims.flatMap(c => c.links.map(l => typeof l.locator === 'string' ? 'note' : l.locator?.kind).filter((k): k is string => typeof k === 'string')))
/** `checked`: `yes` when a locator of the item's claims was checked in the source, `no` when one was listed and not checked. */
export const checkedFacet: FacetDefinition = /* @__PURE__ */ claimFacet('checked', claims => claims.flatMap(c => c.links.flatMap(l => typeof l.locator !== 'object' || l.locator.checked === undefined ? [] : [l.locator.checked ? 'yes' : 'no'])))
/** `nature`: the natures of an item's claims (`scientific`, `editorial`, `illustrative`), kept apart as the model keeps them. */
export const natureFacet: FacetDefinition = /* @__PURE__ */ claimFacet('nature', claims => claims.map(c => c.nature))
/** `realm`: `realm` for entities that are realms off the map. */
export const realmFacet: FacetDefinition = {name: 'realm', entity: e => e.realm ? ['realm'] : undefined}

function* precisions(...placements: (Placement | undefined)[]): Generator<string> {
  for (const placement of placements) if (placement && typeof placement.precision === 'string') yield placement.precision
}
/**
 * `precision` (0.20.0, optional: not in `PROVENANCE_FACETS`): how finely an item's placements
 * were placed (`city`, `country`, …; a region without its own placement takes its layer's).
 */
export const precisionFacet: FacetDefinition = {
  name: 'precision',
  entity: e => precisions(...(e.places ?? []).flatMap(p => [p.placement, ...(p.sections ?? []).map(s => s?.placement)])),
  event: e => precisions(e.placement),
  dispersal: d => precisions(...d.legs.flatMap(l => [l.from, l.to, ...(l.via ?? [])].map(a => a.placement))),
  regionLayer: l => precisions(l.placement),
  region: (r, l) => precisions(r.placement ?? l.placement),
}
function* pointed(entity: ContentEntity): Generator<string> {
  for (const p of entity.cites ?? []) if (typeof p?.source === 'string') yield p.source
  for (const n of entity.names ?? []) for (const p of n.cites ?? []) if (typeof p?.source === 'string') yield p.source
}
/**
 * `cites` (0.20.0, optional): the source ids an entity's pointers name (its own `cites` and its
 * names'), to filter by "found in this work" without putting pointers in the reader's text.
 */
export const citesFacet: FacetDefinition = {name: 'cites', entity: e => pointed(e)}
/**
 * `source` (0.20.0, optional): every source id behind an item: its claims' links and, for an
 * entity, its pointers (`cites`). Wider than `cites`; pick one of the two.
 */
export const sourceFacet: FacetDefinition = /* @__PURE__ */ (() => {
  const links = (claims: readonly Claim[]) => claims.flatMap(c => c.links.map(l => l.sourceId))
  const base = claimFacet('source', links)
  return {...base, entity: (e: ContentEntity, c: FacetContext) => [...links(c.claimsOf(e)), ...pointed(e)]}
})()

/** The provenance facets: placement, verification, locator, checked, nature, realm. */
export const PROVENANCE_FACETS: readonly FacetDefinition[] = [placementFacet, verificationFacet, locatorFacet, checkedFacet, natureFacet, realmFacet]

/** The claim ids an item lists. */
function listed(item: ContentEntity | ContentEvent | Dispersal | RegionLayer | Region): (readonly string[] | undefined)[] {
  const out: (readonly string[] | undefined)[] = [item.claims, (item as {placement?: Placement}).placement?.claims]
  const e = item as ContentEntity
  if (e.places) for (const p of e.places) out.push(p.claims, p.placement?.claims)
  if (e.names) for (const n of e.names) out.push(n.claims)
  const d = item as Dispersal
  if (Array.isArray(d.legs)) for (const l of d.legs) out.push(l.claims)
  return out
}

/**
 * Facets of a pack's items (0.18.0), by the definitions given (default `PROVENANCE_FACETS`). Refs keep pack order and
 * values the order they are first met. O(items + claims); the pack is not modified.
 */
export function searchFacetsOf(pack: ContentPack, definitions: readonly FacetDefinition[] = PROVENANCE_FACETS): SearchFacets {
  const claims = new Map<string, Claim>(), about = new Map<string, Claim[]>()
  for (const claim of pack.claims ?? []) {
    claims.set(claim.id, claim)
    const list = about.get(claim.subject)
    if (list) list.push(claim); else about.set(claim.subject, [claim])
  }
  const memo = new Map<object, readonly Claim[]>()
  const context: FacetContext = {
    pack, claim: id => claims.get(id), about: ref => about.get(ref) ?? [],
    claimsOf(item: ContentEntity | ContentEvent | Dispersal | RegionLayer | Region, layer?: RegionLayer) {
      let out = memo.get(item)
      if (out) return out
      const found = new Set<Claim>()
      for (const list of listed(item)) if (list) for (const id of list) {const claim = claims.get(id); if (claim) found.add(claim)}
      const ref = layer ? regionRef(layer, item as Region) : 'regions' in item ? layerRef(item as RegionLayer) : (item as {ref?: string}).ref
      if (ref) for (const claim of about.get(ref) ?? []) found.add(claim)
      memo.set(item, out = [...found])
      return out
    },
  }
  const refs: string[] = [], position = new Map<string, number>()
  const at = (ref: string) => {let i = position.get(ref); if (i === undefined) {position.set(ref, i = refs.length); refs.push(ref)} return i}
  const facets: SearchFacets['facets'] = {}
  for (const definition of definitions) {
    const table: Record<string, number[]> = facets[definition.name] ??= {}
    const add = (ref: string, values: Values) => {
      if (!values) return
      let i = -1
      for (const value of values) {
        const list = table[value] ??= []
        if (i < 0) i = at(ref)
        if (list[list.length - 1] !== i) list.push(i)
      }
    }
    if (definition.entity) for (const e of pack.entities ?? []) add(e.ref, definition.entity(e, context))
    if (definition.event) for (const e of pack.events ?? []) add(e.ref, definition.event(e, context))
    if (definition.dispersal) for (const d of pack.dispersals ?? []) add(d.ref, definition.dispersal(d, context))
    if (definition.regionLayer || definition.region) for (const l of pack.regionLayers ?? []) {
      if (definition.regionLayer) add(layerRef(l), definition.regionLayer(l, context))
      if (definition.region) for (const r of l.regions) add(regionRef(l, r), definition.region(r, l, context))
    }
  }
  // Refs are numbered as first met, facet after facet: renumber in pack order (the order of every items' loop).
  const order = new Map<string, number>()
  const visit = (ref: string) => {if (position.has(ref) && !order.has(ref)) order.set(ref, order.size)}
  for (const e of pack.entities ?? []) visit(e.ref)
  for (const e of pack.events ?? []) visit(e.ref)
  for (const d of pack.dispersals ?? []) visit(d.ref)
  for (const l of pack.regionLayers ?? []) {visit(layerRef(l)); for (const r of l.regions) visit(regionRef(l, r))}
  const sorted: string[] = new Array(refs.length)
  const renumber = refs.map(ref => order.get(ref)!)
  refs.forEach((ref, i) => {sorted[renumber[i]] = ref})
  for (const table of Object.values(facets)) for (const value of Object.keys(table)) table[value] = table[value].map(i => renumber[i]).sort((a, b) => a - b)
  return {format: SEARCH_FACETS_FORMAT, refs: sorted, facets}
}

/** Several facet tables as one (packs of a site): refs and values in the order given. */
export function mergeSearchFacets(...tables: readonly SearchFacets[]): SearchFacets {
  const refs: string[] = [], position = new Map<string, number>()
  const facets: SearchFacets['facets'] = {}
  for (const table of tables) {
    const map = table.refs.map(ref => {let i = position.get(ref); if (i === undefined) {position.set(ref, i = refs.length); refs.push(ref)} return i})
    for (const [name, values] of Object.entries(table.facets)) {
      const into = facets[name] ??= {}
      for (const [value, list] of Object.entries(values)) {
        const merged = new Set(into[value] ?? [])
        for (const i of list) merged.add(map[i])
        into[value] = [...merged].sort((a, b) => a - b)
      }
    }
  }
  return {format: SEARCH_FACETS_FORMAT, refs, facets}
}

/** Wanted values by facet: any of a facet's values ("or"), every facet given ("and"). An empty list or none: no condition. */
export type FacetSelection = Readonly<Record<string, readonly string[] | undefined>>

/**
 * A query's `where` for a selection (0.18.0): true for documents whose ref has, for every facet of the selection, one
 * of its wanted values. `refs` are the index's (`index.refs`) or the documents' refs in the order given to
 * `createScanSearch`. One pass over the selected refs and one Uint8Array of the documents, built here; the test
 * itself allocates nothing. A facet the table does not have matches nothing.
 */
export function facetFilter(facets: SearchFacets, refs: readonly string[], selection: FacetSelection): ((doc: number) => boolean) | undefined {
  const wanted = Object.entries(selection).filter(([, values]) => values && values.length) as [string, readonly string[]][]
  if (!wanted.length) return undefined
  // Documents of each facet ref: most refs are one document, so a second table holds only the repeats.
  const first = new Int32Array(facets.refs.length).fill(-1), more = new Map<number, number[]>()
  const position = new Map<string, number>()
  facets.refs.forEach((ref, i) => position.set(ref, i))
  refs.forEach((ref, d) => {
    const i = position.get(ref)
    if (i === undefined) return
    if (first[i] < 0) first[i] = d
    else {const list = more.get(i); if (list) list.push(d); else more.set(i, [d])}
  })
  // count[d]: the facets document d satisfies so far; each facet counts once per document.
  const count = new Uint8Array(refs.length), seen = new Int32Array(refs.length).fill(-1)
  const hit = (d: number, f: number) => {if (seen[d] !== f) {seen[d] = f; count[d]++}}
  wanted.forEach(([name, values], f) => {
    const table = facets.facets[name]
    if (table) for (const value of values) for (const i of table[value] ?? []) {
      if (first[i] >= 0) hit(first[i], f)
      const list = more.get(i)
      if (list) for (const d of list) hit(d, f)
    }
  })
  const n = wanted.length
  return doc => count[doc] === n
}

/**
 * How many of the refs have each value of each facet (0.18.0): the numbers beside filter options, for every document
 * or for the hits of a query. O(listed refs).
 */
export function facetCounts(facets: SearchFacets, refs?: Iterable<string>): Record<string, Record<string, number>> {
  let only: Uint8Array | undefined
  if (refs) {
    const position = new Map<string, number>()
    facets.refs.forEach((ref, i) => position.set(ref, i))
    only = new Uint8Array(facets.refs.length)
    for (const ref of refs) {const i = position.get(ref); if (i !== undefined) only[i] = 1}
  }
  const out: Record<string, Record<string, number>> = {}
  for (const [name, values] of Object.entries(facets.facets)) {
    const counts: Record<string, number> = out[name] = {}
    for (const [value, list] of Object.entries(values)) {
      let n = 0
      if (only) {for (const i of list) n += only[i]} else n = list.length
      counts[value] = n
    }
  }
  return out
}

/**
 * Facets of items that are not a content pack (0.26.0, ochre-atlas: a flat search index of `IndexEntry` records with a
 * `basis` each): `definitions` maps a facet name to the values of an item, `refOf` names the item as the search
 * index does. Same table as `searchFacetsOf`, so `facetFilter`, `facetCounts` and `facetOptions` read it unchanged.
 */
export function searchFacetsOfItems<T>(items: Iterable<T>, refOf: (item: T) => string, definitions: Readonly<Record<string, (item: T) => Iterable<string> | string | undefined>>): SearchFacets {
  const refs: string[] = [], facets: SearchFacets['facets'] = {}
  for (const name of Object.keys(definitions)) facets[name] = {}
  for (const item of items) {
    const ref = refOf(item)
    let at = -1
    for (const [name, values] of Object.entries(definitions)) {
      const found = values(item)
      if (found === undefined) continue
      for (const value of typeof found === 'string' ? [found] : found) {
        if (at < 0) {at = refs.length; refs.push(ref)}
        const list = facets[name][value] ??= []
        if (list[list.length - 1] !== at) list.push(at)
      }
    }
  }
  for (const name of Object.keys(facets)) if (!Object.keys(facets[name]).length) delete facets[name]
  return {format: SEARCH_FACETS_FORMAT, refs, facets}
}

/**
 * Reads a facet table that a build wrote as JSON (0.26.0, open-worlds: the search page loads it beside the index): the
 * object is checked for its format, its refs and positions within them, and returned as it is. Throws a RangeError
 * naming what is wrong, so that a table of another version is not read as this one.
 */
export function parseSearchFacets(value: unknown): SearchFacets {
  const table = (typeof value === 'string' ? JSON.parse(value) : value) as Partial<SearchFacets> | null
  if (!table || typeof table !== 'object' || table.format !== SEARCH_FACETS_FORMAT) throw new RangeError(`not a search facet table (format ${JSON.stringify((table as {format?: unknown} | null)?.format)}, expected ${SEARCH_FACETS_FORMAT})`)
  if (!Array.isArray(table.refs) || table.refs.some(ref => typeof ref !== 'string')) throw new RangeError('search facets: refs is not a list of strings')
  if (!table.facets || typeof table.facets !== 'object') throw new RangeError('search facets: facets is not an object')
  for (const [name, values] of Object.entries(table.facets)) for (const [value, list] of Object.entries(values ?? {})) {
    if (!Array.isArray(list) || list.some(i => !Number.isInteger(i) || i < 0 || i >= table.refs!.length)) throw new RangeError(`search facets: ${name}=${value} lists a position outside the ${table.refs.length} refs`)
  }
  return table as SearchFacets
}

/** A choice of a facet filter: the value, its words for a reader and how many items have it. */
export interface FacetOption {facet: string; value: string; label: string; count: number}
export interface FacetOptionsOptions {
  language?: keyof LocalizedText
  /** A profile's words (`relabel`) and added placement bases and precisions, as the labels of `./content/model` take them. */
  registry?: Pick<ContentRegistry, 'placementBases' | 'placementPrecisions' | 'relabel'>
  /** Counts for the hits of a query (`facetCounts(facets, refs)`) in place of the whole table's; values with none are left out unless `zero`. */
  counts?: Record<string, Record<string, number>>
  zero?: boolean
  /** The facets to list, in this order; default every facet of the table. */
  only?: readonly string[]
  /** Words for a facet's values (or a facet the library has none for); return undefined for the built-in. */
  labels?: Readonly<Record<string, (value: string, language: keyof LocalizedText) => string | undefined>>
}
/** The words the library has for the values of its own facets: placement (basis), precision, nature, verification. */
const FACET_LABELS: Readonly<Record<string, (value: string, language: keyof LocalizedText, registry: FacetOptionsOptions['registry']) => string>> = {
  placement: (value, language, registry) => placementLabel(value, language, registry),
  precision: (value, language, registry) => precisionLabel(value, language, registry),
  nature: (value, language, registry) => claimNatureLabel(value, language, registry),
  verification: (value, language, registry) => nameVerificationLabel(value, language, registry),
}
/**
 * The choices of a search filter (0.26.0): for each facet of the table, its values with a label in the language and a
 * count, most items first (ties by value). `placement` shows the basis' words, `nature` the claim natures',
 * `verification` the names', `precision` the placements' — a profile's `relabel` and added bases apply — and any
 * other facet its values as they are, or `labels`. Nothing is read but the table.
 */
export function facetOptions(facets: SearchFacets, options: FacetOptionsOptions = {}): FacetOption[] {
  const language = options.language ?? 'en', counts = options.counts ?? facetCounts(facets), out: FacetOption[] = []
  for (const name of options.only ?? Object.keys(facets.facets)) {
    const made: FacetOption[] = []
    for (const value of Object.keys(facets.facets[name] ?? {})) {
      const count = counts[name]?.[value] ?? 0
      if (!count && !options.zero) continue
      const label = options.labels?.[name]?.(value, language) ?? FACET_LABELS[name]?.(value, language, options.registry) ?? value
      made.push({facet: name, value, label, count})
    }
    made.sort((a, b) => b.count - a.count || (a.value < b.value ? -1 : 1))
    out.push(...made)
  }
  return out
}

/** The kinds of item a facet covers. */
export type FacetItemKind = 'entity' | 'event' | 'dispersal' | 'regionLayer' | 'region'
export interface FieldFacetOptions {
  /** The kinds of item the facet covers; default all five. */
  on?: readonly FacetItemKind[]
  /**
   * A field that has any value (a string with text, a number, a boolean, a non-empty list) gives this one value
   * instead of its own: "has an open check" from a free-text list of checks (traveller-atlas), "has a source note".
   */
  present?: string
  /** The value an item gets when it has none of the field; default nothing. */
  missing?: string
  /** The words a value is filed under: a table (a value not in it stays as it is), or a function (undefined drops the value). */
  map?: Readonly<Record<string, string>> | ((value: string) => string | undefined)
}
/** The values a path of fields reaches in an item: lists are walked, objects entered; strings, numbers and booleans are the values. */
function valuesAt(item: unknown, path: readonly string[], out: string[] = []): string[] {
  if (item === null || item === undefined) return out
  if (Array.isArray(item)) { for (const each of item) valuesAt(each, path, out); return out }
  if (path.length) { if (typeof item === 'object') valuesAt((item as Record<string, unknown>)[path[0]], path.slice(1), out); return out }
  if (typeof item === 'string') { if (item.trim()) out.push(item) } else if (typeof item === 'number' || typeof item === 'boolean') out.push(String(item))
  return out
}
/**
 * A facet over a field of the site's own (0.26.0, traveller-atlas and scp-atlas: their verification notes are text
 * records, their placement is a precision without a basis — fields the built-in facets do not read). `field` is a
 * dot path into the item (`verification`, `names.verification`, `x.checks`; lists are walked) or a function of the item
 * returning a value, a list of values or nothing; the facet then takes part in `searchFacetsOf`, `facetFilter`,
 * `facetCounts` and `facetOptions` as the built-in ones do. A region reads its own field, a layer its own: write the
 * function to fall back (`(item, kind) => …`).
 *
 * ```ts
 * searchFacetsOf(pack, [...PROVENANCE_FACETS, fieldFacet('checks', 'openChecks', {present: 'open', missing: 'none'}),
 *   fieldFacet('basis', place => place.placement?.basis ?? 'unstated', {on: ['entity']})])
 * ```
 */
export function fieldFacet(name: string, field: string | ((item: ContentEntity | ContentEvent | Dispersal | RegionLayer | Region, kind: FacetItemKind) => unknown), options: FieldFacetOptions = {}): FacetDefinition {
  const path = typeof field === 'string' ? field.split('.') : null
  const map = options.map
  const values = (item: ContentEntity | ContentEvent | Dispersal | RegionLayer | Region, kind: FacetItemKind): Values => {
    const found = path ? valuesAt(item, path) : valuesAt(field instanceof Function ? field(item, kind) : undefined, [])
    if (!found.length) return options.missing === undefined ? undefined : [options.missing]
    if (options.present !== undefined) return [options.present]
    if (!map) return found
    const out: string[] = []
    for (const value of found) {
      const mapped = typeof map === 'function' ? map(value) : map[value] ?? value
      if (mapped !== undefined) out.push(mapped)
    }
    return out
  }
  const on = new Set<FacetItemKind>(options.on ?? ['entity', 'event', 'dispersal', 'regionLayer', 'region'])
  const definition: {-readonly [K in keyof FacetDefinition]: FacetDefinition[K]} = {name}
  if (on.has('entity')) definition.entity = entity => values(entity, 'entity')
  if (on.has('event')) definition.event = event => values(event, 'event')
  if (on.has('dispersal')) definition.dispersal = dispersal => values(dispersal, 'dispersal')
  if (on.has('regionLayer')) definition.regionLayer = layer => values(layer, 'regionLayer')
  if (on.has('region')) definition.region = region => values(region, 'region')
  return definition
}
