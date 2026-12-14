import {expect, test} from 'bun:test'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'

// 0.16.0 lib-render (docs/render-0160.md, #84): the /bundler plugins go into the plugins of Vite 8 and of Rollup 4,
// whose plugin type Vite 7 extends, without a cast. Before, copySharedChunks' hook asked for a `meta` with Rolldown's
// `rolldownVersion` only, and tsc refused Rollup's (Vite 7's) context as having no property in common with it.
const root = fileURLToPath(new URL('../../', import.meta.url))
test('copySharedChunks, splitModules and firstScreenGuard type-check as Vite 8 and Rollup 4 (Vite 7) plugins', () => {
  const tsc = spawnSync(process.execPath, ['node_modules/typescript/bin/tsc', '--ignoreConfig', '--noEmit', '--strict', '--skipLibCheck', '--target', 'ES2022', '--module', 'ESNext',
    '--moduleResolution', 'Bundler', '--types', 'node', '--lib', 'ES2022,DOM', 'tests/types/bundler-plugins.ts'], {cwd: root, encoding: 'utf8'})
  expect(tsc.stdout + tsc.stderr).toBe('')
  expect(tsc.status).toBe(0)
}, 120000)
