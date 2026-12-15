import type {CSSProperties, ReactNode} from 'react'
import {formatLocator, localized, tallyLinks, type ClaimIndex} from '../../content/evidence'
import {sourceLabel} from '../../content/model'
import {claimNatureLabel} from '../../content/names'
import type {ContentRegistry} from '../../content/registry'
import {routeDash} from '../../overlays/routeStyle'
import type {Claim, ClaimLink, LocalizedText, RouteStatus, SourceRecord} from '../../content/types'

const relationLabels = {
  en: {supports: 'supports', contradicts: 'contradicts', contextualizes: 'context'},
  zh: {supports: '支持', contradicts: '反对', contextualizes: '背景'},
}

/**
 * A claim's nature and confidence. The nature reads from `CLAIM_NATURE_LABELS` of `./content` (0.25.0), with a
 * profile's words when `registry` has them (`relabel.claimNatures`); `natureLabel` replaces it outright.
 */
export function ClaimBadge({claim, language = 'en', registry, natureLabel}: {claim: Claim; language?: keyof LocalizedText; registry?: Pick<ContentRegistry, 'relabel'>; natureLabel?: string}) {
  const nature = natureLabel ?? claimNatureLabel(claim.nature, language, registry)
  const tally = tallyLinks(claim.links)
  return <span className="oc-claim-badge" data-nature={claim.nature} data-confidence={claim.confidence}
    title={`${nature} · ${claim.confidence} · ${tally.supports}/${tally.contradicts}/${tally.contextualizes}`}
    style={{fontSize: '0.8em', padding: '0 4px', borderRadius: 3, border: '1px solid currentColor', opacity: 0.85}}>
    {nature} · {claim.confidence}
  </span>
}

export interface EvidenceListProps {
  claimIds: readonly string[]
  index: ClaimIndex
  language?: keyof LocalizedText
  /** 0.25.0: a profile's words for claim natures (`relabel.claimNatures`). */
  registry?: Pick<ContentRegistry, 'relabel'>
  /** 0.26.0: a source's short name (`SourceRecord.short`) with its full title as the tooltip; default true, false the full title. */
  shortSources?: boolean
  /**
   * 0.26.0 (scp-atlas): how a link's source is shown, in place of its name and link: a CC BY-SA credit with the
   * authors, revision and licence, say. Gets the source (undefined when the pack lacks it), the link and the label
   * the list would have shown (short name or title); the year and locator follow as before.
   */
  renderSource?: (source: SourceRecord | undefined, link: ClaimLink, label: string) => ReactNode
  className?: string
  style?: CSSProperties
}
/**
 * Claims with their sources, relations and locators, in the order given. Unknown ids are listed as missing. A link's
 * pages, table and figure show; a locator in the one-line string shorthand (0.25.0) shows as written (an object
 * locator needs `LocatorCite` of `./react/model`).
 */
export function EvidenceList({claimIds, index, language = 'en', registry, shortSources, renderSource, className, style}: EvidenceListProps) {
  const t = relationLabels[language === 'zh' ? 'zh' : 'en']
  return <ol className={`oc-evidence ${className ?? ''}`} style={style}>
    {claimIds.map(id => {
      const claim = index.claims.get(id)
      if (!claim) return <li key={id} data-missing>{id}</li>
      return <li key={id} id={`claim-${id}`}>
        <p style={{margin: '2px 0'}}>{localized(claim.statement, language)} <ClaimBadge claim={claim} language={language} registry={registry} /></p>
        <ul>{claim.links.map((link, i) => {
          const source = index.sources.get(link.sourceId)
          const href = source?.doi ? `https://doi.org/${source.doi}` : source?.url
          const label = sourceLabel(source, language === 'zh' ? 'zh' : 'en', {short: shortSources, fallback: link.sourceId})
          const locator = formatLocator(link) || (typeof link.locator === 'string' ? link.locator : '')
          return <li key={i} data-relation={link.relation}>
            <small>[{t[link.relation]}]</small>{' '}
            {renderSource ? renderSource(source, link, label) : href ? <a href={href} target="_blank" rel="noreferrer" title={source?.title !== label ? source?.title : undefined}>{label}</a> : <span title={source?.title !== label ? source?.title : undefined}>{label}</span>}
            {source?.year ? ` (${source.year})` : ''}{locator ? `, ${locator}` : ''}{link.quote ? ` — “${link.quote}”` : ''}
          </li>
        })}</ul>
      </li>
    })}
  </ol>
}

const routeLabels = {
  en: {'evidenced-waypoints': 'Evidenced waypoints', inferred: 'Inferred route', schematic: 'Schematic only', 'endpoints-only': 'Endpoints only (path not drawn)'},
  zh: {'evidenced-waypoints': '有证据的途经点', inferred: '推断路线', schematic: '仅示意', 'endpoints-only': '仅端点有据（不画路径）'},
}
/** Legend for route status line styles drawn by `drawDispersals`. */
export function DispersalLegend({language = 'en', color = '#f2b05e', className}: {language?: keyof LocalizedText; color?: string; className?: string}) {
  const t = routeLabels[language === 'zh' ? 'zh' : 'en']
  return <ul className={`oc-dispersal-legend ${className ?? ''}`} style={{listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 4}}>
    {(Object.keys(t) as RouteStatus[]).map(status => <li key={status} style={{display: 'flex', alignItems: 'center', gap: 6}}>
      <svg width={36} height={8} aria-hidden="true">{status === 'endpoints-only'
        ? <><circle cx={4} cy={4} r={3} fill={color} /><circle cx={32} cy={4} r={3} fill={color} /></>
        : <line x1={2} x2={34} y1={4} y2={4} stroke={color} strokeWidth={2} strokeLinecap="round" strokeDasharray={routeDash[status].join(' ') || undefined} />}</svg>
      <span>{t[status]}</span>
    </li>)}
  </ul>
}
