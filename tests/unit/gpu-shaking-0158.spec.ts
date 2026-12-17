import {describe, expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname, join, relative} from 'node:path'
import {fileURLToPath} from 'node:url'

// The GLSL of a projection comes into a bundle only where it is asked for: the package as a site's bundler meets it
// (dist, minified, dependencies external). Each inverse is told by a piece of its text that no other has.
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const external = [...Object.keys(pkg.peerDependencies), ...Object.keys(pkg.dependencies)].flatMap(name => [name, name + '/*'])
const marks = {
  'equal-earth': '.866025404', mercator: 'exp(p.y)', orthographic: 'vec3(sqrt(1.-r),p)', equirectangular: 'c*cos(p.x)',
  'natural-earth': '.8707+', 'azimuthal-equal-area': '1.-.25*r', 'azimuthal-equidistant': '3.1415752', stereographic: '8.43444082',
  gnomonic: 'normalize(vec3(1.,p))', mollweide: '.900316316',
  // Since 0.18.0 (docs/proj-0180.md).
  sinusoidal: 'c0>0.?p.x/c0', 'wagner-6': '.303963551', 'kavrayskiy-7': '3.28986813', 'eckert-4': '.753863307', 'eckert-6': '1.13375401',
  'natural-earth-2': '1.01183+', hammer: 'p.x*p.x*.125',
}
const entry = (name: string) => join(root, pkg.exports[name].import)
async function bundle(code: string, splitting = false) {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-gpu-')), file = join(work, 'probe.mjs')
  try {
    writeFileSync(file, code)
    const result = await Bun.build({entrypoints: [file], minify: true, splitting, target: 'browser', format: 'esm', external, outdir: join(work, 'out'), define: {'process.env.NODE_ENV': '"production"'}})
    if (!result.success) throw Error(result.logs.join('\n'))
    return await Promise.all(result.outputs.map(async output => ({kind: output.kind, text: await output.text()})))
  } finally {rmSync(work, {recursive: true, force: true})}
}
const holds = (text: string) => Object.keys(marks).filter(id => text.includes(marks[id as keyof typeof marks]))

test('every mark is in its own module and in no other', () => {
  for (const id of Object.keys(marks)) expect(holds(readFileSync(entry(`./gpu/${id}`), 'utf8'))).toEqual([id])
  expect(Object.keys(pkg.exports).filter(name => name.startsWith('./gpu/')).map(name => name.slice(6)).sort()).toEqual(Object.keys(marks).sort())
})

describe('a page carries the GLSL of the maps it imports, and no other', () => {
  test.each(Object.keys(marks))('/gpu/%s', async id => {
    const [output] = await bundle(`export {inverse} from ${JSON.stringify(entry(`./gpu/${id}`))}\n`)
    expect(holds(output.text)).toEqual([id])
  })
  test('/gpu/mollweide and /gpu/equal-earth with inverseShader and inverseUniforms', async () => {
    const outputs = await bundle(`export {inverseShader, inverseUniforms} from ${JSON.stringify(entry('./gpu'))}\nexport {inverse as a} from ${JSON.stringify(entry('./gpu/mollweide'))}\nexport {inverse as b} from ${JSON.stringify(entry('./gpu/equal-earth'))}\n`)
    expect(holds(outputs.map(output => output.text).join('')).sort()).toEqual(['equal-earth', 'mollweide'])
  })
  test.each([[['inverseShader', 'inverseUniforms']], [['glslInverseIds', 'hasGlslInverse']]])('/gpu %p: none', async symbols => {
    const [output] = await bundle(`export {${symbols.join(', ')}} from ${JSON.stringify(entry('./gpu'))}\n`)
    expect(holds(output.text)).toEqual([])
  })
  test('/gpu loadGlslInverse: each in a chunk of its own, none in the page\'s', async () => {
    const outputs = await bundle(`export {loadGlslInverse} from ${JSON.stringify(entry('./gpu'))}\n`, true)
    expect(holds(outputs.filter(output => output.kind === 'entry-point').map(output => output.text).join(''))).toEqual([])
    const chunks = outputs.filter(output => output.kind === 'chunk').map(output => holds(output.text))
    expect(chunks.filter(held => held.length).sort()).toEqual(Object.keys(marks).sort().map(id => [id]))
  })
})

test('no other entry of the package reaches /gpu, and /gpu reaches no projection code and no d3', () => {
  const dist = join(root, 'dist'), files: string[] = []
  const walk = (dir: string) => {for (const name of readdirSync(dir)) {const path = join(dir, name); statSync(path).isDirectory() ? walk(path) : path.endsWith('.js') && files.push(path)}}
  walk(dist)
  const named = (path: string) => relative(dist, path).replaceAll('\\', '/')
  const reaching = files.filter(file => !named(file).startsWith('gpu') && /["'][./]+(?:gpu\.js|gpu\/)/.test(readFileSync(file, 'utf8')))
  expect(reaching.map(named)).toEqual([])
  // Check the transitive closure. The raster renderer reuses the context helpers in viewport.
  const reachable = new Set(files.filter(file => named(file).startsWith('gpu')))
  for (const file of reachable) {
    for (const [, path] of readFileSync(file, 'utf8').matchAll(/(?:from|import\()\s*["']([^"']+)["']/g)) {
      expect(path.startsWith('.')).toBe(true)
      reachable.add(join(dirname(file), path))
    }
  }
  expect([...reachable].map(named).filter(path => !path.startsWith('gpu') && !path.endsWith('_rolldown_dynamic_import_helper.js')).sort())
    .toEqual(['core/types.js', 'view/viewport.js'])
})
