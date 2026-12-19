#!/usr/bin/env bun
// What a site's map chunk takes from a built package, module by module.
//
//   bun tools/perf/chunk-modules.ts [packageRoot] [--d3] [--json] [--probe=<name>] [--import=<entry>:<name>,<name>…]
//
// 0.40: each `--import=./content/repair:roundingGuard` adds a probe of those names (several flags, several probes),
// which `--probe` can then pick by its text after `--import=`.
//
// packageRoot is a checkout whose dist/ is built (default: this one). Each probe imports some names from some entries,
// as a site does, and is bundled with rolldown (Vite 8's bundler), minified, twice: as one chunk, which is what the
// site loads, and with every module of the package kept as a file of its own (`preserveModules`), which says what each
// module of the package adds to that chunk after tree shaking. The two differ by the glue between modules. d3-geo and
// d3-geo-projection stay external unless --d3 is given; with it they are bundled as a site bundles them, and their
// modules are summed in one row. gzip is zlib level 9.
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, relative, resolve, sep} from 'node:path'
import {compressedSize} from '../../src/bundler/size'
import {rolldown} from 'rolldown'

const args = process.argv.slice(2)
const root = resolve(args.find(arg => !arg.startsWith('--')) ?? '.')
const json = args.includes('--json'), withD3 = args.includes('--d3')
const only = args.find(arg => arg.startsWith('--probe='))?.slice(8)
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const external = [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.peerDependencies ?? {})].filter(name => !withD3 || !name.startsWith('d3-'))

/** [name, [entry, names][]]; a probe whose names an older package lacks is skipped. */
const probes: [string, [string, string[]][]][] = [
  // Azeroth's map chunk: the projection, the region painter and the view culling of lines.
  ['azeroth map', [['.', ['createProjection']], ['./overlays', ['drawRegions', 'viewGeometry']]]],
  ['viewGeometry', [['./overlays', ['viewGeometry']]]],
  ['drawRegions', [['./overlays', ['drawRegions']]]],
  ['createProjection', [['.', ['createProjection']]]],
]
for (const arg of args) if (arg.startsWith('--import=')) {
  const [entry, names] = arg.slice(9).split(':')
  probes.push([arg.slice(9), [[entry, names.split(',')]]])
}

const work = mkdtempSync(join(tmpdir(), 'orbcraft-chunks-'))
const isExternal = (id: string) => external.some(name => id === name || id.startsWith(name + '/'))
const sizeOf = (code: string) => ({bytes: Buffer.byteLength(code), gzip: compressedSize(code, {encoding: 'gzip'})})

async function bundle(file: string, keep: boolean) {
  const build = await rolldown({input: file, external: isExternal, logLevel: 'silent', treeshake: true})
  try {
    const {output} = await build.generate({format: 'esm', minify: true, ...(keep ? {preserveModules: true, preserveModulesRoot: root} : {})})
    return output.filter(item => item.type === 'chunk')
  } finally {await build.close()}
}

/** The module a preserved output file came from, as a path in the package or 'd3' for d3's own. */
function moduleOf(chunk: Awaited<ReturnType<typeof bundle>>[number]) {
  const id = chunk.facadeModuleId ?? chunk.moduleIds?.[0] ?? chunk.fileName
  if (/node_modules[\\/]d3-/.test(id)) return 'd3'
  const path = relative(root, id).split(sep).join('/')
  return path.startsWith('..') ? chunk.fileName : path
}

const rows = []
try {
  const main = await import(join(root, pkg.exports['.'].import)).catch(() => ({}))
  for (const [name, imports] of probes) {
    if (only && name !== only) continue
    let skip = false, code = ''
    for (const [entry, names] of imports) {
      const target = join(root, pkg.exports[entry].import)
      const exported = entry === '.' ? main : await import(target).catch(() => ({}))
      if (names.some(symbol => !(symbol in exported))) skip = true
      code += `export {${names.join(', ')}} from ${JSON.stringify(target)}\n`
    }
    if (skip) continue
    const file = join(work, name.replace(/[^a-z0-9]+/gi, '_') + '.mjs')
    writeFileSync(file, code)
    const whole = (await bundle(file, false)).reduce((sum, chunk) => {const s = sizeOf(chunk.code); return {bytes: sum.bytes + s.bytes, gzip: sum.gzip + s.gzip}}, {bytes: 0, gzip: 0})
    const modules = new Map<string, {bytes: number; gzip: number}>()
    for (const chunk of await bundle(file, true)) {
      if (chunk.facadeModuleId === file) continue
      const key = moduleOf(chunk), s = sizeOf(chunk.code), at = modules.get(key) ?? {bytes: 0, gzip: 0}
      modules.set(key, {bytes: at.bytes + s.bytes, gzip: at.gzip + s.gzip})
    }
    rows.push({name, ...whole, modules: Object.fromEntries([...modules].sort((a, b) => b[1].bytes - a[1].bytes))})
  }
} finally {
  rmSync(work, {recursive: true, force: true})
}
if (json) console.log(JSON.stringify(rows))
else for (const row of rows) {
  console.log(`${row.name}: ${row.bytes} / ${row.gzip}`)
  for (const [module, size] of Object.entries(row.modules)) console.log(`  ${module.padEnd(40)} ${String(size.bytes).padStart(7)} ${String(size.gzip).padStart(7)}`)
}
