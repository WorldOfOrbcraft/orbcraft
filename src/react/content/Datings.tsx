import type {CSSProperties, ReactNode} from 'react'
import {datingsDisagree, formatInAllCalendars, formatTime, timeSystemOf} from '../../content/calendar'
import {localized} from '../../content/evidence'
import {datingConfidenceLabel} from '../../content/names'
import type {ContentRegistry} from '../../content/registry'
import type {AgeInterval, Dating, LocalizedText, SourceRecord, TimeAxis, TimeSystem} from '../../content/types'
import {cx} from '../cx'
import {ProvenanceNote} from './Provenance'

export interface DatingsProps {
  time: AgeInterval
  datings?: readonly Dating[]
  system?: TimeSystem | TimeAxis
  /** Also show the main time in every calendar of the system. */
  allCalendars?: boolean
  /**
   * 0.25.0: show the main time as the list's head. Default true. `false` lists the datings alone, for a page that
   * already shows the main time (the year beside a chronicle entry) and would repeat its span.
   */
  showMain?: boolean
  /**
   * 0.25.0: when the datings disagree (`datingsDisagree`), the list and each dating carry `data-clash` and each time
   * is marked with `clashLabel`. Default true; false leaves the markup as 0.24.0 wrote it.
   */
  markClash?: boolean
  /** 0.25.0: the words after a disagreeing time (in a `<small class="oc-datings-clash">`); default "differs" / 「有出入」. */
  clashLabel?: Partial<LocalizedText> | ReactNode
  /** 0.26.0: a profile's words for `Dating.confidence` (`relabel.datingConfidences`). */
  registry?: Pick<ContentRegistry, 'relabel'>
  language?: keyof LocalizedText
  renderClaim?: (claimId: string) => ReactNode
  /**
   * 0.49: the item the time belongs to (an entity or event): where its time comes from (`provenanceOf(item, 'time')`)
   * is shown after the main time, and each dating's own (`datings.<index>`) after it, when recorded. Left out, nothing
   * is shown, as before. `sources` names the sources by their short titles.
   */
  provenanceOf?: unknown
  sources?: readonly Pick<SourceRecord, 'id' | 'title' | 'short'>[]
  className?: string
  style?: CSSProperties
}

const CLASH: LocalizedText = {en: 'differs', zh: '有出入'}

/**
 * The placement date, its other calendars and every competing published dating side by side. Since 0.25.0 datings
 * that disagree are marked (`data-clash`, and words after each time), and the main time can be left out.
 */
export function Datings({time, datings = [], system, allCalendars, showMain = true, markClash = true, clashLabel, registry, language = 'en', renderClaim, provenanceOf: owner, sources, className, style}: DatingsProps) {
  const ts = timeSystemOf(system)
  const clash = markClash && datings.length > 1 && datingsDisagree(datings)
  const words = clashLabel === undefined ? localized(CLASH, language)
    : clashLabel && typeof clashLabel === 'object' && !Array.isArray(clashLabel) && ('en' in clashLabel || 'zh' in clashLabel) ? localized(clashLabel as Partial<LocalizedText>, language) : clashLabel as ReactNode
  return <dl className={cx('oc-datings', className)} style={style} data-clash={clash || undefined}>
    {showMain && <dt>{formatTime(time, ts, {language})}{owner !== undefined && <>{' '}<ProvenanceNote item={owner} field="time" sources={sources} language={language} /></>}</dt>}
    {showMain && allCalendars && ts.calendars.length > 1 && <dd className="oc-datings-calendars">{formatInAllCalendars(time, ts, language).map(({calendar, text}) =>
      <span key={calendar.id} className="oc-datings-calendar" data-calendar={calendar.id}><small>{localized(calendar.label, language)}</small> {text}</span>)}</dd>}
    {datings.map(d => <dd key={d.id} data-preferred={d.preferred || undefined} data-clash={clash || undefined}>
      <small>{localized(d.label, language)}{d.version ? ` · ${d.version}` : ''}</small> {formatTime(d.time, ts, {language})}{d.confidence && <>{' '}<small className="oc-datings-confidence" data-confidence={d.confidence}>{datingConfidenceLabel(d.confidence, language, registry)}</small></>}
      {clash && words !== null && words !== '' && <>{' '}<small className="oc-datings-clash">{words}</small></>}{owner !== undefined && <DatingProvenance owner={owner} index={datings.indexOf(d)} sources={sources} language={language} />} {d.claims.map(id => <span key={id}>{renderClaim?.(id)}</span>)}
    </dd>)}
  </dl>
}
/** A dating's own provenance (a stamp for `datings.<index>` or below), not the item's. */
function DatingProvenance({owner, index, sources, language}: {owner: unknown; index: number; sources?: DatingsProps['sources']; language: keyof LocalizedText}) {
  const fields = (owner as {provenance?: {fields?: Record<string, unknown>}})?.provenance?.fields
  if (!fields || !Object.keys(fields).some(key => key === `datings.${index}` || key.startsWith(`datings.${index}.`))) return null
  return <>{' '}<ProvenanceNote item={owner} field={`datings.${index}`} sources={sources} language={language} /></>
}
