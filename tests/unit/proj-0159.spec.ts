import {describe, expect, test} from 'bun:test'
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {build} from 'vite'

// 0.15.9 (#59, #33, #64). matchZoom's table holds one number for each map it knows without its definition, the quotient
// of the scale at the middle of the map over its width; the messages of the errors of the projection functions are
// written for a build for development only, and a production build throws the id alone.
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const entryFile = (entry: string) => join(root, pkg.exports[entry]?.import ?? `dist/projections/by-id/${entry}.js`).replaceAll('\\', '/')
const core = await import(pathToFileURL(entryFile('.')).href)
const TAU = 6.283185307179586

describe('matchZoom: the table as one number per map', () => {
  // The scales and widths 0.15.8's table held, as pairs; matchZoom divides them no more.
  const pairs = {
    'equal-earth': [1, 5.413259967393], orthographic: [1, Math.PI], equirectangular: [1, TAU], 'natural-earth': [0.936478338350653, 5.471],
    'azimuthal-equal-area': [1, 4], 'azimuthal-equidistant': [1, TAU], stereographic: [.5, 5.808421755351644], gnomonic: [1, 3.4641016151377544],
  }
  test('every pair of the maps it knows: the zoom 0.15.8 gave, to the bit', () => {
    const camera = {longitude: 12, latitude: 34, zoom: 3.25}
    for (const [from, [a, b]] of Object.entries(pairs)) for (const [to, [c, d]] of Object.entries(pairs)) {
      expect([from, to, core.matchZoom(from, to, camera)]).toEqual([from, to, camera.zoom + Math.log2((a / b) / (c / d))])
    }
    // Mercator keeps its formula.
    expect(core.matchZoom('mercator', 'equal-earth', camera)).toBe(camera.zoom + Math.log2((1 / Math.cos(34 * Math.PI / 180) / TAU) / (1 / 5.413259967393)))
  })
})

describe('messages of errors for development only', () => {
  // Under bun test NODE_ENV is not "production": the messages are written in full.
  test('unbundled, with process: the full message', () => {
    expect(() => core.createProjection('custom:nowhere', {longitude: 0, latitude: 0, zoom: 0}, {width: 10, height: 10})).toThrow('Unknown projection custom:nowhere')
    expect(() => core.matchZoom('equirectangular', {id: 'custom:own', create: () => null, camera: 'rotate', unitWidth: 1}, {longitude: 0, latitude: 0, zoom: 0})).toThrow('Projection custom:own gives no centreScale')
  })

  const page = `import {createProjection, matchZoom, fitZoom, registerProjection, coreProjectionDefinitions} from '${entryFile('.')}'
import {definition, register} from '${entryFile('mollweide')}'
const tries = [
  () => createProjection('custom:nowhere', {longitude: 0, latitude: 0, zoom: 0}, {width: 10, height: 10}),
  () => matchZoom('equirectangular', {id: 'custom:own', camera: 'rotate', unitWidth: 1}, {longitude: 0, latitude: 0, zoom: 0}),
  () => fitZoom('custom:nowhere', {width: 10, height: 10}),
  () => registerProjection({...coreProjectionDefinitions[0]}),
  () => { registerProjection({...definition}); register() },
]
export const messages = () => Promise.all(tries.map(async run => { try { await run() } catch (error) { return error.message } return null }))
`
  async function messages(nodeEnv: string) {
    mkdirSync(join(root, '.local'), {recursive: true})
    const dir = mkdtempSync(join(root, '.local', 'proj-0159-'))
    try {
      writeFileSync(join(dir, 'main.js'), page)
      await build({root: dir, logLevel: 'silent', configFile: false, define: {'process.env.NODE_ENV': JSON.stringify(nodeEnv)}, build: {outDir: join(dir, 'out'), minify: true, modulePreload: false,
        rollupOptions: {input: join(dir, 'main.js'), preserveEntrySignatures: 'strict', external: [/^d3-/], output: {entryFileNames: 'main.js'}}}})
      const code = readFileSync(join(dir, 'out', 'main.js'), 'utf8')
      return {code, messages: await (await import(pathToFileURL(join(dir, 'out', 'main.js')).href)).messages()}
    } finally {rmSync(dir, {recursive: true, force: true})}
  }
  test('Vite 8: a production build throws the id and carries no message; a build for development, the messages', async () => {
    const production = await messages('production'), development = await messages('development')
    expect(production.messages).toEqual(['custom:nowhere', 'custom:own', 'custom:nowhere', 'equal-earth', 'mollweide'])
    expect(development.messages).toEqual(['Unknown projection custom:nowhere: register it, e.g. registerExtendedProjections() from @dajiaohuang/orbcraft/projections',
      'Projection custom:own gives no centreScale', 'Unknown projection custom:nowhere: register it, e.g. registerExtendedProjections() from @dajiaohuang/orbcraft/projections',
      'Projection equal-earth is already registered', 'Projection mollweide is already registered'])
    // Neither the messages nor nodeEnvWritten (a try whose catch returns false) are in the production build.
    for (const text of ['Unknown projection', 'gives no', 'already registered', 'catch{return!1}']) expect([text, production.code.includes(text)]).toEqual([text, false])
    expect(development.code).toContain('catch{return!1}')
    expect(development.code.length).toBeGreaterThan(production.code.length + 200)
  }, 120000)
})

describe('projectionLabels (#37)', () => {
  test('every projection by id, the Label constants themselves, equal to the names of the definitions', async () => {
    const {extendedProjections} = await import(pathToFileURL(entryFile('./projections')).href)
    const definitions = [...core.coreProjectionDefinitions, ...extendedProjections]
    expect(Object.keys(core.projectionLabels)).toEqual(core.projectionNames.map((name: {id: string}) => name.id))
    expect(definitions.map(definition => definition.id).sort()).toEqual(Object.keys(core.projectionLabels).sort())
    const camel = (id: string) => id.replace(/-(\w)/g, (_: string, c: string) => c.toUpperCase())
    for (const definition of definitions) {
      expect(core.projectionLabels[definition.id]).toBe(core[camel(definition.id) + 'Label'])
      expect(core.projectionLabels[definition.id]).toEqual(definition.name)
    }
  })
  test('bundled alone: the labels and ids, smaller than projectionNames; a Label alone as in 0.15.8', async () => {
    const size = async (names: string) => {
      const dir = mkdtempSync(join(root, '.local', 'proj-0159-labels-'))
      try {
        writeFileSync(join(dir, 'e.js'), `export {${names}} from ${JSON.stringify(entryFile('.'))}\n`)
        const result = await Bun.build({entrypoints: [join(dir, 'e.js')], minify: true, target: 'browser', external: ['d3-geo', 'd3-geo-projection'], define: {'process.env.NODE_ENV': '"production"'}})
        const code = await result.outputs[0].text()
        return {code, gzip: Bun.gzipSync(code, {level: 9}).length}
      } finally {rmSync(dir, {recursive: true, force: true})}
    }
    const labels = await size('projectionLabels'), names = await size('projectionNames'), one = await size('mollweideLabel')
    expect(labels.code).not.toContain('pseudocylindrical')
    expect(labels.code).not.toContain('d3-geo')
    expect(names.gzip - labels.gzip).toBeGreaterThan(150)
    // 0.25.0 (docs/nobudget-0250.md): a Label alone is its two strings and no other label (no byte ceiling).
    expect(one.code).toContain('Mollweide')
    expect(one.code).not.toContain('Robinson')
  })
})
