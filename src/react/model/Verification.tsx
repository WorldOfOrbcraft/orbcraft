import type {CSSProperties} from 'react'
import {NAME_VERIFICATION_LABELS, nameVerificationLabel} from '../../content/names'
import type {ContentRegistry} from '../../content/registry'
import type {LocalizedText, NameVerification} from '../../content/types'
import {cx, say, SR_ONLY, type Lang} from './shared'

/** `NAME_VERIFICATION_LABELS` of `./content` (0.24.0; the same object). */
export const verificationLabels: Record<NameVerification, LocalizedText> = NAME_VERIFICATION_LABELS
export const VERIFICATION_GLYPHS: Readonly<Record<string, string>> = {verified: '✓', unverified: '?'}

export interface VerificationMarkProps {
  /** Unset shows nothing: the record says nothing about checking. */
  verification?: NameVerification | (string & {})
  language?: Lang
  /** Labels by state, including states a site adds. */
  labels?: Readonly<Record<string, LocalizedText>>
  /** 0.24.0: a registry whose profiles reword the states (`ContentProfile.relabel.nameVerifications`); `labels` wins. */
  registry?: Pick<ContentRegistry, 'relabel'>
  glyphs?: Readonly<Record<string, string>>
  /** Glyph only; the label is kept for screen readers and the tooltip. */
  compact?: boolean
  className?: string
  style?: CSSProperties
}

/** Whether the editors checked a name (or any record) against its source (0.18.0): 已核 / 待核. */
export function VerificationMark({verification, language = 'en', labels, registry, glyphs, compact, className, style}: VerificationMarkProps) {
  if (!verification) return null
  const label = say(labels?.[verification], language) ?? nameVerificationLabel(verification, language, registry)
  const glyph = glyphs?.[verification] ?? VERIFICATION_GLYPHS[verification] ?? ''
  return <span className={cx('oc-verification', className)} data-verification={verification} title={label} style={style}>
    {glyph && <span aria-hidden="true">{glyph}</span>}
    {compact ? <span style={SR_ONLY}>{label}</span> : <>{glyph ? ' ' : ''}{label}</>}
  </span>
}
