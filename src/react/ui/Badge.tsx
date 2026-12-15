import type {CSSProperties, ReactNode} from 'react'
import {CLAIM_NATURE_LABELS, NAME_VERIFICATION_LABELS} from '../../content/names'
import type {Claim, LocalizedText} from '../../content/types'
import {cx} from '../cx'

/** What a badge says about material: illustrative (not data, not canon), unverified (not checked), provisional (may change), estimate (not measured). */
export type BadgeTone = 'illustrative' | 'unverified' | 'provisional' | 'estimate'
export const BADGE_TONES: readonly BadgeTone[] = ['illustrative', 'unverified', 'provisional', 'estimate']

/** The words of a badge that is given no children, in English and Chinese; the first two are the content model's own (`CLAIM_NATURE_LABELS`, `NAME_VERIFICATION_LABELS`). */
export const badgeLabels: Record<BadgeTone, LocalizedText> = {
  illustrative: CLAIM_NATURE_LABELS.illustrative,
  unverified: NAME_VERIFICATION_LABELS.unverified,
  provisional: {en: 'Provisional', zh: '暂定'},
  estimate: {en: 'Estimate', zh: '估计'},
}

export interface BadgeProps {
  /** Which kind of caveat it marks; the colour comes from the tokens `--oc-illustrative`, `--oc-unverified`, `--oc-warn` and `--oc-muted`. Default none (a neutral label). */
  tone?: BadgeTone
  /** The words; default the tone's (`badgeLabels`) in `language`. */
  children?: ReactNode
  language?: keyof LocalizedText
  /** A longer explanation, as the tooltip. */
  title?: string
  className?: string
  style?: CSSProperties
}

/**
 * A small label for material that comes with a caveat (0.27.0): `<Badge tone="illustrative" />` reads "Illustrative" /
 * 「示意」. A `<span class="oc-badge" data-tone>`; colour is never the only signal, the words are always there.
 */
export function Badge({tone, children, language = 'en', title, className, style}: BadgeProps) {
  const words = children ?? (tone ? (badgeLabels[tone][language] ?? badgeLabels[tone].en) : null)
  return <span className={cx('oc-badge', className)} data-tone={tone} title={title} style={style}>{words}</span>
}

/**
 * The tone a claim's status calls for: `illustrative` for an illustrative claim, `provisional` for one of low or contested
 * confidence, none otherwise. A site that grades its claims differently picks the tone itself.
 */
export function claimBadgeTone(claim: Pick<Claim, 'nature' | 'confidence'>): BadgeTone | undefined {
  return claim.nature === 'illustrative' ? 'illustrative' : claim.confidence === 'low' || claim.confidence === 'contested' ? 'provisional' : undefined
}
