import React, {useEffect, useRef, useState} from 'react'
import {createRoot} from 'react-dom/client'
import {geoEquirectangular} from 'd3-geo'
import {TimeAxis, EventLedger, EvidenceList, DispersalLegend, Datings} from '../../dist/react-content.js'
import {dispersalFrames, fictionalTimeSystem, fromKa, fromMa, indexChronoScale, indexClaims, yearToAxis} from '../../dist/content.js'
import {drawDispersals, drawRegions, pickRegion, planeFrameProjection} from '../../dist/overlays.js'

const scale = indexChronoScale({id: 'mini', version: 't', title: {en: 'Mini'}, nature: 'chronostratigraphic', source: 'fixture', units: [
  {id: 'phan', parent: null, rank: 'eon', name: {en: 'Phanerozoic'}, older: 538.8e6, younger: 0, color: '#9ad9ea'},
  {id: 'meso', parent: 'phan', rank: 'era', name: {en: 'Mesozoic'}, older: 251.902e6, younger: 66e6, color: '#67c5ca'},
  {id: 'ceno', parent: 'phan', rank: 'era', name: {en: 'Cenozoic'}, older: 66e6, younger: 0, color: '#f2f91d'},
  {id: 'pal', parent: 'phan', rank: 'era', name: {en: 'Paleozoic'}, older: 538.8e6, younger: 251.902e6, color: '#99c08d'},
  {id: 'cret', parent: 'meso', rank: 'period', name: {en: 'Cretaceous'}, older: 143.1e6, younger: 66e6, color: '#7fc64e'},
  {id: 'maas', parent: 'cret', rank: 'age', name: {en: 'Maastrichtian'}, older: 72.2e6, younger: 66e6, color: '#f2fa8c'},
]})
const sources = [{id: 's1', title: 'Source one', doi: '10.1/x'}, {id: 's2', title: 'Source two'}]
const claims = [{id: 'c1', subject: 'x', statement: {en: 'Claim one'}, nature: 'scientific' as const, confidence: 'high' as const, links: [{sourceId: 's1', relation: 'supports' as const, pages: '4'}]}]
const scope = {en: 'Marine genera, compendium'}
const events = [
  {id: 'permian', ref: 'evo:event:permian', kind: 'extinction' as const, title: {en: 'End-Permian'}, time: fromMa(251.941, 251.88), claims: ['c1'],
    measures: [{metric: 'genus-loss', scope, value: 56, low: 50, high: 62, unit: '%' as const, claimId: 'c1'}],
    causes: [{id: 'v', label: {en: 'Siberian Traps'}, status: 'leading' as const, claims: [{sourceId: 's1', relation: 'supports' as const}]}]},
  {id: 'kpg', ref: 'evo:event:kpg', kind: 'extinction' as const, title: {en: 'K–Pg'}, time: fromMa(66.1, 66), claims: ['c1'],
    measures: [{metric: 'genus-loss', scope, value: 40, unit: '%' as const, claimId: 'c1'}]},
  {id: 'ord', ref: 'evo:event:ord', kind: 'extinction' as const, title: {en: 'End-Ordovician'}, time: fromMa(445.2, 443.1), claims: ['c1'], phases: [
    {id: 'p1', label: {en: 'Pulse 1'}, time: fromMa(445.2, 444.5)}, {id: 'p2', label: {en: 'Pulse 2'}, time: fromMa(443.8, 443.1)}]},
]
const dispersal = {id: 'ooa', ref: 'homo:dispersal:ooa', title: {en: 'Out of Africa'}, subject: 'homo:entity:sapiens', subjectKind: 'population' as const, claims: ['c1'],
  legs: [{id: 'l1', from: {kind: 'place' as const, position: [38, 9] as [number, number]}, to: {kind: 'place' as const, position: [100, 20] as [number, number]}, time: fromKa(70, 45), routeStatus: 'inferred' as const, corridorKm: 400, frame: 'present-day' as const, claims: ['c1']}]}

function Map() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current, ctx = canvas!.getContext('2d')!
    const projection = geoEquirectangular().fitSize([360, 180], {type: 'Sphere'})
    drawDispersals(ctx, projection, dispersalFrames([dispersal], 55000), {pixelsPerKm: 0.02})
    const data = ctx.getImageData(0, 0, 360, 180).data
    let painted = 0
    for (let i = 3; i < data.length; i += 4) if (data[i]) painted++
    canvas!.dataset.painted = String(painted)
  }, [])
  return <canvas ref={ref} width={360} height={180} />
}

const sq = (x: number, y: number) => ({type: 'Polygon' as const, coordinates: [[[x, y], [x + 50, y], [x + 50, y + 50], [x, y + 50], [x, y]]]})
const layer = {id: 'g', title: {en: 'G'}, claims: [], regions: [{id: 'west', name: {en: 'West'}, geometry: sq(0, 0)}, {id: 'east', name: {en: 'East'}, geometry: sq(50, 0)}]}
function RegionMap() {
  const ref = useRef<HTMLCanvasElement>(null)
  const [picked, setPicked] = useState('')
  const drawn = useRef<ReturnType<typeof drawRegions>>([])
  useEffect(() => {
    const ctx = ref.current!.getContext('2d')!
    ctx.clearRect(0, 0, 200, 100)
    drawn.current = drawRegions(ctx, planeFrameProjection({extent: [0, 0, 100, 50] as [number, number, number, number]}, [200, 100]), layer, {selected: picked, label: r => r.name.en})
  }, [picked])
  return <canvas ref={ref} width={200} height={100} data-picked={picked} onClick={e => {
    const rect = e.currentTarget.getBoundingClientRect()
    setPicked(pickRegion(ref.current!.getContext('2d')!, drawn.current, [e.clientX - rect.left, e.clientY - rect.top])?.id ?? '')
  }} />
}
const az = fictionalTimeSystem('az', {en: 'Az'}, {id: 'adp', label: {en: 'Dark Portal'}, era: {en: 'ADP'}, eraBefore: {en: 'BDP'}, epochOffset: 0}, [{id: 'k', kind: 'year-count', label: {en: 'Kings'}, era: {en: 'KC'}, epochOffset: 2000}])

function Fixture() {
  const [window_, setWindow] = useState({older: 538.8e6, younger: 0})
  const [cursor, setCursor] = useState(100e6)
  const [selected, setSelected] = useState<string | null>(null)
  useEffect(() => {Object.assign(window, {axisState: {window: window_, cursor, selected}})}, [window_, cursor, selected])
  return <>
    <div data-testid="axis"><TimeAxis width={600} window={window_} onWindowChange={setWindow} limits={{older: 538.8e6, younger: 0}} cursor={cursor} onCursorChange={setCursor}
      scales={[scale]} markers={events.map(e => ({id: e.id, older: e.time.older, younger: e.time.younger, label: e.title.en, lane: 'extinction'}))} onMarkerSelect={setSelected} selectedMarker={selected} /></div>
    <EventLedger events={events} selected={selected} onSelect={e => setSelected(e.id)} initialSort="severity" />
    <EvidenceList claimIds={['c1', 'missing']} index={indexClaims(claims, sources)} />
    <DispersalLegend />
    <Map />
    <RegionMap />
    <Datings time={{older: yearToAxis(az.calendars[0] as Parameters<typeof yearToAxis>[0], -10000), younger: yearToAxis(az.calendars[0] as Parameters<typeof yearToAxis>[0], -10000), basis: 'fictional', qualifier: 'approximate'}} system={az} allCalendars
      datings={[{id: 'old', label: {en: 'Older chronicle'}, time: {older: 7000, younger: 7000, basis: 'fictional'}, claims: []}]} />
  </>
}
createRoot(document.getElementById('host')!).render(<Fixture />)

declare global {interface Window {axisState: {window: {older: number; younger: number}; cursor: number; selected: string | null}}}
