import type {CSSProperties} from 'react'
import {formatInAllCalendars, formatTime, timeSystemOf} from '../../content/calendar'
import {localized} from '../../content/evidence'
import type {AgeInterval, Dating, LocalizedText, TimeAxis, TimeSystem} from '../../content/types'

export interface DatingsProps {
  time: AgeInterval
  datings?: readonly Dating[]
  system?: TimeSystem | TimeAxis
  /** Also show the main time in every calendar of the system. */
  allCalendars?: boolean
  language?: keyof LocalizedText
  renderClaim?: (claimId: string) => import('react').ReactNode
  className?: string
  style?: CSSProperties
}
/** The placement date, its other calendars and every competing published dating side by side. */
export function Datings({time, datings = [], system, allCalendars, language = 'en', renderClaim, className, style}: DatingsProps) {
  const ts = timeSystemOf(system)
  return <dl className={`oc-datings ${className ?? ''}`} style={style}>
    <dt>{formatTime(time, ts, {language})}</dt>
    {allCalendars && ts.calendars.length > 1 && <dd className="oc-datings-calendars">{formatInAllCalendars(time, ts, language).map(({calendar, text}) =>
      <span key={calendar.id} data-calendar={calendar.id} style={{marginInlineEnd: 12}}><small>{localized(calendar.label, language)}</small> {text}</span>)}</dd>}
    {datings.map(d => <dd key={d.id} data-preferred={d.preferred || undefined}>
      <small>{localized(d.label, language)}{d.version ? ` · ${d.version}` : ''}</small> {formatTime(d.time, ts, {language})} {d.claims.map(id => <span key={id}>{renderClaim?.(id)}</span>)}
    </dd>)}
  </dl>
}
