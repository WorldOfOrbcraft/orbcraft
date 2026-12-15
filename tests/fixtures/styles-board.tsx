import React from 'react'
import {createRoot} from 'react-dom/client'
import {EventLedger, EvidenceList} from '../../dist/react-content.js'
import {NameCard, NestingDiagram, PlacementLegend} from '../../dist/react-model.js'
import {MapPopup} from '../../dist/react-popup.js'
import {Badge, Skeleton, StateMessage} from '../../dist/react-ui.js'
import {indexClaims, fromMa} from '../../dist/content.js'
import {nestingTree} from '../../dist/content-frames.js'

// 0.27.0 lib-styles: one page of the components the style sheets dress, for tests/browser/styles.spec.ts. The page
// itself loads the sheets (`<link>`s in the test's body) or not; `?theme=` and `?preset=` set the attributes.
const params = new URLSearchParams(location.search)
const root = document.documentElement
if (params.get('theme')) root.dataset.ocTheme = params.get('theme')!
if (params.get('preset')) root.dataset.ocPreset = params.get('preset')!

const scope = {en: 'Marine genera'}
const events = [
  {id: 'permian', ref: 'x:event:permian', kind: 'extinction' as const, title: {en: 'End-Permian'}, summary: {en: 'The largest of the five.'}, time: fromMa(251.941, 251.88), claims: ['c1'],
    measures: [{metric: 'genus-loss', scope, value: 56, low: 50, high: 62, unit: '%' as const, claimId: 'c1'}]},
  {id: 'kpg', ref: 'x:event:kpg', kind: 'extinction' as const, title: {en: 'K–Pg'}, time: fromMa(66.1, 66), claims: ['c1'],
    measures: [{metric: 'genus-loss', scope, value: 40, unit: '%' as const, claimId: 'c1'}]},
]
const claims = [{id: 'c1', subject: 'x', statement: {en: 'Claim one'}, nature: 'illustrative' as const, confidence: 'low' as const, links: [{sourceId: 's1', relation: 'supports' as const, pages: '4'}]}]
const entity = {ref: 'demo:place:city', type: 'place', name: {en: 'Old City', zh: '旧城'},
  names: [{text: '旧城', language: 'zh-Hans', standing: 'editorial' as const, claims: [], verification: 'unverified' as const}],
  places: [{kind: 'place' as const, position: [10, 20] as [number, number], label: {en: 'Gate'}, placement: {basis: 'stated' as const}}]}
type Realm = {id: string; name: {en: string}; parent?: string}
const realms = nestingTree<Realm>([{id: 'a', name: {en: 'Outer'}}, {id: 'b', name: {en: 'Middle'}, parent: 'a'}, {id: 'c', name: {en: 'Inner'}, parent: 'b'}], r => r.id, r => r.parent)

function Board() {
  return <main id="board" style={{padding: 16}}>
    <a className="oc-skip-link" href="#board">Skip to content</a>
    <EventLedger events={events} onSelect={() => {}} selected="kpg" />
    <EvidenceList claimIds={['c1']} index={indexClaims(claims, [{id: 's1', title: 'Source one'}])} />
    <div id="names"><NameCard entity={entity} subtitleLanguage="zh" typeLabel="City" /><NameCard entity={entity} compact hideTitle /></div>
    <PlacementLegend />
    <p id="badges"><Badge tone="illustrative" /> <Badge tone="unverified" /> <Badge tone="provisional" /> <Badge tone="estimate" /></p>
    <div id="states"><StateMessage kind="loading"><Skeleton lines={3} /></StateMessage><StateMessage kind="empty" /><StateMessage kind="error" action={<button type="button">Retry</button>} /></div>
    <NestingDiagram roots={realms} title="Realms" width={320} height={180} />
    <div id="map" style={{position: 'relative', width: 300, height: 120}}><MapPopup anchor={[20, 20]} viewport={{width: 300, height: 120}}>Popup text</MapPopup></div>
  </main>
}
createRoot(document.getElementById('host')!).render(<Board />)
