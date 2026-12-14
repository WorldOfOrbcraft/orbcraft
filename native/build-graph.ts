// The graph camera is a cargo crate and the one asynchronous WASM URL: it is too
// large to inline as a base64 module (see build.ts for the synchronous kernels).
import {execFileSync} from 'node:child_process'
import {copyFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {resolve} from 'node:path'
import {stampLines, verifyStamp} from './stamp'

const root = fileURLToPath(new URL('../', import.meta.url))
const crate = 'native/graph'
const output = 'src/graph/graph.wasm'
const build = process.argv[2] === 'build'
if (build) {
  execFileSync('cargo', ['build', '--locked', '--release', '--target', 'wasm32-unknown-unknown',
    '--manifest-path', crate + '/Cargo.toml', '--target-dir', crate + '/target', '--lib'], {cwd: root, stdio: 'inherit'})
  copyFileSync(resolve(root, crate, 'target/wasm32-unknown-unknown/release/orbcraft_graph.wasm'), resolve(root, output))
}
const files = ['Cargo.toml', 'Cargo.lock', 'src/lib.rs', 'src/view.rs'].map(path => crate + '/' + path)
verifyStamp(resolve(root, crate, 'graph.sha256'), stampLines([...files, output], [output], root), build,
  'Graph WASM does not match its sources. Run bun run build:graph.')
