import {afterAll, describe, expect, test} from 'bun:test'
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {orbcraftImports, orbcraftModules} from '../../src/bundler'

// 0.39.0 (docs/releases.md): orbcraftImports() reads what a site imports from the library out of its own sources, so
// a chunk group made with orbcraftModules() follows the imports instead of a list kept by hand.

const site = mkdtempSync(join(tmpdir(), 'orbcraft-imports-'))
const write = (file: string, code: string) => {mkdirSync(join(site, file, '..'), {recursive: true}); writeFileSync(join(site, file), code)}
afterAll(() => rmSync(site, {recursive: true, force: true}))

write('src/App.tsx', `import {useState} from 'react'
import {LatestRequest,resolveQuality,type LonLat,type QualityPreset} from '@dajiaohuang/orbcraft'
import type {Viewport} from '@dajiaohuang/orbcraft'
import {
  matchZoom, normalizeCamera as normalize, registeredProjections,
  type ProjectionId as Id,
} from '@dajiaohuang/orbcraft'
import {fromLegacyView, updateLegacyView, type LegacyMapView} from "@dajiaohuang/orbcraft/adapters"
// import {commented} from '@dajiaohuang/orbcraft'
/**
 * import {documented} from '@dajiaohuang/orbcraft'
 */
const lazy = () => import('@dajiaohuang/orbcraft/projections/mollweide')
export const text = "see @dajiaohuang/orbcraft/view for more"
`)
write('src/workers/tile.worker.ts', `import{antimeridianOffset}from'@dajiaohuang/orbcraft';import{wrapAngle as w,type LonLat}from'@dajiaohuang/orbcraft'
self.onmessage=e=>postMessage(w(antimeridianOffset(e.data),72))`)
write('shared/coast.ts', `export {simplifyCoast} from '@dajiaohuang/orbcraft'
export {rewindForD3 as forD3, type Ring} from '@dajiaohuang/orbcraft'
export type {Pixel} from '@dajiaohuang/orbcraft'`)
write('shared/all.ts', `export * from '@dajiaohuang/orbcraft/geodesy'
import * as view from '@dajiaohuang/orbcraft/view'
import '@dajiaohuang/orbcraft/styles/map.css'
import theme, {themeNames} from '@dajiaohuang/orbcraft/themes'
export {view, theme, themeNames}`)
write('shared/types.d.ts', `import {declared} from '@dajiaohuang/orbcraft'`)
write('src/node_modules/x/index.ts', `import {vendored} from '@dajiaohuang/orbcraft'`)
write('src/.cache/x.ts', `import {hidden} from '@dajiaohuang/orbcraft'`)
write('src/notes.md', `import {prose} from '@dajiaohuang/orbcraft'`)

describe('orbcraftImports', () => {
  test('value imports and re-exports by subpath; types, comments, strings and import() left out', () => {
    expect(orbcraftImports(['src', 'shared'], {cwd: site})).toEqual({
      '.': ['LatestRequest', 'antimeridianOffset', 'matchZoom', 'normalizeCamera', 'registeredProjections', 'resolveQuality', 'rewindForD3', 'simplifyCoast', 'wrapAngle'],
      './adapters': ['fromLegacyView', 'updateLegacyView'],
      './geodesy': true,
      './styles/map.css': true,
      './themes': ['default', 'themeNames'],
      './view': true,
    })
  })
  test('subpaths, single files and globs', () => {
    expect(orbcraftImports(['src', 'shared'], {cwd: site, subpaths: ['.']})).toEqual({'.': ['LatestRequest', 'antimeridianOffset', 'matchZoom',
      'normalizeCamera', 'registeredProjections', 'resolveQuality', 'rewindForD3', 'simplifyCoast', 'wrapAngle']})
    expect(orbcraftImports('src/App.tsx', {cwd: site, subpaths: ['.', './adapters']})).toEqual({
      '.': ['LatestRequest', 'matchZoom', 'normalizeCamera', 'registeredProjections', 'resolveQuality'], './adapters': ['fromLegacyView', 'updateLegacyView']})
    expect(orbcraftImports('src/**/*.worker.ts', {cwd: site})).toEqual({'.': ['antimeridianOffset', 'wrapAngle']})
    expect(orbcraftImports('shared/{coast,missing}.ts', {cwd: site})).toEqual({'.': ['rewindForD3', 'simplifyCoast']})
    expect(orbcraftImports('src/*.tsx', {cwd: site, subpaths: ['./adapters']})).toEqual({'./adapters': ['fromLegacyView', 'updateLegacyView']})
    expect(orbcraftImports('nowhere/**/*.ts', {cwd: site})).toEqual({})
    expect(() => orbcraftImports('missing', {cwd: site})).toThrow()
  })
  test('a name the built entry does not export is a type there and is skipped; a hand list still throws', () => {
    const root = mkdtempSync(join(tmpdir(), 'orbcraft-imports-pkg-'))
    try {
      mkdirSync(join(root, 'dist/core'), {recursive: true})
      writeFileSync(join(root, 'package.json'), JSON.stringify({name: '@dajiaohuang/orbcraft', exports: {'.': {import: './dist/index.js'}}}))
      writeFileSync(join(root, 'dist/index.js'), 'export { a } from "./core/a.js";\nexport { b } from "./core/b.js";')
      writeFileSync(join(root, 'dist/core/a.js'), 'export const a = 1;')
      writeFileSync(join(root, 'dist/core/b.js'), 'export const b = 2;')
      writeFileSync(join(site, 'pkg.ts'), `import {a, LonLat} from '@dajiaohuang/orbcraft'`)
      const selection = orbcraftImports('pkg.ts', {cwd: site})
      expect(selection).toEqual({'.': ['LonLat', 'a']})
      expect([...orbcraftModules(selection, {root, imports: false}).files].map(file => file.replace(/^.*\/dist\//, ''))).toEqual(['core/a.js'])
      expect(() => orbcraftModules({'.': ['LonLat', 'a']}, {root, imports: false})).toThrow(RangeError)
      expect(() => orbcraftModules({...selection}, {root, imports: false})).toThrow(RangeError)
    } finally {rmSync(root, {recursive: true, force: true})}
  })
  // homo's hand list (vite.config.ts) is what its src/ and shared/ import from the root entry; with the built library
  // the derived group is the same set of files.
  const built = resolve(import.meta.dir, '../../dist/orbcraft.js')
  test.skipIf(!Bun.file(built).size)('the built library: a derived selection selects the files of the same hand list', () => {
    const hand = orbcraftModules({'.': ['LatestRequest', 'resolveQuality', 'antimeridianOffset', 'matchZoom', 'normalizeCamera', 'registeredProjections', 'rewindForD3', 'simplifyCoast', 'wrapAngle']}, {imports: false})
    const derived = orbcraftModules(orbcraftImports(['src', 'shared'], {cwd: site, subpaths: ['.']}), {imports: false})
    expect([...derived.files].sort()).toEqual([...hand.files].sort())
  })
})
