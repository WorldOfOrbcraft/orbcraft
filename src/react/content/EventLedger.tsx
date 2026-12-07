import {useMemo, useState, type CSSProperties, type ReactNode} from 'react'
import {buildLedger, ledgerComparisons, measureKey, summarizeCauses, type LedgerSort} from '../../content/ledger'
import {formatInterval} from '../../content/time'
import {localized} from '../../content/evidence'
import type {ContentEvent, EventKind, LocalizedText, Measure, TimeAxis} from '../../content/types'

export interface EventLedgerLabels {
  sortAge: string; sortSeverity: string; sortDuration: string; comparison: string; none: string
  measures: string; causes: string; recovery: string; unranked: string; phases: string; table: string; cards: string
  supports: string; contradicts: string
  status: Record<'leading' | 'contributing' | 'contested' | 'rejected', string>
}
export const eventLedgerLabels: Record<'en' | 'zh', EventLedgerLabels> = {
  en: {sortAge: 'Age', sortSeverity: 'Severity', sortDuration: 'Duration', comparison: 'Compare by', none: 'No comparison', measures: 'Measures', causes: 'Causes', recovery: 'Recovery', unranked: 'No comparable measure', phases: 'Phases', table: 'Table', cards: 'Cards', supports: 'supporting', contradicts: 'contradicting',
    status: {leading: 'leading', contributing: 'contributing', contested: 'contested', rejected: 'rejected'}},
  zh: {sortAge: '年代', sortSeverity: '严重程度', sortDuration: '持续时间', comparison: '比较口径', none: '不比较', measures: '量度', causes: '成因', recovery: '恢复', unranked: '无同口径量度', phases: '阶段', table: '表格', cards: '卡片', supports: '支持', contradicts: '反对',
    status: {leading: '主流', contributing: '促成', contested: '有争议', rejected: '已否定'}},
}

export interface EventLedgerProps {
  events: readonly ContentEvent[]
  kinds?: readonly EventKind[]
  window?: {older: number; younger: number}
  axis?: TimeAxis
  language?: keyof LocalizedText
  labels?: Partial<EventLedgerLabels>
  initialSort?: LedgerSort
  initialComparison?: string
  initialView?: 'cards' | 'table'
  selected?: string | null
  onSelect?: (event: ContentEvent) => void
  /** Extra content per event (links to map, tree or reading page). */
  renderActions?: (event: ContentEvent) => ReactNode
  /** Claim id → footnote marker or link. */
  renderClaim?: (claimId: string) => ReactNode
  className?: string
  style?: CSSProperties
}

function formatMeasure(m: Measure): string {
  const n = (v: number) => Number(v.toPrecision(3)).toString()
  const range = m.low !== undefined && m.high !== undefined ? `${n(m.low)}–${n(m.high)}` : ''
  if (m.value !== undefined) return `${n(m.value)}${range ? ` (${range})` : ''} ${m.unit}`.trim()
  return `${range || n((m.low ?? m.high)!)} ${m.unit}`.trim()
}
function MeasureBar({m, max}: {m: Measure; max: number}) {
  if (!(max > 0) || m.unit !== '%') return null
  const pct = (v: number) => `${Math.max(0, Math.min(100, v / max * 100))}%`
  return <span className="oc-ledger-bar" style={{position: 'relative', display: 'inline-block', width: 80, height: 6, background: 'var(--oc-ledger-track, rgba(127,127,127,.25))', borderRadius: 3, marginInlineStart: 6, verticalAlign: 'middle'}}>
    {m.low !== undefined && m.high !== undefined && <span style={{position: 'absolute', left: pct(m.low), width: `calc(${pct(m.high)} - ${pct(m.low)})`, top: 0, bottom: 0, background: 'var(--oc-ledger-range, rgba(229,101,75,.45))', borderRadius: 3}} />}
    {m.value !== undefined && <span style={{position: 'absolute', left: pct(m.value), width: 2, top: -2, bottom: -2, background: 'var(--oc-ledger-value, #e5654b)'}} />}
  </span>
}

/**
 * Settlement board for events: sortable by age, duration or severity within one comparable
 * measure (same metric, unit and scope). Different scopes are shown, never ranked together.
 */
export function EventLedger(props: EventLedgerProps) {
  const language = props.language ?? 'en'
  const labels = {...eventLedgerLabels[language === 'zh' ? 'zh' : 'en'], ...props.labels}
  const [sort, setSort] = useState<LedgerSort>(props.initialSort ?? 'age')
  const [view, setView] = useState<'cards' | 'table'>(props.initialView ?? 'cards')
  const filtered = useMemo(() => props.events.filter(e => !props.kinds || props.kinds.includes(e.kind)), [props.events, props.kinds])
  const comparisons = useMemo(() => ledgerComparisons(filtered), [filtered])
  const [comparison, setComparison] = useState<string | undefined>(props.initialComparison ?? comparisons[0]?.key)
  const rows = useMemo(() => buildLedger(filtered, {comparison, sort, window: props.window}), [filtered, comparison, sort, props.window])
  const max = useMemo(() => Math.max(0, ...rows.flatMap(r => (r.event.measures ?? []).filter(m => m.unit === '%').map(m => m.high ?? m.value ?? 0))), [rows])
  const claim = (id: string) => props.renderClaim?.(id)
  const measureList = (list: readonly Measure[] | undefined) => list?.length ? <ul className="oc-ledger-measures">{list.map((m, i) =>
    <li key={i} data-active={comparison === measureKey(m) || undefined}>
      <strong>{m.metric}</strong> <span>{formatMeasure(m)}</span><MeasureBar m={m} max={max} /> <small>{localized(m.scope, language)}{m.method ? ` · ${m.method}` : ''}</small> {claim(m.claimId)}
    </li>)}</ul> : null

  return <section className={`oc-ledger ${props.className ?? ''}`} style={props.style}>
    <div className="oc-ledger-controls" style={{display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center'}}>
      <div role="group">
        {(['age', 'severity', 'duration'] as const).map(s => <button type="button" key={s} aria-pressed={sort === s} onClick={() => setSort(s)}>{s === 'age' ? labels.sortAge : s === 'severity' ? labels.sortSeverity : labels.sortDuration}</button>)}
      </div>
      <label>{labels.comparison} <select value={comparison ?? ''} onChange={e => setComparison(e.target.value || undefined)}>
        <option value="">{labels.none}</option>
        {comparisons.map(c => <option key={c.key} value={c.key}>{`${c.metric} · ${localized(c.scope, language)} (${c.count})`}</option>)}
      </select></label>
      <div role="group">
        <button type="button" aria-pressed={view === 'cards'} onClick={() => setView('cards')}>{labels.cards}</button>
        <button type="button" aria-pressed={view === 'table'} onClick={() => setView('table')}>{labels.table}</button>
      </div>
    </div>
    {view === 'table' ? <div style={{overflowX: 'auto'}}><table className="oc-ledger-table">
      <thead><tr><th>#</th><th></th><th>{labels.sortAge}</th><th>{comparisons.find(c => c.key === comparison)?.metric ?? labels.measures}</th><th>{labels.causes}</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.event.id} aria-selected={props.selected === row.event.id} onClick={() => props.onSelect?.(row.event)} style={{cursor: props.onSelect ? 'pointer' : undefined}}>
        <td>{row.rank ?? '–'}</td>
        <td>{localized(row.event.title, language)}</td>
        <td>{formatInterval(props.axis, row.event.time, language)}</td>
        <td>{row.measure ? <>{formatMeasure(row.measure)}<MeasureBar m={row.measure} max={max} /></> : <small>{labels.unranked}</small>}</td>
        <td>{summarizeCauses(row.event).filter(c => c.hypothesis.status !== 'rejected').map(c => localized(c.hypothesis.label, language)).join(' · ')}</td>
      </tr>)}</tbody>
    </table></div> : <ol className="oc-ledger-cards" style={{listStyle: 'none', padding: 0, display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 300px), 1fr))'}}>
      {rows.map(row => {
        const e = row.event
        return <li key={e.id} className="oc-ledger-card" data-kind={e.kind} aria-current={props.selected === e.id || undefined}
          style={{border: '1px solid var(--oc-ledger-border, rgba(127,127,127,.35))', borderRadius: 8, padding: 12}}>
          <header style={{display: 'flex', justifyContent: 'space-between', gap: 8}}>
            <button type="button" className="oc-ledger-title" onClick={() => props.onSelect?.(e)} style={{all: 'unset', cursor: 'pointer', fontWeight: 600}}>{localized(e.title, language)}</button>
            {row.rank !== undefined && <span className="oc-ledger-rank">#{row.rank}</span>}
          </header>
          <p style={{margin: '4px 0'}}><small>{formatInterval(props.axis, e.time, language)}</small></p>
          {e.summary && <p style={{margin: '4px 0'}}>{localized(e.summary, language)}</p>}
          {e.phases?.length ? <details><summary>{labels.phases} ({e.phases.length})</summary><ul>{e.phases.map(p => <li key={p.id}>{localized(p.label, language)} · {formatInterval(props.axis, p.time, language)}{measureList(p.measures)}</li>)}</ul></details> : null}
          {e.measures?.length ? <div><h4 style={{margin: '8px 0 2px'}}>{labels.measures}</h4>{measureList(e.measures)}</div> : null}
          {e.causes?.length ? <div><h4 style={{margin: '8px 0 2px'}}>{labels.causes}</h4><ul>{summarizeCauses(e).map(c => <li key={c.hypothesis.id} data-status={c.hypothesis.status}>
            {localized(c.hypothesis.label, language)} <small>({labels.status[c.hypothesis.status]}; {c.supports} {labels.supports}, {c.contradicts} {labels.contradicts})</small>
          </li>)}</ul></div> : null}
          {e.recovery?.length ? <div><h4 style={{margin: '8px 0 2px'}}>{labels.recovery}</h4>{measureList(e.recovery)}</div> : null}
          {props.renderActions?.(e)}
        </li>
      })}
    </ol>}
  </section>
}
