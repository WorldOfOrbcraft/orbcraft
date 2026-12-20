import {useMemo, useState} from 'react'
import {createRoot} from 'react-dom/client'
import {Breadcrumbs, Chips, EntryCard, KeyboardShortcuts, LanguageToggle, NavMenu, SearchBox, ShareButton, SiteShell, ThemeToggle, useLanguage, usePath, useTheme} from '../../dist/react-shell.js'
import type {SearchHit} from '../../src/react/shell/index'
import {Dialog, Disclosure, SegmentedControl, StateMessage, Tabs} from '../../dist/react-ui.js'
import {LayerToggles, Legend, MapCard, ScaleBar, TimeSlider, ZoomControls} from '../../dist/react-map-ui.js'
import {announce, usePrefersReducedMotion} from '../../dist/react-a11y.js'
import tokens from '../../src/styles/tokens.css?inline'
import ui from '../../src/styles/ui.css?inline'
import kit from '../../src/styles/kit.css?inline'
import components from '../../src/styles/components.css?inline'

// 0.49 ui (docs/guides/site-shell.md; tests/browser/ui-0490.spec.ts): a whole site shell assembled from the library's
// components and nothing else: header with phone menu, search, language, theme and shortcuts; breadcrumbs, tabs, a
// segmented control, a disclosure, a dialog, a share link, entry cards; a map area with its controls and a time
// slider. Uses dist (bun run build:lib). The look is tokens.css + ui.css + kit.css + components.css.
declare global {interface Window {log: unknown[]; ready: boolean}}
window.log = []
const log = (...entry: unknown[]) => void window.log.push(entry)
const params = new URLSearchParams(location.search)
document.head.append(...[tokens, ui, kit, components].map(textContent => Object.assign(document.createElement('style'), {textContent})),
  Object.assign(document.createElement('style'), {textContent: 'body{margin:0;background:var(--oc-bg);color:var(--oc-text);font-family:var(--oc-font-sans)}'}))
document.title = 'Atlas — shell'
if (params.get('preset')) document.documentElement.dataset.ocPreset = params.get('preset')!

const LANGUAGES = [{id: 'en', label: 'EN', name: 'English'}, {id: 'zh', label: '中文', name: '中文', lang: 'zh-Hans'}] as const
const NAV = [{to: '/ui-0490', label: 'Map', match: 'exact' as const}, {to: '/names', label: 'Names'}, {to: '/timeline', label: 'Timeline'}, {to: '/about', label: 'About'}]
const PLACES: SearchHit[] = ['Arrakeen', 'Carthag', 'Sietch Tabr', 'Shield Wall', 'Polar Sink'].map((name, index) => ({id: String(index), label: name, kind: 'Place', href: `/entry/${index}`}))
const FRAMES = [{id: 'surface', label: 'Surface'}, {id: 'detail', label: 'Detail map'}, {id: 'sky', label: 'Sky', hint: 'The sky as seen from the surface'}]

function App() {
  const [language, setLanguage] = useLanguage({languages: LANGUAGES, storageKey: 'ui-0490-language', detect: false})
  const [mode, setMode, scheme] = useTheme({storageKey: 'ui-0490-theme'})
  const reduced = usePrefersReducedMotion()
  const path = usePath()
  const [text, setText] = useState('')
  const [frame, setFrame] = useState('surface')
  const [year, setYear] = useState(10191)
  const [layers, setLayers] = useState<Record<string, boolean>>({rivers: true, roads: false})
  const [dialog, setDialog] = useState(false)
  const [card, setCard] = useState(true)
  const [zoom, setZoom] = useState(2)
  const hits = PLACES.filter(place => String(place.label).toLowerCase().includes(text.trim().toLowerCase()))
  const bindings = useMemo(() => [
    {keys: ['/', 'mod+k'], description: 'Search', handler: () => {log('hotkey', 'search'); document.querySelector<HTMLInputElement>('.oc-shell-search input')?.focus()}},
    {keys: 't', description: 'Switch theme', handler: () => {log('hotkey', 'theme'); setMode(scheme === 'dark' ? 'light' : 'dark')}},
    {keys: 'Escape', description: 'Close the card', handler: () => {log('hotkey', 'escape'); setCard(false); return false}},
  ], [scheme, setMode])
  const search = <SearchBox hits={hits} onChange={setText} placeholder="Search places…" empty="Nothing found" onSelect={hit => log('pick', hit.id)} />
  const languageSwitch = <LanguageToggle languages={LANGUAGES} value={language} onChange={setLanguage} />
  const themeSwitch = <ThemeToggle value={mode} onChange={next => {log('theme', next); setMode(next)}} compact />
  return <SiteShell brand={<span>Atlas</span>} nav={NAV} search={search} language={languageSwitch}
    actions={<>{themeSwitch}<ShareButton mode="copy" url={() => `${location.origin}/ui-0490?frame=${frame}&year=${year}`} onShare={(outcome, url) => log('share', outcome, url)} /></>}
    menu={<NavMenu items={NAV}>{search}{languageSwitch}{themeSwitch}</NavMenu>}
    notice={<p style={{margin: 0}}>Sources and rights belong to the site. <a href="/about">About</a></p>}>
    <KeyboardShortcuts bindings={bindings} />
    <Breadcrumbs items={[{label: 'Atlas', href: '/ui-0490'}, {label: 'Arrakis', href: '/entry/arrakis'}, {label: 'Map'}]} />
    <h1>Arrakis</h1>
    <output id="where" hidden>{path}</output>
    <p id="state">scheme {scheme}, motion {reduced ? 'reduced' : 'full'}</p>
    <SegmentedControl label="Map" options={FRAMES} value={frame} onChange={next => {log('frame', next); setFrame(next)}} showLabel />
    <section aria-label="Map" id="map" style={{position: 'relative', height: 300, marginBlock: 12, background: 'var(--oc-map-land)', border: '1px solid var(--oc-line-subtle)', borderRadius: 8, overflow: 'hidden'}}>
      <ZoomControls onZoom={amount => setZoom(now => Math.max(0, Math.min(4, now + amount)))} zoom={zoom} limits={{min: 0, max: 4}} position="top-left" />
      <div style={{position: 'absolute', right: 8, bottom: 8, display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-end'}}>
        <Legend title="Key" items={[{kind: 'fill', color: '#c8b27a', label: 'Sand'}, {kind: 'line', color: '#3f79a6', label: 'Qanat'}, {kind: 'point', color: '#c33', shape: 'diamond', label: 'Sietch'}]} />
        <ScaleBar bar={{metres: 200000, pixels: 80}} />
      </div>
      {card && <MapCard title="Arrakeen" headingLevel={2} position="top-right" onClose={() => setCard(false)} footer="Source: the site">The capital, on the edge of the Shield Wall.</MapCard>}
    </section>
    <TimeSlider label="Year" value={year} min={10150} max={10200} onChange={next => {log('year', next); setYear(next)}} format={value => `${value} AG`} play={{intervalMs: 60}}
      marks={[{value: 10175, label: 'Arrival'}, {value: 10191, label: 'Return'}]} />
    <Tabs label="Sections" items={[
      {id: 'overview', label: 'Overview', panel: <p>The desert planet. <button type="button" onClick={() => setDialog(true)}>Open the note</button></p>},
      {id: 'layers', label: 'Layers', panel: <LayerToggles title="Layers" layers={[{id: 'rivers', label: 'Qanats', swatch: {kind: 'line', color: '#3f79a6'}}, {id: 'roads', label: 'Roads', swatch: {kind: 'line', color: '#8a6d3b', dash: '4 3'}}]}
        values={layers} onChange={(id, on) => setLayers(now => ({...now, [id]: on}))} />},
      {id: 'sources', label: 'Sources', panel: <p>Each claim names its source.</p>},
      {id: 'off', label: 'Unavailable', disabled: true, panel: <p>never</p>},
    ]} onChange={id => log('tab', id)} />
    <Disclosure summary="Map settings"><p>Settings of the map go here.</p></Disclosure>
    <h2>Entries</h2>
    <div style={{display: 'grid', gap: 12, maxWidth: 520}}>
      <EntryCard title="Arrakeen" href="/entry/0" eyebrow="Place" summary="A walled city on the edge of the desert." meta="Founded long ago" />
      <EntryCard title="Carthag" href="/entry/1" eyebrow="Place" compact />
    </div>
    <Chips label="Tags" items={[{id: 'desert', label: 'Desert'}, {id: 'city', label: 'City', href: '/tag/city'}]} />
    <StateMessage kind="empty">No events in this year.</StateMessage>
    <button type="button" onClick={() => announce('Saved')}>Announce</button>
    <Dialog open={dialog} onClose={() => {log('dialog', 'close'); setDialog(false)}} title="A note" description="Notes are the site's own text."
      footer={<button type="button" onClick={() => setDialog(false)}>Done</button>}>
      <p>Arrakis is the only source of the spice. <a href="/entry/spice">Spice</a></p>
    </Dialog>
  </SiteShell>
}

createRoot(document.getElementById('host-root')!).render(<App />)
window.ready = true
