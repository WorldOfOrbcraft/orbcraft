import {memo, useCallback, useMemo, useRef, useState, type CSSProperties, type ReactNode} from 'react'
import {buildLedger, ledgerComparisons, measureKey, summarizeCauses, type LedgerRow, type LedgerSort} from '../../content/ledger'
import {formatInterval} from '../../content/time'
import {localized} from '../../content/evidence'
import type {ContentEvent, EventKind, LocalizedText, Measure, TimeAxis} from '../../content/types'
import type {ContentRegistry} from '../../content/registry'
import {useProgressiveCount} from '../progressive'
import {cx} from '../cx'

export interface EventLedgerLabels {
  sortAge: string; sortSeverity: string; sortDuration: string; comparison: string; none: string
  measures: string; kinds: string; causes: string; recovery: string; unranked: string; phases: string; table: string; cards: string
  supports: string; contradicts: string
  status: Record<'leading' | 'contributing' | 'contested' | 'rejected', string>
}
export const eventLedgerLabels: Record<'en' | 'zh', EventLedgerLabels> = {
  en: {sortAge: 'Age', sortSeverity: 'Severity', sortDuration: 'Duration', comparison: 'Compare by', none: 'No comparison', measures: 'Measures', kinds: 'Kinds', causes: 'Causes', recovery: 'Recovery', unranked: 'No comparable measure', phases: 'Phases', table: 'Table', cards: 'Cards', supports: 'supporting', contradicts: 'contradicting',
    status: {leading: 'leading', contributing: 'contributing', contested: 'contested', rejected: 'rejected'}},
  zh: {sortAge: '年代', sortSeverity: '严重程度', sortDuration: '持续时间', comparison: '比较口径', none: '不比较', measures: '量度', kinds: '类别', causes: '成因', recovery: '恢复', unranked: '无同口径量度', phases: '阶段', table: '表格', cards: '卡片', supports: '支持', contradicts: '反对',
    status: {leading: '主流', contributing: '促成', contested: '有争议', rejected: '已否定'}},
}

/** What a reader can change in the ledger. `comparison` is null when nothing is compared. */
export interface EventLedgerState {
  sort: LedgerSort; comparison: string | null; view: 'cards' | 'table'
  /** 0.26.0: with `kindFilter`, the kinds shown (empty: all). */
  kinds?: readonly EventKind[]
}
export interface EventLedgerProps {
  events: readonly ContentEvent[]
  kinds?: readonly EventKind[]
  window?: {older: number; younger: number} | null
  axis?: TimeAxis
  language?: keyof LocalizedText
  labels?: Partial<EventLedgerLabels>
  initialSort?: LedgerSort
  initialComparison?: string
  initialView?: 'cards' | 'table'
  /**
   * Sort order, comparison (null for none) and view when the host keeps them, in a URL for
   * example. A value that is given is shown as it is; the reader's change then reaches the
   * host only through `onStateChange`. Values left out stay the ledger's own, starting from
   * the `initial…` props.
   */
  sort?: LedgerSort
  comparison?: string | null
  view?: 'cards' | 'table'
  /**
   * 0.26.0 (scp-atlas): a control to pick which kinds of event are listed — a group of toggle buttons for the kinds the
   * `events` have, in the order they are first met, worded by `registry.eventKinds` labels, else `kindLabels`, else the
   * kind itself; none picked lists all. `true` for the default words. `kinds` (a fixed list) still applies first.
   */
  kindFilter?: boolean | {labels?: Readonly<Record<string, string | LocalizedText>>; registry?: Pick<ContentRegistry, 'eventKinds'>}
  /** The kinds picked, when the host keeps them (controlled; a change reaches the host through `onStateChange`). */
  pickedKinds?: readonly EventKind[]
  initialPickedKinds?: readonly EventKind[]
  /** Called with the whole state when the reader changes the sort order, the comparison or the view. */
  onStateChange?: (state: EventLedgerState) => void
  /**
   * Rows rendered at once; the rest follow, as many again on every frame, and the selected row
   * is rendered from the start. For long ledgers that would block a frame with their layout.
   * Leave out to render every row at once, which a server render that wants all rows must do.
   */
  progressive?: number
  selected?: string | null
  onSelect?: (event: ContentEvent) => void
  /** Extra content per event (links to map, tree or reading page). */
  renderActions?: (event: ContentEvent) => ReactNode
  /** Claim id → footnote marker or link. */
  renderClaim?: (claimId: string) => ReactNode
  /**
   * 0.27.0 (evo-neon, scp-atlas): `false` leaves the built-in controls (sort, comparison, kinds, view) out, for a host that
   * draws its own and passes the state in (`sort`, `comparison`, `view`, `pickedKinds`). Default true.
   */
  controls?: boolean
  /**
   * 0.27.0: the controls drawn by the host in place of the built-in ones. Gets the state, `change` (the one the built-in
   * controls call), the comparisons and kinds on offer, the words, and `defaults`, the built-in controls as an element, to
   * put among your own. Wins over `controls`.
   */
  renderControls?: (context: EventLedgerControls) => ReactNode
  className?: string
  style?: CSSProperties
}

/** What `EventLedgerProps.renderControls` gets (0.27.0). */
export interface EventLedgerControls {
  /** The sort order, comparison (null: none), view and, with `kindFilter`, the kinds picked, as the ledger shows them. */
  state: EventLedgerState
  /** Changes what the reader can change; the host gets `onStateChange` as for the built-in controls. */
  change(next: Partial<EventLedgerState>): void
  /** The comparisons the events share (`ledgerComparisons`), most widely shared first. */
  comparisons: readonly {key: string; metric: string; unit: string; scope: LocalizedText; count: number}[]
  /** The kinds the events have, in the order first met (those `kindFilter` offers). */
  kinds: readonly EventKind[]
  labels: EventLedgerLabels
  language: keyof LocalizedText
  /** The built-in controls (for a host that adds to them). */
  defaults: ReactNode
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
  // Only the data-driven offsets are inline; the track, range and marker look is styles/components.css.
  return <span className="oc-ledger-bar" aria-hidden="true">
    {m.low !== undefined && m.high !== undefined && <span className="oc-ledger-bar-range" style={{left: pct(m.low), width: `calc(${pct(m.high)} - ${pct(m.low)})`}} />}
    {m.value !== undefined && <span className="oc-ledger-bar-value" style={{left: pct(m.value)}} />}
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
// the rows whose inputs changed. Pass stable `renderClaim`/`renderActions` to benefit. 0.47.0: `memo` is marked pure, so
// a page that imports only `eventLedgerLabels` does not carry the rows (and the calendar and ledger code they use).
const TableRow = /* @__PURE__ */ memo(function TableRow({row, selected, context}: {row: LedgerRow; selected: boolean; context: RowContext}) {
  const {language, labels} = context
  return <tr aria-selected={selected} onClick={() => context.select(row.event)} data-selectable={context.selectable || undefined}>
    <td>{row.rank ?? '–'}</td>
    <td>{localized(row.event.title, language)}</td>
    <td>{formatInterval(context.axis, row.event.time, language)}</td>
    <td>{row.measure ? <>{formatMeasure(row.measure)}<MeasureBar m={row.measure} max={context.max} /></> : <small>{labels.unranked}</small>}</td>
    <td>{summarizeCauses(row.event).filter(c => c.hypothesis.status !== 'rejected').map(c => localized(c.hypothesis.label, language)).join(' · ')}</td>
  </tr>
})
const Card = /* @__PURE__ */ memo(function Card({row, selected, context}: {row: LedgerRow; selected: boolean; context: RowContext}) {
  const {language, labels, axis} = context
  const e = row.event
  return <li className="oc-ledger-card" data-kind={e.kind} aria-current={selected || undefined}>
    <header className="oc-ledger-card-head">
      <button type="button" className="oc-ledger-title" onClick={() => context.select(e)}>{localized(e.title, language)}</button>
      {row.rank !== undefined && <span className="oc-ledger-rank">#{row.rank}</span>}
    </header>
    <p className="oc-ledger-time"><small>{formatInterval(axis, e.time, language)}</small></p>
    {e.summary && <p className="oc-ledger-summary">{localized(e.summary, language)}</p>}
    {e.phases?.length ? <details><summary>{labels.phases} ({e.phases.length})</summary><ul>{e.phases.map(p => <li key={p.id}>{localized(p.label, language)} · {formatInterval(axis, p.time, language)}<MeasureList list={p.measures} context={context} /></li>)}</ul></details> : null}
    {e.measures?.length ? <div><h4 className="oc-ledger-heading">{labels.measures}</h4><MeasureList list={e.measures} context={context} /></div> : null}
    {e.causes?.length ? <div><h4 className="oc-ledger-heading">{labels.causes}</h4><ul>{summarizeCauses(e).map(c => <li key={c.hypothesis.id} data-status={c.hypothesis.status}>
      {localized(c.hypothesis.label, language)} <small>({labels.status[c.hypothesis.status]}; {c.supports} {labels.supports}, {c.contradicts} {labels.contradicts})</small>
    </li>)}</ul></div> : null}
    {e.recovery?.length ? <div><h4 className="oc-ledger-heading">{labels.recovery}</h4><MeasureList list={e.recovery} context={context} /></div> : null}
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
  const [ownSort, setSort] = useState<LedgerSort>(props.initialSort ?? 'age')
  const [ownView, setView] = useState<'cards' | 'table'>(props.initialView ?? 'cards')
  const kinds = useSameItems(props.kinds)
  const [ownPicked, setPicked] = useState<readonly EventKind[]>(props.initialPickedKinds ?? [])
  const picked = useSameItems(props.pickedKinds ?? ownPicked) ?? []
  const available = useMemo(() => [...new Set(props.events.filter(e => !kinds || kinds.includes(e.kind)).map(e => e.kind))], [props.events, kinds])
  const filtered = useMemo(() => props.events.filter(e => (!kinds || kinds.includes(e.kind)) && (!props.kindFilter || !picked.length || picked.includes(e.kind))), [props.events, kinds, props.kindFilter, picked])
  const comparisons = useMemo(() => ledgerComparisons(filtered), [filtered])
  const [ownComparison, setComparison] = useState<string | undefined>(props.initialComparison ?? comparisons[0]?.key)
  const sort = props.sort ?? ownSort, view = props.view ?? ownView
  const comparison = props.comparison === undefined ? ownComparison : props.comparison ?? undefined
  const change = (next: Partial<EventLedgerState>) => {
    if (next.sort !== undefined && props.sort === undefined) setSort(next.sort)
    if (next.view !== undefined && props.view === undefined) setView(next.view)
    if (next.comparison !== undefined && props.comparison === undefined) setComparison(next.comparison ?? undefined)
    if (next.kinds !== undefined && props.pickedKinds === undefined) setPicked(next.kinds)
    props.onStateChange?.({sort, comparison: comparison ?? null, view, ...props.kindFilter ? {kinds: picked} : {}, ...next})
  }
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
  const selectedAt = useMemo(() => props.progressive === undefined || props.selected == null ? -1 : rows.findIndex(row => row.event.id === props.selected), [rows, props.selected, props.progressive])
  const count = useProgressiveCount(rows.length, {initial: props.progressive, include: selectedAt < 0 ? undefined : selectedAt})
  const shown = count < rows.length ? rows.slice(0, count) : rows

  const state: EventLedgerState = {sort, comparison: comparison ?? null, view, ...props.kindFilter ? {kinds: picked} : {}}
  const builtIn = <div className="oc-ledger-controls">
      <div role="group">
        {(['age', 'severity', 'duration'] as const).map(s => <button type="button" key={s} aria-pressed={sort === s} onClick={() => change({sort: s})}>{s === 'age' ? labels.sortAge : s === 'severity' ? labels.sortSeverity : labels.sortDuration}</button>)}
      </div>
      <label>{labels.comparison} <select value={comparison ?? ''} onChange={e => change({comparison: e.target.value || null})}>
        <option value="">{labels.none}</option>
        {comparisons.map(c => <option key={c.key} value={c.key}>{`${c.metric} · ${localized(c.scope, language)} (${c.count})`}</option>)}
      </select></label>
      {props.kindFilter && available.length > 1 && <div role="group" className="oc-ledger-kinds" aria-label={labels.kinds}>
        {available.map(kind => {
          const on = picked.includes(kind), words = typeof props.kindFilter === 'object' ? props.kindFilter : {}
          const given = words.labels?.[kind] ?? words.registry?.eventKinds.get(kind)?.label
          const text = given === undefined ? kind : typeof given === 'string' ? given : localized(given, language)
          return <button type="button" key={kind} data-kind={kind} aria-pressed={on} onClick={() => change({kinds: on ? picked.filter(k => k !== kind) : [...picked, kind]})}>{text}</button>
        })}
      </div>}
      <div role="group">
        <button type="button" aria-pressed={view === 'cards'} onClick={() => change({view: 'cards'})}>{labels.cards}</button>
        <button type="button" aria-pressed={view === 'table'} onClick={() => change({view: 'table'})}>{labels.table}</button>
      </div>
    </div>
  const controls = props.renderControls ? props.renderControls({state, change, comparisons, kinds: available, labels, language, defaults: builtIn}) : props.controls === false ? null : builtIn

  return <section className={cx('oc-ledger', props.className)} style={props.style} aria-busy={count < rows.length || undefined}>
    {controls}
    {view === 'table' ? <div className="oc-ledger-scroll"><table className="oc-ledger-table">
      <thead><tr><th>#</th><th></th><th>{labels.sortAge}</th><th>{comparisons.find(c => c.key === comparison)?.metric ?? labels.measures}</th><th>{labels.causes}</th></tr></thead>
      <tbody>{shown.map(row => <TableRow key={row.event.id} row={row} selected={props.selected === row.event.id} context={context} />)}</tbody>
    </table></div> : <ol className="oc-ledger-cards">
      {shown.map(row => <Card key={row.event.id} row={row} selected={props.selected === row.event.id} context={context} />)}
    </ol>}
  </section>
}
