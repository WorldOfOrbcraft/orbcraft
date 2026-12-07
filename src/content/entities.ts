import type {ContentEntity, ContentRef, ContentRelation, LocalizedText} from './types'
import type {ContentRegistry} from './registry'

export interface RelationView {relation: ContentRelation; other: ContentRef; type: string; label?: LocalizedText; inverse: boolean}
export interface EntityIndex {
  byRef: ReadonlyMap<ContentRef, ContentEntity>
  byType: ReadonlyMap<string, readonly ContentEntity[]>
  outgoing: ReadonlyMap<ContentRef, readonly ContentRelation[]>
  incoming: ReadonlyMap<ContentRef, readonly ContentRelation[]>
}
export function indexEntities(entities: readonly ContentEntity[], relations: readonly ContentRelation[] = []): EntityIndex {
  const push = <K, V>(map: Map<K, V[]>, key: K, value: V) => {const list = map.get(key); if (list) list.push(value); else map.set(key, [value])}
  const byType = new Map<string, ContentEntity[]>(), outgoing = new Map<ContentRef, ContentRelation[]>(), incoming = new Map<ContentRef, ContentRelation[]>()
  for (const e of entities) push(byType, e.type, e)
  for (const r of relations) {push(outgoing, r.from, r); push(incoming, r.to, r)}
  return {byRef: new Map(entities.map(e => [e.ref, e])), byType, outgoing, incoming}
}

/**
 * Relations of an entity seen from its side: outgoing with the type label, incoming with the
 * registry's inverse label (or the same label for symmetric types). Optionally only those in
 * force at an age.
 */
export function relationsOf(index: EntityIndex, ref: ContentRef, registry?: ContentRegistry, options: {at?: number; types?: readonly string[]} = {}): RelationView[] {
  const live = (r: ContentRelation) => options.at === undefined || !r.time || (options.at <= r.time.older && options.at >= r.time.younger)
  const out: RelationView[] = []
  for (const relation of index.outgoing.get(ref) ?? []) if (live(relation)) {
    out.push({relation, other: relation.to, type: relation.type, label: registry?.relationTypes.get(relation.type)?.label, inverse: false})
  }
  for (const relation of index.incoming.get(ref) ?? []) if (live(relation) && relation.from !== ref) {
    const def = registry?.relationTypes.get(relation.type)
    out.push({relation, other: relation.from, type: def?.symmetric ? relation.type : def?.inverse?.id ?? `~${relation.type}`, label: def?.symmetric ? def.label : def?.inverse?.label, inverse: true})
  }
  return options.types ? out.filter(v => options.types!.includes(v.type)) : out
}

/** Entities linked by a chain of one relation type (e.g. `located-in` up to the continent). */
export function followRelation(index: EntityIndex, ref: ContentRef, type: string, maxDepth = 32): ContentRef[] {
  const path: ContentRef[] = []
  let at = ref
  for (let depth = 0; depth < maxDepth; depth++) {
    const next = (index.outgoing.get(at) ?? []).find(r => r.type === type)?.to
    if (!next || path.includes(next) || next === ref) break
    path.push(next)
    at = next
  }
  return path
}
