import {describe, expect, test} from 'bun:test'
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gzipSync} from 'node:zlib'
import {build} from 'vite'

// 0.15.7 (#64). A /projections/<id> chunk loaded with import() registers its map in one of two ways. register() carries
// the registration in the lazy chunk (0.15.6, #51), so the first chunk carries none of it; registerProjection(m.definition),
// called where the page imports the map, keeps the registration once in the chunk that holds createProjection, and each
// lazy chunk carries its definition alone. One function cannot have both: the code shared by the lazy chunks has to
// sit in a chunk they all load, which is the first one.
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const entryFile = (entry: string) => join(root, pkg.exports[entry]?.import ?? `dist/projections/by-id/${entry}.js`).replaceAll('\\', '/')
const ids = ['mollweide', 'robinson', 'aitoff', 'winkel-tripel', 'bonne', 'miller', 'sinusoidal', 'hammer']
const gzip = (text: string) => gzipSync(text, {level: 9}).length

async function page(call: string, nodeEnv = 'production') {
  mkdirSync(join(root, '.local'), {recursive: true})
  const dir = mkdtempSync(join(root, '.local', 'register-paths-'))
  try {
    writeFileSync(join(dir, 'main.js'), `import {createProjection, registerProjection} from '${entryFile('.')}'
globalThis.first = createProjection('equal-earth', {longitude: 0, latitude: 0, zoom: 0}, {width: 800, height: 400})
globalThis.maps = {${ids.map(id => `'${id}': () => import('${entryFile(id)}').then(m => ${call})`).join(',\n')}}
`)
    const output = [await build({root: dir, logLevel: 'silent', configFile: false, define: {'process.env.NODE_ENV': JSON.stringify(nodeEnv)}, build: {write: false, minify: true,
      rollupOptions: {input: join(dir, 'main.js')}}})].flat().map(result => {if (!('output' in result)) throw Error('Unexpected watch mode'); return result})[0].output
    const chunks = output.filter(file => file.type === 'chunk'), entry = chunks.find(chunk => chunk.isEntry)
    const lazy = chunks.filter(chunk => chunk.isDynamicEntry)
    return {entry, lazy, firstGzip: gzip(entry!.code), lazyGzip: chunks.filter(chunk => chunk !== entry).reduce((sum: number, chunk) => sum + gzip(chunk.code), 0)}
  } finally {rmSync(dir, {recursive: true, force: true})}
}

describe('registering a map loaded on demand: register() or registerProjection(definition)', () => {
  test('Vite 8, eight maps: where the registration sits, and what each way costs', async () => {
    const own = await page('m.register()'), shared = await page('registerProjection(m.definition)')
    expect(own.lazy).toHaveLength(ids.length)
    expect(shared.lazy).toHaveLength(ids.length)
    // register(): each lazy chunk checks and sets its own id; the first chunk has no registration. Since 0.15.9 (#59,
    // #64) a production build throws the id alone: the message is written for development only.
    for (const chunk of own.lazy) {
      const id = /throw Error\(([^)]+)\)/.exec(chunk.code)?.[1]
      expect(id).toBeDefined()
      // The shared operation can leave the id in a local rather than
      // fold it into a literal. It must still throw only this map's id.
      if (id && /^[a-zA-Z_$][\w$]*$/.test(id)) {
        const definitions = [...chunk.code.matchAll(/(?:let |var |const |,)([\w$]+)=[\w$]+\.id\b/g)]
        expect(definitions.map(m => m[1])).toContain(id)
      } else expect(id).toMatch(/^["'\x60][a-z0-9-]+["'\x60]$/)
    }
    for (const chunk of [...own.lazy, own.entry, ...shared.lazy, shared.entry]) expect(chunk!.code).not.toContain('already registered')
    // registerProjection(definition): the check once, in the first chunk; the lazy chunks hold their definitions only.
    for (const chunk of shared.lazy) expect(chunk.code).not.toContain('throw')
    // A build for development keeps the messages, in the same places.
    const ownDev = await page('m.register()', 'development'), sharedDev = await page('registerProjection(m.definition)', 'development')
    for (const chunk of ownDev.lazy) expect(chunk.code).toContain('is already registered')
    expect(ownDev.entry!.code).not.toContain('is already registered')
    for (const chunk of sharedDev.lazy) expect(chunk.code).not.toContain('already registered')
    expect(sharedDev.entry!.code.match(/already registered/g)).toHaveLength(1)
    // The first chunk pays once (about 50 B gzip), each lazy chunk saves about 100 B gzip (docs/bundler-0157.md); 0.25.0
    // (docs/nobudget-0250.md): no ceiling on what the first chunk pays.
    expect(shared.firstGzip - own.firstGzip).toBeGreaterThan(0)
    expect((own.lazyGzip - shared.lazyGzip) / ids.length).toBeGreaterThan(45)
    globalThis.console.log('register-paths, gzip: first', own.firstGzip, shared.firstGzip, 'lazy per map', ((own.lazyGzip - shared.lazyGzip) / ids.length).toFixed(1))
  }, 120000)
})

test('both ways register the same map: the same projection, and either after the other is harmless', () => {
  const script = (first: string, second: string) => `
    const core = await import(${JSON.stringify('file:///' + entryFile('.'))})
    const ids = ${JSON.stringify(ids)}, out = {}
    for (const id of ids) {
      const m = await import(${JSON.stringify('file:///' + root.replaceAll('\\', '/') + 'dist/projections/by-id/')} + id + '.js')
      ${first}; ${second}
      const p = core.createProjection(id, {longitude: 10, latitude: 20, zoom: 1}, {width: 640, height: 480})
      out[id] = [core.registeredProjections().includes(id), p([30, 40]), p.invert(p([30, 40]))]
    }
    console.log(JSON.stringify(out))`
  const run = (first: string, second: string) => {
    const result = Bun.spawnSync({cmd: [process.execPath, '--eval', script(first, second)], cwd: root})
    expect(result.exitCode).toBe(0)
    return JSON.parse(result.stdout.toString())
  }
  const own = run('m.register()', ''), shared = run('core.registerProjection(m.definition)', 'm.register()')
  expect(shared).toEqual(own)
  expect(Object.values(own as Record<string, [boolean, ...unknown[]]>).every(([known]) => known)).toBe(true)
  expect(run('m.register()', 'core.registerProjection(m.definition)')).toEqual(own)
})
