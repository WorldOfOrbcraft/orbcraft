// Build the wasm kernel into native/climate-batch/dist/ (git-ignored; no binary is committed).
//   node native/climate-batch/build.mjs [--check]
// Needs `rustup target add wasm32-unknown-unknown`. No crates are fetched: the crate has no dependencies.
import {execFileSync} from 'node:child_process'
import {copyFileSync, existsSync, mkdirSync, statSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {fileURLToPath} from 'node:url'

const root = dirname(fileURLToPath(import.meta.url))
const name = 'orbcraft_climate_batch'
const triple = 'wasm32-unknown-unknown'
const dist = join(root, `dist/${name}.wasm`), distSimd = join(root, `dist/${name}.simd.wasm`)
if (process.argv.includes('--check')) process.exit(existsSync(dist) && existsSync(distSimd) ? 0 : 1)
mkdirSync(dirname(dist), {recursive: true})
// Scalar build, then the same source with simd128 (LLVM autovectorises the layer-major loops). Hosts that cannot
// run SIMD keep using the scalar file; the bridge validates before choosing.
execFileSync('cargo', ['build', '--release', '--target', triple], {cwd: root, stdio: 'inherit'})
copyFileSync(join(root, `target/${triple}/release/${name}.wasm`), dist)
execFileSync('cargo', ['build', '--release', '--target', triple, '--target-dir', 'target/simd'], {
  cwd: root, stdio: 'inherit', env: {...process.env, RUSTFLAGS: '-C target-feature=+simd128'}})
copyFileSync(join(root, `target/simd/${triple}/release/${name}.wasm`), distSimd)
for (const f of [dist, distSimd]) console.log(`climate-batch: ${f} (${statSync(f).size} bytes)`)
