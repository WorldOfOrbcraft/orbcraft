#!/usr/bin/env bun
// Benchmarks of lib-ui-0180 (docs/ui-0180.md): search facets beside the full-text index, the /react/model components,
// routeVercel with cleanUrls and trailingSlash, and the first-screen measure on built sites.
//
//   bun tools/perf/ui-0180.ts [--sites D:/repo]     (needs `bun run build:lib` for ./site)
//
// Medians of several runs, milliseconds. With --sites, the first screen of each built site there (read only) is
// measured by measureFirstScreen and by the site's own rule where it is the index.html + preload table one.
import {existsSync, readFileSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {brotliCompressSync, constants} from 'node:zlib'
import {createElement as h} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {syntheticPack, random} from './content-fixtures.ts'
import {nestingTree} from '../../src/content/frames.ts'
import {buildSearchIndex, createScanSearch, searchContent, searchDocumentsOf} from '../../src/content/search.ts'
import {facetFilter, facetRefs, searchFacetsOf} from '../../src/content/searchFacets.ts'
import {NameCard, NestingDiagram, PlacementBadge, LocatorCite} from '../../src/react/model/index.ts'

const root = new URL('../../', import.meta.url)
const site = await import(pathToFileURL(join(root.pathname.replace(/^\/([A-Za-z]:)/, '$1'), 'dist/site.js')).href)
const median = (values: number[]) => {const s = [...values].sort((a, b) => a - b); return s[s.length >> 1]}
function time(fn: () => unknown, runs = 15) {
  fn()
  const out = []
  for (let i = 0; i < runs; i++) {const t = performance.now(); fn(); out.push(performance.now() - t)}
  return +median(out).toFixed(3)
}
const rows: { name: string; ms: number; note: string; }[] = []
const row = (name: string, ms: number, note = '') => {rows.push({name, ms, note}); console.log(`${name.padEnd(64)} ${String(ms).padStart(9)} ms  ${note}`)}

// A pack with the 0.17.0 fields: placements, verification, locators on the synthetic pack (a copy, not changed).
const BASES = ['measured', 'stated', 'inferred', 'schematic', 'unverified'] as const
function modelPack(scale: number) {
  const pack = syntheticPack({scale, seed: 11})
  const rand = random(5)
  const claims = (pack.claims ?? []).map(c => ({...c, links: c.links.map(l => ({...l, locator: rand() < 0.6 ? {kind: rand() < 0.5 ? 'book' as const : 'game' as const, chapter: '3', checked: rand() < 0.5} : undefined}))}))
  const entities = pack.entities.map(e => ({...e,
    names: [{text: e.name.en, language: 'en', standing: 'original' as const, claims: [], verification: rand() < 0.3 ? 'unverified' as const : 'verified' as const}],
    places: (e.places ?? []).map(p => ({...p, placement: {basis: BASES[Math.floor(rand() * BASES.length)]}}))}))
  return {...pack, claims, entities}
}

for (const scale of [1, 4]) {
  const pack = modelPack(scale)
  const docs = searchDocumentsOf(pack)
  const index = buildSearchIndex(docs)
  const refs = docs.map(d => d.ref)
  const facets = searchFacetsOf(pack)
  const n = docs.length
  row(`searchFacetsOf, ${pack.entities.length} entities, ${pack.claims.length} claims`, time(() => searchFacetsOf(pack), 9),
    `${(JSON.stringify(facets).length / 1024).toFixed(1)} KiB JSON (refs written out per value: ${(JSON.stringify(Object.fromEntries(Object.entries(facets.facets).map(([k, v]) => [k, Object.fromEntries(Object.keys(v).map(x => [x, facetRefs(facets, k, x)]))]))).length / 1024).toFixed(1)} KiB) beside a ${(JSON.stringify(index).length / 1024).toFixed(0)} KiB index`)
  const selection = {placement: ['stated', 'measured'], verification: ['verified']}
  row(`facetFilter build, ${n} documents`, time(() => facetFilter(facets, index.refs, selection)))
  const where = facetFilter(facets, index.refs, selection)
  // The most common two-letter start of a name word: a query with many hits.
  const starts = new Map()
  for (const d of docs) for (const w of String(d.fields.name?.[0] ?? '').toLowerCase().split(/\s+/)) if (/^[a-z]{2}/.test(w)) starts.set(w.slice(0, 2), (starts.get(w.slice(0, 2)) ?? 0) + 1)
  const query = [...starts].sort((a, b) => b[1] - a[1])[0][0]
  const plain = time(() => searchContent(index, query, {limit: 20}))
  const filtered = time(() => searchContent(index, query, {limit: 20, where}))
  // What a site does without `where`: every hit, then its own filter by ref.
  const keep = new Set(refs.filter((_, d) => where!(d)))
  const after = time(() => searchContent(index, query, {limit: Infinity}).filter(hit => keep.has(hit.ref)).slice(0, 20))
  const same = JSON.stringify(searchContent(index, query, {limit: 20, where})) === JSON.stringify(searchContent(index, query, {limit: Infinity}).filter(hit => keep.has(hit.ref)).slice(0, 20))
  row(`searchContent "${query}" (${searchContent(index, query, {limit: Infinity}).length} hits): plain / where / filter after`, filtered, `plain ${plain}, filter after ${after}; same hits: ${same}`)
  const scan = createScanSearch(docs)
  const scanWhere = facetFilter(facets, refs, selection)
  scan.search('x')
  const scanPlain = time(() => scan.search(query))
  const scanFiltered = time(() => scan.search(query, {where: scanWhere}))
  const scanAfter = time(() => scan.search(query, {limit: Infinity}).filter(hit => keep.has(hit.ref)).slice(0, 20))
  row(`scan search "${query}": where`, scanFiltered, `plain ${scanPlain}, filter after ${scanAfter}; ${keep.size} of ${n} documents pass`)
}

// Components, server-rendered.
{
  const pack = modelPack(1)
  const entities = pack.entities.slice(0, 500)
  row(`NameCard × ${entities.length} (renderToStaticMarkup)`, time(() => renderToStaticMarkup(h('div', null, entities.map(e => h(NameCard, {key: e.ref, entity: e})))), 7))
  row('PlacementBadge × 2000', time(() => renderToStaticMarkup(h('div', null, Array.from({length: 2000}, (_, i) => h(PlacementBadge, {key: i, basis: BASES[i % 5]})))), 7))
  row('LocatorCite × 2000', time(() => renderToStaticMarkup(h('div', null, Array.from({length: 2000}, (_, i) => h(LocatorCite, {key: i, locator: {kind: 'book' as const, chapter: String(i), page: '3', checked: i % 2 === 0}})))), 7))
  for (const count of [50, 500]) {
    const items = Array.from({length: count}, (_, i) => ({id: `n${i}`, parent: i ? `n${Math.floor((i - 1) / 4)}` : undefined, name: `Realm ${i}`}))
    const roots = nestingTree(items, n => n.id, n => n.parent)
    for (const layout of ['boxes', 'rings'] as const) row(`NestingDiagram ${layout}, ${count} nodes (layout + markup)`, time(() => renderToStaticMarkup(h(NestingDiagram, {roots, layout, title: 't'})), 7))
  }
}

// routeVercel: one request, with and without the implicit redirects.
{
  const files = new Set(['/index.html', '/about.html', ...Array.from({length: 200}, (_, i) => `/entries/e${i}.html`)])
  const exists = (p: string) => files.has(p)
  const config = site.vercelSiteConfig({})
  const paths = Array.from({length: 1000}, (_, i) => i % 3 ? `/entries/e${i % 200}` : `/assets/x${i}.js`)
  const plain = time(() => {for (const path of paths) site.routeVercel(config, {path}, exists)})
  const clean = time(() => {for (const path of paths) site.routeVercel({...config, cleanUrls: true, trailingSlash: false}, {path}, exists)})
  row('routeVercel × 1000 with cleanUrls + trailingSlash', clean, `without ${plain}`)
}

// First screens of built sites.
const sitesAt = process.argv.includes('--sites') ? process.argv[process.argv.indexOf('--sites') + 1] : null
if (sitesAt) for (const name of ['dune', 'westeros', 'scp', 'hyborian', 'nirn', 'toril', 'teyvat', 'ochre']) {
  const dist = join(sitesAt, `${name}-atlas`, 'dist')
  if (!existsSync(join(dist, 'index.html')) && !existsSync(join(dist, 'assets-identity'))) continue
  const html = readFileSync(join(dist, 'index.html'), 'utf8')
  const table = /r=(\[\[.*?\]\]\]?)\.find/.exec(html)
  // The site's own rule (index.html tags + the '/' row of its preload table), as an `extra`.
  const extra = table ? () => (JSON.parse(table[1]).find(([prefix]: [string]) => prefix === '/')?.[2] ?? []).map((f: string) => '/' + f) : undefined
  let report
  const ms = time(() => {report = site.measureFirstScreen(dist, {from: 'html', extra})}, 3)
  let own = null
  if (table) {
    const files = new Set<string>()
    for (const m of html.matchAll(/(?:src|href)="\/assets\/([^"]+\.(?:js|css))"/g)) files.add(m[1])
    for (const f of JSON.parse(table[1]).find(([p]: [string]) => p === '/')[2]) files.add(f.replace(/^assets\//, ''))
    // As the site's script measures: the -br copy, else Brotli 11 of the file (its own scripts differ only in this).
    own = [...files].reduce((sum, f) => {
      const br = join(dist, 'assets-br', f), plain = [join(dist, 'assets', f), join(dist, 'assets-identity', f)].find(existsSync)
      return sum + (existsSync(br) ? readFileSync(br).length : plain ? brotliCompressSync(readFileSync(plain), {params: {[constants.BROTLI_PARAM_QUALITY]: 11}}).length : 0)
    }, 0)
  }
  row(`measureFirstScreen ${name} (${report!.from})`, ms, `${report!.files.length} files, ${(report!.total / 1024).toFixed(1)} KiB br${own === null ? '' : `; the site's own rule ${(own! / 1024).toFixed(1)} KiB`}`)
}
if (process.argv.includes('--json')) console.log(JSON.stringify(rows))
