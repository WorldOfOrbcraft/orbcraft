import {execFileSync} from 'node:child_process'
import {copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {dirname, join, relative, resolve} from 'node:path'

// Build from sources so a core-only checkout needs no optional engines or full dist.
const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
const entries = new Map([['.', 'core/standalone'], ['./projections/raw', 'projections/raws'], ['./gas', 'procedural/gasSettings'], ['./gas/surface', 'procedural/gasSurface'], ['./gas/frame', 'agent/gasFrame'], ['./gas/glb', 'agent/gasGlb']])
for (const key of Object.keys(pkg.exports)) {
  if (!key.startsWith('./physics/') && ![
    './physics', './execution-profile', './core/random', './geometry/convex', './geodesy/gravity', './geodesy/bodies',
    './geodesy/earth-lighting', './geodesy/obliquity', './simulation/kepler', './simulation/precise-waves',
    './simulation/orbitalTools', './simulation/orbitalPatterns', './simulation/collisions',
    './simulation/shock-field', './simulation/impact-rock', './simulation/impact-sound',
    './simulation/impact-motion', './simulation/impact-effects', './simulation/impact-climate',
    './simulation/impact-replay', './simulation/impact-mix', './terrain/martini', './terrain/basins',
    './terrain/spill', './terrain/cell-window', './data/bytes', './data/stream', './data/units',
    './data/verified', './data/concurrency', './data/shards', './production/light', './production/orbit-svg',
    './production/relief-svg', './content/hex', './content/hexAssembly', './solar/catalog',
  ].includes(key)) continue
  entries.set(key, pkg.exports[key].types.slice('./dist/types/'.length, -'.d.ts'.length))
}
const sources = [...entries.values()].map(stem => 'src/' + stem + '.ts')
mkdirSync('artifacts', {recursive: true})
const work = mkdtempSync('artifacts/core-build-')
const run = (...args: string[]) => execFileSync(process.execPath, args, {stdio: 'inherit'})
try {
  const config = join(work, 'tsconfig.json')
  writeFileSync(config, JSON.stringify({
    extends: resolve('tsconfig.lib.json'), include: [], files: sources.map(file => resolve(file)),
    compilerOptions: {types: [], skipLibCheck: false, outDir: resolve(work, 'types')},
  }))
  run('run', '--bun', 'tsc', '-p', config)
  run('scripts/package-types.ts', join(work, 'types'))
  run('build', ...sources, '--root', 'src', '--outdir', join(work, 'dist'), '--splitting', '--packages', 'external', '--minify')
  const files = ['LICENSE', 'NOTICE.md']
  // TypeScript also emits files used only in implementations. Ship only declarations
  // reachable from a public signature, and verify each runtime edge too.
  const pending = new Set([...entries.values()].flatMap(stem => ['types/' + stem + '.d.ts', 'dist/' + stem + '.js']))
  for (const path of pending) {
    const file = join(work, path)
    const code = readFileSync(file, 'utf8')
    const types = path.endsWith('.d.ts')
    for (const [, spec] of code.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/\b(?:from\s*|import\s*\(?\s*|require\(\s*)['"]([^'"]+)['"]/g)) {
      if (!spec.startsWith('.')) throw Error(`${file} depends on ${spec}`)
      const next = relative(work, resolve(dirname(file), spec)).replaceAll('\\', '/')
      if (next.startsWith('..')) throw Error('Outside core package: ' + next)
      pending.add(types ? next.replace(/\.js$/, '.d.ts') : next)
    }
    files.push(path)
  }
  const target = 'artifacts/core'
  for (const file of files) {
    const out = join(target, file)
    mkdirSync(resolve(out, '..'), {recursive: true})
    copyFileSync(file.includes('/') ? join(work, file) : file, out)
  }
  const exports = Object.fromEntries([...entries].map(([key, stem]) => [key, {
    types: './types/' + stem + '.d.ts', import: './dist/' + stem + '.js',
  }]))
  writeFileSync(join(target, 'package.json'), JSON.stringify({
    name: '@dajiaohuang/orbcraft-core', version: pkg.version, license: pkg.license,
    private: true, type: 'module', exports, files: files.sort(),
  }, null, 2) + '\n')
  run('pm', 'pack', '--cwd', target, '--ignore-scripts', '--filename', '../orbcraft-core.tgz')
  console.log(`Core built with ${entries.size} entries`)
} finally {
  rmSync(work, {recursive: true, force: true})
}
