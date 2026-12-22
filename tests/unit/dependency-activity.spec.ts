import {describe, expect, test} from 'bun:test'
// @ts-ignore JavaScript audit helper
import {assess, goHistory, npmDependencies} from '../../scripts/dependency-activity.mjs'

describe('dependency activity evidence', () => {
  const now = Date.parse('2026-12-22T00:00:00Z')
  const base = {version: '1.0.0', date: '2026-12-01', dates: ['2026-12-01', '2025-12-01']}
  test('Go release samples exclude duplicates, latest and prereleases',()=>{
    expect(goHistory('v0.9.0\nv0.11.0 v0.8.0 v0.9.0 v0.10.0 v0.12.0-rc1 v0.7.0','v0.11.0'))
      .toEqual(['v0.10.0','v0.9.0','v0.8.0'])
  })
  test('includes every npm dependency section and deduplicates', () => {
    expect(npmDependencies({dependencies: {a: '*'}, devDependencies: {b: '*'}, peerDependencies: {c: '*'}, optionalDependencies: {d: '*', a: '*'}}).sort()).toEqual(['a', 'b', 'c', 'd'])
  })
  test('distinguishes continuity, uncertain history and deprecation', () => {
    expect(assess(base, now).status).toBe('recent')
    expect(assess({...base, dates: [base.date]}, now).status).toBe('unknown')
    expect(assess({...base, historyAvailable: false}, now).status).toBe('unknown')
    expect(assess({...base, deprecated: 'use another package'}, now).status).toBe('review')
    expect(assess({...base, date: '2024-01-01'}, now).status).toBe('review')
    expect(() => assess({...base, date: 'bad'}, now)).toThrow()
  })
})
