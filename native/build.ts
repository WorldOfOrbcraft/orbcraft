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
const modules = (path: string) => [...readFileSync(path, 'utf8').matchAll(/^mod (\w+);/gm)].map(m => `${folder}/${m[1]}.rs`)
const files = readdirSync(folder).filter(file => file.endsWith('.rs')).map(file => `${folder}/${file}`)
const included = new Set(files.flatMap(modules))
const crates = files.filter(file => !included.has(file)).map(file => file.slice(folder.length + 1, -3))

const compile = process.argv[2] === 'build'
const only = process.argv.slice(3)
const temp = compile ? mkdtempSync(join(tmpdir(), 'orbcraft-wasm-')) : null
try {
  for (const name of crates) {
    const src = `${folder}/${name}.rs`, out = `src/native/${name}Binary.ts`
    const digest = hashSources([src, ...modules(src)])
    if (temp && (!only.length || only.includes(name))) {
      const file = join(temp, name + '.wasm')
      execFileSync('rustc', ['--edition=2021', '--crate-type', 'cdylib', '--target', 'wasm32-unknown-unknown',
        '-C', small.has(name) ? 'opt-level=s' : 'opt-level=3', '-C', 'panic=abort', '-C', 'strip=symbols', src, '-o', file], {stdio: 'inherit'})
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
