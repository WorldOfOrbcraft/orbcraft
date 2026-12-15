import type {CSSProperties, ReactNode} from 'react'
import {localized} from '../../content/evidence'
import {NAME_STANDING_LABELS, NAME_STANDINGS, nameStandingLabel} from '../../content/names'
import type {ContentRegistry} from '../../content/registry'
import type {LocalizedText, NameRecord, NameStanding} from '../../content/types'
import {cx} from '../model/shared'
import {VerificationMark} from '../model/Verification'

/** Alias of `NAME_STANDING_LABELS` of `./content` (0.23.0; the same object). */
export const nameStandingLabels: Record<NameStanding, LocalizedText> = NAME_STANDING_LABELS

export interface NameListProps {
  names: readonly NameRecord[]
  language?: keyof LocalizedText
  labels?: Partial<Record<NameStanding, LocalizedText>>
  /** 0.24.0: the profiles' wording of standings and verifications (`ContentProfile.relabel`); `labels` wins. */
  registry?: Pick<ContentRegistry, 'relabel'>
  /**
   * 0.24.0: whether a name's `verification` is shown (`VerificationMark` of `./react/model`: 已核 / 待核, a glyph and the
   * label). Default true; false lists names as 0.23 did. `verificationLabels` rewords the states.
   */
  showVerification?: boolean
  verificationLabels?: Readonly<Record<string, LocalizedText>>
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
export function NameList({names, language = 'en', labels, registry, showVerification = true, verificationLabels, current, renderClaim, className, style}: NameListProps) {
  const rank = (name: NameRecord) => {const i = NAME_STANDINGS.indexOf(name.standing); return i < 0 ? NAME_STANDINGS.length : i}
  const sorted = names.map((name, i) => ({name, i})).sort((a, b) => rank(a.name) - rank(b.name) || a.i - b.i)
  return <ul className={cx('oc-names', className)} style={style}>
    {sorted.map(({name, i}) => <li key={i} data-standing={name.standing} data-verification={name.verification} aria-current={current !== undefined && name.text === current ? 'true' : undefined}>
      <span className="oc-name-text" lang={name.language}>{name.text}</span>{' '}
      <small className="oc-name-standing">{labels?.[name.standing] ? localized(labels[name.standing], language) : nameStandingLabel(name.standing, language, registry)}{name.edition ? ` · ${localized(name.edition, language)}` : ''}</small>
      {showVerification && name.verification && <>{' '}<VerificationMark verification={name.verification} language={language} labels={verificationLabels} registry={registry} /></>}
      {name.note && <small className="oc-name-note"> {localized(name.note, language)}</small>}
      {name.claims.map(id => <span key={id}>{renderClaim?.(id)}</span>)}
    </li>)}
  </ul>
}
