// 0.49 ui: what each component of the 0.49 kit adds to a site, bundled the way a site's Vite 8 build does it (rolldown,
// minified, tree-shaken, React and the other dependencies external, as tools/perf/entry-sizes.ts measures entries), and
// the bytes of the stylesheets. Each row imports one symbol (or a few that go together) from the built entry.
//   bun tests/perf/ui-sizes-0490.ts [out.json]
// Needs `bun run build:lib` (dist). Prints a table: bytes and gzip of the whole bundle.
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {rolldown} from 'rolldown'
import {compressedSize} from '../../src/bundler/size'

const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const external = Object.keys({...pkg.dependencies, ...pkg.peerDependencies}).flatMap(name => [name, name + '/*'])
const isExternal = (id: string) => external.some(name => name.endsWith('/*') ? id.startsWith(name.slice(0, -1)) : id === name)

export const ROWS: readonly (readonly [entry: string, symbols: readonly string[], note?: string])[] = [
  ['./react/a11y', ['useFocusTrap'], 'focus trap'],
  ['./react/a11y', ['moveFocusByKey', 'rovingIndex'], 'roving focus'],
  ['./react/a11y', ['useHotkeys'], 'hotkeys'],
  ['./react/a11y', ['usePrefersReducedMotion'], 'reduced motion'],
  ['./react/a11y', ['announce', 'VisuallyHidden'], 'live region'],
  ['./react/a11y', ['contrastRatio'], 'contrast maths'],
  ['./react/a11y', ['auditA11y'], 'the audit (dev)'],
  ['./react/a11y', ['a11yAuditSource'], 'the audit as page source (dev)'],
  ['./react/ui', ['Tabs']],
  ['./react/ui', ['SegmentedControl']],
  ['./react/ui', ['Disclosure']],
  ['./react/ui', ['Dialog']],
  ['./react/shell', ['Breadcrumbs']],
  ['./react/shell', ['ThemeToggle', 'useTheme']],
  ['./react/shell', ['themeScript'], 'inline head script'],
  ['./react/shell', ['ShareButton']],
  ['./react/shell', ['KeyboardShortcuts']],
  ['./react/shell', ['NavMenu']],
  ['./react/shell', ['SiteShell'], 'for comparison'],
  ['./react/map-ui', ['TimeSlider']],
  ['./react/map-ui', ['Legend'], 'for comparison'],
  ['./site', ['a11yCheck', 'contrastCheck', 'keyboardCheck'], 'Node, site kit'],
  ['./react/shell', ['SiteShell', 'NavMenu', 'Breadcrumbs', 'ThemeToggle', 'useTheme', 'ShareButton', 'KeyboardShortcuts', 'SearchBox', 'LanguageToggle', 'useLanguage'], 'the whole shell of docs/guides/site-shell.md'],
]

const work = mkdtempSync(join(tmpdir(), 'orbcraft-ui-sizes-'))
const rows: {entry: string; symbols: string; note: string; bytes: number; gzip: number}[] = []
try {
  for (const [index, [entry, symbols, note = '']] of ROWS.entries()) {
    const file = join(work, `probe-${index}.mjs`)
    writeFileSync(file, `export {${symbols.join(', ')}} from ${JSON.stringify(join(root, pkg.exports[entry].import).split('\\').join('/'))}\n`)
    const platform = entry === './site' ? 'node' : 'browser'
    const build = await rolldown({input: file, external: isExternal, platform, logLevel: 'silent', treeshake: true, transform: {define: {'process.env.NODE_ENV': '"production"'}}})
    try {
      const {output} = await build.generate({format: 'esm', minify: true})
      let bytes = 0, gzip = 0
      for (const item of output) if (item.type === 'chunk') {bytes += Buffer.byteLength(item.code); gzip += compressedSize(item.code, {encoding: 'gzip'})}
      rows.push({entry, symbols: symbols.join(', '), note, bytes, gzip})
    } finally {await build.close()}
  }
} finally {rmSync(work, {recursive: true, force: true})}
const styles = ['tokens.css', 'ui.css', 'kit.css', 'components.css'].map(name => {
  const text = readFileSync(join(root, 'dist/styles', name), 'utf8')
  return {name, bytes: Buffer.byteLength(text), gzip: compressedSize(text, {encoding: 'gzip'})}
})
console.log('entry\tsymbols\tbytes\tgzip\tnote')
for (const row of rows) console.log(`${row.entry}\t${row.symbols}\t${row.bytes}\t${row.gzip}\t${row.note}`)
console.log('\nstylesheet\tbytes\tgzip')
for (const style of styles) console.log(`${style.name}\t${style.bytes}\t${style.gzip}`)
const out = process.argv[2]
if (out) writeFileSync(out, JSON.stringify({rows, styles}, null, 1))
