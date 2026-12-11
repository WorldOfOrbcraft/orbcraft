import type {CSSProperties, KeyboardEvent} from 'react'
import {eraAt, formatTime, formatTimeValue, timeSystemOf} from '../../content/calendar'
import {formatRelativeSpan, formatRelativeTime} from '../../content/model'
import type {AgeInterval, ContentRef, LocalizedText, OrdinalCalendar, TimeAxis, TimeSystem} from '../../content/types'
import {cx, say, type Lang} from './shared'

export interface TimeTextProps {
  time: AgeInterval
  system?: TimeSystem | TimeAxis
  language?: Lang
  /** The calendar to show in (an id of the system); default the interval's `display`, else the preferred one. */
  calendar?: string
  /** The name of a relative time's anchor ("the Sundering"); without one the phrase is "… years ago". */
  anchorName?: (anchor: ContentRef) => string | undefined
  /** Unit of a relative amount; default years. */
  unit?: LocalizedText
  /**
   * How a relative time shows: `beside` (the default) the resolved interval then the source's wording in
   * parentheses, `replace` the wording alone (the interval in the tooltip), `hide` the interval alone.
   */
  relative?: 'beside' | 'replace' | 'hide'
  className?: string
  style?: CSSProperties
}

/**
 * A time for a reader (0.18.0): the interval in its calendar (an ordinal calendar shows era names), and for a time
 * stated relative to something else ("more than a thousand years before the Sundering", 「大分裂之前一千多年」) the
 * source's statement beside it or instead of it. `data-basis` carries the interval's basis (`ordinal` for eras).
 */
export function TimeText({time, system, language = 'en', calendar, anchorName, unit, relative = 'beside', className, style}: TimeTextProps) {
  const interval = formatTime(time, system, {language, calendar})
  const r = time.relative && relative !== 'hide' ? time.relative : undefined
  // 0.20.0: a span whose ends are stated each relative to an anchor (`relativeOlder` / `relativeYounger`).
  const two = !time.relative && (time.relativeOlder || time.relativeYounger) && relative !== 'hide'
  const nameOf = (x: AgeInterval['relative']) => x && typeof x.anchor === 'string' ? anchorName?.(x.anchor) : undefined
  const phrase = r ? formatRelativeTime(r, {language, unit, anchor: nameOf(r)})
    : two ? formatRelativeSpan(time, {language, unit, anchors: {older: nameOf(time.relativeOlder), younger: nameOf(time.relativeYounger)}, fallback: end => formatTimeValue(time[end], system, {language, calendar})})
    : undefined
  const open = language === 'zh' ? '（' : ' (', close = language === 'zh' ? '）' : ')'
  return <span className={cx('oc-time', className)} data-basis={time.basis} data-relative={r ? r.approx : two ? 'span' : undefined} style={style} title={phrase && relative === 'replace' ? interval : undefined}>
    {phrase && relative === 'replace' ? phrase : interval}
    {phrase && relative === 'beside' && <span className="oc-time-relative">{open}{phrase}{close}</span>}
  </span>
}

export interface EraListProps {
  /** An ordinal calendar, or a time system whose first ordinal calendar is used. */
  calendar: OrdinalCalendar | TimeSystem | TimeAxis
  language?: Lang
  /** An axis value or interval: the eras it falls in are marked `aria-current`. */
  current?: number | Pick<AgeInterval, 'older' | 'younger'>
  /** Makes each era a button. */
  onSelect?: (era: OrdinalCalendar['eras'][number]) => void
  className?: string
  style?: CSSProperties
}

function ordinalOf(calendar: EraListProps['calendar']): OrdinalCalendar | undefined {
  if ((calendar as OrdinalCalendar).kind === 'ordinal') return calendar as OrdinalCalendar
  return timeSystemOf(calendar as TimeSystem | TimeAxis).calendars.find((c): c is OrdinalCalendar => c.kind === 'ordinal')
}

/**
 * The eras of an ordinal calendar, oldest first, as an ordered list (0.18.0): the ages of a world that has an order
 * and no years. The eras holding `current` are marked; with `onSelect` each is a button (Enter or Space).
 */
export function EraList({calendar, language = 'en', current, onSelect, className, style}: EraListProps) {
  const ordinal = ordinalOf(calendar)
  if (!ordinal) return null
  const older = typeof current === 'number' ? current : current?.older, younger = typeof current === 'number' ? current : current?.younger
  const first = older === undefined ? undefined : eraAt(ordinal, older, 'younger'), last = younger === undefined ? undefined : eraAt(ordinal, younger, 'older')
  const eras = [...ordinal.eras].sort((a, b) => b.older - a.older)
  const from = first ? eras.indexOf(first) : -1, to = last ? eras.indexOf(last) : -1
  const key = (era: OrdinalCalendar['eras'][number]) => (event: KeyboardEvent) => {
    if (event.key === 'Enter' || event.key === ' ') {event.preventDefault(); onSelect?.(era)}
  }
  return <ol className={cx('oc-eras', className)} aria-label={say(ordinal.label, language)} data-calendar={ordinal.id} style={style}>
    {eras.map((era, i) => {
      const here = from >= 0 && to >= 0 && i >= from && i <= to
      const name = say(era.name, language) ?? era.id
      return <li key={era.id} data-era={era.id} aria-current={here ? 'true' : undefined}>
        {onSelect ? <span role="button" tabIndex={0} onClick={() => onSelect(era)} onKeyDown={key(era)}>{name}</span> : name}
      </li>
    })}
  </ol>
}
