import {expect, test} from 'bun:test'
import {existsSync, readFileSync, readdirSync, statSync} from 'node:fs'
import {dirname, join, relative, resolve} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'

// The package as the bundler of an application meets it: dist, with one file for each source module and the entries
// under the names package.json gives them.
const root = fileURLToPath(new URL('../../', import.meta.url))
const dist = join(root, 'dist')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const scanner = new Bun.Transpiler({loader: 'js'})

function filesUnder(dir: string, out: string[] = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) filesUnder(path, out)
    else out.push(path)
  }
  return out
}
const files = filesUnder(dist)
const scripts = files.filter(path => path.endsWith('.js'))
const named = (path: string) => relative(dist, path).replaceAll('\\', '/')

/** The files of the package a script needs when it is loaded, and those it loads later. */
function importsOf(file: string) {
  const now: string[] = [], later: string[] = []
  for (const {path, kind} of scanner.scan(readFileSync(file, 'utf8')).imports) {
    if (path.startsWith('.')) (kind === 'dynamic-import' ? later : now).push(resolve(dirname(file), path))
  }
  return {now, later}
}
const graph = new Map(scripts.map(file => [file, importsOf(file)]))

/** A file and all it needs when it is loaded. */
function needed(file: string) {
  const seen = new Set([file]), queue = [file]
  while (queue.length) for (const to of graph.get(queue.pop()!)?.now ?? []) if (!seen.has(to)) {seen.add(to); queue.push(to)}
  return seen
}

// An export with a `*` stands for one entry for each projection of the catalogue.
const {extendedProjectionIds} = await import(pathToFileURL(join(root, 'src/core/projectionIds.ts')).href)
// `./styles/*` (0.27.0) is a folder of CSS files, a string; styles-0270.spec.ts checks it.
const expanded = Object.entries(pkg.exports as Record<string, {types: string; import: string}>).filter(([, target]) => typeof target !== 'string').flatMap(([name, target]) => name.includes('*')
  ? extendedProjectionIds.map((id: string) => [name.replace('*', id), {types: target.types.replace('*', id), import: target.import.replace('*', id)}])
  : [[name, target]])

test('every export of package.json has its script and its types', () => {
  const missing = []
  for (const [name, target] of expanded) {
    for (const path of [target.import, target.types]) if (!existsSync(join(root, path))) missing.push(`${name}: ${path}`)
  }
  expect(missing).toEqual([])
})

test('./projections/* names the projections of the catalogue (105 since 0.49) and nothing else of the package', async () => {
  const pattern = pkg.exports['./projections/*']
  expect(pattern).toEqual({types: './dist/types/projections/by-id/*.d.ts', import: './dist/projections/by-id/*.js'})
  // The only pattern: every other export names one file.
  expect(Object.keys(pkg.exports).filter(name => name.includes('*'))).toEqual(['./projections/*', './styles/*'])
  const folder = join(dist, 'projections/by-id')
  expect(readdirSync(folder).filter(name => name.endsWith('.js')).map(name => name.slice(0, -3)).sort()).toEqual([...extendedProjectionIds].sort())
  expect(readdirSync(join(dist, 'types/projections/by-id')).map(name => name.replace(/\.d\.ts$/, '')).sort()).toEqual([...extendedProjectionIds].sort())
  // Each holds the very definition /projections holds, so registering both ways is the same registration.
  const catalogue = await import(pathToFileURL(join(dist, 'projections.js')).href)
  for (const [i, id] of extendedProjectionIds.entries()) {
    const entry = await import(pathToFileURL(join(folder, id + '.js')).href)
    expect(entry.definition).toBe(catalogue.extendedProjections[i])
    // The eight maps the view culling knows export their frame as well, the one their definition carries.
    const frames = Object.keys(entry).filter(name => name.endsWith('Frame'))
    expect(Object.keys(entry).filter(name => !frames.includes(name)).sort()).toEqual(['definition', 'register'])
    expect(frames.map(name => entry[name])).toEqual(entry.definition.frame ? [entry.definition.frame] : [])
    for (const name of frames) expect(catalogue[name]).toBe(entry.definition.frame)
  }
  // A file of one projection takes nothing of the others, and no module of /projections but itself: an application's
  // bundler then puts it in one chunk of its own (core/frames.js is the registry createProjection registers in). Since
  // 0.15.5 it registers through core/projectionRegistry.js, without core/projection.js and the core definitions.
  const others = (file: string) => [...needed(file)].map(named).filter(path => path.startsWith('projections/by-id/'))
  expect(others(join(folder, 'mollweide.js'))).toEqual(['projections/by-id/mollweide.js'])
  expect([...needed(join(folder, 'azimuthal-equal-area.js'))].map(named).sort()).toEqual(
    ['core/frames.js', 'core/projectionIds.js', 'core/projectionRegistry.js', 'projections/by-id/azimuthal-equal-area.js'])
})

test('no file of the package sits in a folder called node_modules, which npm leaves out of a package', () => {
  expect(files.map(named).filter(path => path.split('/').includes('node_modules'))).toEqual([])
})

test('every import between the files of the package finds its file, and so does every file a script points at', () => {
  const missing = []
  for (const [file, {now, later}] of graph) {
    for (const to of [...now, ...later]) if (!existsSync(to)) missing.push(`${named(file)} imports ${named(to)}`)
    // A worker is started from a URL beside the script that starts it; the script may sit in a folder.
    for (const match of readFileSync(file, 'utf8').matchAll(/new URL\(\s*["']([^"']+)["']\s*,\s*import\.meta\.url\s*\)/g)) {
      if (!/^[a-z][a-z0-9+.-]*:/i.test(match[1]) && !existsSync(resolve(dirname(file), match[1]))) missing.push(`${named(file)} points at ${match[1]}`)
    }
  }
  expect(missing).toEqual([])
  // At least the two workers are found this way: the test would pass on nothing otherwise.
  const pointed = scripts.filter(file => /new URL\(\s*["'][^"']*assets\/[^"']+["']\s*,\s*import\.meta\.url\s*\)/.test(readFileSync(file, 'utf8')))
  expect(pointed.length).toBeGreaterThanOrEqual(2)
})

test('no two files of the package need each other', () => {
  // Files that need each other are evaluated in an order that depends on the entry an application loads first.
  const state = new Map(), rings: string[] = []
  const visit = (file: string, path: string[]) => {
    state.set(file, 1)
    for (const to of graph.get(file)?.now ?? []) {
      if (state.get(to) === 1) rings.push([...path.slice(path.indexOf(to)), to].map(named).join(' -> '))
      else if (!state.has(to)) visit(to, [...path, to])
    }
    state.set(file, 2)
  }
  for (const file of scripts) if (!state.has(file)) visit(file, [file])
  expect(rings).toEqual([])
})

test('what an application needs for one name of an entry leaves out what it takes from the entry later', async () => {
  // A bundler puts a file in one place. With one file for an entry, whatever an application loaded later from the
  // entry came with the first name it imported from it.
  const entryFile = join(dist, 'content.js')
  const entry = await import(pathToFileURL(entryFile).href)
  const parts: {file: string; values: Set<unknown>}[] = []
  for (const file of graph.get(entryFile)!.now) parts.push({file, values: new Set(Object.values(await import(pathToFileURL(file).href)))})
  const fileOf = (name: string) => {
    expect(typeof entry[name], name).toBe('function')
    const found = parts.find(part => part.values.has(entry[name]))
    expect(found, `${name} is defined in a file the entry imports, not in the entry`).toBeDefined()
    return found!.file
  }
  const needs = (name: string) => needed(fileOf(name))
  // A world and its frames for the first screen; the search the application opens later.
  expect(needs('earthWorld').has(fileOf('searchContent'))).toBe(false)
  expect(needs('frameOf').has(fileOf('searchContent'))).toBe(false)
  // Search for the first screen; pack tools and region geometry later.
  const search = needs('createScanSearch')
  for (const name of ['validateContentPack', 'splitContentPack', 'auditContentPack', 'buildRegionTopology', 'refineRegionLayer', 'decodeRegionLayers', 'createRegionIndex']) {
    expect(search.has(fileOf(name)), name).toBe(false)
  }
  // Text and time for an entry page; neither needs the tools above.
  for (const first of ['localized', 'formatTime', 'relationsOf']) {
    const set = needs(first)
    for (const name of ['searchContent', 'validateContentPack', 'buildRegionTopology', 'refineRegionLayer']) expect(set.has(fileOf(name)), `${first} without ${name}`).toBe(false)
  }
  // Telling the legs of a journey apart for the first screen; their routes, and the great circles they are drawn
  // along, later. Nothing of d3 comes with the first, and only the centroid of an area with where a leg starts and ends.
  const takesD3 = (file: string) => /from\s*["']d3-geo["']/.test(readFileSync(file, 'utf8'))
  for (const first of ['isEndpointLeg', 'isCrossFrameLeg', 'legProgress', 'anchorFrame']) {
    const set = needs(first)
    for (const name of ['dispersalFrames', 'legLine', 'portalEndpoints']) expect(set.has(fileOf(name)), `${first} without ${name}`).toBe(false)
    expect([...set].filter(takesD3).map(named), first).toEqual([])
  }
  expect(needs('portalEndpoints').has(fileOf('dispersalFrames'))).toBe(false)
  // 0.23.0: the great circles of dispersal are core/sphereMath's, not d3's geoInterpolate: no d3 there either.
  expect(takesD3(fileOf('dispersalFrames'))).toBe(false)
  // The entry holds none of what it passes on: every statement of it is an import or an export (0.25.0,
  // docs/nobudget-0250.md: in place of a byte ratio).
  expect(readFileSync(entryFile, 'utf8').split(/\r?\n/).filter(line => line.trim() && !/^(import|export)\b/.test(line))).toEqual([])
})
