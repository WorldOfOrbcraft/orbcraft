import {describe, expect, test} from 'bun:test'
// @ts-ignore JavaScript audit helper
import {assess, githubMaintenance, githubPackageRepository, goHistory, npmDependencies} from '../../scripts/dependency-activity.mjs'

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
  test('scopes GitHub evidence to a verified package directory', async () => {
    const calls: string[] = []
    const json = async (url: string) => {
      calls.push(url)
      return calls.length === 1
        ? {encoding: 'base64', content: Buffer.from(JSON.stringify({name: '@types/d3-geo'})).toString('base64')}
        : [{sha: 'a'.repeat(40), commit: {committer: {date: '2026-12-01T00:00:00Z'}}}]
    }
    const result = await githubMaintenance('@types/d3-geo', {url: 'git+https://github.com/DefinitelyTyped/DefinitelyTyped.git', directory: 'types/d3-geo'}, json, now)
    expect(result.status).toBe('recent-commit')
    expect(calls[0]).toContain('/contents/types/d3-geo/package.json')
    expect(new URL(calls[1]).searchParams.get('path')).toBe('types/d3-geo/')
    expect(assess({...base, dates: [base.date]}, now).status).toBe('unknown')
  })
  test('keeps unavailable, unverified and empty evidence distinct', async () => {
    const manifest = (name: string, workspaces?: string[]) => ({encoding: 'base64', content: Buffer.from(JSON.stringify({name, workspaces})).toString('base64')})
    const repo = {url: 'https://github.com/example/project.git'}
    await expect(githubMaintenance('wanted', repo, async () => manifest('other'), now)).rejects.toThrow('does not match')
    await expect(githubMaintenance('wanted', repo, async () => manifest('wanted', ['packages/*']), now)).rejects.toThrow('ambiguous')
    await expect(githubMaintenance('wanted', repo, async () => { throw Error('HTTP 403') }, now)).rejects.toThrow('HTTP 403')
    let count = 0
    expect((await githubMaintenance('wanted', repo, async () => ++count === 1 ? manifest('wanted') : [], now)).status).toBe('no-recent-commits')
    expect(() => githubPackageRepository({url: 'https://github.com/example/project', directory: '../other'})).toThrow()
    expect(() => githubPackageRepository('https://evil.example/example/project')).toThrow()
  })
})
