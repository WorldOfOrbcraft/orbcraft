import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

// 0.49 ui (docs/guides/site-shell.md): each component of the 0.49 kit is in the imports that use it and in no other.
// The 0.27 shell and map controls carry none of them. A component carries no other component's code, apart from the
// parts it is made of: the shortcuts list is a Dialog, and the phone menu traps the focus. No component carries the
// audit. Each is marked by a string the bundler keeps. Needs `bun run build:lib` (dist).
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const external = Object.keys({...pkg.dependencies, ...pkg.peerDependencies}).flatMap(name => [name, name + '/*'])
async function bundle(entry: string, symbols: readonly string[]) {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-shake-')), file = join(work, 'probe.mjs')
  try {
    writeFileSync(file, `export {${symbols.join(', ')}} from ${JSON.stringify(join(root, pkg.exports[entry].import))}\n`)
    const result = await Bun.build({entrypoints: [file], minify: true, target: 'browser', format: 'esm', external: [...external, './projections/by-id/*', '../by-id/*']})
    expect(result.success).toBe(true)
    return (await Promise.all(result.outputs.map(output => output.text()))).join('')
  } finally {rmSync(work, {recursive: true, force: true})}
}
const MARKS = {
  tabs: 'oc-tablist', segmented: 'oc-segments', disclosure: 'oc-disclosure-marker', dialog: 'oc-dialog-frame', breadcrumbs: 'oc-breadcrumbs', theme: 'oc-theme-glyph',
  share: 'oc-share-note', shortcuts: 'oc-shortcuts-list', menu: 'oc-nav-menu-panel', time: 'oc-time-marks',
  hotkeys: 'isComposing', announce: 'ocAnnouncer', audit: 'aria-required-parent', theme0: 'data-oc-theme',
}
type Mark = keyof typeof MARKS
const ALL = Object.keys(MARKS) as Mark[]
const lacks = (code: string, ...names: Mark[]) => {for (const name of names) expect(code, `has ${name}`).not.toContain(MARKS[name])}
/** The code has the marks of `has` and no other. */
const only = (code: string, ...has: Mark[]) => {
  for (const name of has) expect(code, `lacks ${name}`).toContain(MARKS[name])
  lacks(code, ...ALL.filter(name => !has.includes(name)))
}

test('the 0.27 shell, its search and the map controls carry none of the 0.49 kit', async () => {
  for (const [entry, symbols] of [
    ['./react/shell', ['SiteShell']], ['./react/shell', ['SearchBox']], ['./react/shell', ['LanguageToggle', 'useLanguage']], ['./react/shell', ['EntryCard', 'Chips']],
    ['./react/map-ui', ['ZoomControls', 'Legend', 'LayerToggles', 'ScaleBar']], ['./react/map-ui', ['MapCard', 'Drawer']], ['./react/map-ui', ['ProjectionSelect']],
    ['./react/ui', ['StateMessage', 'Skeleton']],
  ] as const) lacks(await bundle(entry, symbols), ...ALL)
}, 120000)

test('a component of the kit brings none of another', async () => {
  only(await bundle('./react/ui', ['Tabs']), 'tabs')
  only(await bundle('./react/ui', ['SegmentedControl']), 'segmented')
  only(await bundle('./react/ui', ['Disclosure']), 'disclosure')
  only(await bundle('./react/ui', ['Dialog']), 'dialog')
  only(await bundle('./react/shell', ['Breadcrumbs']), 'breadcrumbs')
  only(await bundle('./react/shell', ['ThemeToggle', 'useTheme']), 'theme', 'theme0')
  only(await bundle('./react/shell', ['themeScript']), 'theme0')
  only(await bundle('./react/shell', ['ShareButton']), 'share', 'announce')
  only(await bundle('./react/shell', ['KeyboardShortcuts']), 'shortcuts', 'dialog', 'hotkeys')
  only(await bundle('./react/shell', ['NavMenu']), 'menu')
  only(await bundle('./react/map-ui', ['TimeSlider']), 'time')
}, 120000)

test('the helpers of ./react/a11y are apart; the audit comes only when asked for', async () => {
  only(await bundle('./react/a11y', ['useFocusTrap', 'trapTabKey', 'moveFocusByKey', 'rovingIndex']))
  only(await bundle('./react/a11y', ['useHotkeys', 'formatHotkey']), 'hotkeys')
  only(await bundle('./react/a11y', ['usePrefersReducedMotion', 'useMediaQuery']))
  only(await bundle('./react/a11y', ['announce', 'VisuallyHidden']), 'announce')
  only(await bundle('./react/a11y', ['contrastRatio', 'parseColor']))
  only(await bundle('./react/a11y', ['auditA11y']), 'audit')
  only(await bundle('./react/a11y', ['a11yAuditSource']), 'audit')
}, 120000)
