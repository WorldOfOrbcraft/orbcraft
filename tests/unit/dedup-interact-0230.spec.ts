import {expect, test} from 'bun:test'
import {readdirSync, readFileSync, statSync} from 'node:fs'
import {join, relative} from 'node:path'
import {fileURLToPath} from 'node:url'
import {localized, localizedOptional, NAME_STANDING_LABELS} from '../../src/content/index.ts'
import {lcg, mulberry32} from '../fixtures/random'

// 0.23.0 lib-interact (docs/interact-0230.md): each concept this line unified has one implementation. These checks
// fail when a second copy appears outside the module that owns it (audit groups 13, 19, 22 and 24).
const root = fileURLToPath(new URL('../../', import.meta.url))
function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(join(root, dir))) {
    const path = join(dir, name)
    if (statSync(join(root, path)).isDirectory()) files(path, out)
    else if (/\.(ts|tsx|mts)$/.test(name)) out.push(path.replace(/\\/g, '/'))
  }
  return out
}
const read = (path: string) => readFileSync(join(root, path), 'utf8')
const where = (dir: string, pattern: RegExp, except: readonly string[] = []) =>
  files(dir).filter(path => !except.includes(path) && pattern.test(read(path)))
const self = relative(root, fileURLToPath(import.meta.url)).replace(/\\/g, '/')

test('seeded random numbers of the tests come from tests/fixtures/random.ts', () => {
  // tests/unit/ports-0450.spec.ts keeps the 0.44 recursion of content/kernel's displace as the reference for its loop;
  // the constant there is the kernel's own step, not a test's random numbers.
  expect(where('tests', /0x6d2b79f5|1664525/i, ['tests/fixtures/random.ts', self, 'tests/unit/runtime-0230.spec.ts', 'tests/unit/production-light.spec.ts', 'tests/unit/ports-0450.spec.ts'])).toEqual([])
  // The same sequences as the copies they replace.
  const own = (seed: number) => () => {seed = seed * 1664525 + 1013904223 >>> 0; return seed / 2 ** 32}
  const a = lcg(42), b = own(42)
  for (let i = 0; i < 1000; i++) expect(a()).toBe(b())
  expect(mulberry32(7)()).toBe(mulberry32(7)())
})

test('canvas doubles come from tests/fixtures/canvas.ts, servers of browser tests from tests/browser/server.ts', () => {
  expect(where('tests', /^\s*class (Recorded|Points|PathPoints) \{/m, ['tests/fixtures/canvas.ts', self])).toEqual([])
  expect(where('tests', /OffscreenCanvas: class/, ['tests/fixtures/canvas.ts', self])).toEqual([])
  // package.spec.ts previews a packed site with its own Vite config.
  expect(where('tests/browser', /\b(createServer|preview)\(/, ['tests/browser/server.ts', 'tests/browser/package.spec.ts'])).toEqual([])
})

test('map gestures are those of src/view/gestures.ts; mountMapView and PlanetCanvas do not listen themselves', () => {
  for (const path of ['src/view/index.ts', 'src/view/interact.ts', 'src/react/canvasInteraction.ts', 'src/react/PlanetCanvas.tsx'])
    expect(read(path), path).not.toMatch(/addEventListener\('(pointer|wheel|key)/)
})

test('a LocalizedText is read by localized / localizedOptional only; name standings have one table', () => {
  // content/placing.ts and content/registry.ts belong to other lines this release (docs/interact-0230.md).
  const reads = /=== 'zh' \? \w+(\.\w+)*\.zh : undefined\) \?\? /
  expect(where('src', reads, ['src/content/placing.ts', 'src/content/registry.ts'])).toEqual([])
  expect(where('src', /Coined by this site/, ['src/content/names.ts'])).toEqual([])
  expect(localized({en: 'Map', zh: '地图'}, 'zh')).toBe('地图')
  expect(localized({en: 'Map'}, 'zh')).toBe('Map')
  expect(localized(undefined)).toBe('')
  expect(localizedOptional(undefined, 'zh')).toBe(undefined)
  // Data without English at run time: the first text there is (as the React model components read it before).
  expect(localizedOptional({zh: '只有中文'} as never, 'en')).toBe('只有中文')
  expect(NAME_STANDING_LABELS.editorial.zh).toBe('本站自拟')
})
