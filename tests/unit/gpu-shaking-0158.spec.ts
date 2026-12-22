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

test('every mark is in its own module and in no other', async () => {
  for (const id of Object.keys(marks)) expect(holds(readFileSync(entry(`./gpu/${id}`), 'utf8'))).toEqual([id])
  // 0.49 (docs/guides/realism.md): ./gpu/realism carries the physical models, no projection.
  // 0.51 (docs/guides/universe.md): ./gpu/universe is the universe renderer, no projection.
  const composites = ['planet-discs','surface-tiles','eclipse-map','realism','universe']
  expect(Object.keys(pkg.exports).filter(name => name.startsWith('./gpu/')).map(name => name.slice(6)).sort()).toEqual([...Object.keys(marks),...composites].sort())
  for (const id of composites) {
    const [output] = await bundle(`export * from ${JSON.stringify(entry('./gpu/' + id))}\n`)
    expect(holds(output.text)).toEqual([])
    if(id==='eclipse-map')expect(output.text).not.toMatch(/WebAssembly|createShader|#version 300 es/)
  }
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
  test('discs drawn from a supplied image or a force view carry no embedded wasm', async () => {
    const [output] = await bundle(`export {drawPlanetCanvas, createPlanetDiscs} from ${JSON.stringify(entry('./gpu/planet-discs'))}\n`)
    expect(output.text).not.toContain('AGFzbQE')
    expect(output.text).not.toContain('WebAssembly.Module')
  })
  test('/gpu loadGlslInverse: each in a chunk of its own, none in the page\'s', async () => {
    const outputs = await bundle(`export {loadGlslInverse} from ${JSON.stringify(entry('./gpu'))}\n`, true)
    expect(holds(outputs.filter(output => output.kind === 'entry-point').map(output => output.text).join(''))).toEqual([])
    const chunks = outputs.filter(output => output.kind === 'chunk').map(output => holds(output.text))
    expect(chunks.filter(held => held.length).sort()).toEqual(Object.keys(marks).sort().map(id => [id]))
  })
})

test('only the atlas globe imports a GPU projection, shared image helpers stay isolated, and /gpu reaches no d3', () => {
  const dist = join(root, 'dist'), files: string[] = []
  const walk = (dir: string) => {for (const name of readdirSync(dir)) {const path = join(dir, name); statSync(path).isDirectory() ? walk(path) : path.endsWith('.js') && files.push(path)}}
  walk(dist)
  const named = (path: string) => relative(dist, path).replaceAll('\\', '/')
  const reaching = files.filter(file => !named(file).startsWith('gpu')).flatMap(file =>
    [...readFileSync(file, 'utf8').matchAll(/["'][./]+(gpu(?:\.js|\/[^"']+))["']/g)].map(m => [named(file), m[1]]))
  expect(reaching.sort()).toEqual([
    ['integration-procedural-native.js', 'gpu/discs/canvas.js'], ['integration-procedural-native.js', 'gpu/discs/relief.js'],
    ['paleo/globe.js', 'gpu/by-id/orthographic.js'], ['paleo/globe.js', 'gpu/layers.js'],
    ['solar-surface.js', 'gpu/surfaceImage.js'],
    ['three-atmosphere.js', 'gpu/atmosphereScattering.js'], ['three-atmosphere.js', 'gpu/eclipse.js'], ['three-atmosphere.js', 'gpu/pointLights.js'],
    ['three-planet.js', 'gpu/atmosphereScattering.js'], ['three-planet.js', 'gpu/eclipse.js'], ['three-planet.js', 'gpu/glint.js'],
    ['three-planet.js', 'gpu/pointLights.js'], ['three-planet.js', 'gpu/tide.js'],
    // 0.51: the three.js universe adapter reuses the universe renderer's GLSL and the air.
    ['three-universe.js', 'gpu/atmosphereScattering.js'], ['three-universe.js', 'gpu/universe/shaders.js'],
    ['three.js', 'gpu/atmosphereScattering.js'], ['three.js', 'gpu/eclipse.js'], ['three.js', 'gpu/glint.js'], ['three.js', 'gpu/pointLights.js'],
    ['three.js', 'gpu/tide.js'],
    ['three/material.js', 'gpu/atmosphereScattering.js'], ['three/material.js', 'gpu/cloudImage.js'], ['three/material.js', 'gpu/discs/waterMask.js'],
    ['three/material.js', 'gpu/eclipse.js'], ['three/material.js', 'gpu/glint.js'], ['three/material.js', 'gpu/globeSampler.js'],
    ['three/material.js', 'gpu/pointLights.js'],
    ['three/material.js', 'gpu/ringProfile.js'],
    ['three/material.js', 'gpu/surfaceImage.js'], ['three/planetRings.js', 'gpu/pointLights.js'], ['three/planetRings.js', 'gpu/ringProfile.js'],
    // 0.49: the opt-in ocean, night, cloud-deck and eclipse-light GLSL of the Three globe (three/realism.js).
    ['three/realism.js', 'gpu/eclipseLight.js'], ['three/realism.js', 'gpu/realism/airGround.js'], ['three/realism.js', 'gpu/realism/clouds.js'],
    ['three/realism.js', 'gpu/realism/night.js'], ['three/realism.js', 'gpu/realism/ocean.js'],
    ['three/surfaceImage.js', 'gpu/surfaceImage.js'],
  ])
  // The shared helpers are pure geometry, shader strings and texture descriptions.
  // Keep even transitive imports of these adapters isolated from the rest of /gpu.
  const allowed = new Set(['gpu/surfaceImage.js','gpu/globeSampler.js','gpu/cloudImage.js','gpu/ringProfile.js','gpu/eclipse.js',
    'gpu/atmosphereScattering.js','gpu/glint.js','gpu/discs/waterMask.js',
    // 0.49: the realism models are shader strings and arithmetic; night emission reads the Planck radiance and the degree constant.
    'gpu/eclipseLight.js','gpu/realism/airGround.js','gpu/realism/airCpu.js','gpu/realism/clouds.js','gpu/realism/night.js','gpu/realism/ocean.js',
    'physics/radiation.js','core/angles.js',
    // 0.51: the universe GLSL with the relative-to-eye and star-sprite strings and the unit constants they read.
    'gpu/universe/shaders.js','universe-precision.js','universe-photometry.js','universe/units.js','core/physicalConstants.js'])
  for (const helper of allowed) {
    for (const [, spec] of readFileSync(join(dist,helper),'utf8').matchAll(/(?:from|import\()\s*["']([^"']+)["']/g)) {
      expect(allowed.has(named(join(dist,dirname(helper),spec)))).toBe(true)
    }
  }
  // The only native kernel reachable is the optional slope encoder. The field
  // view shares spherical math but must not pull in atmospheric or water solvers.
  const reachable = new Set(files.filter(file => named(file).startsWith('gpu')))
  for (const file of reachable) {
    for (const [, path] of readFileSync(file, 'utf8').matchAll(/(?:from|import\()\s*["']([^"']+)["']/g)) {
      expect(path.startsWith('.')).toBe(true)
      reachable.add(join(dirname(file), path))
    }
  }
  expect([...reachable].map(named).filter(path => !path.startsWith('gpu') && !path.endsWith('_rolldown_dynamic_import_helper.js')).sort())
    .toEqual([
      // 0.35.0: the canvas context helpers (from view/viewport) and the log field scale (from overlays) live in core.
      'core/angles.js', 'core/canvasContext.js', 'core/centreIndices.js', 'core/fieldScale.js', 'core/physicalConstants.js', 'core/sphereMath.js', 'core/types.js', 'data-cache.js',
      // 0.44: the slope encoder is imported on demand (still reachable through import()); its cold threshold is native/cold.js.
      // 0.45: its {compile: true} warm-up compiles asynchronously through native/instantiateAsync.js, in the same chunk's reach.
      'native/cold.js', 'native/compute.js', 'native/discRelief.js', 'native/disc_reliefBinary.js', 'native/instantiateAsync.js',
      // 0.32: radiative cooling is the `./physics/radiative-cooling` entry, so its chunk carries the entry's name.
      'physics-radiative-cooling.js', 'physics/contract.js',
      // 0.31 (docs/sim-0310.md §5): radiative cooling and the Planck radiance moved to physics, pure arithmetic.
      'physics/radiation.js',
      'simulation/forceGrid.js', 'simulation/fractureFront.js', 'simulation/planetForces/thermalScale.js',
      'terrain/hillshade.js',
      // 0.51 (docs/guides/universe.md): the universe renderer's camera, relative-to-eye, photometry and unit constants, pure arithmetic.
      'universe-camera.js', 'universe-photometry.js', 'universe-precision.js', 'universe/units.js',
    ])
})
