import type {AttributeValue, ContentPack, ContentRelation, LocalizedText} from './types'
import type {PackProblem} from './pack'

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
export type PackValidator = (pack: ContentPack, registry: ContentRegistry) => PackProblem[]

export interface ContentProfile {
  id: string
  label: LocalizedText
  entityTypes?: readonly EntityTypeDefinition[]
  relationTypes?: readonly RelationTypeDefinition[]
  eventKinds?: readonly LabelledDefinition[]
  roles?: readonly LabelledDefinition[]
  metrics?: readonly MetricDefinition[]
  validators?: readonly PackValidator[]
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
  }
  for (const type of registry.entityTypes.values()) {
    const chain = new Set<string>()
    for (let at: EntityTypeDefinition | undefined = type; at?.extends; at = registry.entityTypes.get(at.extends)) {
      if (chain.has(at.id)) throw new Error(`Entity type ${type.id} extends itself`)
      chain.add(at.id)
    }
  }
  return registry
}
export function extendRegistry(registry: ContentRegistry, profile: ContentProfile): ContentRegistry {
  const base: ContentProfile = {id: '__base', label: {en: 'base'},
    entityTypes: [...registry.entityTypes.values()], relationTypes: [...registry.relationTypes.values()], eventKinds: [...registry.eventKinds.values()],
    roles: [...registry.roles.values()], metrics: [...registry.metrics.values()], validators: registry.validators}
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
