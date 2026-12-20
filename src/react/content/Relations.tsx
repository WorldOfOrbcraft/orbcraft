import type {CSSProperties, ReactNode} from 'react'
import {relationsOf, type EntityIndex} from '../../content/entities'
import {localized} from '../../content/evidence'
import {registryLabel, type ContentRegistry} from '../../content/registry'
import type {ContentRef, LocalizedText, SourceRecord} from '../../content/types'
import {ProvenanceNote} from './Provenance'
import {cx} from '../cx'

export interface RelationListProps {
  index: EntityIndex
  entity: ContentRef
  registry?: ContentRegistry
  /** Only relations in force at this axis value. */
  at?: number
  language?: keyof LocalizedText
  renderEntity?: (ref: ContentRef) => ReactNode
  /**
   * 0.49: show where each relation comes from (`ProvenanceNote`) after it, when it records any. Default false: the
   * list is as 0.48 wrote it. `sources` names the sources by their short titles.
   */
  showProvenance?: boolean
  sources?: readonly Pick<SourceRecord, 'id' | 'title' | 'short'>[]
  className?: string
  style?: CSSProperties
}
/** Relations of one entity grouped by (inverse) relation label, both directions. */
export function RelationList({index, entity, registry, at, language = 'en', renderEntity, showProvenance = false, sources, className, style}: RelationListProps) {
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
      {list.map(v => <dd key={v.relation.id} title={v.relation.explanation ? localized(v.relation.explanation, language) : undefined}>{name(v.other)}{showProvenance && v.relation.provenance && <>{' '}<ProvenanceNote item={v.relation} sources={sources} language={language} /></>}</dd>)}
    </div>)}
  </dl>
}
