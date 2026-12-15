import type {PackProblem} from './pack'
import {relabelDefinition, type ContentRegistry, type LocatorKindDefinition, type PlacementBasisDefinition, type PlacementPrecisionDefinition} from './registry'
import type {CitationLocator, ContentPack, LocalizedText, PackTextPolicy} from './types'

/**
 * Provenance fields of the content model (0.17.0): placement bases, citation locator kinds and
 * the names-only text policy. Built-in definitions are plain data; profiles add their own
 * (`ContentProfile.placementBases`, `ContentProfile.locatorKinds`) and a registry's definition
 * of an id wins over the built-in one.
 */

/** Built-in placement bases, the best founded first. */
export const PLACEMENT_BASES: readonly PlacementBasisDefinition[] = [
  {id: 'measured', label: {en: 'Measured', zh: '实测'}, nature: 'scientific', rank: 0},
  {id: 'stated', label: {en: 'Stated in the work', zh: '原作给出'}, nature: 'editorial', rank: 1},
  {id: 'inferred', label: {en: 'Inferred', zh: '推定'}, nature: 'editorial', rank: 2},
  {id: 'schematic', label: {en: 'Schematic', zh: '示意'}, nature: 'illustrative', rank: 3},
  {id: 'unverified', label: {en: 'To be checked', zh: '待核'}, nature: 'editorial', rank: 4},
]
/** A placement basis by id: the registry's, else the built-in one; with the registry's words (0.24.0, `relabel`). */
export function placementBasis(id: string, registry?: Pick<ContentRegistry, 'placementBases' | 'relabel'>): PlacementBasisDefinition | undefined {
  return relabelDefinition(registry?.placementBases?.get(id) ?? PLACEMENT_BASES.find(basis => basis.id === id), registry?.relabel?.placementBases)
}

/**
 * Built-in placement precisions (0.20.0), the finest first. The radii are illustrative typical
 * sizes for drawing a coarse point (a disc), not measurements: `Placement.radiusM` or a profile's
 * definition of the same id gives a better one.
 */
export const PLACEMENT_PRECISIONS: readonly PlacementPrecisionDefinition[] = [
  {id: 'site', label: {en: 'Site', zh: '地点级'}, rank: 0, radiusM: 500},
  {id: 'city', label: {en: 'City', zh: '城市级'}, rank: 1, radiusM: 10_000},
  {id: 'county', label: {en: 'County', zh: '县级'}, rank: 2, radiusM: 40_000},
  {id: 'region', label: {en: 'Region', zh: '地区级'}, rank: 3, radiusM: 200_000},
  {id: 'country', label: {en: 'Country', zh: '国家级'}, rank: 4, radiusM: 500_000},
  {id: 'sea', label: {en: 'Sea', zh: '海域级'}, rank: 4, radiusM: 500_000},
  {id: 'continent', label: {en: 'Continent', zh: '大洲级'}, rank: 5, radiusM: 2_000_000},
]
/** A placement precision by id: the registry's, else the built-in one; with the registry's words (0.24.0, `relabel`). */
export function placementPrecision(id: string, registry?: Pick<ContentRegistry, 'placementPrecisions' | 'relabel'>): PlacementPrecisionDefinition | undefined {
  return relabelDefinition(registry?.placementPrecisions?.get(id) ?? PLACEMENT_PRECISIONS.find(p => p.id === id), registry?.relabel?.placementPrecisions)
}

/** Built-in citation locator kinds. */
export const LOCATOR_KINDS: readonly LocatorKindDefinition[] = [
  {id: 'book', label: {en: 'Book', zh: '书'}, anyOf: ['volume', 'part', 'chapter', 'section', 'page']},
  {id: 'game', label: {en: 'Game', zh: '游戏'}, anyOf: ['area', 'quest', 'item']},
  {id: 'page', label: {en: 'Web page', zh: '网页'}, required: ['title']},
  {id: 'url', label: {en: 'URL', zh: '网址'}, required: ['url']},
  {id: 'map', label: {en: 'Map', zh: '地图'}, anyOf: ['sheet', 'grid']},
]
/** A locator kind by id: the registry's, else the built-in one; with the registry's words (0.24.0, `relabel`). */
export function locatorKind(id: string, registry?: Pick<ContentRegistry, 'locatorKinds' | 'relabel'>): LocatorKindDefinition | undefined {
  return relabelDefinition(registry?.locatorKinds?.get(id) ?? LOCATOR_KINDS.find(kind => kind.id === id), registry?.relabel?.locatorKinds)
}
/** A locator field as text: own fields, then `extra`; `text` is its English text. */
export function locatorField(locator: CitationLocator, field: string): string | undefined {
  const value = field === 'text' ? locator.text?.en : (locator as unknown as Record<string, unknown>)[field] ?? locator.extra?.[field]
  return typeof value === 'string' && /\S/.test(value) ? value : undefined
}
/** What is wrong with one locator, by its kind's definition (an open registry accepts unknown kinds). */
export function locatorProblems(locator: CitationLocator, registry?: Pick<ContentRegistry, 'locatorKinds' | 'open'>): string[] {
  if (!locator || typeof locator !== 'object' || typeof locator.kind !== 'string') return ['locator needs a kind']
  const out: string[] = []
  const kind = locatorKind(locator.kind, registry)
  if (!kind) {if (!registry?.open) out.push(`unknown locator kind ${locator.kind}`)}
  else {
    for (const field of kind.required ?? []) if (!locatorField(locator, field)) out.push(`${kind.id} locator needs ${field}`)
    if (kind.anyOf?.length && !locatorField(locator, 'text') && !kind.anyOf.some(field => locatorField(locator, field))) out.push(`${kind.id} locator needs one of ${kind.anyOf.join(', ')} or text`)
  }
  if (locator.url !== undefined && !/^[a-z][a-z\d+.-]*:\S+$/i.test(locator.url)) out.push('locator url is not an absolute URL')
  if (locator.accessed !== undefined && !/^-?\d{4,6}-\d\d-\d\d/.test(locator.accessed)) out.push('locator accessed is not an ISO date')
  return out
}

/** Longest one-line text of a names-only pack when `maxLine` is not given. */
export const NAMES_ONLY_MAX_LINE = 80

/**
 * Every text of `pack` that a names-only policy forbids (see `PackTextPolicy`), in pack order:
 * reader text, and names, titles, labels, aliases and text attributes that are not one short
 * line. `policy` defaults to the pack's own; without one there is nothing to report. Shared by
 * `validateContentPack` and `auditContentPack`; the pack is not modified.
 */
export function textPolicyProblems(pack: ContentPack, policy: PackTextPolicy | undefined = pack.textPolicy): PackProblem[] {
  if (policy === undefined) return []
  const problems: PackProblem[] = []
  if (!policy || policy.mode !== 'names-only') return [{path: 'textPolicy', message: `unknown text policy ${(policy as {mode?: unknown} | null)?.mode}`}]
  const max = policy.maxLine ?? NAMES_ONLY_MAX_LINE
  if (!(max > 0)) problems.push({path: 'textPolicy', message: 'maxLine must be positive'})
  const prose = (value: unknown, path: string, field: string) => {
    if (value !== undefined) problems.push({path: `${path}/${field}`, message: `${field} is reader text, which a names-only pack does not carry`})
  }
  const line = (value: string | undefined, path: string, limit = max) => {
    if (typeof value !== 'string') return
    if (value.includes('\n') || value.includes('\r')) problems.push({path, message: 'more than one line'})
    else if (value.length > limit) problems.push({path, message: `${value.length} characters, more than one line of ${limit}`})
  }
  const texts = (value: LocalizedText | undefined, path: string, limit = max) => {
    if (value && typeof value === 'object') for (const language in value) line((value as unknown as Record<string, string>)[language], `${path}.${language}`, limit)
  }
  const attributes = (values: Record<string, unknown> | undefined, path: string) => {
    const walk = (value: unknown, at: string) => {
      if (typeof value === 'string') line(value, at)
      else if (Array.isArray(value)) value.forEach((item, i) => walk(item, `${at}/${i}`))
      else if (value && typeof value === 'object') texts(value as LocalizedText, at)
    }
    for (const key in values ?? {}) walk(values![key], `${path}/attributes/${key}`)
  }
  const placement = (value: {note?: LocalizedText} | undefined, path: string) => prose(value?.note, `${path}/placement`, 'note')
  for (const claim of pack.claims ?? []) {
    const path = `claims/${claim.id}`
    if (claim.verbatim) problems.push({path: `${path}/verbatim`, message: 'a quotation is reader text, which a names-only pack does not carry'})
    texts(claim.statement, `${path}/statement`, Infinity)
    for (const link of claim.links ?? []) prose(link.quote, path, 'quote')
  }
  for (const entity of pack.entities ?? []) {
    const path = `entities/${entity.ref}`
    prose(entity.summary, path, 'summary'); prose(entity.body, path, 'body')
    texts(entity.name, `${path}/name`)
    entity.aliases?.forEach((alias, i) => texts(alias, `${path}/aliases/${i}`))
    entity.names?.forEach((name, i) => {line(name.text, `${path}/names/${i}/text`); texts(name.edition, `${path}/names/${i}/edition`); prose(name.note, `${path}/names/${i}`, 'note')})
    entity.places?.forEach((place, i) => {texts(place.label, `${path}/places/${i}/label`); placement(place.placement, `${path}/places/${i}`)})
    entity.datings?.forEach(dating => texts(dating.label, `${path}/datings/${dating.id}/label`))
    attributes(entity.attributes, path)
  }
  for (const event of pack.events ?? []) {
    const path = `events/${event.id}`
    prose(event.summary, path, 'summary')
    texts(event.title, `${path}/title`)
    event.phases?.forEach(phase => texts(phase.label, `${path}/phases/${phase.id}/label`))
    event.datings?.forEach(dating => texts(dating.label, `${path}/datings/${dating.id}/label`))
    event.participants?.forEach((participant, i) => texts(participant.label, `${path}/participants/${i}/label`))
    texts(event.outcome?.label, `${path}/outcome/label`)
    event.causes?.forEach(cause => texts(cause.label, `${path}/causes/${cause.id}/label`))
    placement(event.placement, path)
  }
  for (const relation of pack.relations ?? []) {
    const path = `relations/${relation.id}`
    prose(relation.explanation, path, 'explanation')
    attributes(relation.attributes, path)
  }
  for (const dispersal of pack.dispersals ?? []) {
    const path = `dispersals/${dispersal.id}`
    texts(dispersal.title, `${path}/title`)
    for (const leg of dispersal.legs ?? []) for (const anchor of [leg.from, leg.to, ...(leg.via ?? [])]) {
      texts(anchor?.label, `${path}/legs/${leg.id}/label`); placement(anchor?.placement, `${path}/legs/${leg.id}`)
    }
  }
  for (const tree of pack.trees ?? []) {
    texts(tree.title, `trees/${tree.id}/title`)
    for (const node of tree.nodes ?? []) {line(node.label, `trees/${tree.id}/${node.id}/label`); texts(node.name, `trees/${tree.id}/${node.id}/name`)}
  }
  for (const layer of pack.regionLayers ?? []) {
    const path = `regionLayers/${layer.id}`
    texts(layer.title, `${path}/title`); placement(layer.placement, path)
    for (const region of layer.regions ?? []) {
      texts(region.name, `${path}/${region.id}/name`); placement(region.placement, `${path}/${region.id}`)
      attributes(region.attributes, `${path}/${region.id}`)
    }
  }
  for (const frame of pack.frames ?? []) texts(frame.label, `frames/${frame.id}/label`)
  return problems
}
