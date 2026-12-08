import type {CSSProperties} from 'react'
import {formatLocator, localized, tallyLinks, type ClaimIndex} from '../../content/evidence'
import {routeDash} from '../../overlays/routeStyle'
import type {Claim, LocalizedText, RouteStatus} from '../../content/types'

const relationLabels = {
  en: {supports: 'supports', contradicts: 'contradicts', contextualizes: 'context', scientific: 'scientific', editorial: 'editorial', illustrative: 'illustrative'},
  zh: {supports: '支持', contradicts: '反对', contextualizes: '背景', scientific: '科学', editorial: '编辑设定', illustrative: '示意'},
}

export function ClaimBadge({claim, language = 'en'}: {claim: Claim; language?: keyof LocalizedText}) {
  const t = relationLabels[language === 'zh' ? 'zh' : 'en']
  const tally = tallyLinks(claim.links)
  return <span className="oc-claim-badge" data-nature={claim.nature} data-confidence={claim.confidence}
    title={`${t[claim.nature]} · ${claim.confidence} · ${tally.supports}/${tally.contradicts}/${tally.contextualizes}`}
    style={{fontSize: '0.8em', padding: '0 4px', borderRadius: 3, border: '1px solid currentColor', opacity: 0.85}}>
    {t[claim.nature]} · {claim.confidence}
  </span>
}

export interface EvidenceListProps {
  claimIds: readonly string[]
  index: ClaimIndex
  language?: keyof LocalizedText
  className?: string
  style?: CSSProperties
}
/** Claims with their sources, relations and locators, in the order given. Unknown ids are listed as missing. */
export function EvidenceList({claimIds, index, language = 'en', className, style}: EvidenceListProps) {
  const t = relationLabels[language === 'zh' ? 'zh' : 'en']
  return <ol className={`oc-evidence ${className ?? ''}`} style={style}>
    {claimIds.map(id => {
      const claim = index.claims.get(id)
      if (!claim) return <li key={id} data-missing>{id}</li>
      return <li key={id} id={`claim-${id}`}>
        <p style={{margin: '2px 0'}}>{localized(claim.statement, language)} <ClaimBadge claim={claim} language={language} /></p>
        <ul>{claim.links.map((link, i) => {
          const source = index.sources.get(link.sourceId)
          const href = source?.doi ? `https://doi.org/${source.doi}` : source?.url
          const locator = formatLocator(link)
          return <li key={i} data-relation={link.relation}>
            <small>[{t[link.relation]}]</small>{' '}
            {href ? <a href={href} target="_blank" rel="noreferrer">{source?.title ?? link.sourceId}</a> : <span>{source?.title ?? link.sourceId}</span>}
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
