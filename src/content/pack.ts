import {sha256Hex} from '../data/sha256'
import {checkLeg} from './dispersal'
import {checkLineage} from './lineage'
import {LANGUAGE_TAG, NAME_STANDINGS} from './names'
import {checkChronoScale} from './scale'
import {checkRegionTopology, type TopologyOptions} from './regions'
import {checkAttribute, checkRelation, entityAttributes, type ContentRegistry} from './registry'
import {dateToBP, timeSystemOf} from './calendar'
import {instantMs, convertInstant} from './timescales'
import type {WorldDefinition} from './world'
import {CONTENT_PACK_FORMAT, type AgeInterval, type Claim, type ContentPack, type SourceRecord, type WorldFrame} from './types'

export interface PackProblem {path: string; message: string}

function intervalProblems(path: string, interval: AgeInterval | undefined, problems: PackProblem[]) {
  if (!interval) return
  if (!Number.isFinite(interval.older) || !Number.isFinite(interval.younger)) problems.push({path, message: 'ages must be finite numbers'})
  else if (interval.older < interval.younger) problems.push({path, message: 'older bound is younger than younger bound'})
  for (const key of ['olderUncertainty', 'youngerUncertainty'] as const) {
    const value = interval[key]
    if (value !== undefined && !(value >= 0)) problems.push({path, message: `${key} must be non-negative`})
  }
  for (const key of ['older', 'younger'] as const) {
    const iso = interval.dates?.[key]
    if (!iso) continue
    try {
      if (Math.abs(dateToBP(iso) - interval[key]) > 0.5 / 366) problems.push({path, message: `dates.${key} ${iso} does not match the ${key} bound`})
    } catch {problems.push({path, message: `dates.${key} is not an ISO date`})}
  }
}

export interface ValidateOptions {
  /** Checks frames, types, kinds, roles, metric units and attributes against a world. */
  world?: WorldDefinition
  /** Vocabulary when no world is given. */
  registry?: ContentRegistry
  /** Topology tolerance for region layers; `false` skips topology. */
  topology?: TopologyOptions | false
}

/**
 * Structural and evidence checks: unique ids, valid intervals, every measure and leg tied to an
 * existing claim, every claim tied to an existing source, and scales and trees well formed.
 * The 0.17.0 fields (placements, citation locators, relative times, ordinal eras, realms, levels,
 * name verification, text policies) and registered field validators are checked by the validator
 * of `modelProfile` (`/content/model`) when the registry includes it; a pack that declares a text
 * policy is reported without it.
 * In an outline (`outlineContentPack`) the rules that demand evidence for a leg are waived;
 * every other rule applies. The pack is not modified.
 */
export function validateContentPack(pack: ContentPack, options: ValidateOptions = {}): PackProblem[] {
  const registry = options.world?.registry ?? options.registry
  const problems: PackProblem[] = []
  if (pack.format !== CONTENT_PACK_FORMAT) problems.push({path: 'format', message: `expected ${CONTENT_PACK_FORMAT}`})
  for (const key of ['id', 'version', 'producer', 'generatedAt'] as const) if (!pack[key]) problems.push({path: key, message: 'required'})
  const outlined = pack.outline !== undefined
  if (outlined && (typeof pack.outline !== 'object' || pack.outline === null || typeof pack.outline.of !== 'string' || !pack.outline.of)) problems.push({path: 'outline', message: 'of must name the outlined pack'})
  const unique = <T extends {id: string}>(kind: string, items: readonly T[] | undefined) => {
    const seen = new Set<string>()
    for (const item of items ?? []) {
      if (seen.has(item.id)) problems.push({path: `${kind}/${item.id}`, message: 'duplicate id'})
      seen.add(item.id)
    }
    return seen
  }
  const sources = unique('sources', pack.sources)
  const claims = unique('claims', pack.claims)
  unique('events', pack.events); unique('dispersals', pack.dispersals); unique('trees', pack.trees); unique('scales', pack.scales)
  unique('relations', pack.relations); unique('regionLayers', pack.regionLayers); unique('regionAssignments', pack.regionAssignments)
  const frames = new Map<string, WorldFrame>([...(options.world?.frames ?? []), ...(pack.frames ?? [])].map(f => [f.id, f]))
  unique('frames', pack.frames)
  if (options.world && pack.world && pack.world !== options.world.id) problems.push({path: 'world', message: `pack is for ${pack.world}, not ${options.world.id}`})
  const frameRef = (path: string, id: string | undefined) => {if (id !== undefined && frames.size && !frames.has(id)) problems.push({path, message: `unknown frame ${id}`})}
  const known = (path: string, map: ReadonlyMap<string, unknown> | undefined, id: string, what: string) => {
    if (registry && !registry.open && map && !map.has(id)) problems.push({path, message: `unknown ${what} ${id}`})
  }
  const entityTypes = new Map<string, string>()
  const typeOfEntity = (ref: string) => entityTypes.get(ref)
  for (const entity of pack.entities ?? []) {
    if (entityTypes.has(entity.ref)) problems.push({path: `entities/${entity.ref}`, message: 'duplicate ref'})
    entityTypes.set(entity.ref, entity.type)
  }
  for (const claim of pack.claims) {
    if (!claim.links.length) problems.push({path: `claims/${claim.id}`, message: 'claim has no source links'})
    for (const link of claim.links) if (!sources.has(link.sourceId)) problems.push({path: `claims/${claim.id}`, message: `unknown source ${link.sourceId}`})
    if (!claim.statement?.en) problems.push({path: `claims/${claim.id}`, message: 'statement.en is required'})
  }
  const claimRef = (path: string, id: string) => {if (!claims.has(id)) problems.push({path, message: `unknown claim ${id}`})}
  for (const event of pack.events ?? []) {
    const base = `events/${event.id}`
    intervalProblems(`${base}/time`, event.time, problems)
    event.claims.forEach(id => claimRef(base, id))
    for (const phase of event.phases ?? []) {
      intervalProblems(`${base}/phases/${phase.id}`, phase.time, problems)
      if (phase.time.older > event.time.older + (event.time.olderUncertainty ?? 0) || phase.time.younger < event.time.younger - (event.time.youngerUncertainty ?? 0))
        problems.push({path: `${base}/phases/${phase.id}`, message: 'phase lies outside the event interval'})
      for (const m of phase.measures ?? []) claimRef(`${base}/phases/${phase.id}/measures/${m.metric}`, m.claimId)
    }
    for (const m of [...(event.measures ?? []), ...(event.recovery ?? [])]) {
      claimRef(`${base}/measures/${m.metric}`, m.claimId)
      if (!m.scope?.en) problems.push({path: `${base}/measures/${m.metric}`, message: 'scope (口径) is required'})
      if (m.value === undefined && m.low === undefined && m.high === undefined) problems.push({path: `${base}/measures/${m.metric}`, message: 'measure has no value'})
      if (m.low !== undefined && m.high !== undefined && m.low > m.high) problems.push({path: `${base}/measures/${m.metric}`, message: 'low exceeds high'})
    }
    for (const cause of event.causes ?? []) for (const link of cause.claims) if (!sources.has(link.sourceId)) problems.push({path: `${base}/causes/${cause.id}`, message: `unknown source ${link.sourceId}`})
  }
  for (const dispersal of pack.dispersals ?? []) {
    const base = `dispersals/${dispersal.id}`
    dispersal.claims.forEach(id => claimRef(base, id))
    if (!dispersal.legs.length) problems.push({path: base, message: 'dispersal has no legs'})
    for (const leg of dispersal.legs) {
      intervalProblems(`${base}/legs/${leg.id}`, leg.time, problems)
      leg.claims.forEach(id => claimRef(`${base}/legs/${leg.id}`, id))
      const legFrame = frames.get(typeof leg.frame === 'object' && 'world' in leg.frame ? leg.frame.world : leg.from.frame ?? options.world?.primaryFrame ?? '')
      for (const message of checkLeg(leg, legFrame?.shape === 'plane', !outlined)) problems.push({path: `${base}/legs/${leg.id}`, message})
    }
  }
  for (const entity of pack.entities ?? []) {
    const base = `entities/${entity.ref}`
    if (!entity.name?.en) problems.push({path: base, message: 'name.en is required'})
    known(base, registry?.entityTypes, entity.type, 'entity type')
    intervalProblems(`${base}/time`, entity.time, problems)
    entity.claims.forEach(id => claimRef(base, id))
    for (const dating of entity.datings ?? []) {intervalProblems(`${base}/datings/${dating.id}`, dating.time, problems); dating.claims.forEach(id => claimRef(`${base}/datings/${dating.id}`, id))}
    for (const [i, name] of (entity.names ?? []).entries()) {
      const at = `${base}/names/${i}`
      if (typeof name.text !== 'string' || !name.text.trim()) problems.push({path: at, message: 'name text is required'})
      if (typeof name.language !== 'string' || !LANGUAGE_TAG.test(name.language)) problems.push({path: at, message: `language ${name.language} is not a language tag`})
      if (!NAME_STANDINGS.includes(name.standing)) problems.push({path: at, message: `unknown name standing ${name.standing}`})
      if (!Array.isArray(name.claims)) problems.push({path: at, message: 'claims is required'})
      else {
        name.claims.forEach(id => claimRef(at, id))
        // A name said to stand in a publication must point at it; an outline carries no evidence.
        if (!outlined && (name.standing === 'official' || name.standing === 'published') && !name.claims.length) problems.push({path: at, message: `${name.standing} name needs a claim that attests it`})
      }
    }
    for (const [i, place] of (entity.places ?? []).entries()) {
      frameRef(`${base}/places/${i}`, place.frame)
      place.claims?.forEach(id => claimRef(`${base}/places/${i}`, id))
      intervalProblems(`${base}/places/${i}/time`, place.time, problems)
      const frame = frames.get(place.frame ?? options.world?.primaryFrame ?? '')
      checkPosition(`${base}/places/${i}`, place.position, frame, problems)
    }
    if (registry) {
      const attributes = entityAttributes(registry, entity.type)
      for (const [name, definition] of Object.entries(attributes)) for (const message of checkAttribute(name, definition, entity.attributes?.[name], ref => entityTypes.get(ref), registry)) problems.push({path: base, message})
      if (!registry.open) for (const name of Object.keys(entity.attributes ?? {})) if (!(name in attributes)) problems.push({path: base, message: `attribute ${name} is not defined for ${entity.type}`})
    }
  }
  for (const relation of pack.relations ?? []) {
    const base = `relations/${relation.id}`
    relation.claims.forEach(id => claimRef(base, id))
    intervalProblems(`${base}/time`, relation.time, problems)
    if (registry) for (const message of checkRelation(registry, relation, typeOfEntity)) problems.push({path: base, message})
  }
  for (const event of pack.events ?? []) {
    const base = `events/${event.id}`
    known(base, registry?.eventKinds, event.kind, 'event kind')
    for (const p of event.participants ?? []) {known(base, registry?.roles, p.role, 'role'); p.claims?.forEach(id => claimRef(base, id))}
    for (const dating of event.datings ?? []) {intervalProblems(`${base}/datings/${dating.id}`, dating.time, problems); dating.claims.forEach(id => claimRef(`${base}/datings/${dating.id}`, id))}
    event.outcome?.claims?.forEach(id => claimRef(`${base}/outcome`, id))
    frameRef(base, event.frame)
    for (const m of event.measures ?? []) {
      const metric = registry?.metrics.get(m.metric)
      if (metric && metric.unit !== m.unit) problems.push({path: `${base}/measures/${m.metric}`, message: `unit ${m.unit} differs from the registry unit ${metric.unit}`})
    }
  }
  const layerIds = new Set((pack.regionLayers ?? []).map(l => l.id))
  const regionIds = new Map((pack.regionLayers ?? []).map(l => [l.id, new Set(l.regions.map(r => r.id))]))
  for (const layer of pack.regionLayers ?? []) {
    const base = `regionLayers/${layer.id}`
    frameRef(base, layer.frame)
    intervalProblems(`${base}/time`, layer.time, problems)
    layer.claims.forEach(id => claimRef(base, id))
    for (const region of layer.regions) region.claims?.forEach(id => claimRef(`${base}/${region.id}`, id))
    if (options.topology !== false) for (const p of checkRegionTopology(layer, options.topology || {})) problems.push({path: `${base}/${p.region}`, message: `${p.kind}: ${p.message}`})
  }
  for (const a of pack.regionAssignments ?? []) {
    const base = `regionAssignments/${a.id}`
    if (!layerIds.has(a.layer)) problems.push({path: base, message: `unknown layer ${a.layer}`})
    else if (!regionIds.get(a.layer)!.has(a.region)) problems.push({path: base, message: `unknown region ${a.region}`})
    intervalProblems(`${base}/time`, a.time, problems)
    a.claims.forEach(id => claimRef(base, id))
  }
  const ephemerides = new Map((pack.ephemerides ?? []).map(e => [e.id, e]))
  unique('ephemerides', pack.ephemerides)
  for (const e of pack.ephemerides ?? []) {
    const base = `ephemerides/${e.id}`
    const frame = frames.get(e.frame)
    if (!frame) problems.push({path: base, message: `unknown frame ${e.frame}`})
    else if (frame.shape !== 'inertial') problems.push({path: base, message: `frame ${e.frame} is not inertial`})
    if (!e.target || !e.center) problems.push({path: base, message: 'target and center are required'})
    if (!e.url && !e.file) problems.push({path: base, message: 'url or file is required'})
    try {
      if (instantMs(e.coverage.start) > instantMs(e.coverage.end)) problems.push({path: base, message: 'coverage starts after it ends'})
    } catch {problems.push({path: base, message: 'coverage bounds must be ISO instants'})}
    e.claims.forEach(id => claimRef(base, id))
  }
  for (const dispersal of pack.dispersals ?? []) for (const leg of dispersal.legs) {
    if (leg.ephemeris) {
      const path = `dispersals/${dispersal.id}/legs/${leg.id}`
      const e = ephemerides.get(leg.ephemeris)
      if (!e) problems.push({path, message: `unknown ephemeris ${leg.ephemeris}`})
      else if (leg.time.dates?.older && leg.time.dates?.younger) {
        try {
          // Day-precise leg dates overlap the coverage window (compared in UTC).
          const start = instantMs(convertInstant(e.coverage.start, e.coverage.scale, 'UTC')), end = instantMs(convertInstant(e.coverage.end, e.coverage.scale, 'UTC'))
          const from = instantMs(leg.time.dates.older), to = instantMs(leg.time.dates.younger) + 86_400_000
          if (to < start || from > end) problems.push({path, message: `leg dates fall outside the coverage of ephemeris ${e.id}`})
        } catch {/* dates before 1972 or outside the ISO range: coverage is not compared */}
      }
    }
    for (const anchor of [leg.from, leg.to, ...(leg.via ?? [])]) frameRef(`dispersals/${dispersal.id}/legs/${leg.id}`, anchor.frame)
    if (typeof leg.frame === 'object' && 'world' in leg.frame) frameRef(`dispersals/${dispersal.id}/legs/${leg.id}`, leg.frame.world)
  }
  for (const validator of registry?.validators ?? []) problems.push(...validator(pack, registry!, options))
  // 0.17.0: the fields of `/content/model` are checked by its `modelProfile`; a text policy is a
  // promise about the whole pack, so it is not left unchecked.
  if (pack.textPolicy !== undefined && !registry?.profiles.includes(MODEL_PROFILE)) problems.push({path: 'textPolicy', message: `checked only with ${MODEL_PROFILE} (modelProfile of /content/model) in the registry`})
  for (const tree of pack.trees ?? []) {
    for (const message of checkLineage(tree)) problems.push({path: `trees/${tree.id}`, message})
    for (const node of tree.nodes) node.claims.forEach(id => claimRef(`trees/${tree.id}/${node.id}`, id))
  }
  for (const scale of pack.scales ?? []) for (const message of checkChronoScale(scale)) problems.push({path: `scales/${scale.id}`, message})
  return problems
}

/** Id of the profile of `/content/model` (0.17.0) that checks the model's newer fields. */
export const MODEL_PROFILE = 'orbcraft.model'

function checkPosition(path: string, position: readonly number[], frame: WorldFrame | undefined, problems: PackProblem[]) {
  if (!Number.isFinite(position[0]) || !Number.isFinite(position[1])) {problems.push({path, message: 'position must be finite'}); return}
  if (frame?.shape === 'inertial') {problems.push({path, message: `frame ${frame.id} is inertial: reference trajectories through ephemerides, not places`}); return}
  // A schematic frame (0.17.0) has diagram units, not longitude and latitude.
  if ((frame?.shape === 'plane' || frame?.shape === 'schematic') && frame.extent) {
    const [w, s, e, n] = frame.extent
    if (position[0] < w || position[0] > e || position[1] < s || position[1] > n) problems.push({path, message: `position lies outside frame ${frame.id}`})
  } else if (frame?.shape !== 'schematic' && (Math.abs(position[1]) > 90 || Math.abs(position[0]) > 540)) problems.push({path, message: 'longitude/latitude out of range'})
}

export class ContentPackError extends Error {
  constructor(readonly problems: PackProblem[]) {
    super(`Invalid content pack: ${problems.slice(0, 5).map(p => `${p.path}: ${p.message}`).join('; ')}${problems.length > 5 ? ` (+${problems.length - 5} more)` : ''}`)
    this.name = 'ContentPackError'
  }
}
/** Parses JSON text or an object and throws `ContentPackError` when validation fails. */
export function parseContentPack(input: string | unknown, options: ValidateOptions = {}): ContentPack {
  const pack = (typeof input === 'string' ? JSON.parse(input) : input) as ContentPack
  if (!pack || typeof pack !== 'object') throw new ContentPackError([{path: '', message: 'not an object'}])
  const problems = validateContentPack(pack, options)
  if (problems.length) throw new ContentPackError(problems)
  return pack
}

/**
 * Values that `JSON.stringify` writes exactly as they are once their keys are sorted: arrays and
 * objects with the ordinary prototype and no `toJSON`. Others (dates, class instances, boxed
 * primitives) go through the generic copy.
 */
function isPlainArray(value: object): value is unknown[] {
  return Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype && typeof (value as {toJSON?: unknown}).toJSON !== 'function'
}
function isPlainObject(value: object): value is Record<string, unknown> {
  const proto = Object.getPrototypeOf(value)
  return (proto === Object.prototype || proto === null) && typeof (value as {toJSON?: unknown}).toJSON !== 'function'
}
function sortedKeys(keys: string[]): boolean {
  for (let i = 1; i < keys.length; i++) if (!(keys[i - 1] < keys[i])) return false
  return true
}
/** The generic copy: sorted keys, undefined values dropped, arrays mapped. */
function canonicalCopy(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalCopy)
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value as object).sort().filter(k => (value as Record<string, unknown>)[k] !== undefined).map(k => [k, canonicalCopy((value as Record<string, unknown>)[k])]))
  return value
}
/**
 * Same JSON text as `canonicalCopy`, but copy-on-write: a plain array or object whose keys are
 * already sorted and whose children need no change is returned as is, because `JSON.stringify`
 * writes it identically (undefined values are skipped either way). Packs written by
 * `serializeContentPack` are already canonical, so most of them are not copied at all.
 */
function canonical(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value
  if (isPlainArray(value)) {
    let out: unknown[] | undefined
    for (let i = 0; i < value.length; i++) {
      if (!(i in value)) continue
      const item = value[i], next = canonical(item)
      if (next !== item) (out ??= value.slice())[i] = next
    }
    return out ?? value
  }
  if (!isPlainObject(value)) return canonicalCopy(value)
  const keys = Object.keys(value)
  if (sortedKeys(keys)) {
    let changed = -1, next: unknown
    for (let i = 0; i < keys.length; i++) {
      const item = value[keys[i]]
      next = canonical(item)
      if (next !== item) {changed = i; break}
    }
    if (changed < 0) return value
    const out: Record<string, unknown> = {}
    for (let i = 0; i < keys.length; i++) {
      const item = value[keys[i]]
      if (item !== undefined) define(out, keys[i], i < changed ? item : i === changed ? next : canonical(item))
    }
    return out
  }
  keys.sort()
  const out: Record<string, unknown> = {}
  for (const key of keys) {
    const item = value[key]
    if (item !== undefined) define(out, key, canonical(item))
  }
  return out
}
/** Own data property, as `Object.fromEntries` creates it (also for a `__proto__` key). */
function define(target: Record<string, unknown>, key: string, value: unknown) {
  if (key === '__proto__') Object.defineProperty(target, key, {value, enumerable: true, writable: true, configurable: true})
  else target[key] = value
}
/** Stable JSON: sorted keys, undefined dropped, array order kept. Equal packs serialize equally. */
export function serializeContentPack(pack: ContentPack, indent?: number): string {
  return JSON.stringify(canonical(pack), null, indent)
}
export function contentPackDigest(pack: ContentPack): Promise<string> {
  return sha256Hex(serializeContentPack(pack))
}

/**
 * True only when two values certainly serialize to the same canonical JSON, decided by walking
 * both completely: identical strings, booleans, null and finite numbers (0 and -0 both print
 * "0"), plain arrays and plain objects with the same keys in the same order (undefined values
 * drop out on both sides). Anything else (non-finite numbers, functions, holes, dates, cycles,
 * differing values or key orders) returns false and the caller compares the serialized text, so
 * conflicts and serialization errors are exactly those of the text comparison.
 */
function sameJson(a: unknown, b: unknown, depth: number): boolean {
  if (typeof a !== 'object' || a === null) {
    if (typeof a === 'number') return typeof b === 'number' && Number.isFinite(a) && a === b
    return (typeof a === 'string' || typeof a === 'boolean' || a === null) && a === b
  }
  if (typeof b !== 'object' || b === null || depth > 200) return false
  if (isPlainArray(a)) {
    if (!isPlainArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (!(i in a) || !(i in b) || a[i] === undefined || !sameJson(a[i], b[i], depth + 1)) return false
    return true
  }
  if (!isPlainObject(a) || !isPlainObject(b)) return false
  const ka = Object.keys(a), kb = Object.keys(b)
  if (ka.length !== kb.length) return false
  for (let i = 0; i < ka.length; i++) {
    if (ka[i] !== kb[i]) return false
    const x = a[ka[i]], y = b[ka[i]]
    if (x === undefined && y === undefined) continue
    if (x === undefined || !sameJson(x, y, depth + 1)) return false
  }
  return true
}

export interface MergeResult {pack: ContentPack; conflicts: string[]}
/**
 * Merges packs from several producers for display. Items keep their ids; an id that appears
 * twice with different content is a conflict and the first pack wins. The result is marked as
 * an outline when one of the packs is; to put full items in place of their outline forms use
 * `fillContentOutline`, since here an outline item and its full item count as a conflict.
 */
export function mergeContentPacks(id: string, packs: readonly ContentPack[], generatedAt = new Date().toISOString()): MergeResult {
  const conflicts: string[] = []
  const collect = <T extends object>(kind: string, pick: (pack: ContentPack) => readonly T[] | undefined, key: (item: T) => string = item => (item as {id: string}).id) => {
    const out = new Map<string, T>()
    // The first item of an id is serialized at most once, however many packs repeat it.
    const priorText = new Map<string, string>()
    for (const pack of packs) for (const item of pick(pack) ?? []) {
      const id = key(item)
      const prior = out.get(id)
      if (!prior) out.set(id, item)
      else if (!sameJson(prior, item, 0)) {
        let text = priorText.get(id)
        if (text === undefined) priorText.set(id, text = serializeContentPack(prior as never))
        if (text !== serializeContentPack(item as never)) conflicts.push(`${kind}/${id}: ${pack.id} differs from an earlier pack`)
      }
    }
    return [...out.values()]
  }
  const axes = new Set(packs.map(p => timeSystemOf(p.timeAxis).id))
  if (axes.size > 1) conflicts.push('timeAxis: packs use different time systems')
  const worlds = new Set(packs.map(p => p.world).filter(Boolean))
  if (worlds.size > 1) conflicts.push('world: packs belong to different worlds')
  const outlines = [...new Set(packs.flatMap(p => p.outline ? [p.outline.of] : []))]
  // 0.17.0: a text policy holds for the merge only when every pack declares the same one.
  const policies = new Set(packs.map(p => p.textPolicy && serializeContentPack(p.textPolicy as never)))
  if (policies.size > 1) conflicts.push('textPolicy: packs declare different text policies')
  return {conflicts, pack: {
    format: CONTENT_PACK_FORMAT, id, version: packs.map(p => `${p.id}@${p.version}`).join('+'), producer: 'merge', generatedAt,
    ...(packs[0]?.timeAxis ? {timeAxis: packs[0].timeAxis} : {}),
    ...(outlines.length ? {outline: {of: outlines.join('+')}} : {}),
    ...(policies.size === 1 && packs[0]?.textPolicy ? {textPolicy: packs[0].textPolicy} : {}),
    sources: collect<SourceRecord>('sources', p => p.sources),
    claims: collect<Claim>('claims', p => p.claims),
    events: collect('events', p => p.events),
    dispersals: collect('dispersals', p => p.dispersals),
    trees: collect('trees', p => p.trees),
    scales: collect('scales', p => p.scales),
    entities: collect('entities', p => p.entities, e => e.ref),
    relations: collect('relations', p => p.relations),
    frames: collect('frames', p => p.frames),
    ephemerides: collect('ephemerides', p => p.ephemerides),
    regionLayers: collect('regionLayers', p => p.regionLayers),
    regionAssignments: collect('regionAssignments', p => p.regionAssignments),
  }}
}
