import type {CSSProperties} from 'react'
import {localized} from '../../content/evidence'
import {PROVENANCE_CONFIDENCE_LABELS, provenanceOf} from '../../content/fieldProvenance'
import type {Confidence, LocalizedText, ProvenanceStamp, SourceRecord} from '../../content/types'
import {cx} from '../cx'

/** What `ProvenanceNote` shows of a stamp; each part may be left out. Default all. */
export type ProvenancePart = 'source' | 'date' | 'confidence' | 'by'
export interface ProvenanceNoteProps {
  /** A stamp, or an item (an entity, relation, event, region) whose provenance is read with `field`. */
  stamp?: ProvenanceStamp
  item?: unknown
  field?: string
  /** Sources of the pack, to show a source by its short title rather than its id. */
  sources?: readonly Pick<SourceRecord, 'id' | 'title' | 'short'>[]
  parts?: readonly ProvenancePart[]
  language?: keyof LocalizedText
  /** Words for the confidence levels (default `PROVENANCE_CONFIDENCE_LABELS`). */
  confidenceLabels?: Partial<Record<Confidence, LocalizedText>>
  className?: string
  style?: CSSProperties
}
const ALL: readonly ProvenancePart[] = ['source', 'date', 'confidence', 'by']

/** The name of a source in a line: its short title, else its title, else the id. */
function sourceName(id: string, sources: ProvenanceNoteProps['sources'], language: keyof LocalizedText) {
  const source = sources?.find(s => s.id === id)
  if (!source) return id
  const short = source.short
  return short === undefined ? source.title : typeof short === 'string' ? short : localized(short, language)
}

/**
 * Where a value comes from (0.49), in one small line: source, date, confidence and who recorded it, each in a span
 * with its own class (`oc-provenance-source`, `-date`, `-confidence`, `-by`) and the confidence as `data-confidence`.
 * Renders nothing when there is no provenance.
 */
// Written out whole, so that a search of the class names (and the style sheet test) finds each.
const PART_CLASSES: Record<ProvenancePart, string> = {source: 'oc-provenance-source', date: 'oc-provenance-date', confidence: 'oc-provenance-confidence', by: 'oc-provenance-by'}
export function ProvenanceNote({stamp, item, field, sources, parts = ALL, language = 'en', confidenceLabels, className, style}: ProvenanceNoteProps) {
  const found = stamp ?? provenanceOf(item, field)
  if (!found) return null
  const shown = parts.filter(part => found[part] !== undefined)
  if (!shown.length) return null
  const label = (c: Confidence) => localized(confidenceLabels?.[c] ?? PROVENANCE_CONFIDENCE_LABELS[c] ?? {en: c}, language)
  return <small className={cx('oc-provenance', className)} style={style} data-confidence={found.confidence}>
    {shown.map((part, i) => <span key={part} className={PART_CLASSES[part]}>
      {i > 0 ? ' · ' : ''}
      {part === 'source' ? sourceName(found.source!, sources, language)
        : part === 'date' ? <time dateTime={found.date}>{found.date}</time>
        : part === 'confidence' ? label(found.confidence!)
        : found.by}
    </span>)}
  </small>
}
