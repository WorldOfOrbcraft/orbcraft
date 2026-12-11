import {parseRef} from './evidence'
import {
  visitAssignment, visitClaim, visitDispersal, visitEntity, visitEphemeris, visitEvent, visitFrame, visitLayer, visitRelation, visitTree,
  type PackRefVisitor,
} from './packrefs'
import {displayNameStanding, languageMatches} from './names'
import type {ContentRegistry} from './registry'
import type {AgeInterval, ContentEntity, ContentPack, ContentRef, LocalizedText} from './types'

/** One completeness finding. `code` is a lower-case slug such as `missing-translation`. */
export interface AuditIssue {code: string; severity: 'error' | 'warning' | 'info'; ref?: string; path?: string; message: string}
/** `have` of `of` items meet `metric` (e.g. `entities.name.zh`). */
export interface AuditCoverage {metric: string; have: number; of: number}
export interface ContentAudit {
  /** Item counts: `sources`, `claims`, `entities`, `entities:<type>`, `legs`, `regions`... */
  totals: Record<string, number>
  coverage: AuditCoverage[]
  /** Listed issues, at most `maxIssuesPerCode` per code, in pack order. */
  issues: AuditIssue[]
  /** Number of issues per code, including those not listed. */
  issueCounts: Record<string, number>
}
/**
 * An audit rule plugin (0.17.0). Its findings take its `code` and, unless a finding says
 * otherwise, its `severity`, and share the per-code limit; `totals` and `coverage` add counts and
 * metrics to the report. Pass rules in `AuditOptions.rules`, or register them on a profile
 * (`ContentProfile.auditRules`) and pass the registry. `modelRules` of `/content/model` are rules.
 */
export interface AuditRule {
  code: string
  severity: AuditIssue['severity']
  check?: (pack: ContentPack, context: {registry?: ContentRegistry}) => Iterable<{ref?: string; path?: string; message: string; severity?: AuditIssue['severity']}>
  totals?: (pack: ContentPack, context: {registry?: ContentRegistry}) => Record<string, number>
  coverage?: (pack: ContentPack, context: {registry?: ContentRegistry}) => AuditCoverage[]
}
export interface AuditOptions {
  /** 0.17.0: audit rule plugins, run after `checks`. */
  rules?: readonly AuditRule[]
  /** 0.17.0: a registry whose `auditRules` run after `rules`. */
  registry?: ContentRegistry
  /** Languages every reader text should have. Default `['en', 'zh']`. */
  languages?: readonly string[]
  /** Extra checks; their issues follow the built-in ones and share the per-code limit. */
  checks?: readonly ((pack: ContentPack) => AuditIssue[])[]
  /** Issues listed per code (the rest are only counted). Default 200. */
  maxIssuesPerCode?: number
  /**
   * True for a reference to something that is defined elsewhere on purpose: in another pack
   * the site loads beside this one, or in a catalogue. Such a reference is counted
   * (`totals.externalRefs`, each place it occurs) and not reported as `dangling-ref`.
   */
  external?: (ref: ContentRef) => boolean
  /**
   * Texts that are verbatim quotations in the language they were written in (an inscription, a
   * line of the story) and so have no translation: true for such a text, by the path of its item
   * (`entities/<ref>`, `events/<id>`) and its field (`name`, `summary`, `body`, `title`...). They are not reported
   * as `missing-translation` and are counted in `totals.verbatimTexts`. Claims say so themselves
   * (`Claim.verbatim`), whatever this answers. Default: none (0.16.0).
   */
  verbatim?: (text: LocalizedText, path: string, field: string) => boolean
  /**
   * References to objects of the site that are not entities of any pack (`map`, `turf`, a page):
   * claims about how the map was drawn name them as their subject. A list of such refs, or true
   * for one. They are counted (`totals.nonEntityRefs`, each place one occurs) and not reported as
   * `dangling-ref`. Default: none (0.16.0).
   */
  nonEntityRefs?: readonly ContentRef[] | ((ref: ContentRef) => boolean)
  /**
   * Which entities that nothing links to are reported as `orphan-entity`: true (the default:
   * all), false (none), or a function that is true for an entity to report (works and people
   * stand on their own; a place should be linked). Default true (0.16.0).
   */
  orphans?: boolean | ((entity: ContentEntity) => boolean)
}

const text = (value: LocalizedText | undefined, language: string): string | undefined =>
  value ? (value as unknown as Record<string, string | undefined>)[language] : undefined
// `\S` matches exactly what `trim` keeps, without copying long bodies.
const NON_BLANK = /\S/
const filled = (value: string | undefined): boolean => {
  if (value === undefined || value.length === 0) return false
  const c = value.charCodeAt(0)
  return (c > 32 && c < 127) || NON_BLANK.test(value)
}
const normalName = (value: string): string => value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()

/**
 * Completeness audit of a content pack. `validateContentPack` answers "is it legal" (ids,
 * intervals, evidence links, topology); the audit answers "is it complete": translation and
 * text coverage, items without evidence, sources and claims nothing uses, references the pack
 * does not define (unless `external` says they are defined elsewhere), entities nothing
 * connects to, duplicate names and blank text. It does not repeat structural validation.
 * Output order follows the pack; the pack is not modified.
 * An outline (`outlineContentPack`) carries no evidence or long text by design: the audit says
 * so once (`outline`), reports no `no-claims` issues for it, and its evidence and body coverage
 * describe the outline, not the pack it was made from. Audit the full pack.
 */
export function auditContentPack(pack: ContentPack, options: AuditOptions = {}): ContentAudit {
  const languages = options.languages ?? ['en', 'zh']
  const maxPerCode = options.maxIssuesPerCode ?? 200
  // Text keys inspected: English plus the audited languages.
  const keys = languages.includes('en') ? languages : ['en', ...languages]
  const hasAny = (value: LocalizedText | undefined): boolean => {
    if (value) for (let i = 0; i < keys.length; i++) if (filled(text(value, keys[i]))) return true
    return false
  }
  const issues: AuditIssue[] = []
  const issueCounts: Record<string, number> = {}
  const outlined = pack.outline !== undefined
  /** Counts one issue of a code and says whether to list it (messages are built only then). */
  const listed = (code: string): boolean => {
    const count = (issueCounts[code] ?? 0) + 1
    issueCounts[code] = count
    return count <= maxPerCode
  }

  const sources = pack.sources ?? [], claimList = pack.claims ?? []
  const entities = pack.entities ?? [], relations = pack.relations ?? [], events = pack.events ?? []
  const dispersals = pack.dispersals ?? [], trees = pack.trees ?? [], layers = pack.regionLayers ?? []
  const assignments = pack.regionAssignments ?? [], frames = pack.frames ?? [], ephemerides = pack.ephemerides ?? []
  const scales = pack.scales ?? []

  // Totals.
  const totals: Record<string, number> = {}
  let links = 0, legs = 0, nodes = 0, regions = 0, units = 0, phases = 0
  for (const c of claimList) links += c.links.length
  for (const d of dispersals) legs += d.legs.length
  for (const t of trees) nodes += t.nodes.length
  for (const l of layers) regions += l.regions.length
  for (const s of scales) units += s.units.length
  for (const e of events) phases += e.phases?.length ?? 0
  totals.sources = sources.length
  totals.claims = claimList.length
  totals.claimLinks = links
  totals.entities = entities.length
  const byType = new Map<string, number>()
  for (const e of entities) byType.set(e.type, (byType.get(e.type) ?? 0) + 1)
  for (const [type, count] of byType) totals[`entities:${type}`] = count
  totals.relations = relations.length
  totals.events = events.length
  totals.eventPhases = phases
  totals.dispersals = dispersals.length
  totals.legs = legs
  totals.trees = trees.length
  totals.lineageNodes = nodes
  totals.scales = scales.length
  totals.chronoUnits = units
  totals.regionLayers = layers.length
  totals.regions = regions
  totals.regionAssignments = assignments.length
  totals.frames = frames.length
  totals.ephemerides = ephemerides.length

  // References to claims and sources.
  const usedClaims = new Set<string>(), usedSources = new Set<string>()
  const visitor: PackRefVisitor = {
    claim: id => {usedClaims.add(id)}, source: id => {usedSources.add(id)},
    frame: () => {}, ephemeris: () => {}, layer: () => {},
  }
  for (const c of claimList) visitClaim(c, visitor)
  for (const e of events) visitEvent(e, visitor)
  for (const e of entities) visitEntity(e, visitor)
  for (const r of relations) visitRelation(r, visitor)
  for (const d of dispersals) visitDispersal(d, visitor)
  for (const t of trees) visitTree(t, visitor)
  for (const l of layers) visitLayer(l, visitor)
  for (const a of assignments) visitAssignment(a, visitor)
  for (const f of frames) visitFrame(f, visitor)
  for (const e of ephemerides) visitEphemeris(e, visitor)

  // Coverage.
  const coverage: AuditCoverage[] = []
  const measure = <T>(metric: string, items: readonly T[], test: (item: T) => boolean) => {
    let have = 0
    for (let i = 0; i < items.length; i++) if (test(items[i])) have++
    coverage.push({metric, have, of: items.length})
  }
  // Text metrics: one pass per field, all languages at once.
  const textMetric = <T>(name: string, items: readonly T[], get: (item: T) => LocalizedText | undefined) => {
    const have = new Array<number>(languages.length).fill(0)
    for (let i = 0; i < items.length; i++) {
      const value = get(items[i])
      if (value) for (let l = 0; l < languages.length; l++) if (filled(text(value, languages[l]))) have[l]++
    }
    for (let l = 0; l < languages.length; l++) coverage.push({metric: `${name}.${languages[l]}`, have: have[l], of: items.length})
  }
  const allNodes = trees.flatMap(t => t.nodes), allRegions = layers.flatMap(l => l.regions)
  textMetric('entities.name', entities, e => e.name)
  textMetric('entities.summary', entities, e => e.summary)
  textMetric('entities.body', entities, e => e.body)
  // Name records are optional: their metrics appear once a pack has any.
  if (entities.some(e => e.names?.length)) {
    measure('entities.names', entities, e => !!e.names?.length)
    for (const language of languages) measure(`entities.name.${language}.recorded`, entities, e => displayNameStanding(e, language) !== undefined)
  }
  textMetric('events.title', events, e => e.title)
  textMetric('events.summary', events, e => e.summary)
  textMetric('dispersals.title', dispersals, d => d.title)
  textMetric('trees.title', trees, t => t.title)
  textMetric('lineageNodes.name', allNodes, n => n.name)
  textMetric('regionLayers.title', layers, l => l.title)
  textMetric('regions.name', allRegions, r => r.name)
  textMetric('claims.statement', claimList, c => c.statement)
  measure('entities.body', entities, e => hasAny(e.body))
  measure('entities.claims', entities, e => e.claims.length > 0)
  measure('events.claims', events, e => e.claims.length > 0)
  measure('dispersals.claims', dispersals, d => d.claims.length > 0)
  measure('relations.claims', relations, r => r.claims.length > 0)
  measure('regionLayers.claims', layers, l => l.claims.length > 0)
  measure('regionAssignments.claims', assignments, a => a.claims.length > 0)
  measure('lineageNodes.claims', allNodes, n => n.claims.length > 0)
  const sourceById = new Map(sources.map(s => [s.id, s]))
  // A claim is located when every link names pages, a table, a figure or (0.17.0) a locator, or its source has a locator.
  measure('claims.located', claimList, c => c.links.length > 0 && c.links.every(l => !!(l.pages || l.table || l.figure || l.locator || sourceById.get(l.sourceId)?.locator)))
  measure('sources.cited', sources, s => usedSources.has(s.id))
  measure('claims.used', claimList, c => usedClaims.has(c.id))

  // Defined refs and refs the pack points at.
  const defined = new Set<ContentRef>()
  for (const e of entities) defined.add(e.ref)
  for (const e of events) defined.add(e.ref)
  for (const d of dispersals) defined.add(d.ref)
  for (const t of trees) defined.add(t.ref)
  for (const r of allRegions) if (r.ref) defined.add(r.ref)
  // A claim about a whole layer names the layer's ref, or `regionLayers/<id>` (`regionLayerRef`).
  for (const l of layers) {defined.add(`regionLayers/${l.id}`); if (l.ref) defined.add(l.ref)}
  const entityRefs = new Set(entities.map(e => e.ref))
  const linked = new Set<ContentRef>()
  const external = options.external
  const listedRefs = Array.isArray(options.nonEntityRefs) ? new Set<ContentRef>(options.nonEntityRefs) : undefined
  const nonEntity = options.nonEntityRefs === undefined ? undefined
    : listedRefs ? (ref: ContentRef) => listedRefs.has(ref) : options.nonEntityRefs as (ref: ContentRef) => boolean
  let elsewhere = 0, siteObjects = 0, verbatimTexts = 0
  const dangling = (ref: ContentRef, path: string, what: string, links = true) => {
    if (links && entityRefs.has(ref)) linked.add(ref)
    if (defined.has(ref)) return
    if (nonEntity?.(ref)) {siteObjects++; return}
    if (external?.(ref)) {elsewhere++; return}
    const producer = parseRef(ref)?.producer
    const own = producer === undefined || producer === pack.producer
    listed('dangling-ref') && issues.push({code: 'dangling-ref', severity: own ? 'warning' : 'info', ref, path, message: `${what} ${ref} is not defined in this pack${own ? '' : ` (producer ${producer})`}`})
  }

  // Issues, collection by collection in pack order.
  const verbatim = options.verbatim
  const translation = (value: LocalizedText | undefined, path: string, ref: string | undefined, field: string, required: boolean, quoted = false) => {
    if (!value ? !required : !hasAny(value)) return
    if (quoted || (verbatim && value && verbatim(value, path, field))) {verbatimTexts++; return}
    for (const language of languages) if (!filled(text(value, language)) && !blank(value, language)) {
      listed('missing-translation') && issues.push({code: 'missing-translation', severity: 'warning', ref, path: `${path}/${field}`, message: `${field} has no ${language} text`})
    }
  }
  const blank = (value: LocalizedText | undefined, language: string) => {
    const v = text(value, language)
    return v !== undefined && !NON_BLANK.test(v)
  }
  // Blank strings; '' in a field validation already requires (`en` of names and statements) is left to validation.
  const empty = (value: LocalizedText | undefined, path: string, ref: string | undefined, field: string, validatedEn = false) => {
    if (!value) return
    for (const key of keys) {
      const v = text(value, key)
      if (typeof v !== 'string' || NON_BLANK.test(v) || (validatedEn && key === 'en' && v === '')) continue
      listed('empty-text') && issues.push({code: 'empty-text', severity: 'warning', ref, path: `${path}/${field}`, message: `${field}.${key} is blank`})
    }
  }
  const anchor = (value: AgeInterval | undefined, path: string) => {
    if (!value) return
    // 0.19.0: each end of a span may name its own anchor.
    for (const r of [value.relative, value.relativeOlder, value.relativeYounger]) {
      const ref = r?.anchor
      if (typeof ref === 'string') dangling(ref, `${path}/time`, 'time anchor')
    }
  }
  const noClaims = (claims: readonly string[], path: string, ref: string | undefined, what: string, severity: AuditIssue['severity'] = 'warning') => {
    if (!claims.length && !outlined) listed('no-claims') && issues.push({code: 'no-claims', severity, ref, path, message: `${what} has no claims`})
  }

  if (outlined) listed('outline') && issues.push({code: 'outline', severity: 'info', path: 'outline', message: `the pack is an outline of ${pack.outline!.of}: evidence and long text are not carried, audit the full pack`})
  for (const source of sources) if (!usedSources.has(source.id)) listed('unused-source') && issues.push({code: 'unused-source', severity: 'warning', path: `sources/${source.id}`, message: `source ${source.id} is cited by no claim`})
  for (const claim of claimList) {
    const path = `claims/${claim.id}`
    if (!usedClaims.has(claim.id)) listed('unused-claim') && issues.push({code: 'unused-claim', severity: 'warning', ref: claim.subject, path, message: `claim ${claim.id} is referenced by no item`})
    empty(claim.statement, path, claim.subject, 'statement', true)
    translation(claim.statement, path, claim.subject, 'statement', true, claim.verbatim === true)
    dangling(claim.subject, path, 'subject', false)
  }
  const names = new Map<string, ContentRef>()
  for (const entity of entities) {
    const path = `entities/${entity.ref}`, ref = entity.ref
    empty(entity.name, path, ref, 'name', true); empty(entity.summary, path, ref, 'summary'); empty(entity.body, path, ref, 'body')
    entity.aliases?.forEach((alias, i) => empty(alias, path, ref, `aliases/${i}`))
    if (entity.names?.length) {
      entity.names.forEach((name, i) => {
        if (!filled(name.text)) listed('empty-text') && issues.push({code: 'empty-text', severity: 'warning', ref, path: `${path}/names/${i}`, message: 'names text is blank'})
        empty(name.edition, path, ref, `names/${i}/edition`); empty(name.note, path, ref, `names/${i}/note`)
        if (name.standing === 'editorial') listed('editorial-name') && issues.push({code: 'editorial-name', severity: 'info', ref, path: `${path}/names/${i}`, message: `"${name.text}" (${name.language}) was coined by the editors`})
      })
      // A display name that none of the entity's records of that language spells is an undeclared coinage.
      for (const language of languages) {
        const shown = text(entity.name, language)
        if (filled(shown) && entity.names.some(name => languageMatches(name.language, language)) && displayNameStanding(entity, language) === undefined) {
          listed('name-unrecorded') && issues.push({code: 'name-unrecorded', severity: 'warning', ref, path: `${path}/name`, message: `name.${language} "${shown}" is none of the recorded ${language} names`})
        }
      }
    }
    translation(entity.name, path, ref, 'name', true); translation(entity.summary, path, ref, 'summary', false); translation(entity.body, path, ref, 'body', false)
    noClaims(entity.claims, path, ref, 'entity')
    for (const language of languages) {
      const name = text(entity.name, language)
      if (!filled(name)) continue
      const key = `${entity.type}\u0000${language}\u0000${normalName(name!)}`
      const prior = names.get(key)
      if (prior === undefined) names.set(key, ref)
      else listed('duplicate-name') && issues.push({code: 'duplicate-name', severity: 'warning', ref, path: `${path}/name`, message: `${entity.type} name "${name}" (${language}) is also used by ${prior}`})
    }
    for (const [i, place] of (entity.places ?? []).entries()) if (place.ref) dangling(place.ref, `${path}/places/${i}`, 'place')
    // 0.17.0: a realm inside another links both (it is part of the nesting, not an orphan); relative times name anchors.
    const within = entity.realm?.within
    if (within !== undefined) {linked.add(ref); dangling(within, `${path}/realm`, 'realm parent')}
    anchor(entity.time, path); entity.datings?.forEach(d => anchor(d.time, `${path}/datings/${d.id}`))
    for (const key in entity.attributes ?? {}) attributeRefs(entity.attributes![key], ref)
  }
  function attributeRefs(value: unknown, self: ContentRef) {
    if (typeof value === 'string') {if (value !== self && entityRefs.has(value)) linked.add(value)}
    else if (Array.isArray(value)) for (const v of value) attributeRefs(v, self)
  }
  for (const relation of relations) {
    const path = `relations/${relation.id}`
    empty(relation.explanation, path, undefined, 'explanation')
    translation(relation.explanation, path, undefined, 'explanation', false)
    noClaims(relation.claims, path, undefined, 'relation')
    dangling(relation.from, path, 'from'); dangling(relation.to, path, 'to')
  }
  for (const event of events) {
    const path = `events/${event.id}`, ref = event.ref
    empty(event.title, path, ref, 'title'); empty(event.summary, path, ref, 'summary')
    translation(event.title, path, ref, 'title', true); translation(event.summary, path, ref, 'summary', false)
    noClaims(event.claims, path, ref, 'event')
    for (const p of event.participants ?? []) dangling(p.ref, `${path}/participants`, 'participant')
    anchor(event.time, path); event.datings?.forEach(d => anchor(d.time, `${path}/datings/${d.id}`))
  }
  for (const dispersal of dispersals) {
    const path = `dispersals/${dispersal.id}`, ref = dispersal.ref
    empty(dispersal.title, path, ref, 'title')
    translation(dispersal.title, path, ref, 'title', true)
    noClaims(dispersal.claims, path, ref, 'dispersal')
    dangling(dispersal.subject, path, 'subject')
    for (const leg of dispersal.legs) for (const anchor of [leg.from, leg.to, ...(leg.via ?? [])]) if (anchor.ref) dangling(anchor.ref, `${path}/legs/${leg.id}`, 'place')
  }
  for (const tree of trees) {
    const path = `trees/${tree.id}`
    empty(tree.title, path, tree.ref, 'title')
    translation(tree.title, path, tree.ref, 'title', true)
    for (const node of tree.nodes) {
      const nodePath = `${path}/${node.id}`
      empty(node.name, nodePath, node.ref, 'name')
      translation(node.name, nodePath, node.ref, 'name', false)
      noClaims(node.claims, nodePath, node.ref, 'lineage node', 'info')
      if (node.ref) dangling(node.ref, nodePath, 'node')
    }
  }
  for (const layer of layers) {
    const path = `regionLayers/${layer.id}`
    empty(layer.title, path, undefined, 'title')
    translation(layer.title, path, undefined, 'title', true)
    noClaims(layer.claims, path, undefined, 'region layer')
    const ids = new Set(layer.regions.map(r => r.id))
    for (const region of layer.regions) {
      const regionPath = `${path}/${region.id}`
      empty(region.name, regionPath, region.ref, 'name')
      translation(region.name, regionPath, region.ref, 'name', true)
      if (region.parent !== undefined && !ids.has(region.parent)) listed('dangling-ref') && issues.push({code: 'dangling-ref', severity: 'warning', ref: region.ref, path: regionPath, message: `parent region ${region.parent} is not in layer ${layer.id}`})
    }
  }
  for (const a of assignments) {
    const path = `regionAssignments/${a.id}`
    noClaims(a.claims, path, a.holder, 'region assignment')
    dangling(a.holder, path, 'holder')
  }
  const orphans = options.orphans ?? true
  if (orphans !== false) for (const entity of entities) if (!linked.has(entity.ref) && (orphans === true || orphans(entity))) {
    listed('orphan-entity') && issues.push({code: 'orphan-entity', severity: 'info', ref: entity.ref, path: `entities/${entity.ref}`, message: `entity ${entity.ref} is linked by no relation, event, dispersal, lineage, region or attribute`})
  }
  if (external) totals.externalRefs = elsewhere
  if (nonEntity) totals.nonEntityRefs = siteObjects
  if (verbatim || verbatimTexts) totals.verbatimTexts = verbatimTexts
  for (const check of options.checks ?? []) for (const issue of check(pack)) if (listed(issue.code)) issues.push(issue)
  const context = {registry: options.registry}
  for (const rule of [...(options.rules ?? []), ...(options.registry?.auditRules ?? [])]) {
    for (const finding of rule.check?.(pack, context) ?? []) if (listed(rule.code)) {
      const issue: AuditIssue = {code: rule.code, severity: finding.severity ?? rule.severity, message: finding.message}
      if (finding.ref !== undefined) issue.ref = finding.ref
      if (finding.path !== undefined) issue.path = finding.path
      issues.push(issue)
    }
    Object.assign(totals, rule.totals?.(pack, context))
    coverage.push(...rule.coverage?.(pack, context) ?? [])
  }
  return {totals, coverage, issues, issueCounts}
}
