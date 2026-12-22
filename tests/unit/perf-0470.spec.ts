import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {rolldown} from 'rolldown'
import {serializeContentValue} from '../../src/content/canonical'
import {splitContentPack} from '../../src/content/split'
import {epochKernelStats, setEpochKernelMemory} from '../../src/native/epoch'
import {loadEpochKernel, paintEpochCells} from '../../src/terrain/epochs'
import {mulberry32} from '../../src/core/random'
import {makePack} from './content-tooling-fixture'

// 0.47.0: light imports measured with rolldown, as a site's Vite build bundles them, the search index subpath, and the
// three changes made for speed with the same output (key order of the canonical JSON, the reference walk of the
// splitter, the warm-up run of the epoch kernel). The bundles read the built package (`bun run build:lib`).
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const external = Object.keys({...pkg.dependencies, ...pkg.peerDependencies})
async function bundle(entry: string, symbols: readonly string[]) {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-rolldown-')), file = join(work, 'probe.mjs')
  try {
    writeFileSync(file, `export {${symbols.join(', ')}} from ${JSON.stringify(join(root, pkg.exports[entry].import))}\n`)
    const build = await rolldown({input: file, logLevel: 'silent', platform: 'browser', transform: {define: {'process.env.NODE_ENV': '"production"'}},
      external: id => external.some(name => id === name || id.startsWith(name + '/'))})
    try {
      const {output} = await build.generate({format: 'esm', minify: true})
      return output.map(item => item.type === 'chunk' ? item.code : '').join('')
    } finally {await build.close()}
  } finally {rmSync(work, {recursive: true, force: true})}
}

test('light imports leave the code they do not use (rolldown)', async () => {
  // Module-level `memo(...)` calls kept the ledger rows, and the calendar and ledger code they use, with the labels.
  const labels = await bundle('./react/content', ['eventLedgerLabels'])
  expect(labels).toContain('Compare by')
  expect(labels).not.toContain('oc-ledger-card')
  expect(labels.length).toBeLessThan(2500)
  // The runner table of the interaction steps is made on first use.
  const steps = await bundle('./perf/steps', ['DEFAULT_INTERACTIONS'])
  expect(steps).not.toContain('dispatchTouchEvent')
  expect(await bundle('./perf/steps', ['runInteractionStep'])).toContain('dispatchTouchEvent')
  // The default canvas style is a pure call and only drawing needs the grid with its 89.999999 degree pole offset.
  expect(await bundle('./canvas', ['pickVector'])).not.toMatch(/89\.999999|90\s*-\s*1e-6/)
  expect(await bundle('./canvas', ['drawVectors'])).toMatch(/89\.999999|90\s*-\s*1e-6/)
  // `class PlanetObject extends THREE.Group` left a read of `Group` in every bundle of the module.
  const three = await bundle('./three', ['unitPosition', 'positionLonLat'])
  expect(three).not.toMatch(/\.Group\b/)
  expect(three).not.toMatch(/\bGroup\b/)
}, 120000)

test('./content/search-index builds the index of ./content', async () => {
  const content = await import(join(root, pkg.exports['./content'].import))
  const builder = await import(join(root, pkg.exports['./content/search-index'].import))
  expect(Object.keys(builder).sort()).toEqual(['buildSearchIndex', 'buildSearchIndexAsync'])
  const documents = [{ref: 'a', fields: {name: 'Doggerland', body: 'North Sea plain'}}, {ref: 'b', kind: 'entity', fields: {name: '白令陆桥', alias: ['Beringia']}}]
  const index = builder.buildSearchIndex(documents)
  expect(index).toEqual(content.buildSearchIndex(documents))
  expect(await builder.buildSearchIndexAsync(documents)).toEqual(index)
  expect(content.searchContent(index, 'bering').map((hit: {ref: string}) => hit.ref)).toEqual(['b'])
  // Only the builder: no query code in a bundle of this subpath.
  expect(await bundle('./content/search-index', ['buildSearchIndex'])).not.toContain('searchContent')
}, 60000)

/** The canonical text as it was made before 0.47: keys by the default sort, undefined values dropped. */
function reference(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(reference)
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().filter(k => (value as Record<string, unknown>)[k] !== undefined).map(k => [k, reference((value as Record<string, unknown>)[k])]))
  return value
}

test('canonical JSON keeps the default sort order of keys', () => {
  const random = mulberry32(47)
  // Integer-like keys (which objects list first), case, accents, astral and lone surrogates, an empty key, __proto__.
  const pool = ['10', '9', '0', '-1', '1e3', 'a', 'B', 'b', 'Z', '_', 'é', 'e\u0301', 'ü', '\uD83D\uDE00', '\uD800', '\uFFFF', '', '__proto__', 'id', 'kind', 'zh', 'en', 'claims', 'time']
  const make = (depth: number): unknown => {
    const r = random()
    if (depth > 3 || r < .3) return r < .1 ? undefined : r < .2 ? Math.round(random() * 100) : 'v' + Math.floor(random() * 9)
    if (r < .45) return Array.from({length: Math.floor(random() * 4)}, () => make(depth + 1))
    const out: Record<string, unknown> = {}, count = random() < .1 ? 30 + Math.floor(random() * 20) : Math.floor(random() * 10)
    for (let i = 0; i < count; i++) {
      const key = i < pool.length && random() < .8 ? pool[Math.floor(random() * pool.length)] : 'k' + Math.floor(random() * 99)
      Object.defineProperty(out, key, {value: make(depth + 1), enumerable: true, writable: true, configurable: true})
    }
    return out
  }
  for (let round = 0; round < 500; round++) {
    const value = make(0)
    expect(serializeContentValue(value)).toBe(JSON.stringify(reference(value)))
  }
})

test('the splitter carries the same items when references repeat across chunks', () => {
  const pack = makePack({entities: 600, seed: 9, bodyWords: 4})
  // A claim that names a source that does not exist, and an entity that names a claim that does not exist.
  const broken = {...pack, claims: [...pack.claims, {...pack.claims[0], id: 'dangling', links: [{...pack.claims[0].links[0], sourceId: 'no-such-source'}]}],
    entities: pack.entities!.map((entity, i) => i === 3 ? {...entity, claims: [...entity.claims, 'dangling', 'no-such-claim']} : entity)}
  for (const chunkOf of [
    (item: {kind: string; value: unknown}) => item.kind === 'entity' ? (item.value as {type: string}).type : null,
    (item: {kind: string; id: string}) => item.kind === 'claim' || item.kind === 'source' ? null : item.id.length % 3 === 0 ? 'x' : 'y',
  ]) {
    const chunks = splitContentPack(broken, {chunkOf: chunkOf as never})
    for (const chunk of chunks.values()) {
      const claims = new Set(chunk.claims.map(claim => claim.id)), sources = new Set(chunk.sources.map(source => source.id))
      for (const entity of chunk.entities ?? []) for (const id of entity.claims) if (broken.claims.some(claim => claim.id === id)) expect(claims.has(id)).toBe(true)
      for (const claim of chunk.claims) for (const link of claim.links) if (broken.sources.some(source => source.id === link.sourceId)) expect(sources.has(link.sourceId)).toBe(true)
      // Pack order inside every collection.
      const order = new Map(broken.claims.map((claim, i) => [claim, i]))
      const at = chunk.claims.map(claim => order.get(claim)!)
      expect(at).toEqual([...at].sort((a, b) => a - b))
    }
    const all = new Set([...chunks.values()].flatMap(chunk => chunk.claims.map(claim => claim.id)))
    expect(all.has('dangling')).toBe(true)
  }
})

test('the warm-up run after the epoch kernel compiles is not counted and changes no pixel', async () => {
  const w = 360, h = 180, elevations = new Float32Array(w * h)
  for (let i = 0; i < elevations.length; i++) elevations[i] = 3200 * Math.sin(i * .017) + 900 * Math.cos(i * .0031) - 300
  const grid = {width: w, height: h, elevations, ice: undefined}
  const drop = () => {const previous = setEpochKernelMemory(0); setEpochKernelMemory(previous)}
  expect(await loadEpochKernel()).toBe(true)
  drop()
  const cold = paintEpochCells(grid, {backend: 'wasm'})
  drop()
  expect(epochKernelStats().resident).toBe(false)
  const runs = epochKernelStats().runs
  expect(await loadEpochKernel({compile: true})).toBe(true)
  expect(epochKernelStats().resident).toBe(true)
  expect(epochKernelStats().runs).toBe(runs)
  const warm = paintEpochCells(grid, {backend: 'wasm'})
  expect(Buffer.from(warm.pixels).equals(Buffer.from(cold.pixels))).toBe(true)
  expect(Buffer.from(warm.ocean).equals(Buffer.from(cold.ocean))).toBe(true)
  expect(warm.oceanCells).toBe(cold.oceanCells)
  // A retained limit too small for the warm-up skips it; the compile still makes the instance resident.
  drop()
  const previous = setEpochKernelMemory(1)
  try {expect(await loadEpochKernel({compile: true})).toBe(true)} finally {setEpochKernelMemory(previous)}
}, 60000)
