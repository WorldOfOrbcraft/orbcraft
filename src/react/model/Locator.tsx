import type {CSSProperties, ReactNode} from 'react'
import {formatLocator as formatPages} from '../../content/evidence'
import {formatLocator} from '../../content/model'
import {citationLocator, locatorKind} from '../../content/provenance'
import type {ContentRegistry} from '../../content/registry'
import type {CitationLocator, CitationLocatorInput, ClaimLink, LocalizedText} from '../../content/types'
import {cx, say, SR_ONLY, type Lang} from './shared'

export const locatorCheckLabels: {checked: LocalizedText; unchecked: LocalizedText} = {
  checked: {en: 'checked in the source', zh: '已对照原作'},
  unchecked: {en: 'listed, not checked', zh: '未对照原作'},
}

/** A formatter for one locator kind or for all; return undefined to fall back to the built-in text. */
export type LocatorFormatter = (locator: CitationLocator, language: Lang) => ReactNode | undefined

export interface LocatorCiteProps {
  /** A 0.17.0 locator, or (0.25.0) its one-line string shorthand, shown as written. */
  locator?: CitationLocatorInput
  /** Or a claim link: its `locator`, else its pages, table and figure. */
  link?: Pick<ClaimLink, 'locator' | 'pages' | 'table' | 'figure'>
  language?: Lang
  /** Kinds a profile adds, with their own `format` (`ContentRegistry.locatorKinds`). */
  registry?: Pick<ContentRegistry, 'locatorKinds' | 'relabel'>
  /**
   * Formatters by kind id (`'*'` for every kind), tried before the registry's and the built-in text: a site formats
   * its game's quests its own way without a profile. Undefined from a formatter falls back.
   */
  format?: Readonly<Record<string, LocatorFormatter>>
  /** Show the kind's label before the text ("Game: …"). Default false. */
  showKind?: boolean
  /** Mark whether the editors looked the place up (`checked`). Default true; nothing for a locator that does not say. */
  showChecked?: boolean
  checkLabels?: Partial<typeof locatorCheckLabels>
  className?: string
  style?: CSSProperties
}

const WEB = /^https?:\/\//i

/**
 * Where in a source a claim is found (0.18.0): "vol. 2, ch. 7, p. 113", "Mondstadt, quest Prologue", a wiki page, a
 * map sheet, formatted by kind; a `url` (http or https only) becomes a link. Older links without a locator show their
 * pages, table and figure. Whether the place was checked is a mark with its words for screen readers.
 */
export function LocatorCite({locator, link, language = 'en', registry, format, showKind, showChecked = true, checkLabels, className, style}: LocatorCiteProps) {
  const given = locator ?? link?.locator
  if (!given) {
    const text = link ? formatPages(link as ClaimLink) : ''
    return text ? <span className={cx('oc-locator', className)} data-kind="pages" style={style}>{text}</span> : null
  }
  const own = citationLocator(given)
  const kind = locatorKind(own.kind, registry)
  const custom = format?.[own.kind] ?? format?.['*']
  let body: ReactNode = custom?.(own, language)
  if (body === undefined || body === null || body === '') body = formatLocator(own, {language, registry})
  const url = own.url && WEB.test(own.url) ? own.url : undefined
  const words = {...locatorCheckLabels, ...checkLabels}
  const check = own.checked === undefined || !showChecked ? null : say(own.checked ? words.checked : words.unchecked, language)
  return <span className={cx('oc-locator', className)} data-kind={own.kind} data-checked={own.checked === undefined ? undefined : String(own.checked)} style={style}>
    {showKind && kind && <span className="oc-locator-kind">{say(kind.label, language)}{language === 'zh' ? '：' : ': '}</span>}
    {url ? <a href={url} target="_blank" rel="noreferrer">{body}</a> : body}
    {check && <span className="oc-locator-check" title={check}>{' '}<span aria-hidden="true">{own.checked ? '✓' : '○'}</span><span style={SR_ONLY}>{check}</span></span>}
  </span>
}
