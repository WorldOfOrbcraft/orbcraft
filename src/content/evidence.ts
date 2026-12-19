import type {Claim, ClaimLink, ClaimRelation, Confidence, ContentRef, LocalizedText, SourceRecord} from './types'

/**
 * The one way a `LocalizedText` is read (0.23.0, docs/interact-0230.md): the text in `language`, else English, else the
 * first non-empty text there is (data that lacks English at run time); undefined without a text. `localized` is the
 * same with '' for none. Since 0.24.0 both take partial texts (`{zh: '…'}` without `en`, a site's `Partial<Text>`),
 * so a bilingual site's one-line `pick(text, lang)` is `localized(text, lang)`.
 */
export function localizedOptional(text: Partial<LocalizedText> | undefined, language: keyof LocalizedText = 'en'): string | undefined {
  return text && (text[language] ?? text.en ?? Object.values(text as object).find(value => typeof value === 'string' && value !== ''))
}
export function localized(text: Partial<LocalizedText> | undefined, language: keyof LocalizedText = 'en'): string {
  return localizedOptional(text, language) ?? ''
}
/**
 * Whether a value (an entity attribute, parsed JSON) is a localized text: a plain object, not an array, whose `en` and
 * `zh` are strings where present and one of them at least (0.44). An `AttributeValue` narrowed by `typeof value ===
 * 'object'` may still be a list of refs or values; this guard lets `localized` read it without a cast.
 */
export function isLocalizedText(value: unknown): value is Partial<LocalizedText> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const {en, zh} = value as {en?: unknown; zh?: unknown}
  return (en !== undefined || zh !== undefined) && (en === undefined || typeof en === 'string') && (zh === undefined || typeof zh === 'string')
}

/**
 * The ref a claim about a whole region layer names as its `subject`: the layer's own `ref`, or
 * `regionLayers/<id>` (the path search documents use for a layer) without one (0.16.0).
 */
export function regionLayerRef(layer: {id: string; ref?: ContentRef}): ContentRef {
  return layer.ref ?? `regionLayers/${layer.id}`
}
export function makeRef(producer: string, type: string, id: string): ContentRef {
  if (!/^[a-z][a-z0-9-]*$/.test(producer) || !/^[a-z][a-z0-9-]*$/.test(type)) throw new RangeError('Producer and type are lower-case slugs')
  return `${producer}:${type}:${id}`
}
export function parseRef(ref: ContentRef): {producer: string; type: string; id: string} | null {
  const first = ref.indexOf(':'), second = ref.indexOf(':', first + 1)
  if (first <= 0 || second <= first + 1 || second === ref.length - 1) return null
  return {producer: ref.slice(0, first), type: ref.slice(first + 1, second), id: ref.slice(second + 1)}
}

export interface EvidenceTally {supports: number; contradicts: number; contextualizes: number; sources: number}
export function tallyLinks(links: readonly ClaimLink[]): EvidenceTally {
  const tally = {supports: 0, contradicts: 0, contextualizes: 0, sources: 0}
  const sources = new Set<string>()
  for (const link of links) {tally[link.relation]++; sources.add(link.sourceId)}
  tally.sources = sources.size
  return tally
}

/** Locator text such as "pp. 12–14, fig. 3". */
export function formatLocator(link: ClaimLink): string {
  return [link.pages && `pp. ${link.pages}`, link.table && `table ${link.table}`, link.figure && `fig. ${link.figure}`].filter(Boolean).join(', ')
}

/**
 * Wraps an older source-id list (such as Homo's `sourceIds` + `locator`) as one claim,
 * without changing the stored record. Every link defaults to `supports`.
 */
export function claimFromSources(subject: ContentRef, statement: LocalizedText, sourceIds: readonly string[], options: {id?: string; nature?: Claim['nature']; confidence?: Confidence; relation?: ClaimRelation; locators?: Readonly<Record<string, string>>} = {}): Claim {
  return {
    id: options.id ?? `${subject}#claim`,
    subject, statement,
    nature: options.nature ?? 'scientific',
    confidence: options.confidence ?? 'medium',
    links: sourceIds.map(sourceId => ({sourceId, relation: options.relation ?? 'supports', ...(options.locators?.[sourceId] ? {pages: options.locators[sourceId]} : {})})),
  }
}

export interface ClaimIndex {
  claims: ReadonlyMap<string, Claim>
  sources: ReadonlyMap<string, SourceRecord>
  bySubject: ReadonlyMap<ContentRef, readonly Claim[]>
}
export function indexClaims(claims: readonly Claim[], sources: readonly SourceRecord[]): ClaimIndex {
  const bySubject = new Map<ContentRef, Claim[]>()
  for (const claim of claims) {
    const list = bySubject.get(claim.subject)
    if (list) list.push(claim)
    else bySubject.set(claim.subject, [claim])
  }
  return {claims: new Map(claims.map(c => [c.id, c])), sources: new Map(sources.map(s => [s.id, s])), bySubject}
}
