import assert from 'node:assert/strict'
import {cp, mkdir, mkdtemp, readFile, readdir, stat, writeFile} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {dirname, join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const dist = resolve(process.argv[2] ?? join(root, 'dist'))
const workspace = await mkdtemp(join(tmpdir(), 'orbcraft-package-'))
const staged = join(workspace, 'staged')
const consumer = join(workspace, 'consumer')
const minimal = join(workspace, 'minimal')
const browser = join(workspace, 'browser')
const npm = process.env.npm_execpath ?? join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js')
const run = (cwd, ...args) => execFileSync(process.execPath, args, {cwd, stdio: 'inherit', timeout: 180_000})

console.log(`Packaging ${dist} in ${workspace}`)
await mkdir(staged)
await cp(dist, join(staged, 'dist'), {recursive: true})
for (const name of ['package.json', 'scripts', 'docs', 'README.md', 'LICENSE', 'NOTICE.md']) {
  await cp(join(root, name), join(staged, name), {recursive: true})
}
run(staged, npm, 'pack', '--ignore-scripts', '--pack-destination', workspace, '--quiet')

const pkg = JSON.parse(await readFile(join(staged, 'package.json'), 'utf8'))
const filename = pkg.name.replace(/^@/, '').replace('/', '-') + '-' + pkg.version + '.tgz'
const tarball = '../' + filename
const install = cwd => run(cwd, npm, 'install', '--ignore-scripts', '--no-audit', '--no-fund')
const typecheck = (cwd, input) => run(cwd, join(root, 'node_modules/typescript/bin/tsc'), '--noEmit', '--strict', '--module', 'NodeNext', input)

await mkdir(minimal)
await writeFile(join(minimal, 'package.json'), JSON.stringify({
  private: true, type: 'module', dependencies: {[pkg.name]: tarball},
}))
await writeFile(join(minimal, 'imports.ts'), `
import {createProjection} from '${pkg.name}'
import {sampleElevation} from '${pkg.name}/terrain'
import {mountMapLibre} from '${pkg.name}/integrations/maplibre'
import {xyzSource} from '${pkg.name}/data/xyz'
export {createProjection, sampleElevation, mountMapLibre, xyzSource}
`)
await writeFile(join(minimal, 'runtime.mjs'), `
import assert from 'node:assert/strict'
import {createProjection} from '${pkg.name}'
import {sampleElevation} from '${pkg.name}/terrain'
const position = createProjection('mercator', {longitude: 0, latitude: 0, zoom: 1}, {width: 60, height: 40})([0, 0])
assert.deepEqual(position, [30, 20])
assert.equal(sampleElevation({width: 2, height: 2, bounds: [-1, -1, 1, 1], values: new Float32Array([1, 2, 3, 4])}, 0, 0), 2.5)
for (const subpath of ['/adapters', '/data', '/editor', '/simulation', '/worlds', '/integrations/engines', '/integrations/maplibre']) {
  assert.ok(Object.keys(await import('${pkg.name}' + subpath)).length > 0, subpath)
}
console.log('Minimal core, non-renderer subpaths and lazy bridge exports passed')
`)
await install(minimal)
const minimalLock = JSON.parse(await readFile(join(minimal, 'package-lock.json'), 'utf8'))
for (const name of ['itowns', ...Object.keys(pkg.peerDependenciesMeta)]) {
  assert.ok(!minimalLock.packages['node_modules/' + name], name + ' should not be installed in the minimal host')
}
typecheck(minimal, 'imports.ts')
run(minimal, 'runtime.mjs')

const threeHost = join(workspace, 'three-only')
await mkdir(threeHost)
await writeFile(join(threeHost, 'package.json'), JSON.stringify({
  private: true, type: 'module', dependencies: {[pkg.name]: tarball, three: pkg.devDependencies.three},
}))
await install(threeHost)
await writeFile(join(threeHost, 'runtime.mjs'), `
import assert from 'node:assert/strict'
import {PlanetObject} from '${pkg.name}/three/planet'
import {createStellarObject} from '${pkg.name}/three/stellar'
assert.equal(typeof PlanetObject, 'function')
assert.equal(typeof createStellarObject, 'function')
assert.throws(() => import.meta.resolve('react'), {code: 'ERR_MODULE_NOT_FOUND'})
`)
run(threeHost, 'runtime.mjs')

await mkdir(browser)
await writeFile(join(browser, 'package.json'), JSON.stringify({
  private: true, type: 'module', dependencies: {[pkg.name]: tarball, 'maplibre-gl': pkg.peerDependencies['maplibre-gl']},
}))
await writeFile(join(browser, 'index.html'), '<div id="map"></div><script type="module" src="/map.js"></script>')
await writeFile(join(browser, 'map.js'), `
import {mountMapLibre} from '${pkg.name}/integrations/maplibre'
void mountMapLibre(document.getElementById('map'), {longitude: 0, latitude: 0, zoom: 1})
`)
await install(browser)
run(browser, join(root, 'node_modules/vite/bin/vite.js'), 'build')

await cp(join(root, 'tests/package'), consumer, {recursive: true})
const deps = Object.fromEntries(['@types/react', 'itowns', ...Object.keys(pkg.peerDependencies)].map(name => [name, pkg.devDependencies[name]]))
await writeFile(join(consumer, 'package.json'), JSON.stringify({
  private: true, type: 'module', dependencies: {...deps, [pkg.name]: tarball}, overrides: pkg.overrides,
}))
await install(consumer)
typecheck(consumer, 'imports.ts')
run(consumer, 'runtime.mjs')

async function fileBytes(path) {
  const entries = await readdir(path, {recursive: true, withFileTypes: true})
  let bytes = 0
  for (const entry of entries) {
    if (entry.isFile() && entry.name !== '.package-lock.json') bytes += (await stat(join(entry.parentPath, entry.name))).size
  }
  return bytes
}
const libraryBytes = await fileBytes(join(minimal, 'node_modules', pkg.name))
async function footprint(cwd) {
  const lock = JSON.parse(await readFile(join(cwd, 'package-lock.json'), 'utf8'))
  const installedBytes = await fileBytes(join(cwd, 'node_modules'))
  return {dependencyPackages: Object.keys(lock.packages).length - 2, installedBytes, dependencyBytes: installedBytes - libraryBytes}
}
console.log(JSON.stringify({
  tarballBytes: (await stat(join(workspace, filename))).size, libraryBytes,
  minimal: await footprint(minimal), maplibre: await footprint(browser), full: await footprint(consumer),
}, null, 2))
