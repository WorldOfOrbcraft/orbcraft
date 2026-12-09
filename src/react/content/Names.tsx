import type {CSSProperties, ReactNode} from 'react'
import {localized} from '../../content/evidence'
import {NAME_STANDINGS} from '../../content/names'
import type {LocalizedText, NameRecord, NameStanding} from '../../content/types'

export const nameStandingLabels: Record<NameStanding, LocalizedText> = {
  original: {en: 'Original', zh: '原名'},
  official: {en: 'Official translation', zh: '官方译名'},
  published: {en: 'Published translation', zh: '出版译名'},
  customary: {en: 'Customary', zh: '通行译名'},
  editorial: {en: 'Coined by this site', zh: '本站自拟'},
}

export interface NameListProps {
  names: readonly NameRecord[]
  language?: keyof LocalizedText
  labels?: Partial<Record<NameStanding, LocalizedText>>
  /** The display name: records that spell it are marked `aria-current`. */
  current?: string
  renderClaim?: (claimId: string) => ReactNode
  className?: string
  style?: CSSProperties
}

/**
 * Every recorded name with where it comes from and the edition that uses it, the best attested
 * first. Each name carries its own `lang`, so fonts and screen readers treat it as that language.
 */
export function NameList({names, language = 'en', labels, current, renderClaim, className, style}: NameListProps) {
  const rank = (name: NameRecord) => {const i = NAME_STANDINGS.indexOf(name.standing); return i < 0 ? NAME_STANDINGS.length : i}
  const sorted = names.map((name, i) => ({name, i})).sort((a, b) => rank(a.name) - rank(b.name) || a.i - b.i)
  return <ul className={`oc-names ${className ?? ''}`} style={style}>
    {sorted.map(({name, i}) => <li key={i} data-standing={name.standing} aria-current={current !== undefined && name.text === current ? 'true' : undefined}>
      <span className="oc-name-text" lang={name.language}>{name.text}</span>{' '}
      <small className="oc-name-standing">{localized(labels?.[name.standing] ?? nameStandingLabels[name.standing] ?? {en: name.standing}, language)}{name.edition ? ` · ${localized(name.edition, language)}` : ''}</small>
      {name.note && <small className="oc-name-note"> {localized(name.note, language)}</small>}
      {name.claims.map(id => <span key={id}>{renderClaim?.(id)}</span>)}
    </li>)}
  </ul>
}
