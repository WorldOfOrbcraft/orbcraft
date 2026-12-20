import {isPlainArray, isPlainObject, serializeContentValue} from './canonical'
import {sha256Hex} from '../data/sha256'
import {checkRegionTopology} from './regions'
import {timeSystemOf} from './calendar'
import {CONTENT_PACK_FORMAT, type Claim, type ContentPack, type SourceRecord} from './types'
import {ContentPackError, contentPackProblems, type PackProblem, type ValidateOptions} from './packCheck'

export {ContentPackError, MODEL_PROFILE, type PackProblem, type ValidateOptions} from './packCheck'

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
  return contentPackProblems(pack, options, checkRegionTopology)
}

/** Parses JSON text or an object and throws `ContentPackError` when validation fails. */
export function parseContentPack(input: string | unknown, options: ValidateOptions = {}): ContentPack {
  const pack = (typeof input === 'string' ? JSON.parse(input) : input) as ContentPack
  if (!pack || typeof pack !== 'object') throw new ContentPackError([{path: '', message: 'not an object'}])
  const problems = validateContentPack(pack, options)
  if (problems.length) throw new ContentPackError(problems)
  return pack
}

/** Stable JSON: sorted keys, undefined dropped, array order kept. Equal packs serialize equally. */
export function serializeContentPack(pack: ContentPack, indent?: number): string {
  return serializeContentValue(pack, indent)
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
 * 0.46: strings, the commonest values, are told first; an array is told by `Array.isArray` before its prototype (an
 * array that is not plain now returns false at once, where it may have been walked as an object: false only defers
 * to the text); a hole reads undefined on either side, which ends the walk as the `in` tests did; and an undefined
 * value is matched where it is read. The walk is about a fifth shorter on a pack against its parsed copy.
 */
function sameJson(a: unknown, b: unknown, depth: number): boolean {
  if (typeof a === 'string') return a === b
  if (typeof a !== 'object' || a === null) {
    if (typeof a === 'number') return typeof b === 'number' && Number.isFinite(a) && a === b
    return (typeof a === 'boolean' || a === null) && a === b
  }
  if (typeof b !== 'object' || b === null || depth > 200) return false
  if (Array.isArray(a)) {
    if (!isPlainArray(a) || !isPlainArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) {const x = a[i]; if (x === undefined || !sameJson(x, b[i], depth + 1)) return false}
    return true
  }
  if (!isPlainObject(a) || !isPlainObject(b)) return false
  const ka = Object.keys(a), kb = Object.keys(b), n = ka.length
  if (n !== kb.length) return false
  for (let i = 0; i < n; i++) {
    const key = ka[i]
    if (key !== kb[i]) return false
    const x = a[key]
    if (x === undefined) {if (b[key] === undefined) continue; return false}
    if (!sameJson(x, b[key], depth + 1)) return false
  }
  return true
}

export interface MergeResult {pack: ContentPack; conflicts: string[]}
/**
 * Merges packs from several producers for display. Items keep their ids; an id that appears
 * twice with different content is a conflict and the first pack wins. The result is marked as
 * an outline when one of the packs is; to put full items in place of their outline forms use
 * `fillContentOutline`, since here an outline item and its full item count as a conflict.
 * Two items are compared by their canonical JSON (`serializeContentPack`). Since 0.46 the same object met twice (the
 * chunks of `splitContentPack` share what several of them cite) is one item and is not compared: before, an object
 * that cannot be serialized (a cycle, a BigInt) threw here when it was met twice.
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
      // 0.46: the same object twice is one item, not compared. The chunks of `splitContentPack` share the sources and
      // claims that several of them cite, and `fillContentOutline` merges them all.
      else if (prior !== item && !sameJson(prior, item, 0)) {
        let text = priorText.get(id)
        if (text === undefined) priorText.set(id, text = serializeContentValue(prior))
        if (text !== serializeContentValue(item)) conflicts.push(`${kind}/${id}: ${pack.id} differs from an earlier pack`)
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
  const policies = new Set(packs.map(p => p.textPolicy && serializeContentValue(p.textPolicy)))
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
