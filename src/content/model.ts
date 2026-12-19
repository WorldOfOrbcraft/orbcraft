import {localizedOptional} from './evidence'
import {localeNumber} from './numberFormat'
import {citationLocator, locatorField, locatorKind, locatorProblems, placementBasis, placementPrecision, PLACEMENT_PRECISIONS, textPolicyProblems} from './provenance'
import {eraAt, timeSystemOf} from './calendar'
import {nestingTree, type NestNode} from './frames'
import {MODEL_PROFILE, type PackProblem} from './packCheck'
import type {AuditCoverage, AuditRule} from './audit'
import type {ContentProfile, ContentRegistry, FieldValidator} from './registry'
import type {WorldDefinition} from './world'
import type {
  AgeInterval, CitationLocatorInput, Claim, NameRecord, NameStanding, NameVerification, ContentEntity, ContentPack, ContentRef, LocalizedText, OrdinalCalendar, Placement, PlaceGeometry, PlaceRef, PlaceSection, Region, RegionLayer, RelativeTime, SourcePointer, SourceRecord, WorldFrame,
} from './types'
import {relabelDefinition, type PlacementBasisDefinition, type PlacementPrecisionDefinition} from './registry'

export {
  PLACEMENT_BASES, LOCATOR_KINDS, NAMES_ONLY_MAX_LINE, placementBasis, locatorKind, locatorField, locatorProblems, textPolicyProblems, citationLocator, readsLikeSentence,
  PLACEMENT_PRECISIONS, placementPrecision,
} from './provenance'
export {MODEL_PROFILE}

/**
 * `/content/model` (0.17.0): the provenance, time and nesting fields of the content model. The
 * fields are types of `/content` (`Placement`, `CitationLocator`, `PackTextPolicy`,
 * `RelativeTime`, ordinal calendars, `RealmInfo`, `PlaceLevel`, `NameRecord.verification`,
 * schematic frames), and outlines, chunks, merges and the audit's reference checks carry them;
 * this entry checks them (`modelProblems`, `modelProfile`, `modelRules`), resolves, formats and
 * arranges them. A site that does not use them pays nothing for this entry. Nothing here
 * modifies its input.
 *
 * Extension points, all without changing the library: placement bases and locator kinds
 * (`ContentProfile.placementBases`, `.locatorKinds`, with their own `format`), field validators
 * (`ContentProfile.fieldValidators`, run by `modelProblems`), audit rules (`AuditRule`, in
 * `AuditOptions.rules` or `ContentProfile.auditRules`), and any `PackValidator`.
 */

export type {NestNode}
type Lang = keyof LocalizedText

// ---------------------------------------------------------------------------------------------
// Validation and audit

const PRECISION_IDS = ['site', 'city', 'county', 'region', 'country', 'sea', 'continent']
const near = (a: number, b: number) => a === b || Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b))

/**
 * Problems with the 0.17.0 fields of a pack, beside `validateContentPack`'s: text policy,
 * placements (known basis; a scientific basis only in a measured frame; only schematic ones in
 * schematic frames; their claims exist), citation locators (by kind), name verification, ordinal
 * calendars and intervals, relative times (well formed; bounds equal to their resolution when
 * the anchor is in the pack), realms (their places off the map frames), place levels, and the
 * registry's field validators. `world` adds its frames and primary frame. The pack is not modified.
 */
export function modelProblems(pack: ContentPack, options: {registry?: ContentRegistry; world?: WorldDefinition} = {}): PackProblem[] {
  const registry = options.registry ?? options.world?.registry
  const problems: PackProblem[] = []
  const frames = new Map<string, WorldFrame>([...(options.world?.frames ?? []), ...(pack.frames ?? [])].map(f => [f.id, f]))
  const frameOf = (id: string | undefined) => frames.get(id ?? options.world?.primaryFrame ?? '')
  const claimIds = new Set((pack.claims ?? []).map(c => c.id))
  if (pack.textPolicy !== undefined) problems.push(...textPolicyProblems(pack))
  for (const claim of pack.claims ?? []) for (const link of claim.links ?? []) if (link.locator !== undefined) {
    for (const message of locatorProblems(link.locator, registry)) problems.push({path: `claims/${claim.id}`, message})
  }
  let ordinals: OrdinalCalendar[] | undefined
  for (const calendar of timeSystemOf(pack.timeAxis).calendars) if (calendar.kind === 'ordinal') {
    (ordinals ??= []).push(calendar)
    for (const message of checkOrdinalCalendar(calendar)) problems.push({path: 'timeAxis', message})
  }
  let anchors: Map<string, AgeInterval | undefined> | undefined
  const interval = (path: string, value: AgeInterval | undefined) => {
    if (!value) return
    if (value.basis === 'ordinal') {
      if (!ordinals) problems.push({path, message: 'an ordinal interval needs an ordinal calendar in the time system'})
      else for (const bound of [value.older, value.younger]) if (!ordinals.some(calendar => eraAt(calendar, bound))) problems.push({path, message: `${bound} lies in no era of an ordinal calendar`})
    }
    if (value.relative === undefined && value.relativeOlder === undefined && value.relativeYounger === undefined) return
    if (value.relative !== undefined && (value.relativeOlder !== undefined || value.relativeYounger !== undefined)) {
      problems.push({path, message: 'relative states the whole interval; relativeOlder and relativeYounger cannot go with it'})
      return
    }
    let missing = false, malformed = false
    const anchorOf = (relative: RelativeTime, at: string) => {
      if (typeof relative?.anchor === 'string') {
        if (!anchors) {
          anchors = new Map()
          for (const event of pack.events ?? []) anchors.set(event.ref, event.time)
          for (const entity of pack.entities ?? []) if (!anchors.has(entity.ref)) anchors.set(entity.ref, entity.time)
        }
        const anchor = anchors.get(relative.anchor)
        if (!anchor) missing = true
        return anchor ?? {older: 0, younger: 0}
      }
      if (Number.isFinite(relative?.anchor?.value)) return {older: relative.anchor.value, younger: relative.anchor.value}
      problems.push({path: at, message: 'anchor must be a ref or a finite value'})
      malformed = true
      return undefined
    }
    for (const key of ['relative', 'relativeOlder', 'relativeYounger'] as const) {
      const relative = value[key]
      if (relative === undefined) continue
      const at = `${path}/${key}`
      const anchor = anchorOf(relative, at)
      if (anchor && !relativeInterval(relative, anchor)) {problems.push({path: at, message: 'malformed relative time (direction, amount, approx, tolerance or upTo)'}); malformed = true}
    }
    if (malformed || missing) return
    const bounds = relativeBounds(value, r => anchorOf(r, path))
    const at = value.relative !== undefined ? `${path}/relative` : path
    if (!bounds) problems.push({path: at, message: 'the relative ends cross: the older end comes after the younger one'})
    else if ((!near(bounds.older, value.older) || !near(bounds.younger, value.younger) || !bounds.openOlder !== !value.openOlder || !bounds.openYounger !== !value.openYounger))
      problems.push({path: at, message: 'the bounds differ from those of the relative statement: resolve them again (resolveRelativeTimes)'})
  }
  const sourceIds = new Set((pack.sources ?? []).map(source => source.id))
  const cited = (path: string, cites: readonly SourcePointer[] | undefined) => {
    if (cites === undefined) return
    if (!Array.isArray(cites)) {problems.push({path: `${path}/cites`, message: 'cites must be a list'}); return}
    cites.forEach((pointer, i) => {
      const at = `${path}/cites/${i}`
      if (typeof pointer?.source !== 'string' || !sourceIds.has(pointer.source)) problems.push({path: at, message: `unknown source ${pointer?.source}`})
      if (pointer?.locator !== undefined) for (const message of locatorProblems(pointer.locator, registry)) problems.push({path: at, message})
    })
  }
  const placed = (path: string, placement: Placement | undefined, frameId: string | undefined) => {
    if (placement === undefined) return
    const at = `${path}/placement`
    const frame = frameOf(frameId)
    const basis = typeof placement?.basis === 'string' ? placementBasis(placement.basis, registry) : undefined
    if (!basis) {if (!registry?.open) problems.push({path: at, message: `unknown placement basis ${placement?.basis}`})}
    else if (frame && basis.nature === 'scientific' && frame.nature !== 'measured') problems.push({path: at, message: `a ${basis.id} placement needs a measured frame; ${frame.id} is ${frame.nature}`})
    if (frame?.shape === 'schematic' && basis?.nature !== 'illustrative') problems.push({path: at, message: `positions in schematic frame ${frame.id} are schematic`})
    for (const id of placement?.claims ?? []) if (!claimIds.has(id)) problems.push({path: at, message: `unknown claim ${id}`})
    const precision = placement?.precision
    // Built-in ids only (not the table of labels), so that checking does not carry the reader text.
    if (precision !== undefined && (typeof precision !== 'string' || (!PRECISION_IDS.includes(precision) && !registry?.placementPrecisions?.has(precision) && !registry?.open))) problems.push({path: at, message: `unknown placement precision ${precision}`})
    if (placement?.radiusM !== undefined && !(placement.radiusM > 0 && Number.isFinite(placement.radiusM))) problems.push({path: at, message: 'radiusM must be a positive number of metres'})
  }
  // 0.20.0: frames that keep directions but no distances.
  for (const frame of pack.frames ?? []) {
    const at = `frames/${frame.id}`
    if (frame.metric === undefined) {
      const parent = frame.parent && frames.get(frame.parent.frame)
      if (parent?.metric === false && frame.parent?.link?.kind === 'local-plane') problems.push({path: at, message: `a local-plane link needs distances, and parent ${parent.id} has none (metric: false)`})
      continue
    }
    if (typeof frame.metric !== 'boolean') {problems.push({path: at, message: 'metric must be true or false'}); continue}
    if (frame.metric) continue
    if (frame.shape !== 'plane' && frame.shape !== 'sphere') problems.push({path: at, message: `metric: false is for plane and sphere frames, not ${frame.shape}`})
    if (frame.nature === 'measured') problems.push({path: at, message: 'a frame without distances cannot be measured'})
    const link = frame.parent?.link?.kind
    if (link === 'local-plane' || link === 'cylindrical') problems.push({path: at, message: `a frame without distances has no ${link} link to its parent: use affine or none`})
  }
  for (const entity of pack.entities ?? []) {
    const base = `entities/${entity.ref}`
    interval(`${base}/time`, entity.time)
    entity.datings?.forEach(d => interval(`${base}/datings/${d.id}`, d.time))
    cited(base, entity.cites)
    entity.names?.forEach((name, i) => {
      if (name.verification !== undefined && name.verification !== 'verified' && name.verification !== 'unverified') problems.push({path: `${base}/names/${i}`, message: `unknown name verification ${name.verification}`})
      cited(`${base}/names/${i}`, name.cites)
    })
    const realm = entity.realm
    if (realm !== undefined && (!realm || typeof realm !== 'object')) problems.push({path: `${base}/realm`, message: 'realm must be an object'})
    else if (realm?.frame !== undefined && frames.size && !frames.has(realm.frame)) problems.push({path: `${base}/realm`, message: `unknown frame ${realm.frame}`})
    entity.places?.forEach((place, i) => {
      const at = `${base}/places/${i}`
      interval(`${at}/time`, place.time)
      placed(at, place.placement, place.frame)
      if (place.level !== undefined && !Number.isInteger(place.level?.index)) problems.push({path: `${at}/level`, message: 'level index must be an integer'})
      if (place.geometry !== undefined) {const message = placeGeometryProblem(place.geometry); if (message) problems.push({path: `${at}/geometry`, message})}
      if (place.sections !== undefined) {
        if (!Array.isArray(place.sections)) problems.push({path: `${at}/sections`, message: 'sections must be a list'})
        else place.sections.forEach((section, k) => {
          const where = `${at}/sections/${k}`, message = placeSectionProblem(place.geometry, section)
          if (message) problems.push({path: where, message})
          placed(where, section?.placement, place.frame)
        })
      }
      // A realm is off the map: its places are in its own frame or in schematic frames.
      const frame = frameOf(place.frame)
      if (realm && frame && frame.shape !== 'schematic' && frame.id !== realm.frame) problems.push({path: at, message: `realm ${entity.ref} is off the map, but this place is in ${frame.shape} frame ${frame.id}`})
    })
  }
  for (const event of pack.events ?? []) {
    const base = `events/${event.id}`
    interval(`${base}/time`, event.time)
    event.datings?.forEach(d => interval(`${base}/datings/${d.id}`, d.time))
    event.phases?.forEach(p => interval(`${base}/phases/${p.id}`, p.time))
    placed(base, event.placement, event.frame)
  }
  for (const relation of pack.relations ?? []) interval(`relations/${relation.id}/time`, relation.time)
  for (const dispersal of pack.dispersals ?? []) for (const leg of dispersal.legs ?? []) {
    const base = `dispersals/${dispersal.id}/legs/${leg.id}`
    interval(base, leg.time)
    const legFrame = typeof leg.frame === 'object' && 'world' in leg.frame ? leg.frame.world : leg.from?.frame
    for (const anchor of [leg.from, leg.to, ...(leg.via ?? [])]) placed(base, anchor?.placement, anchor?.frame ?? legFrame)
  }
  for (const layer of pack.regionLayers ?? []) {
    const base = `regionLayers/${layer.id}`
    interval(`${base}/time`, layer.time)
    placed(base, layer.placement, layer.frame)
    for (const region of layer.regions ?? []) placed(`${base}/${region.id}`, region.placement, layer.frame)
  }
  for (const a of pack.regionAssignments ?? []) interval(`regionAssignments/${a.id}/time`, a.time)
  if (registry?.fieldValidators?.length) runFieldValidators(pack, registry, problems)
  return problems
}

/** Runs the registry's field validators over the items they target, in pack order. */
function runFieldValidators(pack: ContentPack, registry: ContentRegistry, problems: PackProblem[]) {
  const byTarget = new Map<string, FieldValidator[]>()
  for (const v of registry.fieldValidators!) {const list = byTarget.get(v.target); if (list) list.push(v); else byTarget.set(v.target, [v])}
  const run = (target: string, item: object, path: string) => {
    for (const v of byTarget.get(target) ?? []) {
      const attribute = v.field.startsWith('attributes.') ? v.field.slice(11) : undefined
      const value = attribute !== undefined ? (item as {attributes?: Record<string, unknown>}).attributes?.[attribute] : (item as Record<string, unknown>)[v.field]
      if (value === undefined) {if (v.required) problems.push({path, message: `${v.field} is required`}); continue}
      for (const message of v.check(value, item, {pack, registry, path}) ?? []) problems.push({path, message})
    }
  }
  const each = <T extends object>(target: string, items: readonly T[] | undefined, path: (item: T) => string) => {
    if (byTarget.has(target)) for (const item of items ?? []) run(target, item, path(item))
  }
  each('source', pack.sources, s => `sources/${s.id}`)
  each('claim', pack.claims, c => `claims/${c.id}`)
  each('entity', pack.entities, e => `entities/${e.ref}`)
  if (byTarget.has('place')) for (const e of pack.entities ?? []) e.places?.forEach((place, i) => run('place', place, `entities/${e.ref}/places/${i}`))
  each('event', pack.events, e => `events/${e.id}`)
  each('relation', pack.relations, r => `relations/${r.id}`)
  each('dispersal', pack.dispersals, d => `dispersals/${d.id}`)
  each('regionLayer', pack.regionLayers, l => `regionLayers/${l.id}`)
  if (byTarget.has('region')) for (const l of pack.regionLayers ?? []) for (const r of l.regions) run('region', r, `regionLayers/${l.id}/${r.id}`)
  each('frame', pack.frames, f => `frames/${f.id}`)
}

/** Every placement of a pack with its path and ref, in pack order. */
function* placementsOf(pack: ContentPack): Generator<{placement: Placement; path: string; ref?: string}> {
  for (const e of pack.entities ?? []) for (const [i, p] of (e.places ?? []).entries()) if (p.placement) yield {placement: p.placement, path: `entities/${e.ref}/places/${i}`, ref: e.ref}
  for (const e of pack.events ?? []) if (e.placement) yield {placement: e.placement, path: `events/${e.id}`, ref: e.ref}
  for (const d of pack.dispersals ?? []) for (const l of d.legs) for (const a of [l.from, l.to, ...(l.via ?? [])]) if (a.placement) yield {placement: a.placement, path: `dispersals/${d.id}/legs/${l.id}`, ref: d.ref}
  for (const l of pack.regionLayers ?? []) {
    if (l.placement) yield {placement: l.placement, path: `regionLayers/${l.id}`, ref: l.ref}
    for (const r of l.regions) if (r.placement) yield {placement: r.placement, path: `regionLayers/${l.id}/${r.id}`, ref: r.ref}
  }
}
/**
 * Audit rules for the 0.17.0 fields, each reporting only what a pack uses: `names-only`
 * (error: what the text policy forbids), `unverified-placement` (info, with totals
 * `placement:<basis>`), `unverified-name` (info), `locators` (coverage `locators.checked`) and
 * `model-counts` (totals `realms`, `relativeTimes`, `levels`).
 */
export const modelRules: readonly AuditRule[] = [
  {code: 'names-only', severity: 'error', check: pack => pack.textPolicy === undefined ? [] : textPolicyProblems(pack)},
  {
    code: 'unverified-placement', severity: 'info',
    check: function* (pack) {for (const p of placementsOf(pack)) if (p.placement.basis === 'unverified') yield {ref: p.ref, path: `${p.path}/placement`, message: 'placed, not yet checked'}},
    totals: pack => {
      const out: Record<string, number> = {}
      for (const {placement} of placementsOf(pack)) {
        out[`placement:${placement.basis}`] = (out[`placement:${placement.basis}`] ?? 0) + 1
        if (placement.precision !== undefined) out[`precision:${placement.precision}`] = (out[`precision:${placement.precision}`] ?? 0) + 1
      }
      return out
    },
  },
  {
    code: 'unverified-name', severity: 'info',
    check: function* (pack) {
      for (const e of pack.entities ?? []) for (const [i, n] of (e.names ?? []).entries()) if (n.verification === 'unverified') yield {ref: e.ref, path: `entities/${e.ref}/names/${i}`, message: `"${n.text}" (${n.language}) is to be checked against its source`}
    },
  },
  {
    code: 'locators', severity: 'info',
    coverage: pack => {
      let of = 0, have = 0
      for (const c of pack.claims ?? []) for (const l of c.links) if (l.locator) {of++; if (citationLocator(l.locator).checked) have++}
      return of ? [{metric: 'locators.checked', have, of} satisfies AuditCoverage] : []
    },
  },
  {
    code: 'model-counts', severity: 'info',
    totals: pack => {
      let realms = 0, levels = 0, relativeTimes = 0
      const count = (t: AgeInterval | undefined) => {if (t?.relative || t?.relativeOlder || t?.relativeYounger) relativeTimes++}
      for (const e of pack.entities ?? []) {
        if (e.realm) realms++
        count(e.time); e.datings?.forEach(d => count(d.time))
        for (const p of e.places ?? []) {if (p.level) levels++; count(p.time)}
      }
      for (const e of pack.events ?? []) {count(e.time); e.datings?.forEach(d => count(d.time)); e.phases?.forEach(p => count(p.time))}
      for (const r of pack.relations ?? []) count(r.time)
      for (const d of pack.dispersals ?? []) for (const l of d.legs) count(l.time)
      for (const l of pack.regionLayers ?? []) count(l.time)
      for (const a of pack.regionAssignments ?? []) count(a.time)
      const out: Record<string, number> = {}
      if (realms) out.realms = realms
      if (levels) out.levels = levels
      if (relativeTimes) out.relativeTimes = relativeTimes
      return out
    },
  },
]

/**
 * The profile of the 0.17.0 model fields (id `orbcraft.model`): its validator is `modelProblems`
 * (which also runs the registry's field validators) and its audit rules `modelRules`. Compose it
 * into a world's profiles (`defineWorld({profiles: [coreProfile, modelProfile, ...]})`) so that
 * `validateContentPack` and `auditContentPack(pack, {registry})` check the new fields; a pack that
 * declares a text policy fails validation without it.
 */
export const modelProfile: ContentProfile = {
  id: MODEL_PROFILE, label: {en: 'Content model 0.17', zh: '内容模型 0.17'},
  validators: [(pack, registry, options) => modelProblems(pack, {registry, world: options?.world})],
  auditRules: modelRules,
}

const say = localizedOptional

// ---------------------------------------------------------------------------------------------
// Relative times

export interface ResolvedTimes {
  /** The pack with every relative interval set to its resolution; unchanged items are shared. */
  pack: ContentPack
  /** Paths of the intervals whose bounds changed. */
  changed: string[]
  /** Anchors that are not in the pack or have no time, cycles of anchors and malformed statements. */
  problems: {path: string; message: string}[]
}
/**
 * Sets every interval stated relative to an anchor (`AgeInterval.relative`) to the bounds the
 * statement gives (`relativeInterval`), after resolving its anchor if that is relative too: a
 * re-dated event carries through to everything dated from it. Anchors are events and entities
 * of the pack (their `time`), or `resolveAnchor` for refs defined elsewhere. Intervals of entities
 * (time, datings, places), events (time, datings, phases), relations, legs, region layers and
 * assignments are resolved. Copy-on-write; O(items + relative intervals).
 */
export function resolveRelativeTimes(pack: ContentPack, options: {resolveAnchor?: (ref: ContentRef) => {older: number; younger: number} | undefined} = {}): ResolvedTimes {
  const changed: string[] = [], problems: ResolvedTimes['problems'] = []
  const owners = new Map<ContentRef, {time: AgeInterval | undefined; path: string}>()
  for (const e of pack.events ?? []) owners.set(e.ref, {time: e.time, path: `events/${e.id}/time`})
  for (const e of pack.entities ?? []) if (!owners.has(e.ref)) owners.set(e.ref, {time: e.time, path: `entities/${e.ref}/time`})
  const done = new Map<ContentRef, AgeInterval | undefined>(), active = new Set<ContentRef>()
  const anchorOf = (ref: ContentRef, path: string): {older: number; younger: number} | undefined => {
    if (done.has(ref)) return done.get(ref)
    const owner = owners.get(ref)
    if (!owner) {
      const outside = options.resolveAnchor?.(ref)
      if (!outside) problems.push({path, message: `anchor ${ref} is not in the pack`})
      return outside
    }
    if (active.has(ref)) {problems.push({path, message: `anchors form a cycle through ${ref}`}); return undefined}
    active.add(ref)
    const time = fix(owner.time, owner.path, false)
    active.delete(ref)
    if (!time) problems.push({path, message: `anchor ${ref} has no time`})
    done.set(ref, time)
    return time
  }
  const seen = new Set<string>()
  function fix(value: AgeInterval | undefined, path: string, record = true): AgeInterval | undefined {
    if (!value || !isRelative(value)) return value
    let failed = false
    const anchorFor = (r: RelativeTime) => {
      const at = `${path}/${r === value.relative ? 'relative' : r === value.relativeOlder ? 'relativeOlder' : 'relativeYounger'}`
      const anchor = typeof r?.anchor === 'string' ? anchorOf(r.anchor, at) : r?.anchor && Number.isFinite(r.anchor.value) ? {older: r.anchor.value, younger: r.anchor.value} : undefined
      if (!anchor) {failed = true; if (typeof r?.anchor !== 'string') problems.push({path: at, message: 'anchor must be a ref or a finite value'})}
      else if (!relativeInterval(r, anchor)) {failed = true; problems.push({path: at, message: 'malformed relative time'})}
      return anchor
    }
    const b = relativeBounds(value, anchorFor)
    if (failed) return value
    if (!b) {problems.push({path, message: 'the relative ends cross: the older end comes after the younger one'}); return value}
    if (b.older === value.older && b.younger === value.younger && !b.openOlder === !value.openOlder && !b.openYounger === !value.openYounger) return value
    const next: AgeInterval = {...value, older: b.older, younger: b.younger}
    delete next.openOlder; delete next.openYounger
    if (b.openOlder) next.openOlder = true
    if (b.openYounger) next.openYounger = true
    if (record && !seen.has(path)) {seen.add(path); changed.push(path)}
    return next
  }
  // An owner's own time is resolved once (as an anchor) and reused.
  const ownTime = (ref: ContentRef, value: AgeInterval | undefined, path: string) => {
    if (!value || !isRelative(value)) return value
    const out = (owners.get(ref)?.time === value ? anchorOf(ref, path) as AgeInterval | undefined : fix(value, path, false)) ?? value
    if (out !== value && !seen.has(path)) {seen.add(path); changed.push(path)}
    return out
  }
  const list = <T>(items: readonly T[] | undefined, each: (item: T, index: number) => T): T[] | undefined => {
    if (!items) return undefined
    let out: T[] | undefined
    for (let i = 0; i < items.length; i++) {const next = each(items[i], i); if (next !== items[i]) (out ??= items.slice())[i] = next}
    return out ?? (items as T[])
  }
  const timed = <T extends {time?: AgeInterval}>(item: T, path: string): T => {
    const time = fix(item.time, path)
    return time === item.time ? item : {...item, time}
  }
  const out: ContentPack = {...pack}
  if (pack.events) out.events = list(pack.events, e => {
    const base = `events/${e.id}`
    const time = ownTime(e.ref, e.time, `${base}/time`)!
    const datings = list(e.datings, d => timed(d, `${base}/datings/${d.id}`))
    const phases = list(e.phases, p => timed(p, `${base}/phases/${p.id}`))
    return time === e.time && datings === e.datings && phases === e.phases ? e : {...e, time, ...(datings ? {datings} : {}), ...(phases ? {phases} : {})}
  })
  if (pack.entities) out.entities = list(pack.entities, e => {
    const base = `entities/${e.ref}`
    const time = ownTime(e.ref, e.time, `${base}/time`)
    const datings = list(e.datings, d => timed(d, `${base}/datings/${d.id}`))
    const places = list(e.places, (p, i) => p.time && isRelative(p.time) ? timed(p, `${base}/places/${i}/time`) : p)
    return time === e.time && datings === e.datings && places === e.places ? e : {...e, ...(time ? {time} : {}), ...(datings ? {datings} : {}), ...(places ? {places} : {})}
  })
  if (pack.relations) out.relations = list(pack.relations, r => timed(r, `relations/${r.id}/time`))
  if (pack.dispersals) out.dispersals = list(pack.dispersals, d => {
    const legs = list(d.legs, l => timed(l, `dispersals/${d.id}/legs/${l.id}/time`))!
    return legs === d.legs ? d : {...d, legs}
  })
  if (pack.regionLayers) out.regionLayers = list(pack.regionLayers, l => timed(l, `regionLayers/${l.id}/time`))
  if (pack.regionAssignments) out.regionAssignments = list(pack.regionAssignments, a => timed(a, `regionAssignments/${a.id}/time`))
  return {pack: changed.length ? out : pack, changed, problems}
}

const APPROX: Record<RelativeTime['approx'], {en: [string, string]; zh: [string, string]}> = {
  exact: {en: ['', ''], zh: ['', '']},
  about: {en: ['about ', ''], zh: ['约', '']},
  'more-than': {en: ['more than ', ''], zh: ['', '多']},
  'less-than': {en: ['less than ', ''], zh: ['不到', '']},
}
/**
 * A relative time for a reader: the source's `wording` when there is one in the language,
 * otherwise built from the statement ("more than 1,000 years before the Sundering",
 * 「大分裂之前1,000多年」). `anchor` names the anchor; without it the
 * phrase is "… years ago" / 「…年前」 (the anchor taken as the present of the narrative).
 */
export function formatRelativeTime(relative: RelativeTime, options: {language?: Lang; anchor?: string; unit?: LocalizedText} = {}): string {
  const language = options.language ?? 'en'
  const own = say(relative.wording, language)
  if (own && (language === 'en' || relative.wording?.[language])) return own
  const words = APPROX[relative.approx] ?? APPROX.exact
  const n = localeNumber(relative.amount, language === 'zh' ? 'zh-CN' : 'en-US')
  // An open far end on a reading that is not open already: "or more" / 「以上」 (0.20.0).
  const more = relative.openFar && relative.approx !== 'more-than'
  if (language === 'zh') {
    const [pre, post] = words.zh, unit = say(options.unit, 'zh') ?? '年'
    const span = `${pre}${n}${post}${unit}${more ? '以上' : ''}`
    const dir = relative.direction === 'before' ? '前' : '后'
    return options.anchor ? `${options.anchor}之${dir}${span}` : `${span}${dir}`
  }
  const [pre] = words.en, unit = say(options.unit, 'en') ?? (relative.amount === 1 ? 'year' : 'years')
  const span = `${pre}${n} ${unit}${more ? ' or more' : ''}`
  return options.anchor ? `${span} ${relative.direction} ${options.anchor}` : `${span} ${relative.direction === 'before' ? 'ago' : 'later'}`
}

// ---------------------------------------------------------------------------------------------
// Citation locators

const FIELD_WORDS: Record<string, {en: string; zh: string}> = {
  volume: {en: 'vol. ', zh: '卷'}, part: {en: 'part ', zh: '部'}, chapter: {en: 'ch. ', zh: '章'}, section: {en: '§', zh: '节'}, page: {en: 'p. ', zh: '页'},
  area: {en: '', zh: ''}, quest: {en: 'quest ', zh: '任务'}, item: {en: 'item ', zh: '物品'}, version: {en: 'v', zh: '版本'},
  title: {en: '', zh: ''}, revision: {en: 'rev. ', zh: '修订'}, anchor: {en: '#', zh: '#'}, url: {en: '', zh: ''}, accessed: {en: 'accessed ', zh: '访问于'},
  sheet: {en: 'sheet ', zh: '图幅'}, grid: {en: 'grid ', zh: '网格'},
}
const ORDER = ['volume', 'part', 'chapter', 'section', 'page', 'area', 'quest', 'item', 'version', 'title', 'revision', 'anchor', 'url', 'accessed', 'sheet', 'grid']
/**
 * A locator for a reader, e.g. "vol. 2, ch. 7, p. 113", "Mondstadt, quest Prologue", "World
 * map". A kind's own `format` (registered on a profile) wins; otherwise the free `text` comes
 * first and the set fields follow in a fixed order, then `extra` in its order. A string (0.25.0
 * shorthand) is shown as written, in every language, unless a profile formats `note` locators.
 */
export function formatLocator(input: CitationLocatorInput, options: {language?: Lang; registry?: Pick<ContentRegistry, 'locatorKinds' | 'relabel'>} = {}): string {
  const language = options.language ?? 'en'
  const locator = citationLocator(input)
  const kind = locatorKind(locator.kind, options.registry)
  if (kind?.format) return kind.format(locator, language)
  const parts: string[] = []
  const text = say(locator.text, language)
  if (text) parts.push(text)
  for (const field of ORDER) {
    const value = (locator as unknown as Record<string, unknown>)[field]
    if (typeof value === 'string' && value) {
      const word = FIELD_WORDS[field][language === 'zh' ? 'zh' : 'en']
      parts.push(language === 'zh' && ['volume', 'part', 'chapter', 'section', 'page'].includes(field) ? `第${value}${word}` : `${word}${value}`)
    }
  }
  for (const key of Object.keys(locator.extra ?? {})) {const v = locatorField(locator, key); if (v) parts.push(`${key} ${v}`)}
  return parts.join(language === 'zh' ? '，' : ', ')
}

// ---------------------------------------------------------------------------------------------
// Placements

/** The placement of a region: its own, else its layer's. */
export function regionPlacement(layer: Pick<RegionLayer, 'placement'>, region: Pick<Region, 'placement'>): Placement | undefined {
  return region.placement ?? layer.placement
}
/**
 * How placements compare (0.17.0): negative when `a` is better founded than `b`, by the rank of
 * their bases (registry first, then built-in); an unknown basis or none ranks last.
 */
export function comparePlacements(a: Placement | undefined, b: Placement | undefined, registry?: Pick<ContentRegistry, 'placementBases' | 'relabel'>): number {
  const rank = (p: Placement | undefined) => p ? placementBasis(p.basis, registry)?.rank ?? Infinity : Infinity
  const x = rank(a), y = rank(b)
  return x === y ? 0 : x < y ? -1 : 1
}
/**
 * Reader explanations of the built-in placement bases (0.19.0), for a legend or a tooltip; a
 * profile's `PlacementBasisDefinition.description` wins (`placementDescription`).
 */
export const PLACEMENT_DESCRIPTIONS: Readonly<Record<string, LocalizedText>> = {
  measured: {en: 'Surveyed or observed and measured; the frame is a measured one.', zh: '经测量或观测得到，所在坐标系为实测坐标系。'},
  stated: {en: 'The work itself gives the position: its map, a coordinate, or a description that fixes it.', zh: '原作直接给出位置：原作地图、坐标或足以确定位置的描述。'},
  inferred: {en: 'Worked out by the editors from what the work says (relative directions, distances, neighbours); not given by it.', zh: '编者根据原作的说法（相对方位、距离、邻接）推定，原作未直接给出。'},
  schematic: {en: 'Only the arrangement means something; distances and shapes are not to scale.', zh: '只表示相对关系，距离与形状不按比例。'},
  unverified: {en: 'Placed but not yet checked against the work.', zh: '已放置，尚未对照原作核实。'},
}
/** The reader explanation of a placement basis in a language: the registry's, else the built-in one; undefined when there is none. */
export function placementDescription(basis: string, language: Lang = 'en', registry?: Pick<ContentRegistry, 'placementBases' | 'relabel'>): string | undefined {
  const own: PlacementBasisDefinition | undefined = registry?.placementBases?.get(basis)
  return say(own?.description ?? PLACEMENT_DESCRIPTIONS[basis], language)
}
/** The label of a placement basis in a language, or the id when it is not defined. */
export function placementLabel(basis: string, language: Lang = 'en', registry?: Pick<ContentRegistry, 'placementBases' | 'relabel'>): string {
  return say(placementBasis(basis, registry)?.label, language) ?? basis
}
/** The label of a placement precision in a language (0.20.0), or the id when it is not defined. */
export function precisionLabel(precision: string, language: Lang = 'en', registry?: Pick<ContentRegistry, 'placementPrecisions' | 'relabel'>): string {
  return say(placementPrecision(precision, registry)?.label, language) ?? precision
}
/**
 * The radius in metres of the area a placed point stands for (0.20.0): the placement's own
 * `radiusM`, else its precision's typical radius (registry, then built-in); undefined when
 * neither is known. A map draws a coarse point as a disc of this radius.
 */
export function placementRadiusM(placement: Pick<Placement, 'precision' | 'radiusM'> | undefined, registry?: Pick<ContentRegistry, 'placementPrecisions' | 'relabel'>): number | undefined {
  if (!placement) return undefined
  if (placement.radiusM !== undefined) return placement.radiusM
  return placement.precision === undefined ? undefined : placementPrecision(placement.precision, registry)?.radiusM
}
/**
 * How precisions compare (0.20.0): negative when `a` is finer than `b`, by rank; an unknown
 * precision or none ranks last.
 */
export function comparePrecisions(a: Pick<Placement, 'precision'> | undefined, b: Pick<Placement, 'precision'> | undefined, registry?: Pick<ContentRegistry, 'placementPrecisions' | 'relabel'>): number {
  const rank = (p: Pick<Placement, 'precision'> | undefined) => p?.precision === undefined ? Infinity : placementPrecision(p.precision, registry)?.rank ?? Infinity
  const x = rank(a), y = rank(b)
  return x === y ? 0 : x < y ? -1 : 1
}
/**
 * A placement for a reader in one line (0.20.0): the basis label, then the precision's
 * ("Inferred, city" / 「推定，城市级」).
 */
export function formatPlacement(placement: Pick<Placement, 'basis' | 'precision'>, options: {language?: Lang; registry?: Pick<ContentRegistry, 'placementBases' | 'placementPrecisions' | 'relabel'>} = {}): string {
  const language = options.language ?? 'en'
  const basis = placementLabel(placement.basis, language, options.registry)
  if (placement.precision === undefined) return basis
  const precision = precisionLabel(placement.precision, language, options.registry)
  return language === 'zh' ? `${basis}，${precision}` : `${basis}, ${precision.toLowerCase()}`
}
/** Every precision, the built-in ones and a registry's, finest first (by rank; ties keep their order). */
export function placementPrecisions(registry?: Pick<ContentRegistry, 'placementPrecisions' | 'relabel'>): PlacementPrecisionDefinition[] {
  const all = new Map<string, PlacementPrecisionDefinition>()
  for (const p of PLACEMENT_PRECISIONS) all.set(p.id, p)
  for (const p of registry?.placementPrecisions?.values() ?? []) all.set(p.id, p)
  return [...all.values()].map(p => relabelDefinition(p, registry?.relabel?.placementPrecisions)!).sort((a, b) => a.rank - b.rank)
}

// ---------------------------------------------------------------------------------------------
// Source pointers

/** A source pointer with where it was found (0.19.0). */
export interface FoundPointer extends SourcePointer {
  /** `entity` (the entity's own `cites`), `name` (a name record's, with `language`), or `claim` (a located link of a claim, with `claim`). */
  from: 'entity' | 'name' | 'claim'
  language?: string
  claim?: string
}
/**
 * Where an entity is found in its sources (0.19.0): its own `cites`, those of its name records,
 * and, when `claims` is given (a claim index, or the pack's claims), the located links of the
 * claims it names (entity, names, places), each pointer once (same source and locator), in that
 * order. A names-only site lists them under the name; nothing is copied or modified.
 */
export function sourcePointers(entity: Pick<ContentEntity, 'cites' | 'names' | 'claims' | 'places'>, claims?: ReadonlyMap<string, Claim> | readonly Claim[]): FoundPointer[] {
  const out: FoundPointer[] = [], seen = new Set<string>()
  const add = (pointer: SourcePointer, from: FoundPointer['from'], extra?: {language?: string; claim?: string}) => {
    const key = `${pointer.source}\u0000${pointer.locator ? JSON.stringify(pointer.locator) : ''}`
    if (seen.has(key)) return
    seen.add(key)
    out.push({...pointer, from, ...extra})
  }
  for (const pointer of entity.cites ?? []) add(pointer, 'entity')
  for (const name of entity.names ?? []) for (const pointer of name.cites ?? []) add(pointer, 'name', {language: name.language})
  if (claims) {
    const byId = Array.isArray(claims) ? new Map((claims as readonly Claim[]).map(c => [c.id, c])) : claims as ReadonlyMap<string, Claim>
    const ids = [...entity.claims ?? []]
    for (const name of entity.names ?? []) ids.push(...name.claims)
    for (const place of entity.places ?? []) if (place.claims) ids.push(...place.claims)
    for (const id of ids) for (const link of byId.get(id)?.links ?? []) if (link.locator) add({source: link.sourceId, locator: link.locator}, 'claim', {claim: id})
  }
  return out
}
/** The source of an id, from a pack's source map or a list. */
export function findSource(sources: ReadonlyMap<string, SourceRecord> | readonly SourceRecord[] | undefined, id: string): SourceRecord | undefined {
  return !sources ? undefined : Array.isArray(sources) ? (sources as readonly SourceRecord[]).find(s => s.id === id) : (sources as ReadonlyMap<string, SourceRecord>).get(id)
}
/**
 * How a source is named in a line of citations (0.26.0): its short name in the language (`SourceRecord.short`, the
 * `en` text when it has no `zh`), else its full `title`; `short: false` always the full title. `full` is the title
 * either way, for a tooltip or a detail.
 */
export function sourceLabel(source: Pick<SourceRecord, 'title' | 'short'> | undefined, language: Lang = 'en', options: {short?: boolean; fallback?: string} = {}): string {
  const fallback = options.fallback ?? ''
  if (!source) return fallback
  const short = source.short
  if (options.short !== false && short) {
    const text = typeof short === 'string' ? short : localizedOptional(short, language)
    if (text) return text
  }
  return source.title || fallback
}
/**
 * A source pointer for a reader: the source's short name (`SourceRecord.short`, 0.26.0; `short: false` for the full
 * title), else its title (from `sources`, else its id) and the locator (`formatLocator`),
 * "League of Legends Universe, Piltover" / 「…，…」.
 */
export function formatSourcePointer(pointer: SourcePointer, options: {sources?: ReadonlyMap<string, SourceRecord> | readonly SourceRecord[]; language?: Lang; registry?: Pick<ContentRegistry, 'locatorKinds' | 'relabel'>; short?: boolean} = {}): string {
  const language = options.language ?? 'en'
  const where = pointer.locator ? formatLocator(pointer.locator, {language, registry: options.registry}) : ''
  const title = sourceLabel(findSource(options.sources, pointer.source), language, {short: options.short, fallback: pointer.source})
  return where ? `${title}${language === 'zh' ? '，' : ', '}${where}` : title
}

/** What is wrong with the shape of a place (0.19.0), or undefined. */
export function placeGeometryProblem(geometry: unknown): string | undefined {
  const g = geometry as {type?: string; coordinates?: unknown}
  const point = (p: unknown) => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1])
  const line = (l: unknown, min: number) => Array.isArray(l) && l.length >= min && l.every(point)
  const rings = (r: unknown) => Array.isArray(r) && r.length > 0 && r.every(ring => line(ring, 4))
  switch (g?.type) {
    case 'LineString': return line(g.coordinates, 2) ? undefined : 'a LineString needs two or more finite positions'
    case 'MultiLineString': return Array.isArray(g.coordinates) && g.coordinates.length > 0 && g.coordinates.every(l => line(l, 2)) ? undefined : 'a MultiLineString needs lines of two or more finite positions'
    case 'Polygon': return rings(g.coordinates) ? undefined : 'a Polygon needs rings of four or more finite positions'
    case 'MultiPolygon': return Array.isArray(g.coordinates) && g.coordinates.length > 0 && g.coordinates.every(rings) ? undefined : 'a MultiPolygon needs polygons of rings of four or more finite positions'
    default: return `a place shape is a LineString, MultiLineString, Polygon or MultiPolygon, not ${g?.type}`
  }
}

/** The vertices of each part of a place's shape (0.24.0): a line's positions, a polygon's outer ring's. */
function partLengths(geometry: PlaceGeometry): number[] {
  switch (geometry.type) {
    case 'LineString': return [geometry.coordinates.length]
    case 'MultiLineString': return geometry.coordinates.map(line => line.length)
    case 'Polygon': return [geometry.coordinates[0]?.length ?? 0]
    case 'MultiPolygon': return geometry.coordinates.map(polygon => polygon[0]?.length ?? 0)
  }
}
/** What is wrong with a section of a place's shape (0.24.0, `PlaceRef.sections`), or undefined. */
export function placeSectionProblem(geometry: PlaceGeometry | undefined, section: PlaceSection): string | undefined {
  if (!section || typeof section !== 'object') return 'a section is an object with a placement'
  if (!section.placement) return 'a section needs a placement'
  if (!geometry || placeGeometryProblem(geometry)) return 'sections need the place\'s geometry'
  const lengths = partLengths(geometry), part = section.part ?? 0
  if (!Number.isInteger(part) || part < 0 || part >= lengths.length) return `part ${section.part} is not a part of the ${geometry.type}`
  const n = lengths[part], from = section.from ?? 0, to = section.to ?? n - 1
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to >= n || from > to) return `vertices ${section.from ?? 0}–${section.to ?? n - 1} are not a stretch of part ${part} (0–${n - 1})`
  return undefined
}
/**
 * The placement of a vertex of a place's shape (0.24.0): the last section that covers it (`PlaceRef.sections`), else
 * the place's own `placement`; undefined when neither.
 */
export function placementAlong(place: Pick<PlaceRef, 'placement' | 'sections'>, vertex: number, part = 0): Placement | undefined {
  const sections = place.sections ?? []
  for (let k = sections.length - 1; k >= 0; k--) {
    const s = sections[k]
    if ((s.part ?? 0) === part && vertex >= (s.from ?? 0) && (s.to === undefined || vertex <= s.to)) return s.placement
  }
  return place.placement
}
/** Every placement of a place (0.24.0): its own, then its sections', in order. */
export function placePlacements(place: Pick<PlaceRef, 'placement' | 'sections'>): Placement[] {
  const out: Placement[] = []
  if (place.placement) out.push(place.placement)
  for (const section of place.sections ?? []) if (section?.placement) out.push(section.placement)
  return out
}

// ---------------------------------------------------------------------------------------------
// Realms and stacked places

/**
 * Realms of a pack as a nesting tree (0.17.0): entities with `realm`, under the entity their
 * `within` names; a parent that is not a realm (a city the spirit world lies above) is in the
 * tree too, as the root of its realms. Lay it out with `nestedLayout` of `/content/frames`.
 */
export function realmTree(pack: Pick<ContentPack, 'entities'>): NestNode<ContentEntity>[] {
  const entities = pack.entities ?? []
  const byRef = new Map(entities.map(e => [e.ref, e]))
  const wanted = new Set<ContentEntity>()
  for (const e of entities) if (e.realm) {
    wanted.add(e)
    // Every ancestor up the `within` chain joins (a visited set stops cycles).
    for (let up = e.realm.within === undefined ? undefined : byRef.get(e.realm.within); up && !wanted.has(up); up = up.realm?.within === undefined ? undefined : byRef.get(up.realm.within)) wanted.add(up)
  }
  return nestingTree(entities.filter(e => wanted.has(e)), e => e.ref, e => e.realm?.within)
}

/** Places at one position of one frame, lowest level first (0.17.0). */
export interface PlaceStack {frame: string | undefined; position: readonly [number, number]; places: {entity: ContentEntity; place: PlaceRef; index: number}[]}
/**
 * Places that share a position (within `epsilon` frame units, default 1e-9) in the same frame and
 * of which one at least declares a `level`: an undercity below a city, a sky city above it.
 * Places without a level count as level 0. Stacks keep the order of their first place. A map
 * draws one marker per stack and lists the levels; a search hit on any of them shows the stack.
 */
export function placeStacks(entities: readonly ContentEntity[], options: {epsilon?: number} = {}): PlaceStack[] {
  return groupPlaces(entities, options.epsilon, true)
}
/**
 * Every place grouped by position (0.19.0): the stacks of `placeStacks` and every other place as a
 * group of its own (or with the places that share its point without levels), in the order of
 * their first place, lowest level first. One group is one marker: what a map draws.
 * `filter` skips places (another frame, another time).
 */
export function placeGroups(entities: readonly ContentEntity[], options: {epsilon?: number; filter?: (place: PlaceRef, entity: ContentEntity) => boolean} = {}): PlaceStack[] {
  return groupPlaces(entities, options.epsilon, false, options.filter)
}
const levelOf = (p: {place: PlaceRef}) => p.place.level?.index ?? 0
function groupPlaces(entities: readonly ContentEntity[], epsilon = 1e-9, stacksOnly: boolean, filter?: (place: PlaceRef, entity: ContentEntity) => boolean): PlaceStack[] {
  const cells = new Map<string, PlaceStack>()
  const out: PlaceStack[] = []
  for (const entity of entities) {
    const places = entity.places
    if (!places) continue
    for (let index = 0; index < places.length; index++) {
      const place = places[index]
      if (filter && !filter(place, entity)) continue
      const x = place.position[0], y = place.position[1]
      const k = `${place.frame ?? ''}\u0000${Math.round(x / epsilon)}\u0000${Math.round(y / epsilon)}`
      let stack = cells.get(k)
      if (!stack) {stack = {frame: place.frame, position: [x, y], places: []}; cells.set(k, stack); out.push(stack)}
      stack.places.push({entity, place, index})
    }
  }
  if (!stacksOnly) {
    for (const s of out) if (s.places.length > 1) s.places.sort((a, b) => levelOf(a) - levelOf(b))
    return out
  }
  return out.filter(s => s.places.length > 1 && s.places.some(p => p.place.level)).map(s => {s.places.sort((a, b) => levelOf(a) - levelOf(b)); return s})
}

// ---------------------------------------------------------------------------------------------
// Ordinal eras

/**
 * The interval of an era, or from the start of one era to the end of a younger one, of an
 * ordinal calendar (0.17.0): `basis: 'ordinal'` and the calendar as `display`. Throws for an
 * unknown era or a younger era that comes before the older one.
 */
export function eraInterval(calendar: OrdinalCalendar, olderEra: string, youngerEra = olderEra): AgeInterval {
  const i = calendar.eras.findIndex(era => era.id === olderEra), j = calendar.eras.findIndex(era => era.id === youngerEra)
  if (i < 0 || j < 0) throw new RangeError(`${calendar.id} has no era ${i < 0 ? olderEra : youngerEra}`)
  if (j < i) throw new RangeError(`${youngerEra} comes before ${olderEra}`)
  return {older: calendar.eras[i].older, younger: calendar.eras[j].younger, basis: 'ordinal', display: calendar.id}
}
/** Problems of an ordinal calendar: eras oldest first, each with `older >= younger`, none overlapping. */
export function checkOrdinalCalendar(calendar: OrdinalCalendar): string[] {
  const out: string[] = [], ids = new Set<string>()
  if (!calendar.eras?.length) return [`${calendar.id} has no eras`]
  calendar.eras.forEach((era, i) => {
    if (ids.has(era.id)) out.push(`${calendar.id}: duplicate era ${era.id}`)
    ids.add(era.id)
    if (!Number.isFinite(era.older) || !Number.isFinite(era.younger) || era.older < era.younger) out.push(`${calendar.id}: era ${era.id} needs finite bounds with older >= younger`)
    else if (i && era.older > calendar.eras[i - 1].younger) out.push(`${calendar.id}: era ${era.id} is not younger than ${calendar.eras[i - 1].id}`)
  })
  return out
}

// ---------------------------------------------------------------------------------------------
// Relative time bounds

/** Bounds of a relative time statement (0.17.0); `openOlder`/`openYounger` are set only when true. */
export interface RelativeBounds {older: number; younger: number; openOlder?: true; openYounger?: true}
/**
 * The interval a relative statement gives (`RelativeTime`), from the anchor's interval (or one
 * value). "Before" adds the distance to the anchor's bounds, "after" subtracts it; the widest
 * reading is taken (the older bound from the anchor's older bound and the larger distance).
 * `more-than` without `upTo` leaves the far bound open and stores its known limit, as
 * `AgeInterval.openOlder` says; since 0.20.0 `openFar` does so for any reading but `less-than`
 * (an approximate amount with an open far end). Returns null for a malformed statement.
 */
export function relativeInterval(relative: RelativeTime, anchor: {older: number; younger: number}): RelativeBounds | null {
  const a = relative.amount
  if (!(a >= 0) || !Number.isFinite(a) || !(anchor.older >= anchor.younger)) return null
  let near: number, far: number, open = false
  switch (relative.approx) {
    case 'exact': near = far = a; break
    case 'about': {const t = relative.tolerance ?? a / 10; if (!(t >= 0)) return null; near = Math.max(0, a - t); far = a + t; break}
    case 'more-than': near = a; if (relative.upTo === undefined) {far = a; open = true} else if (relative.upTo >= a) far = relative.upTo; else return null; break
    case 'less-than': if (relative.openFar) return null; near = 0; far = a; break
    default: return null
  }
  // 0.20.0: an open far end keeps its known limit (the reading's far bound).
  if (relative.openFar !== undefined) {if (typeof relative.openFar !== 'boolean') return null; if (relative.openFar) open = true}
  if (relative.direction === 'before') return open ? {older: anchor.older + far, younger: anchor.younger + near, openOlder: true} : {older: anchor.older + far, younger: anchor.younger + near}
  if (relative.direction === 'after') return open ? {older: anchor.older - near, younger: anchor.younger - far, openYounger: true} : {older: anchor.older - near, younger: anchor.younger - far}
  return null
}

const isRelative = (t: AgeInterval) => t.relative !== undefined || t.relativeOlder !== undefined || t.relativeYounger !== undefined

/**
 * The bounds an interval's relative statements give (0.19.0): `relative` for the whole interval,
 * or `relativeOlder` and `relativeYounger` for each end, the older bound from the reading of the
 * first, the younger from the second (an end without a statement keeps its stored bound and
 * flag). `anchorOf` gives the interval of a statement's anchor. Undefined when an anchor is not
 * known; null for a malformed statement or ends that cross (older after younger).
 */
export function relativeBounds(time: AgeInterval, anchorOf: (relative: RelativeTime) => {older: number; younger: number} | undefined): RelativeBounds | null | undefined {
  if (time.relative !== undefined) {
    const anchor = anchorOf(time.relative)
    return anchor && relativeInterval(time.relative, anchor)
  }
  let older = time.older, younger = time.younger, openOlder = !!time.openOlder, openYounger = !!time.openYounger
  if (time.relativeOlder !== undefined) {
    const anchor = anchorOf(time.relativeOlder)
    if (!anchor) return undefined
    const b = relativeInterval(time.relativeOlder, anchor)
    if (!b) return null
    older = b.older; openOlder = !!b.openOlder
  }
  if (time.relativeYounger !== undefined) {
    const anchor = anchorOf(time.relativeYounger)
    if (!anchor) return undefined
    const b = relativeInterval(time.relativeYounger, anchor)
    if (!b) return null
    younger = b.younger; openYounger = !!b.openYounger
  }
  if (!(older >= younger)) return null
  const out: RelativeBounds = {older, younger}
  if (openOlder) out.openOlder = true
  if (openYounger) out.openYounger = true
  return out
}

/**
 * A span whose ends are stated relative to anchors (0.19.0) for a reader: "500 years after the
 * Cataclysm – about 1,500 years after the Cataclysm" / 「大灾变之后500年至大灾变之后约1,500年」.
 * An end without a statement is left to the caller (`fallback`, e.g. `formatTime` of the bound);
 * `relative` (one statement for the whole interval) is `formatRelativeTime`.
 */
export function formatRelativeSpan(time: Pick<AgeInterval, 'relative' | 'relativeOlder' | 'relativeYounger'>, options: {language?: Lang; anchors?: {older?: string; younger?: string}; unit?: LocalizedText; fallback?: (end: 'older' | 'younger') => string} = {}): string {
  const language = options.language ?? 'en'
  if (time.relative) return formatRelativeTime(time.relative, {language, anchor: options.anchors?.older, unit: options.unit})
  const end = (which: 'older' | 'younger') => {
    const r = which === 'older' ? time.relativeOlder : time.relativeYounger
    return r ? formatRelativeTime(r, {language, anchor: options.anchors?.[which], unit: options.unit}) : options.fallback?.(which) ?? '?'
  }
  return language === 'zh' ? `${end('older')}至${end('younger')}` : `${end('older')} – ${end('younger')}`
}

// ---------------------------------------------------------------------------------------------
// Name tables

/** One name of a name table (0.17.0): the text, or the text with what differs from the table's defaults. */
export interface NameTableEntry {
  text: string
  standing?: NameStanding
  verification?: NameVerification
  /** Source of the attesting claim (else `NameTableOptions.source`). */
  source?: string
  /** Where the name is in the source; a string is the one-line shorthand (0.25.0). */
  locator?: CitationLocatorInput
  edition?: LocalizedText
}
export interface NameTableOptions {
  /** Standing of a language's names when an entry gives none: `{en: 'original', 'zh-Hans': 'official', ja: 'editorial'}`. */
  standing: Readonly<Record<string, NameStanding>>
  /** Source of the attesting claims; an `official` or `published` name without one is a problem. */
  source?: string
  /** Id of the claim that attests a name. Default `name:<ref>:<language>`. */
  claimId?: (ref: ContentRef, language: string) => string
  /** Standings whose names get an attesting claim. Default official and published (those validation requires one for). */
  attest?: readonly NameStanding[]
}
/**
 * Name records and their attesting claims from a table of names by entity and language
 * (0.17.0): `{'teyvat:place:mondstadt': {en: 'Mondstadt', 'zh-Hans': '蒙德', ja: {text: 'モンド', verification: 'unverified'}}}`.
 * Each name takes its language's standing unless its entry gives one; official and published
 * names (or the standings in `attest`) get one claim each, linking the source with the entry's
 * locator, so that validation's rule that they be attested holds by construction. A name that
 * needs a claim and has no source is reported and gets none. Input order is kept; the table is
 * not modified.
 */
export function nameRecordsFrom(table: Readonly<Record<ContentRef, Readonly<Record<string, string | NameTableEntry>>>>, options: NameTableOptions): {names: Map<ContentRef, NameRecord[]>; claims: Claim[]; problems: string[]} {
  const names = new Map<ContentRef, NameRecord[]>(), claims: Claim[] = [], problems: string[] = []
  const attest = options.attest ?? ['official', 'published']
  for (const ref of Object.keys(table)) {
    const records: NameRecord[] = []
    for (const language of Object.keys(table[ref])) {
      const raw = table[ref][language]
      const entry: NameTableEntry = typeof raw === 'string' ? {text: raw} : raw
      const standing = entry.standing ?? options.standing[language]
      if (!standing) {problems.push(`${ref}: no standing for ${language}`); continue}
      const record: NameRecord = {text: entry.text, language, standing, claims: []}
      if (entry.edition) record.edition = entry.edition
      if (entry.verification) record.verification = entry.verification
      const source = entry.source ?? options.source
      if (attest.includes(standing)) {
        if (!source) problems.push(`${ref}: ${standing} name "${entry.text}" (${language}) has no source`)
        else {
          const id = options.claimId ? options.claimId(ref, language) : `name:${ref}:${language}`
          claims.push({
            id, subject: ref, nature: 'editorial', confidence: entry.verification === 'unverified' ? 'low' : 'medium',
            statement: {en: `Named "${entry.text}" (${language}).`, zh: `名称「${entry.text}」（${language}）。`},
            links: [entry.locator ? {sourceId: source, relation: 'supports', locator: entry.locator} : {sourceId: source, relation: 'supports'}],
          })
          record.claims.push(id)
        }
      }
      records.push(record)
    }
    names.set(ref, records)
  }
  return {names, claims, problems}
}
