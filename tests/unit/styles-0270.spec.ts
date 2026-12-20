import {describe, expect, test} from 'bun:test'
import {existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

// 0.27.0 lib-styles (docs/styles-0270.md): the style sheets (tokens, base, components, presets) as files, the package
// entries that carry them, and the rule that the library's JavaScript does not depend on them.
const root = fileURLToPath(new URL('../../', import.meta.url))
const styles = join(root, 'src/styles')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const read = (name: string) => readFileSync(join(styles, name), 'utf8')
const PRESETS = ['parchment', 'dark-scientific', 'dark-terrain', 'star-chart', 'print']
const files = ['tokens.css', 'base.css', 'components.css', 'kit.css', ...PRESETS.map(name => `themes/${name}.css`)]

/** The frozen token table of docs/styles-0270.md (0.27.0 common rules): three lines depend on these names. */
// 0.49: 'line-strong', the border of a field at 3:1 (tests/unit/a11y-tokens-0490.spec.ts).
const COLOUR = ['bg', 'surface', 'surface-raised', 'line', 'line-subtle', 'line-strong', 'text', 'muted', 'accent', 'accent-text', 'danger', 'warn', 'ok', 'illustrative', 'unverified', 'focus']
const MAP = ['bg', 'ocean', 'land', 'stroke', 'graticule', 'label', 'halo', 'selected', 'hovered']
const OTHER = ['font-sans', 'font-serif', 'font-mono', 'font-size', 'line-height', 'radius', 'radius-small', 'shadow', 'space-1', 'space-2', 'space-3', 'space-4', 'tap',
  'safe-top', 'safe-right', 'safe-bottom', 'safe-left']
const FROZEN = [...COLOUR, ...MAP.map(name => 'map-' + name), ...OTHER]
/** Variables a component reads that a site may set; each has a fallback in the rule that reads it. */
const COMPONENT_VARIABLES = /^(?:ledger-[a-z-]+|axis-[a-z-]+|nesting-(?:fill-[0-4]|text)|dispersal-route|badge-color)$/

/** The declarations (`--oc-x: value`) of the first rule whose selector (whitespace-normalised) starts with `selector`, inside `from`. */
function declarations(text: string, selector: string): Record<string, string> {
  const flat = text.replace(/\s+/g, ' ')
  const at = flat.indexOf(selector + ' {')
  expect(at, selector).toBeGreaterThanOrEqual(0)
  const body = flat.slice(flat.indexOf('{', at) + 1, flat.indexOf('}', at))
  const out: Record<string, string> = {}
  for (const match of body.matchAll(/(--oc-[a-z0-9-]+|color-scheme)\s*:\s*([^;]+);/g)) out[match[1]] = match[2].trim()
  return out
}
const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
const luminance = (hex: string) => {
  const [r, g, b] = rgb(hex).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => {const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05)}

describe('the style sheets', () => {
  test('every file puts its rules in the layers in one fixed order and uses no !important', () => {
    for (const name of files) {
      const text = read(name), code = text.replace(/\/\*[\s\S]*?\*\//g, '')
      expect(text, name).toContain('@layer oc.tokens, oc.base, oc.components;')
      expect(code, name).not.toContain('!important')
      expect((code.match(/\{/g) ?? []).length, name).toBe((code.match(/\}/g) ?? []).length)
      // Everything is inside one layer block of the file's own layer.
      const layer = name === 'base.css' ? 'oc.base' : name === 'components.css' || name === 'kit.css' ? 'oc.components' : 'oc.tokens'
      expect(code.replace(/@layer oc\.tokens, oc\.base, oc\.components;/, '').trim().startsWith(`@layer ${layer} {`), name).toBe(true)
    }
  })

  test('tokens.css defines every frozen token, light and dark, and the two dark rules say the same', () => {
    const text = read('tokens.css')
    const light = declarations(text, ':where(:root, [data-oc-theme="light"])')
    const media = declarations(text, ':where(:root:not([data-oc-theme="light"]))')
    const forced = declarations(text, ':where([data-oc-theme="dark"])')
    for (const name of FROZEN) expect(light['--oc-' + name], name).toBeTruthy()
    expect(media).toEqual(forced)
    // The dark set changes the colours and the map; the type, spacing and shape tokens stay (the shadow is darker).
    for (const name of [...COLOUR, ...MAP.map(name => 'map-' + name)]) expect(forced['--oc-' + name], name).toBeTruthy()
    expect(forced['--oc-tap']).toBeUndefined()
    expect(light['--oc-tap']).toBe('44px')
    for (const side of ['top', 'right', 'bottom', 'left']) expect(light[`--oc-safe-${side}`]).toBe(`env(safe-area-inset-${side}, 0px)`)
    expect(forced['color-scheme']).toBe('dark')
    expect(light['color-scheme']).toBe('light')
  })

  test('each preset overrides the colours and the map, light and dark, and the dark rules say the same', () => {
    for (const name of PRESETS) {
      const text = read(`themes/${name}.css`)
      const sel = `[data-oc-preset="${name}"]`
      const light = declarations(text, `${sel}, ${sel} [data-oc-theme="light"]`)
      const media = declarations(text, `${sel}:not([data-oc-theme="light"])`)
      const forced = declarations(text, `${sel}[data-oc-theme="dark"], ${sel} [data-oc-theme="dark"]`)
      for (const set of [light, forced]) for (const token of [...COLOUR, ...MAP.map(token => 'map-' + token)]) expect(set['--oc-' + token], `${name} ${token}`).toBeTruthy()
      expect(media, name).toEqual(forced)
      expect(light['color-scheme']).toBe('light')
      expect(forced['color-scheme']).toBe('dark')
      // The presets are general styles: nothing in them names a work.
      expect(text.toLowerCase(), name).not.toMatch(/warhammer|stellaris|tolkien|azeroth|dune|toril|hyborian|lovecraft|glorantha|westeros|arda|teyvat|megacity/)
    }
  })

  test('text, muted text and the colours that carry words are readable on the surface, in every preset and both modes', () => {
    const sets: [string, Record<string, string>][] = []
    const tokens = read('tokens.css')
    sets.push(['default light', declarations(tokens, ':where(:root, [data-oc-theme="light"])')], ['default dark', declarations(tokens, ':where([data-oc-theme="dark"])')])
    for (const name of PRESETS) {
      const text = read(`themes/${name}.css`), sel = `[data-oc-preset="${name}"]`
      sets.push([`${name} light`, declarations(text, `${sel}, ${sel} [data-oc-theme="light"]`)], [`${name} dark`, declarations(text, `${sel}[data-oc-theme="dark"], ${sel} [data-oc-theme="dark"]`)])
    }
    for (const [label, set] of sets) {
      const c = (token: string) => set['--oc-' + token]
      expect(contrast(c('text'), c('bg')), `${label} text/bg`).toBeGreaterThanOrEqual(7)
      expect(contrast(c('text'), c('surface')), `${label} text/surface`).toBeGreaterThanOrEqual(7)
      expect(contrast(c('muted'), c('surface')), `${label} muted/surface`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(c('muted'), c('bg')), `${label} muted/bg`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(c('accent-text'), c('accent')), `${label} accent-text/accent`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(c('accent'), c('surface')), `${label} accent/surface`).toBeGreaterThanOrEqual(3)
      for (const token of ['danger', 'warn', 'ok', 'illustrative', 'unverified']) expect(contrast(c(token), c('surface')), `${label} ${token}/surface`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(c('focus'), c('bg')), `${label} focus/bg`).toBeGreaterThanOrEqual(3)
      expect(contrast(c('line'), c('surface')), `${label} line/surface`).toBeGreaterThanOrEqual(1.5)
      // NestingDiagram: the label (--oc-text) over the deepest default tint, 29% text in the surface (components.css).
      const mix = (share: number) => '#' + rgb(c('text')).map((v, i) => Math.round((v * share + rgb(c('surface'))[i] * (1 - share)) * 255).toString(16).padStart(2, '0')).join('')
      expect(contrast(c('text'), mix(0.29)), `${label} nesting label`).toBeGreaterThanOrEqual(4.5)
    }
  })

  test('every --oc variable the components and base read is a frozen token or a documented component variable, with a fallback', () => {
    for (const name of ['base.css', 'components.css']) {
      const text = read(name).replace(/\/\*[\s\S]*?\*\//g, '')
      for (const match of text.matchAll(/var\(--oc-([a-z0-9-]+)(,)?/g)) {
        const token = match[1]
        expect(FROZEN.includes(token) || COMPONENT_VARIABLES.test(token), `${name}: --oc-${token}`).toBe(true)
        // `var(--oc-x)` without a fallback is allowed only where the rule itself defines the variable (a chain of tokens) or for a map token.
        if (!match[2]) expect(/--oc-(?:nesting-fill-\d|nesting-text|badge-color|line-subtle|line|muted)\b/.test(text) || token.startsWith('map-'), `${name}: --oc-${token} has no fallback`).toBe(true)
      }
    }
  })

  test('every class the React components write is styled by components.css, ui.css (lib-ui, same layers), kit.css (0.49) or base.css, or is a hook for sites', () => {
    const css = read('components.css') + read('ui.css') + read('kit.css') + read('base.css')
    const hooks = new Set(['oc-axis-band', 'oc-card-', 'oc-datings-calendars', 'oc-ledger-kinds', 'oc-name-text', 'oc-placement-label', 'oc-placement-precision', 'oc-state-body', 'oc-time', 'oc-scale-text', 'oc-shell-actions',
      // 0.49: the provenance note is unstyled by the library (small text in the flow); sites style it.
      'oc-provenance', 'oc-provenance-source', 'oc-provenance-date', 'oc-provenance-confidence', 'oc-provenance-by',
      // 0.49: hooks of the kit (the word beside a glyph, the shortcut dialog).
      'oc-nav-menu-word', 'oc-theme-word', 'oc-shortcuts'])
    const walk = (dir: string): string[] => readdirSync(dir, {withFileTypes: true}).flatMap(entry => entry.isDirectory() ? walk(join(dir, entry.name)) : /\.tsx$/.test(entry.name) ? [join(dir, entry.name)] : [])
    const used = new Set<string>()
    for (const file of walk(join(root, 'src/react'))) for (const match of readFileSync(file, 'utf8').matchAll(/['"`](oc-[a-z0-9-]+)/g)) used.add(match[1])
    expect(used.size).toBeGreaterThan(50)
    const missing = [...used].filter(name => !hooks.has(name) && !new RegExp(`\\.${name}(?![a-z0-9-])`).test(css))
    expect(missing).toEqual([])
  })
})

describe('the package carries them', () => {
  test('exports ./styles/* as a folder of files, and css is the only side effect', () => {
    expect(pkg.exports['./styles/*']).toBe('./dist/styles/*')
    expect(pkg.sideEffects).toEqual(['*.css'])
    expect(pkg.exports['./react/ui']).toEqual({types: './dist/types/react/ui/index.d.ts', import: './dist/react-ui.js'})
  })
  test('the build copies src/styles to dist/styles byte for byte', () => {
    for (const name of files) {
      const built = join(root, 'dist/styles', name)
      expect(existsSync(built), name).toBe(true)
      expect(readFileSync(built, 'utf8'), name).toBe(read(name))
    }
    const found = (dir: string): string[] => readdirSync(dir, {recursive: true, encoding: 'utf8'}).map(name => name.replaceAll('\\', '/')).filter(name => name.endsWith('.css')).sort()
    expect(found(join(root, 'dist/styles'))).toEqual(found(styles))
  })
  test('no module of the library imports a style sheet', () => {
    const walk = (dir: string): string[] => readdirSync(dir, {withFileTypes: true}).flatMap(entry => entry.isDirectory() ? walk(join(dir, entry.name)) : entry.name.endsWith('.js') ? [join(dir, entry.name)] : [])
    const imports = []
    for (const file of walk(join(root, 'dist'))) if (/\bimport\s*(?:[^'"]*from\s*)?['"][^'"]*\.css['"]/.test(readFileSync(file, 'utf8'))) imports.push(file)
    expect(imports).toEqual([])
  })
})

describe('a site that does not import the styles', () => {
  const external = Object.keys({...pkg.dependencies, ...pkg.peerDependencies}).flatMap(name => [name, name + '/*'])
  // Not minified: the minifier names things by the order it meets them, and a style sheet in the graph shifts that order.
  async function bundle(code: string, minify = false) {
    const work = mkdtempSync(join(tmpdir(), 'orbcraft-styles-')), file = join(work, 'site.mjs')
    try {
      writeFileSync(file, code)
      const result = await Bun.build({entrypoints: [file], minify, target: 'browser', format: 'esm', external, define: {'process.env.NODE_ENV': '"production"'}})
      expect(result.success).toBe(true)
      const js = result.outputs.filter(output => output.kind === 'entry-point' || output.kind === 'chunk')
      return {js: (await Promise.all(js.map(output => output.text()))).join('\n'), css: result.outputs.filter(output => output.path.endsWith('.css')).length}
    } finally {rmSync(work, {recursive: true, force: true})}
  }
  const entry = (name: string) => JSON.stringify(join(root, pkg.exports[name].import))
  const site = `export {EventLedger, EvidenceList} from ${entry('./react/content')}\nexport {NameCard} from ${entry('./react/model')}\nexport {Badge, StateMessage, Skeleton} from ${entry('./react/ui')}\nexport {MapPopup} from ${entry('./react/popup')}\n`
  test('gets the same JavaScript as one that imports every style sheet, and the sheets add no code', async () => {
    const without = await bundle(site)
    const sheets = files.map(name => `import ${JSON.stringify(join(styles, name))}\n`).join('')
    const withSheets = await bundle(sheets + site)
    expect(without.css).toBe(0)
    expect(withSheets.css).toBeGreaterThan(0)
    expect(withSheets.js).toBe(without.js)
  }, 60000)
  test('an import of one component carries none of the others', async () => {
    const badge = await bundle(`export {Badge} from ${entry('./react/ui')}\n`)
    expect(badge.js).not.toContain('oc-state')
    expect(badge.js).not.toContain('oc-skeleton')
    const popup = await bundle(`export {MapPopup} from ${entry('./react/popup')}\n`)
    // The popup entry takes the class helper and nothing of the content model.
    expect(popup.js).toContain('oc-popup')
    expect(popup.js).not.toContain('oc-ledger')
    expect(popup.js).not.toContain('localizedOptional')
  }, 60000)
})
