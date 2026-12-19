import {useId, useState, type FocusEvent, type FormEvent, type KeyboardEvent, type ReactNode} from 'react'
import {Link} from './Link'
import {navigate} from './nav'
import {cx} from '../cx'
import {SR_ONLY} from '../srOnly'

/** A result of a search. What is searched, ranked and found is the site's (`./content/search-facets` helps); this is how it shows. */
export interface SearchHit {
  id: string
  label: ReactNode
  /** Text under the label: where the hit is, a line of the entry. */
  detail?: ReactNode
  /** The kind of entry, beside the label. */
  kind?: ReactNode
  /** The page of the hit: a link in a list, and where a choice in a combobox goes (`navigate`). */
  href?: string
}

export interface SearchHitsProps {
  hits: readonly SearchHit[]
  /** True for the popup of a `SearchBox`: a `listbox` of options, one of them `activeIndex`. False (default): a list of links, for a results page. */
  listbox?: boolean
  activeIndex?: number
  /** The `id` of the list; the options' ids are `<id>-option-<index>`. */
  id?: string
  /** A hit chosen: a click on it. Default: the hit's `href` through `navigate`. */
  onSelect?(hit: SearchHit, index: number): void
  /** Draws a hit's content in place of the label, kind and detail. */
  renderHit?(hit: SearchHit, state: {active: boolean; index: number}): ReactNode
  /** The name of the list. */
  label?: string
  /** Shown instead of the list when there are no hits (the site's words: 'Nothing found'). Nothing shown when absent. */
  empty?: ReactNode
  className?: string
}

const content = (hit: SearchHit) => <>
  <span className="oc-search-hit-label">{hit.label}</span>
  {hit.kind && <span className="oc-search-hit-kind">{hit.kind}</span>}
  {hit.detail && <span className="oc-search-hit-detail">{hit.detail}</span>}
</>
const choose = (hit: SearchHit, index: number, onSelect: SearchHitsProps['onSelect']) => onSelect ? onSelect(hit, index) : hit.href && navigate(hit.href)

/** The hits of a search: a results page's list of links, or the options of a combobox (`SearchBox` uses it so). */
export function SearchHits({hits, listbox, activeIndex = -1, id, onSelect, renderHit, label, empty, className}: SearchHitsProps) {
  if (hits.length === 0) return empty ? <p className={cx('oc-search-empty', className)} role="status">{empty}</p> : null
  if (listbox) return <ul id={id} role="listbox" aria-label={label} className={cx('oc-search-hits', className)}>
    {hits.map((hit, index) => <li key={hit.id} id={`${id}-option-${index}`} role="option" aria-selected={index === activeIndex} className="oc-search-hit" data-active={index === activeIndex ? '' : undefined}
      // The field keeps the focus while an option is pressed.
      onMouseDown={event => event.preventDefault()} onClick={() => choose(hit, index, onSelect)}>
      {renderHit ? renderHit(hit, {active: index === activeIndex, index}) : content(hit)}
    </li>)}
  </ul>
  return <ul id={id} aria-label={label} className={cx('oc-search-hits', className)}>
    {hits.map((hit, index) => <li key={hit.id} className="oc-search-hit">
      {hit.href ? <Link to={hit.href} onClick={onSelect ? event => {event.preventDefault(); onSelect(hit, index)} : undefined}>{renderHit ? renderHit(hit, {active: false, index}) : content(hit)}</Link>
        : onSelect ? <button type="button" onClick={() => onSelect(hit, index)}>{renderHit ? renderHit(hit, {active: false, index}) : content(hit)}</button>
        : <span>{renderHit ? renderHit(hit, {active: false, index}) : content(hit)}</span>}
    </li>)}
  </ul>
}

export interface SearchBoxLabels {
  /** The name of the field and of the form. Default 'Search'. */
  search: string
  /** The submit button. Default 'Search'. */
  submit: string
  /** What is announced for the number of hits. Default '3 results' / 'No results'. */
  count(hits: number): string
}
const DEFAULT_LABELS: SearchBoxLabels = {search: 'Search', submit: 'Search', count: hits => hits === 0 ? 'No results' : hits === 1 ? '1 result' : `${hits} results`}

export interface SearchBoxProps {
  value?: string
  defaultValue?: string
  onChange?(value: string): void
  /** Enter or the button, with the text: the page goes where it will. With this the form is not sent to `action`. */
  onSubmit?(value: string): void
  /** A form that the browser sends (a GET to `action`, the text as `name`), and the `Link`s of a site's own `/search?q=` page: `action="/search"`. With neither `onSubmit` nor `action`, `/search`. */
  action?: string
  /** The field's name in the query. Default 'q'. */
  name?: string
  /**
   * The hits to show under the field as it is typed: it is then a combobox (arrow keys, Enter, Escape; the active hit is
   * announced). Leave it out for a plain search form. Hits are the page's to find, as the text changes (`onChange`).
   */
  hits?: readonly SearchHit[]
  /** A hit chosen (click, or Enter on the active one). Default: its `href` through `navigate`. */
  onSelect?(hit: SearchHit): void
  renderHit?: SearchHitsProps['renderHit']
  /** Shown in the popup when there is text and no hits. */
  empty?: ReactNode
  placeholder?: string
  /** Show a submit button after the field (hidden by default: Enter submits). */
  button?: boolean
  labels?: Partial<SearchBoxLabels>
  className?: string
}

/**
 * The search of a header: a `role="search"` form with a field and, when `hits` are given, the popup of hits as a
 * combobox. The form sends the text to `action` by `navigate` (a site's own search page, `/search?q=...`), or to
 * `onSubmit`. The words are `placeholder` and `labels`.
 */
export function SearchBox({value, defaultValue = '', onChange, onSubmit, action = '/search', name = 'q', hits, onSelect, renderHit, empty, placeholder, button, labels, className}: SearchBoxProps) {
  const words = {...DEFAULT_LABELS, ...labels}, id = useId()
  const [inner, setInner] = useState(defaultValue), [open, setOpen] = useState(false), [active, setActive] = useState(-1)
  const text = value ?? inner, combo = hits !== undefined
  const shown = combo && open && text.trim() !== ''
  const selected = combo && active >= 0 && active < hits.length ? active : -1
  const set = (next: string) => {setInner(next); setActive(-1); setOpen(true); onChange?.(next)}
  const pick = (hit: SearchHit) => {setOpen(false); setActive(-1); if (onSelect) onSelect(hit); else if (hit.href) navigate(hit.href)}
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (combo && shown && selected >= 0) return pick(hits[selected])
    setOpen(false)
    if (onSubmit) onSubmit(text)
    else navigate(`${action}${action.includes('?') ? '&' : '?'}${new URLSearchParams({[name]: text})}`)
  }
  const keys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!combo) return
    const count = hits.length
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!count) return
      event.preventDefault()
      setOpen(true)
      setActive(now => {
        const current = now < count ? now : -1
        return event.key === 'ArrowDown' ? (current + 1) % count : (current <= 0 ? count : current) - 1
      })
    } else if (event.key === 'Escape') {
      if (shown) {event.preventDefault(); setOpen(false); setActive(-1)}
      else if (text) {event.preventDefault(); set(''); setOpen(false)}
    }
  }
  const leave = (event: FocusEvent<HTMLFormElement>) => {if (!event.currentTarget.contains(event.relatedTarget)) {setOpen(false); setActive(-1)}}
  return <form className={cx('oc-search', className)} role="search" aria-label={words.search} onSubmit={submit} onBlur={leave} action={action} method="get">
    <input type="search" name={name} value={text} placeholder={placeholder} aria-label={words.search} autoComplete="off" enterKeyHint="search"
      onChange={event => set(event.currentTarget.value)} onKeyDown={keys} onFocus={() => setOpen(true)}
      {...combo ? {role: 'combobox', 'aria-expanded': shown && (hits.length > 0 || !!empty), 'aria-controls': `${id}-hits`, 'aria-autocomplete': 'list' as const,
        'aria-activedescendant': shown && selected >= 0 ? `${id}-hits-option-${selected}` : undefined} : {}} />
    {button && <button type="submit">{words.submit}</button>}
    {combo && <span role="status" style={SR_ONLY}>{shown ? words.count(hits.length) : ''}</span>}
    {shown && <SearchHits id={`${id}-hits`} listbox hits={hits} activeIndex={selected} onSelect={hit => pick(hit)} renderHit={renderHit} empty={empty} label={words.search} />}
  </form>
}
