// 0.44 public-API types that sites used to cast around: the group key of dissolveRegions, siteContext for testing one
// site checker and the isLocalizedText guard. The type assertions are checked by `bun run check` (tsconfig.tests.json).
import {describe, expect, test} from 'bun:test'
import {mkdtempSync, mkdirSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {dissolveRegions, isLocalizedText, localized, type AttributeValue} from '../../src/content/index.ts'
import {SITE_CHECKERS, siteContext, type SiteContext} from '../../src/site/index.ts'

const square = (x: number, y: number) => ({type: 'Polygon' as const, coordinates: [[[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1], [x, y]]]})
const cells = {id: 'cells', title: {en: 'Cells'}, claims: [], regions: [
  {id: 'a1', name: {en: 'A1'}, geometry: square(0, 0)}, {id: 'a2', name: {en: 'A2'}, geometry: square(1, 0)},
  {id: 'b1', name: {en: 'B1'}, geometry: square(0, 1)}, {id: 'x', name: {en: 'X'}, geometry: square(5, 5)},
]}

describe('0.44 API types', () => {
  test('dissolveRegions passes the group key type to describe', () => {
    type Zone = 'alpha' | 'beta'
    const names: Record<Zone, string> = {alpha: 'Alpha', beta: 'Beta'}
    const zoneOf = (id: string): Zone | null => id[0] === 'a' ? 'alpha' : id[0] === 'b' ? 'beta' : null
    const seen: Zone[] = []
    const merged = dissolveRegions(cells, {
      group: region => zoneOf(region.id),
      // `group` is a Zone here, so the record is indexed without a cast.
      describe: (group, members) => { seen.push(group); return {id: group, name: {en: `${names[group]} (${members.length})`}} },
    })
    expect(seen.sort()).toEqual(['alpha', 'beta'])
    expect(merged.regions.map(r => r.name.en).sort()).toEqual(['Alpha (2)', 'Beta (1)'])
    // Plain string groups still infer string.
    const plain = dissolveRegions(cells, {group: region => region.id.slice(0, 1), describe: (group: string) => ({id: group})})
    expect(plain.regions.map(r => r.id).sort()).toEqual(['a', 'b', 'x'])
  })

  test('isLocalizedText narrows an attribute for localized', () => {
    const hint: AttributeValue | undefined = {en: 'Ford', zh: '渡口'} as AttributeValue
    expect(isLocalizedText(hint) ? localized(hint, 'zh') : '').toBe('渡口')
    for (const value of [{en: 'a'}, {zh: 'b'}, {en: 'a', zh: 'b', extra: 1}]) expect(isLocalizedText(value)).toBe(true)
    for (const value of [null, undefined, 'en', 3, [], [{en: 'a'}], {}, {en: 3}, {en: 'a', zh: null}, {name: 'x'}]) expect(isLocalizedText(value)).toBe(false)
  })

  test('siteContext is what runSiteChecks hands a checker', () => {
    const root = mkdtempSync(join(tmpdir(), 'site-context-'))
    try {
      writeFileSync(join(root, 'index.html'), '<!doctype html>')
      const before: SiteContext = siteContext({}, root)
      expect(before.root).toBe(root)
      expect(before.dist).toBe(join(root, 'dist'))
      expect(before.built).toBe(false)
      expect(before.read('index.html')).toBe('<!doctype html>')
      expect(before.read('missing.txt')).toBeNull()

      mkdirSync(join(root, 'out', 'assets'), {recursive: true})
      writeFileSync(join(root, 'out', 'index.html'), '<!doctype html>')
      writeFileSync(join(root, 'out', 'assets', 'app.js'), 'export {}')
      const after = siteContext({root: '/elsewhere', vercel: {outputDirectory: 'out'}}, root)
      expect(after.root).toBe(root)
      expect(after.built).toBe(true)
      expect(after.files().map(f => f.replaceAll('\\', '/')).sort()).toEqual(['/assets/app.js', '/index.html'])
      expect(siteContext({root}).root).toBe(root)
      // A single built-in checker runs on the context without a cast.
      const checker = SITE_CHECKERS[0]
      expect(Array.isArray(checker.run(after)) || typeof (checker.run(after) as Promise<unknown>).then === 'function').toBe(true)
    } finally { rmSync(root, {recursive: true, force: true}) }
  })
})
