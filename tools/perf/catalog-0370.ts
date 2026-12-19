#!/usr/bin/env bun
// What `/projections/catalog` costs a page's first load, against a table of the page's own (0.37.0).
//
//   bun tools/perf/catalog-0370.ts [packageRoot] [--json]
//
// packageRoot is a checkout or an installed package whose dist/ is built (default: this one); run it once on the package
// before a change and once after. Each page is bundled with rolldown (Vite 8's bundler), minified, d3 external, split at
// every import(): `first` is the entry chunk and the chunks it imports statically (what the route loads), gzip level 9.
// Every page offers four extended maps (Mollweide, its interrupted form, the azimuthal equal-area and the stereographic
// map, as evo-neon's map does) and, in a chunk it loads later, a menu that reads every name (`projectionNames`) or every
// choice (`projectionChoices`). A bundler puts a module in one chunk with every statement any chunk uses of it, so
// before 0.37.0 the four choices on the route brought the 79 names the later menu read (evo-neon: +3.0 KiB gzip on its
// map route against its own table).
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {rolldown} from 'rolldown'
import {compressedSize} from '../../src/bundler/size'

const args = process.argv.slice(2)
const root = resolve(args.find(arg => !arg.startsWith('--')) ?? '.')
const json = args.includes('--json')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {version: string; exports: Record<string, {import: string} | string>}
const at = (entry: string) => {
  const target = pkg.exports[entry] ?? pkg.exports['./projections/*']
  const file = typeof target === 'string' ? target : target.import
  return JSON.stringify(join(root, entry.startsWith('./projections/') && !pkg.exports[entry] ? file.replace('*', entry.slice('./projections/'.length)) : file).replaceAll('\\', '/'))
}
const FOUR = ['mollweide', 'interrupted-mollweide', 'azimuthal-equal-area', 'stereographic']
const camel = (id: string) => id.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase())

// The route's code: whether a map is ready, and its load, from the catalogue or from a table of the page's own.
const catalogRoute = `import {${FOUR.map(id => camel(id) + 'Choice').join(', ')}, loadProjectionChoice, projectionReady} from ${at('./projections/catalog')}
const offered = [${FOUR.map(id => camel(id) + 'Choice').join(', ')}]
export const ready = id => projectionReady(id)
export const load = id => loadProjectionChoice(offered, id)
`
const ownRoute = `import {registeredProjections} from ${at('.')}
const loaders = {${FOUR.map(id => `'${id}': () => import(${at('./projections/' + id)})`).join(', ')}}
const loading = new Map()
export const ready = id => !loaders[id] || registeredProjections().includes(id)
export const load = id => {
  if (ready(id)) return Promise.resolve()
  let pending = loading.get(id)
  if (!pending) loading.set(id, pending = loaders[id]().then(module => module.register(), error => {loading.delete(id); throw error}))
  return pending
}
`
const later: Record<string, string> = {
  none: '',
  'menu of projectionNames': `export const menu = () => import('./menu-names.js')`,
  'menu of projectionChoices': `export const menu = () => import('./menu-choices.js')`,
}
const menus = {
  'menu-names.js': `import {projectionNames} from ${at('.')}\nexport const names = projectionNames.map(name => name.name.en)\n`,
  'menu-choices.js': `import {projectionChoices, groupProjectionChoices} from ${at('./projections/catalog')}\nexport const groups = groupProjectionChoices(projectionChoices)\n`,
}

async function first(route: string, tail: string) {
  const dir = mkdtempSync(join(tmpdir(), 'orbcraft-catalog-'))
  try {
    writeFileSync(join(dir, 'route.js'), route)
    for (const [name, code] of Object.entries(menus)) writeFileSync(join(dir, name), code)
    writeFileSync(join(dir, 'main.js'), `export * from './route.js'\n${tail}\n`)
    const bundle = await rolldown({input: join(dir, 'main.js'), external: id => /^d3-/.test(id), logLevel: 'silent'})
    const {output} = await bundle.generate({format: 'es', minify: true})
    const chunks = new Map(output.filter(chunk => chunk.type === 'chunk').map(chunk => [chunk.fileName, chunk]))
    const seen = new Set<string>(), stack = [[...chunks.values()].find(chunk => chunk.isEntry)!.fileName]
    while (stack.length) {
      const name = stack.pop()!
      if (seen.has(name) || !chunks.has(name)) continue
      seen.add(name)
      stack.push(...chunks.get(name)!.imports)
    }
    let gzip = 0, bytes = 0
    for (const name of seen) {bytes += Buffer.byteLength(chunks.get(name)!.code); gzip += compressedSize(chunks.get(name)!.code, {encoding: 'gzip'})}
    return {requests: seen.size, bytes, gzip}
  } finally {rmSync(dir, {recursive: true, force: true})}
}

const rows = []
for (const [laterName, tail] of Object.entries(later)) {
  const own = await first(ownRoute, tail), catalog = await first(catalogRoute, tail)
  rows.push({later: laterName, own, catalog, extra: catalog.gzip - own.gzip})
}
if (json) console.log(JSON.stringify({version: pkg.version, root, rows}))
else {
  console.log(`${pkg.version} ${root}`)
  console.log('later chunk'.padEnd(28) + 'own table'.padStart(12) + 'catalogue'.padStart(12) + 'extra'.padStart(8))
  for (const row of rows) console.log(row.later.padEnd(28) + `${row.own.gzip} B`.padStart(12) + `${row.catalog.gzip} B`.padStart(12) + `${row.extra > 0 ? '+' : ''}${row.extra}`.padStart(8))
}
