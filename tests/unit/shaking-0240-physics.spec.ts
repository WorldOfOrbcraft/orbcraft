import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gzipSync} from 'node:zlib'

// 0.24.0 lib-physics (docs/physics-0240.md): the new ./physics entry is bundled only where it is imported, and its
// bookkeeping modules (graph, field, power, materials, aero) do not bring the WebAssembly kernel. Needs
// `bun run build:lib` (dist), as the other shaking tests.
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const external = Object.keys({...pkg.dependencies, ...pkg.peerDependencies}).flatMap(name => [name, name + '/*'])
async function bundle(entry: string, symbols: readonly string[]) {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-shake-')), file = join(work, 'probe.mjs')
  try {
    writeFileSync(file, `export {${symbols.join(', ')}} from ${JSON.stringify(join(root, pkg.exports[entry].import))}\n`)
    const result = await Bun.build({entrypoints: [file], minify: true, target: 'browser', format: 'esm', external})
    return (await Promise.all(result.outputs.map(output => output.text()))).join('')
  } finally {rmSync(work, {recursive: true, force: true})}
}
// Text only the new code holds; 'AGFzbQ' starts every base64 WebAssembly module.
const MARKS = ['Unknown physics operation', 'Invalid load edge', 'Unknown field model']
const WASM = 'AGFzbQ'

test('no import of the existing entries takes anything of ./physics', async () => {
  for (const [entry, symbols] of [['./simulation', ['advanceGravity', 'diffuseTerrain']], ['./native', ['hasWasm', 'nativeKernels']], ['.', ['createProjection']]] as const) {
    const code = await bundle(entry, symbols)
    for (const mark of MARKS) expect(code, `${entry} has ${mark}`).not.toContain(mark)
  }
}, 60000)

test('bookkeeping imports leave the kernel out; the step brings it', async () => {
  const light = await bundle('./physics', ['splitBody', 'components', 'allocateField', 'allocatePower', 'registerMaterial', 'aeroForces', 'updateConnections'])
  expect(light).not.toContain(WASM)
  expect(light).not.toContain('Unknown physics operation')
  console.log('./physics bookkeeping (gzip B)', gzipSync(light, {level: 9}).length)
  const step = await bundle('./physics', ['stepRigid'])
  expect(step).toContain(WASM)
  expect(step).toContain('Unknown physics operation')
}, 60000)
