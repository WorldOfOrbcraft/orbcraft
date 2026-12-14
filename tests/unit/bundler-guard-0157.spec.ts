import {describe, expect, test} from 'bun:test'
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'

// 0.15.7 (#66). firstScreenGuard() reported the bundler's own modules (Rolldown's `\0rolldown/runtime.js`, which Vite
// 8.4 puts in the first chunk of a site with a CommonJS dependency) and, in a worker built as one file, every module
// that the worker's import() had inlined. Both are allowed now; Homo's `allow: /^\0/` is no longer needed.
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const entryFile = (entry: string) => join(root, pkg.exports[entry]?.import ?? `dist/projections/by-id/${entry}.js`).replaceAll('\\', '/')
const {firstScreenGuard, misplacedModules, BUNDLER_MODULES, splitModules}: typeof import('../../src/bundler') = await import(pathToFileURL(entryFile('./bundler')).href)

test('misplacedModules leaves out the bundler\'s and plugins\' own modules', () => {
  const bundle = {
    'main.js': {type: 'chunk' as const, fileName: 'main.js', isEntry: true, facadeModuleId: '/main', imports: [], modules: {'\0rolldown/runtime.js': {}, '\0vite/preload-helper.js': {}, '/main': {}, '/lazy': {}}},
  }
  expect(misplacedModules(bundle, (id: string) => ({'/main': []})[id])).toEqual([{chunk: 'main.js', id: '/lazy'}])
  expect(BUNDLER_MODULES.test('\0commonjsHelpers.js')).toBe(true)
  expect(BUNDLER_MODULES.test('/src/rolldown/runtime.js')).toBe(false)
})

// The Vite this repository builds with is 8.4 (devDependency vite 8.4.2), the release whose runtime module the guard
// reported, so the installed Vite runs in every test:unit. ORBCRAFT_VITE_84 may name another Vite's
// dist/node/index.js to run the same builds under it as well; without it nothing is skipped.
const vites: [string, () => Promise<typeof import('vite')>, RegExp][] = [['installed', () => import('vite'), /^8\.4\./]]
if (process.env.ORBCRAFT_VITE_84) vites.push(['ORBCRAFT_VITE_84', () => import(pathToFileURL(process.env.ORBCRAFT_VITE_84!).href), /^8\./])

function site() {
  mkdirSync(join(root, '.local'), {recursive: true})
  const dir = mkdtempSync(join(root, '.local', 'bundler-guard-0157-'))
  writeFileSync(join(dir, 'index.html'), '<!doctype html><script type="module" src="./main.js"></script>')
  // A CommonJS module makes Rolldown add its runtime to the first chunk; the worker loads a module with import().
  writeFileSync(join(dir, 'legacy.cjs'), 'module.exports = {k: 1}')
  writeFileSync(join(dir, 'heavy.js'), 'export const twice = x => x * 2')
  writeFileSync(join(dir, 'worker.js'), 'self.onmessage = async e => { const {twice} = await import("./heavy.js"); self.postMessage(twice(e.data)) }')
  writeFileSync(join(dir, 'main.js'), `import legacy from './legacy.cjs'
import {createProjection} from '${entryFile('.')}'
globalThis.legacy = legacy
globalThis.first = createProjection('equal-earth', {longitude: 0, latitude: 0, zoom: 0}, {width: 800, height: 400})
globalThis.maps = {mollweide: () => import('${entryFile('mollweide')}')}
globalThis.worker = new Worker(new URL('./worker.js', import.meta.url), {type: 'module'})
`)
  return dir
}

describe('firstScreenGuard under Vite 8: a CommonJS dependency and a worker build without a report', () => {
  for (const [name, load, release] of vites) for (const format of ['iife', 'es'] as const) test(`Vite ${name}, worker format ${format}`, async () => {
    const {build, version} = await load()
    const dir = site(), reports: [string, import('../../src/bundler/guard').FirstScreenModule[]][] = []
    try {
      const guard = (where: string) => firstScreenGuard({onReport: report => reports.push([where, report])})
      await build({root: dir, logLevel: 'silent', configFile: false, plugins: [splitModules(), guard('page')],
        worker: {format, plugins: () => [guard('worker')]}, build: {write: false}})
      expect(reports.map(([where]) => where).sort()).toEqual(['page', 'worker'])
      expect(reports).toEqual(reports.map(([where]) => [where, []]))
      expect(version).toMatch(release)
    } finally {rmSync(dir, {recursive: true, force: true})}
  }, 120000)
})
