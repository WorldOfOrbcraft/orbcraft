import {afterAll, describe, expect, test} from 'bun:test'
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {orbcraftImports} from '../../src/bundler'
import {moduleImports} from '../../src/bundler/imports'

// 0.40 (docs/releases.md): orbcraftImports() reads the sources with a small tokenizer instead of patterns, so text that
// only looks like an import is left out, and with `dynamic: true` it reads import() as well.

const site = mkdtempSync(join(tmpdir(), 'orbcraft-imports-0400-'))
const write = (file: string, code: string) => {mkdirSync(join(site, file, '..'), {recursive: true}); writeFileSync(join(site, file), code)}
afterAll(() => rmSync(site, {recursive: true, force: true}))
const P = '@dajiaohuang/orbcraft'

write('src/strings.ts', `#!/usr/bin/env node
const a = "import {inDouble} from '${P}'"
const b = 'import {inSingle} from "${P}"', c = 'it\\'s import {escaped} from "${P}"'
const t = \`
import {inTemplate} from '${P}'
\${'import {inSubstitution} from "${P}"'} and \${\`nested \${"x"} import {deep} from '${P}'\`}
\`; import {afterTemplate} from '${P}'
/* import {inBlock} from '${P}' */ import {afterBlock} from '${P}'
const r = /'/g; import {afterRegex} from '${P}'
const half = total / 2; import {afterDivision} from '${P}/geodesy'
const s = {import: 1}; s.import; import.meta.url
const m = <T,>(x: T) => x; export {reExported, type NotValue, default as Fallback} from '${P}/view'
export * as everything from '${P}/themes'
export type {OnlyType} from '${P}'
import type from '${P}/adapters'
import type {AlsoType} from '${P}/adapters'
`)
write('src/lazy.ts', `export async function load() {
  const {lazyA, lazyB: renamed, ...rest} = await import('${P}/data/points')
  const [{first}, , {third}] = await Promise.all([import('${P}/terrain/epochs'), import('./local'), import('${P}/production/relief-svg')])
  import('${P}/content').then(({later}) => later())
  const whole = await import('${P}/solar/catalog')
  type Typed = typeof import('${P}/paleo/atlas')
  let typed: import('${P}/paleo/navigation').Thing
  return \`\${(await import('${P}/raster')).x}\`
}`)

describe('orbcraftImports 0.40', () => {
  test('imports inside strings, templates, comments and regular expressions are left out', () => {
    expect(orbcraftImports('src/strings.ts', {cwd: site})).toEqual({
      '.': ['afterBlock', 'afterRegex', 'afterTemplate'],
      './adapters': ['default'],
      './geodesy': ['afterDivision'],
      './themes': true,
      './view': ['default', 'reExported'],
    })
  })
  test('import() only with dynamic, with the names a destructuring takes', () => {
    expect(orbcraftImports('src/lazy.ts', {cwd: site})).toEqual({})
    expect(orbcraftImports('src/lazy.ts', {cwd: site, dynamic: true})).toEqual({
      './content': ['later'],
      './data/points': true,
      './production/relief-svg': ['third'],
      './raster': true,
      './solar/catalog': true,
      './terrain/epochs': ['first'],
    })
  })
  test('the tokenizer on one-line, minified and odd forms', () => {
    expect(moduleImports(`import{a}from'x';import b,{c as d}from"x";import*as e from'y';import'z'`)).toEqual([['x', 'a'], ['x', 'default'], ['x', 'c'], ['y', true], ['z', true]])
    expect(moduleImports(`import type, {f} from 'x'; import {type g, type, type as h} from 'x'`)).toEqual([['x', 'default'], ['x', 'f'], ['x', 'type'], ['x', 'type']])
    expect(moduleImports(`x = a / b / c; import {after} from 'x'`)).toEqual([['x', 'after']])
    expect(moduleImports(`if (x) /re'/.test(y); import {after} from 'x'`)).toEqual([['x', 'after']])
    expect(moduleImports(`const s = 'unterminated\nimport {nextLine} from 'x'`)).toEqual([['x', 'nextLine']])
    expect(moduleImports(`import json from './a.json' with {type: 'json'}`)).toEqual([['./a.json', 'default']])
    expect(moduleImports(`export {a as 'quoted name'} from 'x'; export {'b'} from 'x'`)).toEqual([['x', 'a'], ['x', 'b']])
    expect(moduleImports(`import('x')`, true)).toEqual([['x', true]])
    expect(moduleImports(`import(\`x\`); import(\`\${y}\`)`, true)).toEqual([['x', true]])
  })
})
