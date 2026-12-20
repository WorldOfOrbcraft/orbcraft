import {describe, expect, test} from 'bun:test'
import {renderToStaticMarkup} from 'react-dom/server'
import {A11Y_RULES, a11yAuditSource, compositeColor, contrastRatio, parseColor, relativeLuminance} from '../../src/react/a11y/audit'
import {rovingIndex} from '../../src/react/a11y/focus'
import {formatHotkey, isTypingTarget, matchHotkey, parseHotkey} from '../../src/react/a11y/hotkeys'
import {Breadcrumbs} from '../../src/react/shell/Breadcrumbs'
import {NavMenu} from '../../src/react/shell/NavMenu'
import {ShareButton} from '../../src/react/shell/Share'
import {KeyboardShortcuts} from '../../src/react/shell/Shortcuts'
import {SiteShell} from '../../src/react/shell/SiteShell'
import {ThemeToggle, themeScript} from '../../src/react/shell/Theme'
import {Dialog} from '../../src/react/ui/Dialog'
import {Disclosure} from '../../src/react/ui/Disclosure'
import {SegmentedControl} from '../../src/react/ui/Segmented'
import {Tabs} from '../../src/react/ui/Tabs'
import {TimeSlider} from '../../src/react/mapUi/TimeSlider'
import {Legend} from '../../src/react/mapUi/Legend'
import {Drawer, MapCard} from '../../src/react/mapUi/MapCard'

// 0.49 ui: the colour arithmetic of the audit, the keys of shortcuts and groups, and the markup of the new components
// as a server renders it (names, roles, states). Their behaviour in a browser is tests/browser/ui-0490.spec.ts.

describe('contrast', () => {
  test('parses the colours computed styles give', () => {
    expect(parseColor('rgb(255, 0, 10)')).toEqual({r: 255, g: 0, b: 10, a: 1})
    expect(parseColor('rgba(0, 0, 0, 0.5)')).toEqual({r: 0, g: 0, b: 0, a: 0.5})
    expect(parseColor('rgb(10 20 30 / 25%)')).toEqual({r: 10, g: 20, b: 30, a: 0.25})
    expect(parseColor('#abc')).toEqual({r: 0xaa, g: 0xbb, b: 0xcc, a: 1})
    expect(parseColor('#11223380')!.a).toBeCloseTo(128 / 255)
    expect(parseColor('color(srgb 1 0.5 0 / 0.5)')).toEqual({r: 255, g: 127.5, b: 0, a: 0.5})
    expect(parseColor('transparent')!.a).toBe(0)
    expect(parseColor('oklch(0.5 0.1 120)')).toBeNull()
    expect(parseColor('red')).toBeNull()
  })
  test('gives WCAG ratios', () => {
    expect(contrastRatio('#000', '#fff')).toBeCloseTo(21, 6)
    expect(contrastRatio('#fff', '#fff')).toBeCloseTo(1, 6)
    // The grey that just fails 4.5:1 on white, and the one that passes (WebAIM's worked values).
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 2)
    expect(contrastRatio('#767676', '#ffffff')).toBeCloseTo(4.54, 2)
    expect(relativeLuminance({r: 255, g: 255, b: 255, a: 1})).toBeCloseTo(1, 9)
    // Half-transparent black over white is mid grey.
    const grey = compositeColor({r: 0, g: 0, b: 0, a: 0.5}, {r: 255, g: 255, b: 255, a: 1})
    expect(grey.r).toBeCloseTo(127.5, 6)
    expect(contrastRatio({r: 0, g: 0, b: 0, a: 0.5}, '#fff')).toBeCloseTo(contrastRatio(grey, '#fff'), 9)
    expect(contrastRatio('nope', '#fff')).toBeNaN()
  })
  test('the audit script carries its helpers and every rule', () => {
    const source = a11yAuditSource({rules: ['color-contrast']})
    for (const name of ['parseColor', 'compositeColor', 'relativeLuminance', 'contrastRatio', 'auditA11y']) expect(source).toContain(`function ${name}`)
    // Each rule of the table is a key of the audit's own table (written as the transpiler writes keys).
    for (const rule of Object.keys(A11Y_RULES)) expect(source, rule).toMatch(new RegExp(`["']?${rule}["']?\\s*:\\s*\\{\\s*wcag`))
    expect(source).toContain('"rules":["color-contrast"]')
    // It parses as one expression.
    expect(() => new Function(`return ${source}`)).not.toThrow()
  })
})

describe('keys', () => {
  test('parses and matches shortcuts', () => {
    expect(parseHotkey('mod+k')).toEqual({key: 'k', ctrl: false, alt: false, shift: false, meta: false, mod: true})
    expect(parseHotkey('shift+Plus').key).toBe('+')
    expect(parseHotkey('ctrl++').key).toBe('+')
    expect(() => parseHotkey('hyper+k')).toThrow()
    const key = (key: string, mods: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey', boolean>> = {}) => ({key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods})
    expect(matchHotkey(key('k', {ctrlKey: true}), 'mod+k', false)).toBe(true)
    expect(matchHotkey(key('k', {ctrlKey: true}), 'mod+k', true)).toBe(false)
    expect(matchHotkey(key('K', {metaKey: true}), 'mod+k', true)).toBe(true)
    expect(matchHotkey(key('?', {shiftKey: true}), '?')).toBe(true)
    expect(matchHotkey(key('/'), '/')).toBe(true)
    expect(matchHotkey(key('/', {ctrlKey: true}), '/')).toBe(false)
    expect(matchHotkey(key('K', {shiftKey: true}), 'k')).toBe(false)
    expect(matchHotkey(key('Escape'), 'Escape')).toBe(true)
    expect(formatHotkey('mod+k', true)).toBe('⌘K')
    expect(formatHotkey('mod+k', false)).toBe('Ctrl+K')
    expect(formatHotkey('?', false)).toBe('?')
  })
  test('knows a field that takes text', () => {
    const at = (selector: string | null, type = 'text') => ({closest: (query: string) => query === 'input' ? (selector === 'input' ? {type} : null) : selector && selector !== 'input' && query.includes(selector) ? {} : null})
    expect(isTypingTarget(at('input') as unknown as EventTarget)).toBe(true)
    expect(isTypingTarget(at('input', 'checkbox') as unknown as EventTarget)).toBe(false)
    expect(isTypingTarget(at('textarea') as unknown as EventTarget)).toBe(true)
    expect(isTypingTarget(at(null) as unknown as EventTarget)).toBe(false)
    expect(isTypingTarget(null)).toBe(false)
  })
  test('moves in a group with the arrow keys', () => {
    expect(rovingIndex('ArrowRight', 0, 3)).toBe(1)
    expect(rovingIndex('ArrowRight', 2, 3)).toBe(0)
    expect(rovingIndex('ArrowRight', 2, 3, {loop: false})).toBe(2)
    expect(rovingIndex('ArrowLeft', 0, 3)).toBe(2)
    expect(rovingIndex('ArrowLeft', 0, 3, {rtl: true})).toBe(1)
    expect(rovingIndex('ArrowDown', 0, 3)).toBeNull()
    expect(rovingIndex('ArrowDown', 0, 3, {orientation: 'vertical'})).toBe(1)
    expect(rovingIndex('ArrowUp', -1, 3, {orientation: 'both'})).toBe(2)
    expect(rovingIndex('Home', 2, 3)).toBe(0)
    expect(rovingIndex('End', 0, 3)).toBe(2)
    expect(rovingIndex('a', 0, 3)).toBeNull()
    expect(rovingIndex('Home', 0, 0)).toBeNull()
  })
})

describe('markup', () => {
  test('tabs: a tablist, one tab in the tab order, panels named by their tab', () => {
    const html = renderToStaticMarkup(<Tabs label="Sections" items={[{id: 'a', label: 'A', panel: 'Panel A'}, {id: 'b', label: 'B', panel: 'Panel B'}, {id: 'c', label: 'C', controls: 'map'}]} defaultValue="b" />)
    expect(html).toContain('role="tablist" aria-label="Sections" aria-orientation="horizontal"')
    expect(html.match(/role="tab"/g)).toHaveLength(3)
    expect(html.match(/tabindex="0"/g)).toHaveLength(2) // the chosen tab and its panel
    expect(html).toContain('aria-selected="true" aria-controls=')
    expect(html).toContain('aria-controls="map"')
    expect(html).toContain('Panel B')
    expect(html).not.toContain('Panel A')
    expect(html).toMatch(/role="tabpanel" id="[^"]+" aria-labelledby="[^"]+-tab-b"/)
  })
  test('segmented control: a named radiogroup', () => {
    const html = renderToStaticMarkup(<SegmentedControl label="Map" value="b" onChange={() => {}} options={[{id: 'a', label: 'Surface'}, {id: 'b', label: 'Dragon Pass', hint: 'A detail map'}]} />)
    expect(html).toContain('role="radiogroup" aria-label="Map"')
    expect(html).toMatch(/role="radio" data-id="b" aria-checked="true" tabindex="0"/)
    expect(html).toMatch(/role="radio" data-id="a" aria-checked="false" tabindex="-1"/)
    expect(html).toContain('aria-describedby=')
  })
  test('disclosure: a button that names what it shows', () => {
    const closed = renderToStaticMarkup(<Disclosure summary="More">Body</Disclosure>)
    expect(closed).toMatch(/aria-expanded="false" aria-controls="([^"]+)"/)
    expect(closed).toContain('hidden=""')
    expect(renderToStaticMarkup(<Disclosure summary="More" defaultOpen>Body</Disclosure>)).toContain('aria-expanded="true"')
    expect(renderToStaticMarkup(<Disclosure summary="More" keepMounted={false}>Body</Disclosure>)).not.toContain('Body')
  })
  test('dialog: closed without a browser, named by its title', () => {
    const html = renderToStaticMarkup(<Dialog open={false} onClose={() => {}} title="Shortcuts">Body</Dialog>)
    expect(html).toMatch(/^<dialog class="oc-dialog" data-placement="center" aria-labelledby="[^"]+-title">/)
    expect(html).not.toContain('Body')
    expect(renderToStaticMarkup(<Dialog open={false} onClose={() => {}} label="Help" />)).toContain('aria-label="Help"')
  })
  test('breadcrumbs: an ordered list in a named nav, the page marked', () => {
    const html = renderToStaticMarkup(<Breadcrumbs items={[{label: 'Entries', href: '/entries'}, {label: 'Waterdeep', href: '/entries/waterdeep'}, {label: 'Castle Ward'}]} />)
    expect(html).toContain('<nav class="oc-breadcrumbs" aria-label="Breadcrumb"><ol>')
    expect(html).toContain('<span aria-current="page">Castle Ward</span>')
    expect(html.match(/<a /g)).toHaveLength(2)
    const marked = renderToStaticMarkup(<Breadcrumbs separator="/" items={[{label: 'World', href: '/w'}, {label: 'Map', href: '/w/map', current: true}]} />)
    expect(marked).toContain('aria-current="page"')
    expect(marked).toContain('<span class="oc-breadcrumb-separator" aria-hidden="true">/</span>')
  })
  test('theme switch: pressed buttons, one button for two modes, glyphs hidden from readers', () => {
    const group = renderToStaticMarkup(<ThemeToggle value="dark" onChange={() => {}} />)
    expect(group).toContain('role="group" aria-label="Theme"')
    expect(group.match(/aria-pressed="true"/g)).toHaveLength(1)
    expect(group).toContain('aria-hidden="true">☾')
    const one = renderToStaticMarkup(<ThemeToggle value="light" modes={['light', 'dark']} compact onChange={() => {}} />)
    expect(one).toMatch(/^<button type="button" class="oc-theme" data-compact="" aria-pressed="false" aria-label="Dark"/)
    expect(themeScript('k')).toContain('localStorage.getItem("k")')
  })
  test('share button and shortcut list render no state before use', () => {
    expect(renderToStaticMarkup(<ShareButton url="https://example.org/x" />)).toBe('<span class="oc-share"><button type="button">Copy link</button></span>')
    const shortcuts = renderToStaticMarkup(<KeyboardShortcuts bindings={[{keys: '/', description: 'Search', handler: () => {}}]} />)
    expect(shortcuts).toMatch(/^<dialog class="oc-dialog oc-shortcuts"/)
    expect(renderToStaticMarkup(<KeyboardShortcuts helpKey={null} bindings={[]} />)).toBe('')
  })
  test('time slider: a labelled range read as words', () => {
    const html = renderToStaticMarkup(<TimeSlider label="Year" value={2205} min={2200} max={2230} onChange={() => {}} format={year => `${year} CE`} play marks={[{value: 2200, label: 'Start'}]} />)
    expect(html).toMatch(/<label for="([^"]+)-range">Year<\/label><output for="\1-range"/)
    expect(html).toContain('aria-valuetext="2205 CE"')
    expect(html).toContain('aria-label="Earlier"')
    expect(html).toContain('aria-pressed="false"')
    expect(html).toContain('aria-label="Year"')
  })
  test('nav menu in the shell: a button that controls a hidden dialog', () => {
    const nav = [{to: '/', label: 'Map'}, {to: '/names', label: 'Names'}]
    const html = renderToStaticMarkup(<SiteShell brand="Atlas" nav={nav} menu={<NavMenu items={nav} />}>Body</SiteShell>)
    expect(html).toContain('data-nav-menu=""')
    expect(html).toMatch(/<div class="oc-shell-menu"><div class="oc-nav-menu"><button type="button" class="oc-nav-menu-button" aria-expanded="false" aria-controls="([^"]+)-panel">/)
    expect(html).toMatch(/role="dialog" aria-modal="true" aria-label="Menu" tabindex="-1" hidden=""/)
    expect(renderToStaticMarkup(<SiteShell brand="Atlas" nav={nav}>Body</SiteShell>)).not.toContain('data-nav-menu')
  })
  test('fixed names of the 0.27 controls: a titled legend, a card and drawer without a title', () => {
    expect(renderToStaticMarkup(<Legend title="Biomes" items={[{color: '#000', label: 'Sand'}]} />)).toMatch(/role="group" aria-labelledby="([^"]+)"[^>]*><p id="\1" class="oc-legend-title">Biomes/)
    expect(renderToStaticMarkup(<MapCard label="Place">x</MapCard>)).toContain('aria-label="Place"')
    expect(renderToStaticMarkup(<MapCard title="Place" label="ignored">x</MapCard>)).not.toContain('aria-label="ignored"')
    expect(renderToStaticMarkup(<Drawer id="d" open={false} onClose={() => {}} label="Layers" />)).toContain('role="region" aria-label="Layers"')
  })
})
