import type {AttributeValue, ClaimNature, CitationLocator, ContentPack, ContentRelation, LocalizedText} from './types'
import type {PackProblem} from './packCheck'
import type {AuditRule} from './audit'

/**
 * Vocabulary of a world: entity types with attribute schemas, relation types, event kinds,
 * participant roles, metrics and extra validators. Registries are immutable values built
 * from profiles, so a site composes Earth, deep-time or setting vocabularies and adds its own.
 */
export type AttributeKind = 'string' | 'number' | 'boolean' | 'text' | 'ref' | 'refs' | 'enum' | 'list'
export interface AttributeDefinition {
  kind: AttributeKind
  label?: LocalizedText
  required?: boolean
  /** Allowed values for `enum`; allowed entity types for `ref` and `refs`. */
  values?: readonly string[]
  unit?: string
  min?: number
  max?: number
}
export interface EntityTypeDefinition {
  id: string
  label: LocalizedText
  /** Inherits attributes from another type (place → city). */
  extends?: string
  attributes?: Record<string, AttributeDefinition>
  /** Expected to carry places, a time interval or reader text. */
  expects?: readonly ('places' | 'time' | 'body')[]
}
export interface RelationTypeDefinition {
  id: string
  label: LocalizedText
  inverse?: {id: string; label: LocalizedText}
  symmetric?: boolean
  /** Allowed entity types at each end (any when omitted). Subtypes match their ancestors. */
  from?: readonly string[]
  to?: readonly string[]
  attributes?: Record<string, AttributeDefinition>
}
export interface LabelledDefinition {id: string; label: LocalizedText; group?: string}
export interface MetricDefinition extends LabelledDefinition {unit: string; higherIsSevere?: boolean}
/** A whole-pack check; since 0.17.0 it also gets the options `validateContentPack` was given (its `world`). */
export type PackValidator = (pack: ContentPack, registry: ContentRegistry, options?: {world?: import('./world').WorldDefinition}) => PackProblem[]

/**
 * A placement basis (0.17.0, `Placement.basis`). `nature` ties it to the layers of the model:
 * a `scientific` basis may only stand in a frame whose nature is `measured`. `rank` orders bases
 * from the best founded (0) down; a basis a profile adds takes any rank.
 */
export interface PlacementBasisDefinition {
  id: string
  label: LocalizedText
  nature: ClaimNature
  rank: number
  /** 0.19.0: one or two sentences for readers on what the basis means ("placed from the work's relative wording"). */
  description?: LocalizedText
}
/**
 * A placement precision (0.20.0, `Placement.precision`): how fine a placing is. `rank` orders
 * precisions from the finest (0) up; `radiusM` is the typical radius in metres of the area a
 * point of this precision stands for (for drawing a coarse point as a disc), an illustrative
 * default that `Placement.radiusM` overrides.
 */
export interface PlacementPrecisionDefinition {
  id: string
  label: LocalizedText
  rank: number
  radiusM?: number
  description?: LocalizedText
}
/**
 * A citation locator kind (0.17.0, `ClaimLink.locator`). `anyOf`: at least one of these fields
 * (or `text`) is given; `required`: all of them are. `format` writes it for a reader;
 * `formatLocator` of `/content/model` falls back to the fields in their order.
 */
export interface LocatorKindDefinition {
  id: string
  label: LocalizedText
  anyOf?: readonly string[]
  required?: readonly string[]
  format?: (locator: CitationLocator, language: keyof LocalizedText) => string
}
/** Items a `FieldValidator` can be attached to, and the path its problems carry. */
export type FieldTarget = 'entity' | 'event' | 'relation' | 'claim' | 'source' | 'dispersal' | 'regionLayer' | 'region' | 'frame' | 'place'
/**
 * A check of one field of one kind of item (0.17.0), registered through a profile
 * (`ContentProfile.fieldValidators`) and run, when the registry also includes `modelProfile` of
 * `/content/model`, by `validateContentPack` after the built-in rules (`modelProblems`).
 * `field` names an own field of the item; `attributes.<name>` reaches an attribute. The check runs
 * where the field is set, and where it is not only if `required` (then a missing field is
 * reported without calling it). Paths: `entities/<ref>`, `entities/<ref>/places/<i>`,
 * `events/<id>`, `regionLayers/<id>/<region>`... as validation's own.
 */
export interface FieldValidator {
  target: FieldTarget
  field: string
  required?: boolean
  check: (value: unknown, item: object, context: {pack: ContentPack; registry: ContentRegistry; path: string}) => readonly string[] | undefined | void
}

/**
 * New wording for labels by id (0.24.0, `ContentProfile.relabel`): only the label changes, the rest of a definition
 * (rank, radius, nature, fields) stays the built-in one or the one a profile gave. A label given in only some
 * languages keeps the others: `{region: {en: 'state, province or region'}}` keeps the Chinese 「地区级」. Every lookup
 * with the registry reads the new words (`placementBasis`, `placementLabel`, `precisionLabel`, `formatPlacement`,
 * `placementPrecisions`, `locatorKind`, `PlacementBadge`, `placementBases`, `nameStandingLabel`,
 * `nameVerificationLabel`, `NameList` and `NameCard` given the registry; 0.25.0 `claimNatureLabel`, `ClaimBadge`).
 */
export interface ProfileRelabel {
  placementBases?: Readonly<Record<string, Partial<LocalizedText>>>
  placementPrecisions?: Readonly<Record<string, Partial<LocalizedText>>>
  locatorKinds?: Readonly<Record<string, Partial<LocalizedText>>>
  nameStandings?: Readonly<Record<string, Partial<LocalizedText>>>
  nameVerifications?: Readonly<Record<string, Partial<LocalizedText>>>
  /** 0.25.0: words for `Claim.nature` (`CLAIM_NATURE_LABELS`, `claimNatureLabel`, `ClaimBadge`). */
  claimNatures?: Readonly<Record<string, Partial<LocalizedText>>>
  /** 0.26.0: words for `Dating.confidence` (`DATING_CONFIDENCE_LABELS`, `datingConfidenceLabel`, `Datings`); a new id adds a level. */
  datingConfidences?: Readonly<Record<string, Partial<LocalizedText>>>
}
/** The profiles' `relabel` merged in order (0.24.0); a later profile's words for an id and language win. */
export type RegistryRelabel = Readonly<ProfileRelabel>

export interface ContentProfile {
  id: string
  label: LocalizedText
  entityTypes?: readonly EntityTypeDefinition[]
  relationTypes?: readonly RelationTypeDefinition[]
  eventKinds?: readonly LabelledDefinition[]
  roles?: readonly LabelledDefinition[]
  metrics?: readonly MetricDefinition[]
  validators?: readonly PackValidator[]
  /** 0.17.0 extension points: placement bases, locator kinds, field checks and audit rules. */
  placementBases?: readonly PlacementBasisDefinition[]
  locatorKinds?: readonly LocatorKindDefinition[]
  fieldValidators?: readonly FieldValidator[]
  auditRules?: readonly AuditRule[]
  /** 0.20.0: placement precisions beside the built-in ones. */
  placementPrecisions?: readonly PlacementPrecisionDefinition[]
  /** 0.24.0: a site's own words for built-in (or earlier profiles') labels, by id, without restating the definitions. */
  relabel?: ProfileRelabel
  /** Profiles this one builds on. */
  uses?: readonly ContentProfile[]
}

export interface ContentRegistry {
  readonly profiles: readonly string[]
  readonly entityTypes: ReadonlyMap<string, EntityTypeDefinition>
  readonly relationTypes: ReadonlyMap<string, RelationTypeDefinition>
  readonly eventKinds: ReadonlyMap<string, LabelledDefinition>
  readonly roles: ReadonlyMap<string, LabelledDefinition>
  readonly metrics: ReadonlyMap<string, MetricDefinition>
  readonly validators: readonly PackValidator[]
  /** When false, unknown types, kinds and roles are reported. */
  readonly open: boolean
  /** 0.17.0, set by `createRegistry` (optional for registries written by hand). Built-in bases and kinds are not listed. */
  readonly placementBases?: ReadonlyMap<string, PlacementBasisDefinition>
  readonly locatorKinds?: ReadonlyMap<string, LocatorKindDefinition>
  readonly fieldValidators?: readonly FieldValidator[]
  readonly auditRules?: readonly AuditRule[]
  /** 0.20.0, set by `createRegistry`; built-in precisions are not listed. */
  readonly placementPrecisions?: ReadonlyMap<string, PlacementPrecisionDefinition>
  /** 0.24.0: the profiles' `relabel`, merged; unset without any. */
  readonly relabel?: RegistryRelabel
}

/** Composes profiles in order; later definitions with the same id replace earlier ones. */
export function createRegistry(profiles: readonly ContentProfile[], options: {open?: boolean} = {}): ContentRegistry {
  const seen = new Set<string>()
  const ordered: ContentProfile[] = []
  const visit = (profile: ContentProfile) => {
    if (seen.has(profile.id)) return
    seen.add(profile.id)
    for (const used of profile.uses ?? []) visit(used)
    ordered.push(profile)
  }
  profiles.forEach(visit)
  const collect = <T extends {id: string}>(pick: (p: ContentProfile) => readonly T[] | undefined) => new Map(ordered.flatMap(p => (pick(p) ?? []).map(d => [d.id, d] as [string, T])))
  const registry: ContentRegistry = {
    profiles: ordered.map(p => p.id),
    entityTypes: collect(p => p.entityTypes),
    relationTypes: collect(p => p.relationTypes),
    eventKinds: collect(p => p.eventKinds),
    roles: collect(p => p.roles),
    metrics: collect(p => p.metrics),
    validators: ordered.flatMap(p => p.validators ?? []),
    open: options.open ?? false,
    placementBases: collect(p => p.placementBases),
    locatorKinds: collect(p => p.locatorKinds),
    fieldValidators: ordered.flatMap(p => p.fieldValidators ?? []),
    auditRules: ordered.flatMap(p => p.auditRules ?? []),
    placementPrecisions: collect(p => p.placementPrecisions),
  }
  const relabels = ordered.flatMap(p => p.relabel ? [p.relabel] : [])
  if (relabels.length) Object.assign(registry, {relabel: mergeRelabel(relabels)})
  for (const type of registry.entityTypes.values()) {
    const chain = new Set<string>()
    for (let at: EntityTypeDefinition | undefined = type; at?.extends; at = registry.entityTypes.get(at.extends)) {
      if (chain.has(at.id)) throw new Error(`Entity type ${type.id} extends itself`)
      chain.add(at.id)
    }
  }
  return registry
}
/**
 * The profiles' `relabel` merged in order (0.24.0): a later profile's words for an id and language win. No built-in
 * table is read here, so `createRegistry` does not carry them; lookups (`placementBasis`, `placementPrecision`,
 * `locatorKind`, `nameStandingLabel`, `nameVerificationLabel`) apply the words to their definitions.
 */
function mergeRelabel(list: readonly ProfileRelabel[]): RegistryRelabel {
  const out: Record<string, Record<string, Partial<LocalizedText>>> = {}
  for (const relabel of list) for (const [key, table] of Object.entries(relabel)) {
    if (!table) continue
    const into = out[key] ??= {}
    for (const [id, words] of Object.entries(table as Record<string, Partial<LocalizedText>>)) into[id] = {...into[id], ...words}
  }
  return out as RegistryRelabel
}
/** A label with a profile's words in the languages they give (0.24.0); the other languages stay. */
export function relabelled(label: LocalizedText | undefined, words: Partial<LocalizedText> | undefined): LocalizedText | undefined {
  if (!words) return label
  const out = {...label} as Record<string, string | undefined>
  for (const [language, text] of Object.entries(words)) if (typeof text === 'string') out[language] = text
  if (typeof out.en !== 'string') out.en = Object.values(out).find(v => typeof v === 'string') ?? ''
  return out as unknown as LocalizedText
}
/** A definition with the registry's words for its label (0.24.0); the same object without any. */
export function relabelDefinition<T extends {id: string; label: LocalizedText}>(definition: T | undefined, words: Readonly<Record<string, Partial<LocalizedText>>> | undefined): T | undefined {
  const own = definition && words?.[definition.id]
  return own ? {...definition, label: relabelled(definition.label, own)!} : definition
}

export function extendRegistry(registry: ContentRegistry, profile: ContentProfile): ContentRegistry {
  const base: ContentProfile = {id: '__base', label: {en: 'base'},
    entityTypes: [...registry.entityTypes.values()], relationTypes: [...registry.relationTypes.values()], eventKinds: [...registry.eventKinds.values()],
    roles: [...registry.roles.values()], metrics: [...registry.metrics.values()], validators: registry.validators,
    placementBases: [...registry.placementBases?.values() ?? []], locatorKinds: [...registry.locatorKinds?.values() ?? []],
    fieldValidators: registry.fieldValidators, auditRules: registry.auditRules, placementPrecisions: [...registry.placementPrecisions?.values() ?? []],
    relabel: registry.relabel}
  const next = createRegistry([base, profile], {open: registry.open})
  return {...next, profiles: [...registry.profiles, ...next.profiles.filter(p => p !== '__base')]}
}

/** The type and its ancestors, nearest first. */
export function typeLineage(registry: ContentRegistry, type: string): string[] {
  const out: string[] = []
  for (let at = registry.entityTypes.get(type); at && !out.includes(at.id); at = at.extends ? registry.entityTypes.get(at.extends) : undefined) out.push(at.id)
  return out.length ? out : [type]
}
export function isTypeOf(registry: ContentRegistry, type: string, ancestor: string): boolean {return typeLineage(registry, type).includes(ancestor)}
export function entityAttributes(registry: ContentRegistry, type: string): Record<string, AttributeDefinition> {
  const out: Record<string, AttributeDefinition> = {}
  for (const id of typeLineage(registry, type).reverse()) Object.assign(out, registry.entityTypes.get(id)?.attributes)
  return out
}

function isText(value: unknown): value is LocalizedText {return !!value && typeof value === 'object' && !Array.isArray(value) && typeof (value as LocalizedText).en === 'string'}
/** Problems with one attribute value; `refType` resolves a ref to its entity type when known. */
export function checkAttribute(name: string, definition: AttributeDefinition, value: AttributeValue | undefined, refType?: (ref: string) => string | undefined, registry?: ContentRegistry): string[] {
  if (value === undefined || value === null) return definition.required ? [`${name} is required`] : []
  const problems: string[] = []
  const typed = (ref: string) => {
    if (!definition.values?.length || !refType || !registry) return
    const type = refType(ref)
    if (type && !definition.values.some(v => isTypeOf(registry, type, v))) problems.push(`${name}: ${ref} is a ${type}, expected ${definition.values.join(' or ')}`)
  }
  switch (definition.kind) {
    case 'string': if (typeof value !== 'string') problems.push(`${name} must be a string`); break
    case 'boolean': if (typeof value !== 'boolean') problems.push(`${name} must be a boolean`); break
    case 'text': if (!isText(value)) problems.push(`${name} must be localized text`); break
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) problems.push(`${name} must be a finite number`)
      else if ((definition.min !== undefined && value < definition.min) || (definition.max !== undefined && value > definition.max)) problems.push(`${name} is out of range`)
      break
    case 'enum': if (typeof value !== 'string' || !definition.values?.includes(value)) problems.push(`${name} must be one of ${definition.values?.join(', ')}`); break
    case 'ref': if (typeof value !== 'string') problems.push(`${name} must be a ref`); else typed(value); break
    case 'refs': if (!Array.isArray(value) || value.some(v => typeof v !== 'string')) problems.push(`${name} must be a list of refs`); else (value as string[]).forEach(typed); break
    case 'list': if (!Array.isArray(value)) problems.push(`${name} must be a list`); break
  }
  return problems
}

export interface RelationCheckOptions {
  /**
   * Report an end whose type `typeOf` does not give. Validation of a pack does not, because the
   * other end of a relation may live in another pack; a draft that may only link what is at
   * hand wants it.
   */
  knownEnds?: boolean
  /** Report a relation that leads from an entity to itself. */
  distinctEnds?: boolean
}
/**
 * Problems of one relation against a registry, by the rules of `validateContentPack`: a type a
 * closed registry does not know, an end whose entity type the relation type does not allow, and
 * attribute values that break their definitions. `typeOf` gives the type of an entity ref, or
 * undefined for an entity that is not at hand; such an end is not judged, so a relation to
 * something that does not exist passes unless `knownEnds` is set. For checking drafts one
 * relation at a time, before a whole pack exists; the options add what only a draft is held to.
 */
export function checkRelation(registry: ContentRegistry, relation: Pick<ContentRelation, 'type' | 'from' | 'to' | 'attributes'>, typeOf: (ref: string) => string | undefined, options: RelationCheckOptions = {}): string[] {
  const problems: string[] = []
  const definition = registry.relationTypes.get(relation.type)
  if (!registry.open && !definition) problems.push(`unknown relation type ${relation.type}`)
  for (const [end, ref, allowed] of [['from', relation.from, definition?.from], ['to', relation.to, definition?.to]] as const) {
    const type = typeOf(ref)
    if (!type) {
      if (options.knownEnds) problems.push(`${end} ${ref} is not a known entity`)
    } else if (allowed?.length && !allowed.some(a => isTypeOf(registry, type, a))) problems.push(`${end} ${ref} is a ${type}, expected ${allowed.join(' or ')}`)
  }
  if (options.distinctEnds && relation.from === relation.to) problems.push(`from and to are both ${relation.from}`)
  if (definition?.attributes) for (const [name, attribute] of Object.entries(definition.attributes)) problems.push(...checkAttribute(name, attribute, relation.attributes?.[name], typeOf, registry))
  return problems
}

/** Labels for UI: falls back to the id when the registry does not know it. */
export function registryLabel(map: ReadonlyMap<string, {label: LocalizedText}>, id: string, language: keyof LocalizedText = 'en'): string {
  const label = map.get(id)?.label
  return label ? (language === 'zh' ? label.zh : undefined) ?? label.en : id
}
