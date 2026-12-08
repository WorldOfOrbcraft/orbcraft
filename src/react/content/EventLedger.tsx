import {memo, useCallback, useMemo, useRef, useState, type CSSProperties, type ReactNode} from 'react'
import {buildLedger, ledgerComparisons, measureKey, summarizeCauses, type LedgerRow, type LedgerSort} from '../../content/ledger'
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

interface RowContext {
  language: keyof LocalizedText
  labels: EventLedgerLabels
  axis?: TimeAxis
  comparison?: string
  max: number
  selectable: boolean
  select: (event: ContentEvent) => void
  renderActions?: (event: ContentEvent) => ReactNode
  renderClaim?: (claimId: string) => ReactNode
}
function MeasureList({list, context}: {list: readonly Measure[] | undefined; context: RowContext}) {
  const {comparison, max, language, renderClaim} = context
  return list?.length ? <ul className="oc-ledger-measures">{list.map((m, i) =>
    <li key={i} data-active={comparison === measureKey(m) || undefined}>
      <strong>{m.metric}</strong> <span>{formatMeasure(m)}</span><MeasureBar m={m} max={max} /> <small>{localized(m.scope, language)}{m.method ? ` · ${m.method}` : ''}</small> {renderClaim?.(m.claimId)}
    </li>)}</ul> : null
}
// Rows are memoized: a parent re-render (a moving time cursor, a new selection) re-renders only
// the rows whose inputs changed. Pass stable `renderClaim`/`renderActions` to benefit.
const TableRow = memo(function TableRow({row, selected, context}: {row: LedgerRow; selected: boolean; context: RowContext}) {
  const {language, labels} = context
  return <tr aria-selected={selected} onClick={() => context.select(row.event)} style={{cursor: context.selectable ? 'pointer' : undefined}}>
    <td>{row.rank ?? '–'}</td>
    <td>{localized(row.event.title, language)}</td>
    <td>{formatInterval(context.axis, row.event.time, language)}</td>
    <td>{row.measure ? <>{formatMeasure(row.measure)}<MeasureBar m={row.measure} max={context.max} /></> : <small>{labels.unranked}</small>}</td>
    <td>{summarizeCauses(row.event).filter(c => c.hypothesis.status !== 'rejected').map(c => localized(c.hypothesis.label, language)).join(' · ')}</td>
  </tr>
})
const Card = memo(function Card({row, selected, context}: {row: LedgerRow; selected: boolean; context: RowContext}) {
  const {language, labels, axis} = context
  const e = row.event
  return <li className="oc-ledger-card" data-kind={e.kind} aria-current={selected || undefined}
    style={{border: '1px solid var(--oc-ledger-border, rgba(127,127,127,.35))', borderRadius: 8, padding: 12}}>
    <header style={{display: 'flex', justifyContent: 'space-between', gap: 8}}>
      <button type="button" className="oc-ledger-title" onClick={() => context.select(e)} style={{all: 'unset', cursor: 'pointer', fontWeight: 600}}>{localized(e.title, language)}</button>
      {row.rank !== undefined && <span className="oc-ledger-rank">#{row.rank}</span>}
    </header>
    <p style={{margin: '4px 0'}}><small>{formatInterval(axis, e.time, language)}</small></p>
    {e.summary && <p style={{margin: '4px 0'}}>{localized(e.summary, language)}</p>}
    {e.phases?.length ? <details><summary>{labels.phases} ({e.phases.length})</summary><ul>{e.phases.map(p => <li key={p.id}>{localized(p.label, language)} · {formatInterval(axis, p.time, language)}<MeasureList list={p.measures} context={context} /></li>)}</ul></details> : null}
    {e.measures?.length ? <div><h4 style={{margin: '8px 0 2px'}}>{labels.measures}</h4><MeasureList list={e.measures} context={context} /></div> : null}
    {e.causes?.length ? <div><h4 style={{margin: '8px 0 2px'}}>{labels.causes}</h4><ul>{summarizeCauses(e).map(c => <li key={c.hypothesis.id} data-status={c.hypothesis.status}>
      {localized(c.hypothesis.label, language)} <small>({labels.status[c.hypothesis.status]}; {c.supports} {labels.supports}, {c.contradicts} {labels.contradicts})</small>
    </li>)}</ul></div> : null}
    {e.recovery?.length ? <div><h4 style={{margin: '8px 0 2px'}}>{labels.recovery}</h4><MeasureList list={e.recovery} context={context} /></div> : null}
    {context.renderActions?.(e)}
  </li>
})

/**
 * A snapshot of `items` that keeps its identity while the items stay the same, so an inline
 * `kinds` array does not refilter every render. The snapshot is our own copy, so later changes
 * to an array the caller passed earlier cannot leak in.
 */
function useSameItems<T>(items: readonly T[] | undefined): readonly T[] | undefined {
  const kept = useRef<readonly T[] | null>(null)
  if (!items) return items
  const copy = kept.current
  if (!copy || copy.length !== items.length || !items.every((item, i) => Object.is(item, copy[i]))) kept.current = [...items]
  return kept.current!
}

/**
 * Settlement board for events: sortable by age, duration or severity within one comparable
 * measure (same metric, unit and scope). Different scopes are shown, never ranked together.
 */
export function EventLedger(props: EventLedgerProps) {
  const language = props.language ?? 'en'
  const labels = useMemo(() => ({...eventLedgerLabels[language === 'zh' ? 'zh' : 'en'], ...props.labels}), [language, props.labels])
  const [sort, setSort] = useState<LedgerSort>(props.initialSort ?? 'age')
  const [view, setView] = useState<'cards' | 'table'>(props.initialView ?? 'cards')
  const kinds = useSameItems(props.kinds)
  const filtered = useMemo(() => props.events.filter(e => !kinds || kinds.includes(e.kind)), [props.events, kinds])
  const comparisons = useMemo(() => ledgerComparisons(filtered), [filtered])
  const [comparison, setComparison] = useState<string | undefined>(props.initialComparison ?? comparisons[0]?.key)
  const windowOlder = props.window?.older, windowYounger = props.window?.younger, hasWindow = !!props.window
  const rows = useMemo(() => buildLedger(filtered, {comparison, sort, window: hasWindow ? {older: windowOlder!, younger: windowYounger!} : undefined}), [filtered, comparison, sort, hasWindow, windowOlder, windowYounger])
  const max = useMemo(() => {
    // Same value as Math.max(0, ...highs) without spreading thousands of arguments.
    let max = 0
    for (const r of rows) for (const m of r.event.measures ?? []) if (m.unit === '%') max = Math.max(max, m.high ?? m.value ?? 0)
    return max
  }, [rows])
  const onSelect = useRef(props.onSelect)
  onSelect.current = props.onSelect
  const select = useCallback((event: ContentEvent) => onSelect.current?.(event), [])
  const selectable = !!props.onSelect
  const context = useMemo<RowContext>(() => ({language, labels, axis: props.axis, comparison, max, selectable, select, renderActions: props.renderActions, renderClaim: props.renderClaim}),
    [language, labels, props.axis, comparison, max, selectable, select, props.renderActions, props.renderClaim])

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
      <tbody>{rows.map(row => <TableRow key={row.event.id} row={row} selected={props.selected === row.event.id} context={context} />)}</tbody>
    </table></div> : <ol className="oc-ledger-cards" style={{listStyle: 'none', padding: 0, display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 300px), 1fr))'}}>
      {rows.map(row => <Card key={row.event.id} row={row} selected={props.selected === row.event.id} context={context} />)}
    </ol>}
  </section>
}
