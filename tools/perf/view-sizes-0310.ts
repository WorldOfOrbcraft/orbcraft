#!/usr/bin/env bun
// Bundled size of the imports a page makes of the core projection, from source: this checkout's src and an older
// one (`git archive <ref> src` unpacked into a folder), side by side. 0.31 (docs/view-0310.md): createProjection
// records the projections it makes (core/builtInViews), which a page that imports only the core projection carries.
//
//   bun tools/perf/view-sizes-0310.ts <older-root>
//
// Each probe is `export {…} from '<root>/src/<entry>'`, minified for the browser by Bun.build; d3 is bundled as a
// site bundles it (the second pair of columns leaves it out). gzip is zlib level 9.
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {compressedSize} from '../../src/bundler/size'

const older = resolve(process.argv[2] ?? '.local/head'), current = resolve('.')
const probes: [string, string, string[]][] = [
  ['. createProjection', 'index.ts', ['createProjection']],
  ['. createProjection, normalizeCamera, invertPoint', 'index.ts', ['createProjection', 'normalizeCamera', 'invertPoint']],
  ['. normalizeCamera, invertPoint', 'index.ts', ['normalizeCamera', 'invertPoint']],
  ['. wrapSigned', 'index.ts', ['wrapSigned']],
  ['/view/interact mapCameras', 'view/interact.ts', ['mapCameras']],
  ['/terrain renderElevationPalette', 'terrain/index.ts', ['renderElevationPalette']],
]
async function size(root: string, entry: string, symbols: string[], d3: boolean) {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-size-')), file = join(work, 'probe.mjs')
  try {
    writeFileSync(file, `export {${symbols.join(', ')}} from ${JSON.stringify(join(root, 'src', entry).replaceAll('\\', '/'))}\n`)
    const result = await Bun.build({entrypoints: [file], minify: true, target: 'browser', format: 'esm', define: {'process.env.NODE_ENV': '"production"'},
      external: d3 ? ['three', 'react', 'react-dom'] : ['d3-geo', 'd3-geo-projection', 'three', 'react', 'react-dom']})
    if (!result.success) return NaN
    const text = (await Promise.all(result.outputs.map(output => output.text()))).join('')
    return [Buffer.byteLength(text), compressedSize(text, {encoding: 'gzip'})]
  } finally {rmSync(work, {recursive: true, force: true})}
}
console.log('| probe | with d3: old → new (min / gzip) | own code: old → new (min / gzip) |\n| --- | ---: | ---: |')
for (const [name, entry, symbols] of probes) {
  const cells = []
  for (const d3 of [true, false]) {
    const [a, b] = [await size(older, entry, symbols, d3), await size(current, entry, symbols, d3)] as number[][]
    cells.push(`${a[0]} / ${a[1]} → ${b[0]} / ${b[1]}`)
  }
  console.log(`| ${name} | ${cells.join(' | ')} |`)
}
