import React, {useMemo, useRef, useState} from 'react'
import {createRoot} from 'react-dom/client'
import {Chips, EntryCard, LanguageToggle, Link, navigate, SearchBox, SearchHits, SiteShell, useLanguage, usePath, useSearch} from '../../dist/react-shell.js'
import type {SearchHit} from '../../src/react/shell/index'
import {Drawer, FullscreenButton, LayerToggles, Legend, MapButton, MapCard, MapToolbar, ProjectionSelect, ScaleBar, ZoomControls} from '../../dist/react-map-ui.js'
import {RelationGraph} from '../../dist/react-graph.js'
import {NameCard} from '../../dist/react-model.js'
import modelCss from '../../src/styles/components.css?inline'
import {CameraView, useMapCameraUrl} from '../../dist/react-camera.js'
import {createCameraUrl, mapCameras, mountCameraView, planeCameras} from '../../dist/view-interact.js'
import {equalEarthChoice, mollweideChoice, orthographicChoice, robinsonChoice} from '../../dist/projections-catalog.js'
import css from '../../src/styles/ui.css?inline'

// 0.27.0 lib-ui (docs/ui-0270.md; tests/browser/ui-0270.spec.ts): the shell, the map controls and the relation graph on
// one page each (`?page=shell|map|link`), and the camera in the URL of a page with its own router. Uses dist (bun run build:lib).
declare global {interface Window {log: unknown[]; ready: boolean; control: Record<string, unknown>}}
window.log = []
window.control = {}
const log = (...entry: unknown[]) => void window.log.push(entry)
const params = new URLSearchParams(location.search)
const page = params.get('page') ?? 'shell'
// A site's own tokens, to see that the components follow them.
if (params.get('tokens') === 'custom') document.head.append(Object.assign(document.createElement('style'), {textContent: ':root{--oc-accent:rgb(200,30,30);--oc-accent-text:rgb(255,255,255);--oc-radius:2px}'}))
// The default look as a stylesheet of its own (`?inline` keeps the dev server's client, which needs a socket, out of the page).
document.head.append(Object.assign(document.createElement('style'), {textContent: ':root{color-scheme:light dark} body{margin:0;background:Canvas;color:CanvasText}'}), Object.assign(document.createElement('style'), {textContent: css}))

const places = ['Arrakeen', 'Arrakis', 'Caladan', 'Giedi Prime', 'Kaitain'].map((name, index): SearchHit => ({id: String(index), label: name, kind: 'Place', detail: `Entry ${index}`, href: `/entry/${index}`}))
const LANGUAGES = [{id: 'en', label: 'EN', name: 'English'}, {id: 'zh', label: '中文', name: '中文', lang: 'zh-Hans'}]

function Shell() {
  const [language, setLanguage] = useLanguage({languages: LANGUAGES, storageKey: 'ui-test-language', detect: false})
  const [text, setText] = useState('')
  const path = usePath(), search = useSearch()
  const [layers, setLayers] = useState<Record<string, boolean>>({rivers: true, roads: false})
  const [projection, setProjection] = useState('equal-earth')
  const [tags, setTags] = useState(['River'])
  const hits = places.filter(place => String(place.label).toLowerCase().includes(text.trim().toLowerCase()))
  return <SiteShell brand={<span>Atlas {language}</span>} nav={[{to: '/', label: 'Map'}, {to: '/names', label: 'Names'}, {to: '/about', label: 'About'}]}
    search={<SearchBox hits={hits} onChange={setText} placeholder="Search places…" empty="Nothing found" />}
    language={<LanguageToggle languages={LANGUAGES} value={language} onChange={next => {log('language', next); setLanguage(next)}} />}
    notice={<p style={{margin: 0}}>Rights and sources are the site's own.</p>}>
    <output id="where">{path}{search}</output>
    <Link to="/names?x=1">Names link</Link> <Link to="https://example.org/" id="outside">Outside</Link>
    <h2>Entries</h2>
    <div style={{display: 'grid', gap: 12, maxWidth: 520}}>
      <EntryCard title="Arrakeen" href="/entry/0" eyebrow="Place" summary="A walled city on the edge of the desert." badges={<small>~</small>} meta="Founded long ago" />
      <EntryCard title="Caladan" href="/entry/2" eyebrow="Place" compact />
    </div>
    <h2>Chips</h2>
    <Chips label="Tags" items={['River', 'Salt', 'Dune'].map(name => ({id: name, label: name, count: name.length, selected: tags.includes(name)}))}
      onSelect={chip => setTags(now => now.includes(chip.id) ? now.filter(id => id !== chip.id) : [...now, chip.id])} />
    <h2>Results</h2>
    <SearchHits hits={places.slice(0, 3)} label="Results" />
    <h2>Map settings</h2>
    <div style={{display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-start'}}>
      <LayerToggles title="Layers" layers={[{id: 'rivers', label: 'Rivers', swatch: {kind: 'line', color: '#3f79a6'}}, {id: 'roads', label: 'Roads', swatch: {kind: 'line', color: '#8a6d3b', dash: '4 3'}}, {id: 'towns', label: 'Towns', disabled: true, hint: 'No data'}]}
        values={layers} onChange={(id, on) => {log('layer', id, on); setLayers(now => ({...now, [id]: on}))}} />
      <ProjectionSelect choices={[equalEarthChoice, mollweideChoice, robinsonChoice, orthographicChoice]} value={projection} onChange={choice => {log('projection', choice.id); setProjection(choice.id)}} />
      <ProjectionSelect variant="segments" choices={[equalEarthChoice, mollweideChoice]} value={projection === 'mollweide' ? 'mollweide' : 'equal-earth'} onChange={choice => {log('projection', choice.id); setProjection(choice.id)}} />
    </div>
  </SiteShell>
}

function MapPage() {
  const box = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState(2)
  const [card, setCard] = useState(true), [drawer, setDrawer] = useState(false), [modal, setModal] = useState(false)
  const controller = useMemo(() => ({zoomBy(delta: number) {log('zoomBy', delta); setZoom(now => now + delta)}, limits: {min: 0, max: 4}}), [])
  const [full, setFull] = useState(false)
  return <div style={{padding: 16}}>
    <div ref={box} id="map" style={{position: 'relative', width: 640, height: 420, background: 'linear-gradient(135deg, #9bc4d8, #b9c98f)', overflow: 'hidden'}}>
      <ZoomControls controller={controller} zoom={zoom} limits={{min: 0, max: 4}} position="top-left" onHome={() => log('home')} onWhole={() => log('whole')} />
      <MapToolbar position="top-right" orientation="horizontal" label="Map actions">
        <FullscreenButton target={box} onChange={active => {log('fullscreen', active); setFull(active)}} />
        <MapButton label="Details" expanded={drawer && !modal} controls="detail" onClick={() => {setModal(false); setDrawer(now => !now)}}>≡</MapButton>
        <MapButton label="Modal details" expanded={drawer && modal} controls="detail" onClick={() => {setModal(true); setDrawer(true)}}>◧</MapButton>
      </MapToolbar>
      <div style={{position: 'absolute', right: 8, bottom: 8, display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-end'}}>
        <Legend title="Key" items={[{kind: 'fill', color: '#b9c98f', stroke: '#667', label: 'Land'}, {kind: 'line', color: '#3f79a6', width: 3, label: 'River'}, {kind: 'line', color: '#8a6d3b', dash: '4 3', label: 'Road'}, {kind: 'point', color: '#c33', shape: 'diamond', label: 'Town'}]} />
        <ScaleBar bar={{metres: 500000, pixels: 96}} />
      </div>
      {card && <MapCard title="Arrakeen" onClose={() => {log('close card'); setCard(false)}} position="bottom-left" footer="Source: the site">A walled city on the edge of the desert.</MapCard>}
      <Drawer id="detail" open={drawer} modal={modal} onClose={() => {log('close drawer'); setDrawer(false)}} title="Detail"><p>The panel holds <a href="#x">a link</a> and <button type="button">a button</button>.</p></Drawer>
    </div>
    <output id="full">{String(full)}</output>
    <RelationGraph center={{id: 'a', label: 'Arrakis', kind: 'place'}} title="Relations of Arrakis" kindColors={{place: '#4f7a5e', person: '#4b6a93', faction: '#7a5a8c'}} kindOrder={['person', 'faction', 'place']} edgeLabels
      nodes={[{id: 'b', label: 'Paul', kind: 'person', href: '/e/b', relation: 'rules'}, {id: 'c', label: 'House Harkonnen', kind: 'faction', href: '/e/c', relation: 'opposes', direction: 'in'}, {id: 'd', label: 'Arrakeen', kind: 'place', href: '/e/d', relation: 'part of'}, {id: 'e', label: 'Sietch Tabr', kind: 'place', relation: 'part of'}]}
      caption="Colours mark places, characters and factions." onNavigate={node => log('navigate', node.id)} />
  </div>
}

// The camera in the URL of a page with a router (azeroth), and the map and camera of a page with two models (dune, westeros).
const routed = (url: URL) => navigate(url, {replace: true, scroll: false})
function RouterLink() {
  const search = useSearch(), path = usePath()
  const host = useRef<HTMLDivElement>(null)
  const url = useMemo(() => createCameraUrl({key: 'at', delayMs: 20, limits: {min: 0, max: 6}, commit: routed}), [])
  React.useEffect(() => {
    const view = mountCameraView(host.current!, {model: mapCameras('equirectangular'), camera: url.read() ?? {longitude: 0, latitude: 0, zoom: 1}, limits: {min: 0, max: 6}, url, inertia: false, reducedMotion: () => true, render() {}})
    window.control.view = view
    return () => view.dispose()
  }, [url])
  return <div style={{padding: 16}}>
    <output id="where">{path}{search}</output>
    <div ref={host} id="host" style={{width: 400, height: 300, touchAction: 'none', background: '#9bc4d8'}} tabIndex={0} />
  </div>
}
const chart = {extent: [0, 0, 1000, 500] as const}
const models = {chart: planeCameras(chart), sphere: mapCameras('equirectangular')}
const homes = {chart: {longitude: 500, latitude: 250, zoom: 1}, sphere: {longitude: 0, latitude: 0, zoom: 1}}
function MapLink() {
  const link = useMapCameraUrl({maps: {sphere: {limits: {min: 0, max: 6}}, chart: {bounds: chart.extent, limits: {min: 0, max: 6}}}, delayMs: 20, commit: routed})
  const first = useMemo(() => link.read(), [link])
  const [map, setMap] = useState<'chart' | 'sphere'>(first?.map ?? 'sphere')
  const forMap = useMemo(() => link.forMap(map), [link, map])
  const search = useSearch()
  return <div style={{padding: 16}}>
    <output id="where">{search}</output>
    <button id="to-chart" onClick={() => {link.setMap('chart'); setMap('chart')}}>chart</button> <button id="to-sphere" onClick={() => {link.setMap('sphere'); setMap('sphere')}}>sphere</button>
    <CameraView key={map} id="host" style={{width: 400, height: 300, touchAction: 'none', background: '#9bc4d8'}} model={models[map]} camera={first?.map === map && first.camera || homes[map]}
      limits={{min: 0, max: 6}} url={forMap} inertia={false} reducedMotion={() => true} onView={view => {window.control.view = view}} />
  </div>
}

function AsyncShell() {
  const [ready, setReady] = useState(false)
  const [scale, setScale] = useState(1)
  const [open, setOpen] = useState(true)
  const position = params.get('card')
  const anchored = position === 'anchor'
  return <SiteShell brand="Atlas" reserveNav nav={ready ? [{to: '/', label: 'Map'}] : undefined}
    search={<SearchBox hits={ready ? places.slice(0, 1) : places} onSelect={hit => log('pick', hit.id)} />}>
    <style>{modelCss}</style>
    <button id="refresh" onMouseDown={e => e.preventDefault()} onClick={() => setReady(true)}>Load navigation</button>
    <ProjectionSelect choices={[equalEarthChoice, orthographicChoice]} value="equal-earth" hideLabel disabled={!ready} onChange={() => {}} />
    <ZoomControls onZoom={ratio => setScale(current => current * ratio)} factor={1.6} zoom={scale} limits={{min: 1, max: 1.6}} />
    <output id="scale">{scale}</output>
    <div style={{position: 'relative', width: 320, height: 280}}>
      {open && <MapCard floatingClose static={position === 'static'} onClose={() => setOpen(false)}
        anchor={anchored ? [140, 130] : undefined} viewport={{width: 320, height: 280}}>
        <NameCard bare compact showPosition={false} entity={{ref: 'place:lake', type: 'place',
          name: {en: 'Lake', zh: '湖'}, places: [{kind: 'place', position: [12.5, -3.25], placement: {basis: 'schematic'}}]}} />
      </MapCard>}
    </div>
  </SiteShell>
}
const App = page === 'async' ? AsyncShell : page === 'map' ? MapPage : page === 'link' ? RouterLink : page === 'maplink' ? MapLink : Shell
createRoot(document.getElementById('host-root')!).render(<App />)
window.ready = true
