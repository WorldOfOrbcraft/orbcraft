import {describe, expect, test} from 'bun:test'
import {createElement as h, type ReactNode} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {Chips, EntryCard, isCurrentPath, LanguageToggle, LocationProvider, navigate, NavLink, SearchBox, SearchHits, setSearchParams, SiteShell, useLanguage} from '../../src/react/shell/index.ts'
import {FullscreenButton, Drawer, LayerToggles, Legend, MapCard, MapToolbar, ProjectionSelect, ScaleBar, ZoomControls} from '../../src/react/mapUi/index.ts'
import {limitNodes, radialLayout, RelationGraph} from '../../src/react/graph.tsx'
import {equalEarthChoice, mollweideChoice, robinsonChoice, orthographicChoice} from '../../src/projections/catalog.ts'

// 0.27.0 lib-ui (docs/ui-0270.md): the markup of the shell, the map controls and the relation graph, rendered on a server
// (there is no `window` here, which is the point: nothing is read at import or on a server render). What a key or a click
// does is held in a browser: tests/browser/ui-0270.spec.ts.
const html = (node: ReactNode) => renderToStaticMarkup(node)
const at = (path: string, node: ReactNode, search = '') => html(h(LocationProvider, {value: {path, search}}, node))

test('nothing needs a window', () => {
  expect(typeof window).toBe('undefined')
  navigate('/x')
  setSearchParams({q: 'a'})
})

describe('the shell', () => {
  const nav = [{to: '/', label: 'Map'}, {to: '/names', label: 'Names'}, {to: '/about', label: 'About'}]
  test('a skip link to the main area, the header, the navigation with the current page, the notice', () => {
    const out = at('/names/old', h(SiteShell, {brand: 'Atlas', nav, notice: h('p', null, 'Rights are the site\'s own.'), search: h('i', {id: 's'}), language: h('b', {id: 'l'}), children: h('p', null, 'Body')}))
    expect(out).toContain('<a class="oc-shell-skip" href="#main">Skip to content</a>')
    expect(out).toContain('<a class="oc-shell-brand" href="/">Atlas</a>')
    expect(out).toContain('<nav class="oc-shell-nav" aria-label="Main">')
    expect(out).toContain('<a aria-current="page" data-active="" href="/names">Names</a>')
    expect(out).toContain('<a href="/">Map</a>')
    expect(out).toContain('<a href="/about">About</a>')
    expect(out).toContain('<main id="main" class="oc-shell-main" tabindex="-1">')
    expect(out).toContain('<footer class="oc-shell-notice"><p>Rights are the site&#x27;s own.</p></footer>')
    expect(out.indexOf('oc-shell-search')).toBeLessThan(out.indexOf('oc-shell-language'))
  })
  test('the words are the site\'s, and a shell with nothing optional has no empty containers', () => {
    const out = html(h(SiteShell, {brand: '图集', labels: {skip: '跳到正文', navigation: '主导航'}, layout: 'map', mainId: 'content', nav, children: 'x'}))
    expect(out).toContain('href="#content">跳到正文</a>')
    expect(out).toContain('aria-label="主导航"')
    expect(out).toContain('data-layout="map"')
    const bare = html(h(SiteShell, {brand: 'A', children: 'x'}))
    for (const part of ['oc-shell-nav', 'oc-shell-search', 'oc-shell-language', 'oc-shell-actions', 'oc-shell-notice']) expect(bare).not.toContain(part)
  })
  test('isCurrentPath: the root only for itself, prefixes by segment, a function of the path', () => {
    expect(isCurrentPath('/', '/')).toBe(true)
    expect(isCurrentPath('/names', '/')).toBe(false)
    expect(isCurrentPath('/names/old', '/names')).toBe(true)
    expect(isCurrentPath('/names/', '/names')).toBe(true)
    expect(isCurrentPath('/namesake', '/names')).toBe(false)
    expect(isCurrentPath('/names/old', '/names', 'exact')).toBe(false)
    expect(isCurrentPath('/entry/7', '/entries', path => path.startsWith('/entry'))).toBe(true)
    expect(isCurrentPath('/names', '/names?x=1#top')).toBe(true)
    expect(at('/names', h(NavLink, {to: '/names', className: 'a', activeClassName: 'on'}, 'N'))).toContain('class="a on"')
  })
  test('LanguageToggle: one button for two languages, a pressed group for more; nothing for one', () => {
    const two = [{id: 'en', label: 'EN', name: 'English'}, {id: 'zh', label: '中文', lang: 'zh-Hans'}]
    const one = html(h(LanguageToggle, {languages: two, value: 'en', onChange() {}}))
    expect(one).toContain('aria-label="Switch language: 中文"')
    expect(one).toContain('lang="zh-Hans"')
    expect(one).toContain('>中文</button>')
    expect(html(h(LanguageToggle, {languages: two, value: 'zh', onChange() {}, labels: {switchTo: language => `切换到${language.name ?? language.label}`}}))).toContain('aria-label="切换到English"')
    const three = html(h(LanguageToggle, {languages: [...two, {id: 'fr', label: 'FR', name: 'Français'}], value: 'zh', onChange() {}}))
    expect(three).toContain('role="group"')
    expect(three).toContain('aria-pressed="true"')
    expect(three.match(/aria-pressed="false"/g)).toHaveLength(2)
    expect(html(h(LanguageToggle, {languages: [two[0]], value: 'en', onChange() {}}))).toBe('')
  })
  test('useLanguage on a server gives the first language, or `initial`', () => {
    const languages = [{id: 'en', label: 'EN'}, {id: 'zh', label: '中文'}]
    const Page = ({initial}: {initial?: string}) => h('p', null, useLanguage({languages, storageKey: 'k', initial})[0])
    expect(html(h(Page, {}))).toBe('<p>en</p>')
    expect(html(h(Page, {initial: 'zh'}))).toBe('<p>zh</p>')
  })
  test('SearchBox: a search form with the field named; a combobox once it has hits', () => {
    const plain = html(h(SearchBox, {placeholder: 'Search places…', labels: {search: '搜索'}}))
    expect(plain).toContain('role="search"')
    expect(plain).toContain('aria-label="搜索"')
    expect(plain).toContain('placeholder="Search places…"')
    expect(plain).toContain('action="/search"')
    expect(plain).toContain('name="q"')
    expect(plain).not.toContain('combobox')
    const combo = html(h(SearchBox, {defaultValue: 'ra', hits: [{id: 'a', label: 'Arrakis'}]}))
    expect(combo).toContain('role="combobox"')
    expect(combo).toContain('aria-autocomplete="list"')
    expect(combo).toContain('aria-expanded="false"')
    expect(html(h(SearchBox, {button: true}))).toContain('type="submit"')
  })
  test('SearchHits: a list of links, or the options of a listbox', () => {
    const hits = [{id: 'a', label: 'Arrakis', kind: 'Planet', detail: 'Desert', href: '/entry/a'}, {id: 'b', label: 'Caladan'}]
    const list = at('/', h(SearchHits, {hits, label: 'Results'}))
    expect(list).toContain('aria-label="Results"')
    expect(list).toContain('<a href="/entry/a"><span class="oc-search-hit-label">Arrakis</span><span class="oc-search-hit-kind">Planet</span><span class="oc-search-hit-detail">Desert</span></a>')
    expect(list).toContain('<span><span class="oc-search-hit-label">Caladan</span></span>')
    const box = html(h(SearchHits, {hits, listbox: true, id: 'x', activeIndex: 1}))
    expect(box).toContain('role="listbox"')
    expect(box).toContain('id="x-option-0" role="option" aria-selected="false"')
    expect(box).toContain('id="x-option-1" role="option" aria-selected="true"')
    expect(html(h(SearchHits, {hits: [], empty: 'Nothing found'}))).toContain('role="status">Nothing found')
    expect(html(h(SearchHits, {hits: []}))).toBe('')
  })
  test('EntryCard and Chips', () => {
    const card = html(h(EntryCard, {title: 'Old City', href: '/e/city', eyebrow: 'Place', summary: 'A city.', badges: h('i', null, '~'), meta: '1200', headingLevel: 2}))
    expect(card).toContain('<h2 class="oc-entry-title"><a href="/e/city">Old City</a><span class="oc-entry-badges"><i>~</i></span></h2>')
    expect(card).toContain('data-linked=""')
    expect(card).toContain('oc-entry-summary')
    const compact = html(h(EntryCard, {title: 'T', summary: 'S', compact: true, as: 'li'}))
    expect(compact.startsWith('<li')).toBe(true)
    expect(compact).not.toContain('oc-entry-summary')
    const chips = html(h(Chips, {label: 'Tags', items: [{id: 'a', label: 'River', count: 3, href: '/t/river'}, {id: 'b', label: 'Salt', selected: true}, {id: 'c', label: 'Dry'}], onSelect() {}}))
    expect(chips).toContain('aria-label="Tags"')
    expect(chips).toContain('<a href="/t/river">River<small class="oc-chip-count">3</small></a>')
    expect(chips).toContain('<button type="button" aria-pressed="true">Salt</button>')
    expect(chips).toContain('aria-pressed="false">Dry</button>')
    expect(html(h(Chips, {items: [{id: 'p', label: 'Plain'}]}))).toContain('<span>Plain</span>')
  })
})

describe('the map controls', () => {
  const controller = {zoomBy() {}, camera: {zoom: 3}, limits: {min: 0, max: 3}}
  test('ZoomControls: named 44 px buttons, home and whole only when given, the ends of the range disabled', () => {
    const out = html(h(ZoomControls, {controller, onHome() {}, onWhole() {}}))
    expect(out).toContain('role="toolbar"')
    expect(out).toContain('<button disabled="" type="button" class="oc-map-button" aria-label="Zoom in"')
    expect(out).toContain('<button type="button" class="oc-map-button" aria-label="Zoom out"')
    expect(out).toContain('aria-label="Home view"')
    expect(out).toContain('aria-label="Whole map"')
    const plain = html(h(ZoomControls, {controller: null, labels: {in: '放大', out: '缩小', group: '缩放'}}))
    expect(plain).not.toContain('Home')
    expect(plain.match(/disabled=""/g)).toHaveLength(2)
    expect(plain).toContain('aria-label="放大"')
    expect(html(h(ZoomControls, {controller, zoom: 1, limits: {min: 0, max: 5}}))).not.toContain('disabled')
    expect(html(h(MapToolbar, {position: 'top-left', orientation: 'horizontal'}, 'x'))).toContain('data-position="top-left"')
  })
  test('ProjectionSelect: the site\'s choices in their groups, in its language; segments for a few', () => {
    const choices = [equalEarthChoice, mollweideChoice, robinsonChoice, orthographicChoice]
    const out = html(h(ProjectionSelect, {choices, value: 'robinson', onChange() {}}))
    expect(out).toContain('<label')
    expect(out).toContain('>Projection</label>')
    expect(out).toContain('<optgroup label="Equal-area">')
    expect(out).toContain('<option value="robinson" selected="">Robinson</option>')
    expect(out.indexOf('Equal-area')).toBeLessThan(out.indexOf('Compromise'))
    const zh = html(h(ProjectionSelect, {choices, value: 'mollweide', language: 'zh', labels: {projection: '投影', groups: {'equal-area': '等面积'}}, onChange() {}}))
    expect(zh).toContain('>投影</label>')
    expect(zh).toContain('<optgroup label="等面积">')
    expect(zh).toContain('<optgroup label="折中">')
    expect(html(h(ProjectionSelect, {choices, value: 'mollweide', grouped: false, onChange() {}}))).not.toContain('optgroup')
    const segments = html(h(ProjectionSelect, {choices: choices.slice(0, 2), value: 'mollweide', variant: 'segments', onChange() {}}))
    expect(segments).toContain('role="group" aria-label="Projection"')
    expect(segments).toContain('aria-pressed="true">Mollweide</button>')
    expect(segments).toContain('aria-pressed="false">Equal Earth</button>')
  })
  test('LayerToggles and Legend', () => {
    const layers = html(h(LayerToggles, {layers: [{id: 'a', label: 'Rivers', swatch: {kind: 'line', color: '#3f79a6'}}, {id: 'b', label: 'Roads', disabled: true, hint: 'No data'}], values: {a: true}, onChange() {}, title: 'Layers'}))
    expect(layers).toContain('<legend>Layers</legend>')
    expect(layers).toContain('checked=""')
    expect(layers.match(/type="checkbox"/g)).toHaveLength(2)
    expect(layers).toContain('disabled=""')
    expect(layers).toContain('title="No data"')
    const legend = html(h(Legend, {title: 'Key', items: [{kind: 'fill', color: '#aa5', label: 'Land'}, {kind: 'line', color: 'var(--x)', dash: '4 3', label: 'Road'}, {kind: 'point', color: '#c33', shape: 'diamond', label: 'Town'}]}))
    expect(legend).toContain('role="group"')
    expect(legend).toContain('data-kind="fill"')
    expect(legend).toContain('stroke-dasharray:4 3')
    expect(legend).toContain('stroke:var(--x)')
    expect(legend).toContain('M10 3 17 10 10 17 3 10z')
    expect(legend.match(/aria-hidden="true"/g)).toHaveLength(3)
  })
  test('ScaleBar: the bar of the library as a line and its distance, in km or m, or in the site\'s units', () => {
    expect(html(h(ScaleBar, {bar: {metres: 500000, pixels: 87.6}}))).toContain('width:88px')
    expect(html(h(ScaleBar, {bar: {metres: 500000, pixels: 88}}))).toContain('aria-label="Scale: 500 km"')
    expect(html(h(ScaleBar, {bar: {metres: 200, pixels: 88}}))).toContain('200 m')
    expect(html(h(ScaleBar, {bar: {metres: 2000, pixels: 88}, language: 'zh', label: '比例尺'}))).toContain('比例尺: 2 公里')
    expect(html(h(ScaleBar, {bar: {metres: 48000, pixels: 88}, format: metres => `${metres / 4800} leagues`}))).toContain('10 leagues')
    expect(html(h(ScaleBar, {bar: null}))).toBe('')
    expect(html(h(ScaleBar, {bar: {metres: 1, pixels: 0}}))).toBe('')
  })
  test('FullscreenButton: a toggle named by what it does; hidden when it cannot and has no fallback', () => {
    const out = html(h(FullscreenButton, {target: null, labels: {enter: '全屏', exit: '退出全屏'}}))
    expect(out).toContain('aria-label="全屏"')
    expect(out).toContain('aria-pressed="false"')
    expect(html(h(FullscreenButton, {target: null, fallback: false}))).toBe('')
  })
  test('MapCard and Drawer', () => {
    const card = html(h(MapCard, {title: 'Arrakeen', onClose() {}, closeLabel: '关闭', position: 'top-right', footer: 'Source'}, 'Body'))
    expect(card).toContain('<section class="oc-map-card"')
    expect(card).toContain('data-position="top-right"')
    expect(card).toContain('aria-labelledby=')
    expect(card).toContain('aria-label="关闭"')
    expect(card).toContain('<footer class="oc-map-card-footer">Source</footer>')
    expect(html(h(MapCard, {static: true}, 'x'))).toContain('data-static=""')
    expect(html(h(MapCard, {title: 'T', headingLevel: 2}, 'x'))).toContain('<h2')
    const closed = html(h(Drawer, {id: 'd', open: false, onClose() {}, title: 'Detail'}, 'Hidden'))
    expect(closed).toContain('hidden=""')
    expect(closed).not.toContain('Hidden')
    const open = html(h(Drawer, {id: 'd', open: true, modal: true, side: 'start', onClose() {}, title: 'Detail'}, 'Shown'))
    expect(open).toContain('role="dialog" aria-modal="true"')
    expect(open).toContain('data-side="start"')
    expect(open).toContain('Shown')
    expect(open).toContain('oc-drawer-backdrop')
    expect(html(h(Drawer, {id: 'd', open: true, onClose() {}}, 'x'))).toContain('role="region"')
  })
})

describe('the relation graph', () => {
  const nodes = [
    {id: 'a', label: 'A very long name of a place', kind: 'place', href: '/e/a', relation: ['borders', 'trades with']},
    {id: 'b', label: 'Bran', kind: 'person', href: '/e/b', relation: 'rules', direction: 'in' as const},
    {id: 'c', label: 'Clan', kind: 'faction'},
    {id: 'd', label: 'Drought', kind: 'event', href: '/e/d'},
  ]
  test('the kinds in their order, at most so many', () => {
    expect(limitNodes(nodes, 3, ['person', 'faction']).map(node => node.id)).toEqual(['b', 'c', 'a'])
    expect(limitNodes(nodes, 10).map(node => node.id)).toEqual(['a', 'b', 'c', 'd'])
    expect(limitNodes(nodes, 0)).toEqual([])
  })
  test('a circle from the top, clockwise', () => {
    const [top, right, bottom, left] = radialLayout(4, 200, 50)
    expect([top.x, top.y]).toEqual([100, 50])
    expect(right.x).toBeCloseTo(150); expect(right.y).toBeCloseTo(100)
    expect(bottom.y).toBeCloseTo(150)
    expect(left.x).toBeCloseTo(50)
    expect(radialLayout(0, 100, 10)).toEqual([])
  })
  test('links with their full names, cut labels, dashed edges for what runs in, colours of the site, a caption', () => {
    const out = html(h(RelationGraph, {center: {id: 'x', label: 'Arrakis', kind: 'place'}, nodes, title: 'Relations of Arrakis', kindColors: {place: '#4f7a5e'}, maxNodes: 3, labelLength: 10,
      caption: hidden => `${hidden} more are listed below.`, edgeLabels: true}))
    expect(out).toContain('role="group" aria-label="Relations of Arrakis"')
    expect(out).toContain('<a href="/e/a" class="oc-relation-node" aria-label="A very long name of a place · borders, trades with">')
    expect(out).toContain('A very lo…')
    expect(out).toContain('data-direction="in"')
    expect(out).toContain('fill:#4f7a5e')
    expect(out).toContain('1 more are listed below.')
    expect(out).toContain('>borders, trades with</text>')
    // A node with no link is a group, not a link.
    expect(html(h(RelationGraph, {center: {id: 'x', label: 'X'}, nodes: [nodes[2]], title: 't'}))).toContain('<g class="oc-relation-node">')
  })
  test('nothing under the minimum', () => {
    expect(html(h(RelationGraph, {center: {id: 'x', label: 'X'}, nodes: [], title: 't'}))).toBe('')
    expect(html(h(RelationGraph, {center: {id: 'x', label: 'X'}, nodes: [nodes[0]], title: 't', minNodes: 2}))).toBe('')
  })
})
