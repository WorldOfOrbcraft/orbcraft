import {describe, expect, test} from 'bun:test'
import {readdirSync, readFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createElement as h, type ReactNode} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {syntheticPack} from '../../tools/perf/content-fixtures.ts'
import {nestingTree} from '../../src/content/frames.ts'
import {EventLedger} from '../../src/react/content/EventLedger.tsx'
import {DispersalLegend} from '../../src/react/content/EvidenceList.tsx'
import {NameCard, NestingDiagram, PlacementLegend} from '../../src/react/model/index.ts'
import {MapPopup} from '../../src/react/MapPopup.tsx'
import {Badge, BADGE_TONES, claimBadgeTone, Skeleton, StateMessage} from '../../src/react/ui/index.ts'

// 0.27.0 lib-styles (docs/styles-0270.md): the components keep layout and data inline and nothing else; the variants
// the sites worked around (NameCard compact, hideTitle, subtitle; EventLedger controls, renderControls); and the small
// display components (Badge, StateMessage, Skeleton).
const root = fileURLToPath(new URL('../../', import.meta.url))
const html = (node: ReactNode) => renderToStaticMarkup(node)
const count = (text: string, needle: string) => text.split(needle).length - 1

describe('inline styles', () => {
  const walk = (dir: string): string[] => readdirSync(dir, {withFileTypes: true}).flatMap(entry => entry.isDirectory() ? walk(join(dir, entry.name)) : /\.tsx$/.test(entry.name) ? [join(dir, entry.name)] : [])
  const files = [...walk(join(root, 'src/react/content')), ...walk(join(root, 'src/react/model')), ...walk(join(root, 'src/react/ui')), join(root, 'src/react/MapPopup.tsx')]

  test('the components inline only what a pass-through, layout or data needs', () => {
    const found: string[] = []
    for (const file of files) for (const match of readFileSync(file, 'utf8').replace(/\r\n/g, '\n').matchAll(/\bstyle=\{(\{[^}]*\}|[^}]*)\}/g)) found.push(match[1].replace(/\s+/g, ' '))
    // The caller's own style, the hidden-for-sight clip, a size or a position that is data.
    const allowed = new Set([
      'style', 'props.style', 'SR_ONLY', 'size',
      "{display: 'block', touchAction: fixed ? undefined : 'none', userSelect: 'none', ...props.style}",
      "{maxWidth: '100%', height: 'auto', ...style}",
      '{left: pct(m.low), width: `calc(${pct(m.high)', '{left: pct(m.value)}', // (the pattern stops at the first brace of the template)
      '{width: size.width, ...style}', '{height: size.height}',
    ])
    expect(found.filter(style => !allowed.has(style))).toEqual([])
    expect(found.length).toBeGreaterThan(15)
  })

  test('a ledger in cards and in a table has no inline style beyond the bar offsets and the caller\'s', () => {
    const events = syntheticPack({scale: 0.02, seed: 7}).events
    for (const view of ['cards', 'table'] as const) {
      const markup = html(h(EventLedger, {events, initialView: view, onSelect: () => {}, selected: events[0].id}))
      const styles = [...markup.matchAll(/ style="([^"]*)"/g)].map(m => m[1])
      expect(styles.filter(style => !/^(?:left:[\d.]+%;width:calc\([\d.]+% - [\d.]+%\)|left:[\d.]+%)$/.test(style)), view).toEqual([])
    }
    expect(html(h(EventLedger, {events, style: {maxWidth: 400}}))).toContain('style="max-width:400px"')
    expect(html(h(DispersalLegend, {}))).not.toContain('style=')
    expect(html(h(PlacementLegend, {}))).not.toContain('style=')
  })
})

describe('EventLedger controls (evo-neon, scp-atlas)', () => {
  const events = syntheticPack({scale: 0.02, seed: 7}).events
  test('controls={false} leaves the built-in controls out and keeps the list', () => {
    const plain = html(h(EventLedger, {events}))
    const none = html(h(EventLedger, {events, controls: false}))
    expect(count(plain, 'oc-ledger-controls')).toBe(1)
    expect(count(none, 'oc-ledger-controls')).toBe(0)
    expect(count(none, 'class="oc-ledger-card"')).toBe(count(plain, 'class="oc-ledger-card"'))
    // The host's state still decides what is shown.
    expect(html(h(EventLedger, {events, controls: false, view: 'table', sort: 'duration'}))).toContain('oc-ledger-table')
  })
  test('renderControls gets the state, the comparisons, the kinds and the built-in controls', () => {
    let seen: Parameters<NonNullable<import('../../src/react/content/EventLedger').EventLedgerProps['renderControls']>>[0] | undefined
    const markup = html(h(EventLedger, {events, kindFilter: true, initialSort: 'severity', renderControls: context => {seen = context; return h('nav', {className: 'mine'}, context.state.sort, context.defaults)}}))
    expect(seen!.state.sort).toBe('severity')
    expect(seen!.state.view).toBe('cards')
    expect(seen!.state.kinds).toEqual([])
    expect(seen!.comparisons.length).toBeGreaterThan(0)
    expect(seen!.comparisons[0]).toMatchObject({key: expect.any(String), metric: expect.any(String), count: expect.any(Number)})
    expect(seen!.kinds.length).toBeGreaterThan(1)
    expect(typeof seen!.change).toBe('function')
    expect(seen!.labels.sortAge).toBe('Age')
    expect(markup).toContain('<nav class="mine">severity<div class="oc-ledger-controls">')
    // Without the defaults in it, the controls are the host's alone, and renderControls wins over controls={false}.
    const alone = html(h(EventLedger, {events, controls: false, renderControls: () => h('i', {className: 'only'})}))
    expect(alone).toContain('<i class="only"></i>')
    expect(count(alone, 'oc-ledger-controls')).toBe(0)
  })
})

describe('NameCard variants (warhammer-atlas, paradox-atlas)', () => {
  const entity = {ref: 'demo:place:city', type: 'place', name: {en: 'Old City', zh: '旧城'},
    names: [{text: '旧城', language: 'zh-Hans', standing: 'editorial' as const, claims: [], verification: 'unverified' as const}],
    places: [{kind: 'place' as const, position: [10, 20] as [number, number], label: {en: 'Gate'}, placement: {basis: 'stated' as const}}]}
  test('hideTitle draws no heading and keeps the card named for screen readers', () => {
    const shown = html(h(NameCard, {entity}))
    const hidden = html(h(NameCard, {entity, hideTitle: true, subtitle: 'ignored'}))
    expect(shown).toContain('<h3 id="oc-card-demo_place_city"')
    expect(shown).toContain('aria-labelledby="oc-card-demo_place_city"')
    expect(hidden).not.toContain('<h3')
    expect(hidden).not.toContain('aria-labelledby')
    expect(hidden).not.toContain('ignored')
    expect(hidden).toContain('aria-label="Old City"')
  })
  test('compact marks the card, makes the marks glyph-only and keeps the terms', () => {
    const full = html(h(NameCard, {entity}))
    const compact = html(h(NameCard, {entity, compact: true}))
    expect(full).not.toContain('data-compact')
    expect(compact).toContain('data-compact="true"')
    expect(count(compact, '<dt class="oc-name-card-term">')).toBe(count(full, '<dt class="oc-name-card-term">'))
    // The verification and placement marks keep their label for screen readers and drop it from sight.
    expect(count(compact, 'clip:rect(0 0 0 0)')).toBe(2)
    expect(count(full, 'clip:rect(0 0 0 0)')).toBe(0)
  })
  test('subtitle goes in the heading line, inside the heading', () => {
    const card = html(h(NameCard, {entity, subtitle: h('i', null, 'Vieille Cité')}))
    expect(card).toMatch(/<h3 [^>]*>Old City <span class="oc-name-card-subtitle"><i>Vieille Cité<\/i><\/span><\/h3>/)
    // Nothing for no subtitle: the heading is the name alone.
    expect(html(h(NameCard, {entity}))).toMatch(/<h3 [^>]*>Old City<\/h3>/)
  })
  test('subtitleLanguage shows the name in the other language, with its lang; nothing when it is the same text', () => {
    const card = html(h(NameCard, {entity, subtitleLanguage: 'zh'}))
    expect(card).toContain('<span class="oc-name-card-subtitle"><span lang="zh">旧城</span></span>')
    expect(html(h(NameCard, {entity, subtitleLanguage: 'en'}))).not.toContain('oc-name-card-subtitle')
    expect(html(h(NameCard, {entity: {...entity, name: {en: 'Same'}}, subtitleLanguage: 'zh'}))).not.toContain('oc-name-card-subtitle')
    expect(html(h(NameCard, {entity, subtitle: 'Own', subtitleLanguage: 'zh'}))).toContain('>Own<')
  })
})

describe('NestingDiagram band shapes (glorantha-atlas)', () => {
  type Realm = {id: string; name: {en: string}; parent?: string; realm?: {relation: string}}
  const items: Realm[] = [
    {id: 'sky', name: {en: 'The Sky'}},
    {id: 'world', name: {en: 'The World'}, parent: 'sky'},
    {id: 'under', name: {en: 'Underworld'}, parent: 'sky', realm: {relation: 'below'}},
  ]
  const roots = nestingTree(items, r => r.id, r => r.parent)
  const draw = (bandShape: import('../../src/react/model/NestingDiagram').NestingDiagramProps<Realm>['bandShape']) =>
    html(h(NestingDiagram<Realm>, {roots, layout: 'section', title: 'Cosmos', width: 400, height: 300, bandShape}))
  test('a function draws the parent itself as a vault, whatever its side', () => {
    const own = draw(cell => cell.node.id === 'sky' ? 'vault' : cell.node.id === 'under' ? 'bowl' : 'box')
    expect(count(own, '<path')).toBe(2)
    expect(count(own, '<rect')).toBe(1)
    // The vault of a parent that holds cells keeps its label high, clear of them.
    expect(own).toContain('>The Sky</text>')
    expect(count(draw(() => 'vault'), '<path')).toBe(3)
    expect(count(draw(() => undefined), '<path')).toBe(0)
  })
  test("'dome' keeps its 0.25 meaning: only bands above and below their parent are curved", () => {
    expect(count(draw('dome'), '<path')).toBe(1)
    expect(count(draw('box'), '<path')).toBe(0)
    expect(count(draw(undefined), '<path')).toBe(0)
  })
  test('the cells are classed and their default fills are variables with a grey fallback', () => {
    const svg = draw(undefined)
    expect(count(svg, 'class="oc-nesting-cell"')).toBe(3)
    expect(svg).toContain('fill="var(--oc-nesting-fill-0, #e8edf2)"')
    expect(svg).toContain('fill="var(--oc-nesting-text, #111)"')
  })
})

describe('MapPopup', () => {
  test('carries oc-popup, with the caller\'s class after it', () => {
    const viewport = {width: 400, height: 300} as never
    expect(html(h(MapPopup, {anchor: [10, 10], viewport}, 'x'))).toContain('class="oc-popup"')
    expect(html(h(MapPopup, {anchor: [10, 10], viewport, className: 'mine'}, 'x'))).toContain('class="oc-popup mine"')
    expect(html(h(MapPopup, {anchor: [10, 10], viewport}, 'x'))).toContain('role="tooltip"')
  })
})

describe('Badge, StateMessage and Skeleton', () => {
  test('a badge says its tone in words, in two languages, and takes its own words', () => {
    expect(html(h(Badge, {tone: 'illustrative'}))).toBe('<span class="oc-badge" data-tone="illustrative">Illustrative</span>')
    expect(html(h(Badge, {tone: 'unverified', language: 'zh'}))).toContain('>待核<')
    expect(html(h(Badge, {tone: 'estimate'}, '≈ 40 %'))).toContain('>≈ 40 %<')
    expect(html(h(Badge, {}, 'Plain'))).not.toContain('data-tone')
    for (const tone of BADGE_TONES) expect(html(h(Badge, {tone}))).toContain(`data-tone="${tone}"`)
    expect(html(h(Badge, {tone: 'provisional', className: 'x', title: 'Why'}))).toContain('class="oc-badge x"')
  })
  test('claimBadgeTone: illustrative claims, then low or contested confidence', () => {
    expect(claimBadgeTone({nature: 'illustrative', confidence: 'high'})).toBe('illustrative')
    expect(claimBadgeTone({nature: 'scientific', confidence: 'low'})).toBe('provisional')
    expect(claimBadgeTone({nature: 'editorial', confidence: 'contested'})).toBe('provisional')
    expect(claimBadgeTone({nature: 'scientific', confidence: 'high'})).toBeUndefined()
  })
  test('loading is a busy status, an error an alert, an empty state plain text', () => {
    const loading = html(h(StateMessage, {kind: 'loading'}))
    expect(loading).toContain('role="status"')
    expect(loading).toContain('aria-busy="true"')
    expect(loading).toContain('Loading…')
    const error = html(h(StateMessage, {kind: 'error', language: 'zh', action: h('button', null, 'Retry')}))
    expect(error).toContain('role="alert"')
    expect(error).toContain('出错了。')
    expect(error).toContain('<div class="oc-state-action"><button>Retry</button></div>')
    const empty = html(h(StateMessage, {kind: 'empty'}, 'No events match.'))
    expect(empty).not.toContain('role=')
    expect(empty).not.toContain('aria-busy')
    expect(empty).toContain('No events match.')
    expect(empty).not.toContain('oc-state-action')
  })
  test('a skeleton is hidden from screen readers and sized inline', () => {
    const text = html(h(Skeleton, {lines: 3}))
    expect(text).toContain('aria-hidden="true"')
    expect(count(text, 'oc-skeleton-line')).toBe(3)
    expect(count(text, 'data-last')).toBe(1)
    expect(html(h(Skeleton, {lines: 1}))).not.toContain('data-last')
    expect(html(h(Skeleton, {shape: 'block', width: 120, height: '4rem'}))).toContain('style="width:120px;height:4rem"')
    expect(html(h(Skeleton, {shape: 'circle'}))).toContain('data-shape="circle"')
  })
})
