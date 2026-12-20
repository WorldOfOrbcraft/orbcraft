import {describe, expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {rolldown} from 'rolldown'
import {serializeContentValue} from '../../src/content/canonical'
import {foldWord, MARKS, NON_WORD} from '../../src/content/searchText'
import {buildSearchIndex} from '../../src/content/searchIndex'
import {searchContent} from '../../src/content/search'
import {mulberry32} from '../../src/core/random'

// 0.48: light imports that had code run at module load (frozen tables, shader text, registries made up front, lobe
// frames read from definitions) bundle without it, measured with rolldown from the built package as a site's Vite
// build bundles them (`bun run build:lib` first); and the three changes made for speed with the same output: the sorted
// key orders of the canonical JSON, the Latin-1 fold of the search words, and the growth of the index builder's log.
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const external = Object.keys({...pkg.dependencies, ...pkg.peerDependencies})
const builtFile = (entry: string) => {
  const exact = pkg.exports[entry]
  if (exact) return join(root, exact.import)
  const slash = entry.lastIndexOf('/'), pattern = pkg.exports[entry.slice(0, slash) + '/*']
  return join(root, pattern.import.replace('*', entry.slice(slash + 1)))
}
async function bundle(entry: string, symbols: readonly string[]) {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-rolldown-')), file = join(work, 'probe.mjs')
  try {
    writeFileSync(file, `export {${symbols.join(', ')}} from ${JSON.stringify(builtFile(entry))}\n`)
    const build = await rolldown({input: file, logLevel: 'silent', platform: 'browser', transform: {define: {'process.env.NODE_ENV': '"production"'}},
      external: id => external.some(name => id === name || id.startsWith(name + '/'))})
    try {
      const {output} = await build.generate({format: 'esm', minify: true})
      return output.map(item => item.type === 'chunk' ? item.code : '').join('')
    } finally {await build.close()}
  } finally {rmSync(work, {recursive: true, force: true})}
}

/** What rolldown keeps of a built module imported for its side effects alone, every other module side-effect free. */
async function residue(file: string) {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-rolldown-')), probe = join(work, 'probe.mjs')
  const same = (id: string) => resolve(id).toLowerCase() === resolve(file).toLowerCase() || resolve(id).toLowerCase() === resolve(probe).toLowerCase()
  try {
    writeFileSync(probe, `import ${JSON.stringify(file)}\n`)
    const build = await rolldown({input: probe, logLevel: 'silent', platform: 'browser', transform: {define: {'process.env.NODE_ENV': '"production"'}},
      external: id => external.some(name => id === name || id.startsWith(name + '/')), treeshake: {moduleSideEffects: same}})
    try {
      const {output} = await build.generate({format: 'esm', minify: true})
      return output.map(item => item.type === 'chunk' ? item.code : '').join('').trim()
    } finally {await build.close()}
  } finally {rmSync(work, {recursive: true, force: true})}
}

describe('light imports leave what runs at module load (rolldown)', () => {
  test('production: the built-in plugins and the shader text are made only for the exports that hold them', async () => {
    // `builtinPlugins` was a registry made at load, with every palette material and preset.
    const stops = await bundle('./production', ['paletteStops'])
    expect(stops).not.toContain('uhd-orbit')
    expect(await bundle('./production', ['builtinPlugins'])).toContain('uhd-orbit')
    // The light and space tables are frozen by pure calls, and the GLSL of the light is a function's result.
    const hash = await bundle('./production/light', ['starHash'])
    expect(hash).not.toContain('gl_FragColor')
    expect(hash).not.toContain('vec3')
    expect(await bundle('./production/light', ['glslLight'])).toContain('vec3')
  }, 120000)

  test('planet discs: the stroke history is made on the first stroke', async () => {
    const clear = await bundle('./gpu/planet-discs', ['clearPlanetCanvasCaches'])
    expect(clear).not.toMatch(/class \w+\{constructor\(\w+\)\{this\.\w+=\w+\.limit/)
    expect(clear.length).toBeLessThan(4000)
  }, 120000)

  test('content: a profile leaves the other profiles', async () => {
    const core = await bundle('./content', ['coreProfile'])
    expect(core).toContain('Settlement')
    expect(core).not.toContain('Species loss')
    expect(core).not.toContain('Asteroid')
    expect(core).not.toContain('Fortress')
  }, 120000)

  test('what stays of a module that is loaded and nothing of it used', async () => {
    // 0.47 kept the lobe tables of the interrupted maps (read at load for their `…Frame` exports), the built-in
    // production registry and the frozen light tables (6–16 kB each); berghaus keeps its outline's name table.
    for (const file of ['projections/by-id/interrupted-homolosine.js', 'projections/by-id/peirce-quincuncial.js', 'production/plugins.js', 'production-light.js', 'gpu-planet-discs.js'])
      expect([file, await residue(join(root, 'dist', file))]).toEqual([file, ''])
    expect((await residue(join(root, 'dist/projections/by-id/berghaus.js'))).length).toBeLessThan(400)
  }, 120000)
})

/** The canonical text as it was made before 0.47: keys by the default sort, undefined values dropped. */
function reference(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(reference)
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().filter(k => (value as Record<string, unknown>)[k] !== undefined).map(k => [k, reference((value as Record<string, unknown>)[k])]))
  return value
}

test('canonical JSON sorts keys the same with the key orders it remembers', () => {
  const random = mulberry32(48)
  // Key lists that share their first key (more than the eight remembered per first key), lists that differ only in
  // their last key or in length, and more lists than the 256 remembered in all, each met many times, interleaved.
  const lists: string[][] = []
  for (let i = 0; i < 400; i++) {
    const first = ['id', 'zh', 'kind', '10', 'b'][i % 5]
    const rest = Array.from({length: 1 + (i % 6)}, (_, k) => ['time', 'a', 'en', 'claims', 'Z', '2', 'é', '__proto__'][(i + k * 3) % 8])
    const list = [first, ...new Set(rest.filter(key => key !== first))]
    if (i % 7 === 0) list.push('k' + i)
    lists.push(list)
  }
  for (let round = 0; round < 40; round++) {
    const values = Array.from({length: 300}, () => {
      const list = lists[Math.floor(random() * lists.length)], out: Record<string, unknown> = {}
      for (const key of list) Object.defineProperty(out, key, {value: random() < .1 ? undefined : random() < .3 ? {[list[list.length - 1]]: 1, [list[0]]: 2} : key + round, enumerable: true, writable: true, configurable: true})
      return out
    })
    expect(serializeContentValue(values)).toBe(JSON.stringify(reference(values)))
  }
})

test('a word of Latin-1 units folds as the general path folds it', () => {
  const general = (raw: string) => raw.normalize('NFKD').replace(MARKS, '').toLowerCase().split(NON_WORD).filter(Boolean)
  const fold = (raw: string) => {const out: string[] = []; foldWord(raw, word => out.push(word)); return out}
  const units = Array.from({length: 256}, (_, c) => String.fromCharCode(c))
  let compared = 0
  for (const a of units) for (const b of units) for (const before of ['', 'Ka', '9', 'ß']) {
    const raw = before + a + b
    if (!/[^\x00-\x7f]/.test(raw)) continue
    expect(fold(raw)).toEqual(general(raw))
    compared++
  }
  expect(compared).toBeGreaterThan(190000)
  // Words outside Latin-1 take the general path as before.
  for (const raw of ['Ǆemal', 'ﬁne', 'Ωmega', 'İstanbul', 'ẞig', 'ǅx½']) expect(fold(raw)).toEqual(general(raw))
}, 30000)

test('the index finds every document whatever the sizes of the documents before it', () => {
  // The builder grows its log by what the documents so far say all of them need: a few large documents first, then
  // many small ones, and the other way round.
  const large = (i: number) => ({ref: 'd' + i, fields: {name: 'uniq' + i + 'x', body: '天地玄黄宇宙洪荒'.repeat(400) + ' word'.repeat(300)}})
  const small = (i: number) => ({ref: 'd' + i, fields: {name: 'uniq' + i + 'x', body: 'small'}})
  for (const documents of [
    Array.from({length: 400}, (_, i) => i < 5 ? large(i) : small(i)),
    Array.from({length: 400}, (_, i) => i < 395 ? small(i) : large(i)),
  ]) {
    const index = buildSearchIndex(documents)
    for (let i = 0; i < documents.length; i += 7) expect(searchContent(index, 'uniq' + i + 'x').map(hit => hit.ref)).toEqual(['d' + i])
    expect(searchContent(index, '玄黄', {limit: 1000}).length).toBe(5)
    expect(searchContent(index, 'small', {limit: 1000}).length).toBe(395)
  }
})
