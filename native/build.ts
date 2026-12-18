// Every Rust crate root under native/compute/ becomes src/native/<name>Binary.ts,
// a base64 module that `compiler()` instantiates synchronously, so Vite, Bun
// source tests and packed ESM consumers share one loader without a fetch or a
// filesystem. (The large graph kernel is the one asynchronous URL; see build-graph.ts.)
//
//   bun native/build.ts check            verify every stamp (part of build:lib)
//   bun native/build.ts build [names…]   rebuild all, or only the named crates
//
// The stamp is the generated module's second line: hash(sources) hash(wasm).
// The sources of a crate are its root file and the `mod x;` files it declares.
import {execFileSync} from 'node:child_process'
import {mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {hashBytes, hashSources} from './stamp'

const folder = 'native/compute'
const small = new Set(['hex', 'contours'])
// 0.30: crates built with WebAssembly SIMD (simd128). Their lane code sits behind cfg(target_feature = "simd128") and
// repeats the scalar operations bit for bit; a host without SIMD fails to compile the module, so every crate here
// needs a TypeScript fallback that gives the same bytes (surface: `surfacePainter`).
const simd = new Set(['surface'])
const modules = (path: string) => [...readFileSync(path, 'utf8').matchAll(/^mod (\w+);/gm)].map(m => `${folder}/${m[1]}.rs`)
const files = readdirSync(folder).filter(file => file.endsWith('.rs')).map(file => `${folder}/${file}`)
const included = new Set(files.flatMap(modules))
const crates = files.filter(file => !included.has(file)).map(file => file.slice(folder.length + 1, -3))

const compile = process.argv[2] === 'build'
const only = process.argv.slice(3)
const temp = compile ? mkdtempSync(join(tmpdir(), 'orbcraft-wasm-')) : null
// 0.30: with the rust-src component installed, rustc writes the local path of the standard library's sources into
// panic locations instead of /rustc/<commit>; map it back, so that a build is the same bytes with or without it.
const remap = compile ? (() => {
  const sysroot = execFileSync('rustc', ['--print', 'sysroot'], {encoding: 'utf8'}).trim()
  const commit = /commit-hash: (\w+)/.exec(execFileSync('rustc', ['-vV'], {encoding: 'utf8'}))?.[1]
  if (!commit) return []
  return [sysroot + '/lib/rustlib/src/rust', sysroot + (process.platform === 'win32' ? '\\' : '/') + 'lib/rustlib/src/rust']
    .flatMap(from => ['--remap-path-prefix', `${from}=/rustc/${commit}`])
})() : []
try {
  for (const name of crates) {
    const src = `${folder}/${name}.rs`, out = `src/native/${name}Binary.ts`
    const digest = hashSources([src, ...modules(src)])
    if (temp && (!only.length || only.includes(name))) {
      const file = join(temp, name + '.wasm')
      execFileSync('rustc', ['--edition=2021', '--crate-type', 'cdylib', '--target', 'wasm32-unknown-unknown',
        '-C', small.has(name) ? 'opt-level=s' : 'opt-level=3', '-C', 'panic=abort', '-C', 'strip=symbols',
        ...simd.has(name) ? ['-C', 'target-feature=+simd128'] : [], ...remap, src, '-o', file], {stdio: 'inherit'})
      const data = readFileSync(file)
      writeFileSync(out, `// Built from ${src} by bun run build:kernels\n// ${digest} ${hashBytes(data)}\nexport default '${data.toString('base64')}'\n`)
    }
    let stamp = '', data = new Uint8Array()
    try {
      const [, line, code] = readFileSync(out, 'utf8').split(/\r?\n/)
      stamp = line
      data = Buffer.from(code.split("'")[1], 'base64')
    } catch {}
    if (stamp !== `// ${digest} ${hashBytes(data)}` || !WebAssembly.validate(data)) throw Error(`Rust source and prebuilt WASM do not match the recorded build. Run bun run build:kernels ${name}`)
  }
} finally {if (temp) rmSync(temp, {recursive: true, force: true})}
