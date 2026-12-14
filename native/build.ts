import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {readFileSync, writeFileSync} from 'node:fs'
import './compute'

const source = 'native/kernels.rs'
const binary = 'src/native/kernels.wasm'
const stamp = 'native/kernels.sha256'
const compile = process.argv[2] === 'build'
if (compile) {
  execFileSync('rustc', ['--edition=2021', '--crate-type', 'cdylib', '--target', 'wasm32-unknown-unknown',
    '-C', 'opt-level=3', '-C', 'panic=abort', '-C', 'strip=symbols', source, '-o', binary], {stdio:'inherit'})
}
const hash = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const sourceHash = hash(readFileSync(source, 'utf8').replaceAll('\r\n','\n'))
const expected = sourceHash + '  ' + source + '\n' + hash(readFileSync(binary)) + '  ' + binary + '\n'
if (compile) writeFileSync(stamp, expected)
else if (readFileSync(stamp, 'utf8').replaceAll('\r\n','\n') !== expected) {
  throw Error('Rust source and prebuilt WASM do not match the recorded build. Run bun run build:kernels.')
}
