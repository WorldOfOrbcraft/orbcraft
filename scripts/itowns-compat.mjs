#!/usr/bin/env node
import {readFile, writeFile} from 'node:fs/promises'
import {dependencyRoot} from './dependency-root.mjs'

async function exactDependency(name, version, parent) {
  const root = await dependencyRoot(name, parent)
  const actual = JSON.parse(await readFile(new URL('package.json', root), 'utf8')).version
  if (actual !== version) throw Error(`Orbcraft compatibility requires ${name}@${version}; installed ${actual}`)
  return root
}

const target = process.argv[2]
if (target && !['itowns', 'procedural-planets'].includes(target)) {
  throw Error('Usage: orbcraft-compat [itowns|procedural-planets]')
}
const edits = []
async function prepare(root, path, replacements) {
  const url = new URL(path, root)
  const original = await readFile(url, 'utf8')
  let code = original
  for (const [before, after, count = 1] of replacements) {
    if (code.split(after).length - 1 === count && !code.replaceAll(after, '').includes(before)) continue
    if (code.includes(after) || code.split(before).length - 1 !== count) {
      throw Error(`Unexpected compatibility anchor in ${url.href}: ${before}`)
    }
    code = code.replaceAll(before, after)
  }
  if (code !== original) edits.push([url, code])
}

if (!target || target === 'itowns') {
  const itowns = await exactDependency('itowns', '2.46.0')
  const geographic = await exactDependency('@itowns/geographic', '2.46.0', itowns)
  for (const [name, constructor] of [
    ['GlobeView', "super('EPSG:4978', viewerDiv, options);"],
    ['PlanarView', 'super(extent.crs, viewerDiv, options);'],
  ]) {
    await prepare(itowns, `lib/Core/Prefab/${name}.js`, [
      ['THREE.Object3D.DEFAULT_UP.set(0, 0, 1);', '// Orbcraft: per-view up vector; preserve shared Three defaults.'],
      [constructor, constructor + '\n    this.camera3D.up.set(0, 0, 1);'],
    ])
  }
  const projectionLookup = 'const names = proj4.Proj.projections.get(proj.projName).names;'
  const guardedLookup = 'if (!proj.projName) { return quaternionUnimplemented(proj); }\n    const projection = proj4.Proj.projections.get(proj.projName);\n    if (!projection) { return quaternionUnimplemented(proj); }\n    const names = projection.names;'
  for (const path of ['src/OrientationUtils.ts', 'lib/OrientationUtils.js']) {
    await prepare(geographic, path, [[projectionLookup, guardedLookup, 2]])
  }
  const textureLoop = 'return _each(json.textures, function (texture) {'
  await prepare(itowns, 'lib/Parser/deprecated/LegacyGLTFLoader.js', [
    ['6406: THREE.AlphaFormat,', '// Orbcraft: legacy ALPHA is rejected before loading.'],
    ['6409: THREE.LuminanceFormat,', '// Orbcraft: legacy LUMINANCE is rejected before loading.'],
    ['6410: THREE.LuminanceAlphaFormat', '// Orbcraft: legacy LUMINANCE_ALPHA is rejected before loading.'],
    [textureLoop, textureLoop + `
        for (const format of [texture.format, texture.internalFormat]) {
          if ([6406, 6409, 6410].includes(format)) {
            throw new Error('Legacy glTF texture format ' + format + ' is unsupported with Orbcraft; convert the asset to glTF 2.');
          }
        }`],
  ])
}

if (!target || target === 'procedural-planets') {
  const procedural = await exactDependency('procedural-planets', '0.5.1')
  const path = 'types/index.d.ts'
  const planet = "export class Planet extends Object3D<import('three').Object3DEventMap & { lightning: LightningEvent }> {"
  const add = "  addEventListener(type: 'lightning', listener: (event: LightningEvent) => void): void;"
  const remove = "  removeEventListener(type: 'lightning', listener: (event: LightningEvent) => void): void;"
  const declaration = await readFile(new URL(path, procedural), 'utf8')
  if (declaration.split(planet).length !== 2 || declaration.includes(add) || declaration.includes(remove)) {
    await prepare(procedural, path, [
      ['export class Planet extends Object3D {', planet],
      [add, '  // Orbcraft: inherit Three’s typed addEventListener.'],
      [remove, '  // Orbcraft: inherit Three’s typed removeEventListener.'],
    ])
  }
}

for (const [url, code] of edits) await writeFile(url, code)
console.log(`Orbcraft compatibility verified for ${target ?? 'itowns and procedural-planets'} (${edits.length} files changed)`)
