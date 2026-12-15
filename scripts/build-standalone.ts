// Standalone builds (0.24.0): entries as one ES module file with no imports, for a page that loads them with a plain
// <script type="module"> from a static folder, without a bundler (evo's scripts/full-node-reader). The package's own
// entries are one file per source module (vite.config.ts, preserveModules) and import each other; these copy the same
// sources into one file, built by Vite as the package is. Run after `vite build` (it empties dist/).
//   bun scripts/build-standalone.ts

import {readFileSync, writeFileSync} from 'node:fs'
import {build} from 'vite'

/** Published name → source module. Each is listed in package.json's exports under ./dist/standalone/. */
const STANDALONE: Record<string, string> = {
  'data-bytes': 'src/data/bytes.ts',
}

for (const [name, source] of Object.entries(STANDALONE)) {
  await build({configFile: false, logLevel: 'warn', build: {
    outDir: 'dist/standalone', emptyOutDir: false, copyPublicDir: false, minify: true, target: 'es2022',
    lib: {entry: source, formats: ['es'], fileName: () => `${name}.js`},
  }})
  const file = `dist/standalone/${name}.js`, code = readFileSync(file, 'utf8')
  if (/^\s*import[\s{*]|\bimport\s*\(/m.test(code)) throw new Error(`build-standalone: ${name} still imports another module`)
  writeFileSync(file, `// @dajiaohuang/orbcraft ${name}: standalone build of ${source} (docs/site-0240.md)\n` + code)
  console.log(`${file} ${code.length} B`)
}
