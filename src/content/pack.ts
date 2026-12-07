import {sha256Hex} from '../data/verified'
import {checkLeg} from './dispersal'
import {checkLineage} from './lineage'
import {checkChronoScale} from './scale'
import {CONTENT_PACK_FORMAT, type AgeInterval, type Claim, type ContentPack, type SourceRecord} from './types'

export interface PackProblem {path: string; message: string}

function intervalProblems(path: string, interval: AgeInterval | undefined, problems: PackProblem[]) {
  if (!interval) return
  if (!Number.isFinite(interval.older) || !Number.isFinite(interval.younger)) problems.push({path, message: 'ages must be finite numbers'})
  else if (interval.older < interval.younger) problems.push({path, message: 'older bound is younger than younger bound'})
  for (const key of ['olderUncertainty', 'youngerUncertainty'] as const) {
    const value = interval[key]
    if (value !== undefined && !(value >= 0)) problems.push({path, message: `${key} must be non-negative`})
  }
}

/**
 * Structural and evidence checks: unique ids, valid intervals, every measure and leg tied to an
 * existing claim, every claim tied to an existing source, and scales and trees well formed.
 * The pack is not modified.
 */
export function validateContentPack(pack: ContentPack): PackProblem[] {
  const problems: PackProblem[] = []
  if (pack.format !== CONTENT_PACK_FORMAT) problems.push({path: 'format', message: `expected ${CONTENT_PACK_FORMAT}`})
  for (const key of ['id', 'version', 'producer', 'generatedAt'] as const) if (!pack[key]) problems.push({path: key, message: 'required'})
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
      for (const message of checkLeg(leg)) problems.push({path: `${base}/legs/${leg.id}`, message})
    }
  }
  for (const tree of pack.trees ?? []) {
    for (const message of checkLineage(tree)) problems.push({path: `trees/${tree.id}`, message})
    for (const node of tree.nodes) node.claims.forEach(id => claimRef(`trees/${tree.id}/${node.id}`, id))
  }
  for (const scale of pack.scales ?? []) for (const message of checkChronoScale(scale)) problems.push({path: `scales/${scale.id}`, message})
  return problems
}

export class ContentPackError extends Error {
  constructor(readonly problems: PackProblem[]) {
    super(`Invalid content pack: ${problems.slice(0, 5).map(p => `${p.path}: ${p.message}`).join('; ')}${problems.length > 5 ? ` (+${problems.length - 5} more)` : ''}`)
    this.name = 'ContentPackError'
  }
}
/** Parses JSON text or an object and throws `ContentPackError` when validation fails. */
export function parseContentPack(input: string | unknown): ContentPack {
  const pack = (typeof input === 'string' ? JSON.parse(input) : input) as ContentPack
  if (!pack || typeof pack !== 'object') throw new ContentPackError([{path: '', message: 'not an object'}])
  const problems = validateContentPack(pack)
  if (problems.length) throw new ContentPackError(problems)
  return pack
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value as object).sort().filter(k => (value as Record<string, unknown>)[k] !== undefined).map(k => [k, canonical((value as Record<string, unknown>)[k])]))
  return value
}
/** Stable JSON: sorted keys, undefined dropped, array order kept. Equal packs serialize equally. */
export function serializeContentPack(pack: ContentPack, indent?: number): string {
  return JSON.stringify(canonical(pack), null, indent)
}
export function contentPackDigest(pack: ContentPack): Promise<string> {
  return sha256Hex(serializeContentPack(pack))
}

export interface MergeResult {pack: ContentPack; conflicts: string[]}
/**
 * Merges packs from several producers for display. Items keep their ids; an id that appears
 * twice with different content is a conflict and the first pack wins.
 */
export function mergeContentPacks(id: string, packs: readonly ContentPack[], generatedAt = new Date().toISOString()): MergeResult {
  const conflicts: string[] = []
  const collect = <T extends {id: string}>(kind: string, pick: (pack: ContentPack) => readonly T[] | undefined) => {
    const out = new Map<string, T>()
    for (const pack of packs) for (const item of pick(pack) ?? []) {
      const prior = out.get(item.id)
      if (!prior) out.set(item.id, item)
      else if (serializeContentPack(prior as never) !== serializeContentPack(item as never)) conflicts.push(`${kind}/${item.id}: ${pack.id} differs from an earlier pack`)
    }
    return [...out.values()]
  }
  const axes = new Set(packs.map(p => JSON.stringify(canonical(p.timeAxis ?? {kind: 'earth-bp'}))))
  if (axes.size > 1) conflicts.push('timeAxis: packs use different time axes')
  return {conflicts, pack: {
    format: CONTENT_PACK_FORMAT, id, version: packs.map(p => `${p.id}@${p.version}`).join('+'), producer: 'merge', generatedAt,
    ...(packs[0]?.timeAxis ? {timeAxis: packs[0].timeAxis} : {}),
    sources: collect<SourceRecord>('sources', p => p.sources),
    claims: collect<Claim>('claims', p => p.claims),
    events: collect('events', p => p.events),
    dispersals: collect('dispersals', p => p.dispersals),
    trees: collect('trees', p => p.trees),
    scales: collect('scales', p => p.scales),
  }}
}
