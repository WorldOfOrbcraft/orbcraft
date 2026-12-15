import type {CSSProperties, ReactNode} from 'react'
import {relationsOf, type EntityIndex} from '../../content/entities'
import {localized} from '../../content/evidence'
import {registryLabel, type ContentRegistry} from '../../content/registry'
import type {ContentRef, LocalizedText} from '../../content/types'
import {cx} from '../model/shared'

export interface RelationListProps {
  index: EntityIndex
  entity: ContentRef
  registry?: ContentRegistry
  /** Only relations in force at this axis value. */
  at?: number
  language?: keyof LocalizedText
  renderEntity?: (ref: ContentRef) => ReactNode
  className?: string
  style?: CSSProperties
}
/** Relations of one entity grouped by (inverse) relation label, both directions. */
export function RelationList({index, entity, registry, at, language = 'en', renderEntity, className, style}: RelationListProps) {
  const views = relationsOf(index, entity, registry, {at})
  const groups = new Map<string, typeof views>()
  for (const v of views) {
    const label = v.label ? localized(v.label, language) : registry ? registryLabel(registry.relationTypes, v.type, language) : v.type
    const list = groups.get(label)
    if (list) list.push(v); else groups.set(label, [v])
  }
  const name = (ref: ContentRef) => renderEntity?.(ref) ?? (index.byRef.get(ref) ? localized(index.byRef.get(ref)!.name, language) : ref)
  return <dl className={cx('oc-relations', className)} style={style}>
    {[...groups].map(([label, list]) => <div key={label}>
      <dt>{label}</dt>
      {list.map(v => <dd key={v.relation.id} title={v.relation.explanation ? localized(v.relation.explanation, language) : undefined}>{name(v.other)}</dd>)}
    </div>)}
  </dl>
}
