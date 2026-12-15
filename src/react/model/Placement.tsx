import type {CSSProperties, ReactNode} from 'react'
import {PLACEMENT_BASES, placementBasis} from '../../content/provenance'
import {relabelDefinition, type ContentRegistry, type PlacementBasisDefinition} from '../../content/registry'
import type {ClaimNature, Placement} from '../../content/types'
import {cx, say, SR_ONLY, type Lang} from './shared'

/**
 * Glyphs of the built-in placement bases, then of the claim natures for bases a profile adds. Shape tells the bases
 * apart without colour (filled: measured; solid diamond: stated; hollow: inferred; dotted ring: schematic; `?`: to
 * be checked). Override any of them with `glyphs`.
 */
export const PLACEMENT_GLYPHS: Readonly<Record<string, string>> = {
  measured: '●', stated: '◆', inferred: '◇', schematic: '◌', unverified: '?',
  scientific: '●', editorial: '◇', illustrative: '◌',
}

export interface PlacementBadgeProps {
  /** The placement; its `basis` is shown, its `note` goes into the tooltip (or after the label with `showNote`). */
  placement?: Placement | null
  /** A basis id, when there is no placement object. */
  basis?: string
  language?: Lang
  /** Bases a profile adds (`ContentRegistry.placementBases`); they win over the built-in ones. */
  registry?: Pick<ContentRegistry, 'placementBases' | 'relabel'>
  /** Glyphs by basis id or by nature; `''` shows none. */
  glyphs?: Readonly<Record<string, string>>
  /** Glyph only: the label is kept for screen readers and in the tooltip. */
  compact?: boolean
  showNote?: boolean
  /** The claims behind the placement, after the label (each id once). */
  renderClaim?: (claimId: string) => ReactNode
  /**
   * 0.20.0: the placement's precision after the label, e.g. `p => precisionLabel(p, language, registry)` of
   * `/content/model` ("city", 「城市级」). The precision is always in `data-precision`; without this it is not shown.
   */
  renderPrecision?: (precision: string) => ReactNode
  className?: string
  style?: CSSProperties
}

const glyphOf = (id: string, nature: ClaimNature | undefined, glyphs: Readonly<Record<string, string>> | undefined) =>
  glyphs?.[id] ?? (nature && glyphs?.[nature]) ?? PLACEMENT_GLYPHS[id] ?? (nature && PLACEMENT_GLYPHS[nature]) ?? '·'

/**
 * How a position or boundary was arrived at (0.18.0): measured, stated in the work, inferred, schematic, to be checked,
 * or a basis a profile adds. A glyph and the label, with `data-basis`, `data-nature` and `data-rank` for styling; the
 * colour is the text colour, so it keeps the contrast of the text around it. Nothing for no placement.
 */
export function PlacementBadge({placement, basis, language = 'en', registry, glyphs, compact, showNote, renderClaim, renderPrecision, className, style}: PlacementBadgeProps) {
  const id = placement?.basis ?? basis
  if (!id) return null
  const definition = placementBasis(id, registry)
  const label = say(definition?.label, language) ?? id
  const note = say(placement?.note, language)
  const glyph = glyphOf(id, definition?.nature, glyphs)
  return <span className={cx('oc-placement', className)} data-basis={id} data-nature={definition?.nature} data-rank={definition?.rank} data-precision={placement?.precision}
    title={note ? `${label}: ${note}` : label} style={style}>
    {glyph && <span className="oc-placement-glyph" aria-hidden="true">{glyph}</span>}
    {compact ? <span style={SR_ONLY}>{label}</span> : <>{glyph ? ' ' : ''}<span className="oc-placement-label">{label}</span></>}
    {renderPrecision && placement?.precision && <span className="oc-placement-precision">{language === 'zh' ? '，' : ', '}{renderPrecision(placement.precision)}</span>}
    {showNote && note && <small className="oc-placement-note"> {note}</small>}
    {renderClaim && placement?.claims?.map(claim => <span key={claim}>{renderClaim(claim)}</span>)}
  </span>
}

/** Every basis, the built-in ones and a registry's, best founded first (by rank; ties keep their order). */
export function placementBases(registry?: Pick<ContentRegistry, 'placementBases' | 'relabel'>): PlacementBasisDefinition[] {
  const all = new Map<string, PlacementBasisDefinition>()
  for (const basis of PLACEMENT_BASES) all.set(basis.id, basis)
  for (const basis of registry?.placementBases?.values() ?? []) all.set(basis.id, basis)
  return [...all.values()].map(basis => relabelDefinition(basis, registry?.relabel?.placementBases)!).sort((a, b) => a.rank - b.rank)
}

export interface PlacementLegendProps {
  /** The bases shown, by id; default every basis of `placementBases(registry)`. */
  bases?: readonly string[]
  language?: Lang
  registry?: Pick<ContentRegistry, 'placementBases' | 'relabel'>
  glyphs?: Readonly<Record<string, string>>
  /** Counts shown after each label (from `facetCounts`, for example). */
  counts?: Readonly<Record<string, number>>
  /**
   * 0.19.0: an explanation after each label, e.g. `basis => placementDescription(basis.id, language, registry)` of
   * `/content/model` (the built-in texts in English and Chinese, or a profile's `description`). None by default.
   */
  describe?: (basis: PlacementBasisDefinition | {id: string}) => ReactNode
  className?: string
  style?: CSSProperties
}
/** A legend of placement bases, as a list (screen readers announce the number of items). */
export function PlacementLegend({bases, language = 'en', registry, glyphs, counts, describe, className, style}: PlacementLegendProps) {
  const ids = bases ?? placementBases(registry).map(basis => basis.id)
  return <ul className={cx('oc-placement-legend', className)} style={{listStyle: 'none', padding: 0, margin: 0, ...style}}>
    {ids.map(id => <li key={id}><PlacementBadge basis={id} language={language} registry={registry} glyphs={glyphs} />
      {counts?.[id] !== undefined && <span className="oc-placement-count"> ({counts[id]})</span>}
      {describe && <Description text={describe(placementBasis(id, registry) ?? {id})} />}</li>)}
  </ul>
}

function Description({text}: {text: ReactNode}) {
  return text === undefined || text === null || text === '' ? null : <span className="oc-placement-description"> — {text}</span>
}
