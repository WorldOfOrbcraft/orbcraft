import {describe, expect, test} from 'bun:test'
import {spawnSync} from 'node:child_process'
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {interactionsByPage, interactionsFor} from '../../src/perf/steps'
import {measureSite} from '../../src/site/perf'

// 0.27.0 lib-perf-0270 (docs/perf-0270.md): perf.interactions by page, in measureSite and orbcraft-phone-perf --site.

const root = fileURLToPath(new URL('../../', import.meta.url))
const wheel = {kind: 'wheel' as const, deltaY: -100}

describe('interactionsFor: the steps one page takes', () => {
  test('without page keys every page takes the same, as before 0.27.0', () => {
    expect(interactionsFor(undefined, '/')).toBeNull()
    expect(interactionsFor(false, '/')).toBeNull()
    expect(interactionsFor(true, '/a')).toEqual({})
    expect(interactionsFor([wheel], '/a')).toEqual({steps: [wheel]})
    const spec = {map: 'svg', steps: [wheel], settleMs: 10}
    expect(interactionsFor(spec, '/a')).toBe(spec)
    expect(interactionsByPage(spec)).toBe(false)
    expect(interactionsByPage([wheel])).toBe(false)
    expect(interactionsByPage(true)).toBe(false)
  })
  test('by page: the page\'s own path, then the most literal pattern, then *; none matching is none', () => {
    const config = {
      '/': {map: 'canvas', steps: [wheel]},
      '/entries/*': false as const,
      '/entries/hero': [wheel],
      '/timeline': null,
      '*': true,
    }
    expect(interactionsByPage(config)).toBe(true)
    expect(interactionsFor(config, '/')).toEqual({map: 'canvas', steps: [wheel]})
    expect(interactionsFor(config, '/entries/zz')).toBeNull()
    expect(interactionsFor(config, '/entries/hero')).toEqual({steps: [wheel]})
    expect(interactionsFor(config, '/timeline')).toBeNull()
    expect(interactionsFor(config, '/about')).toEqual({})
    const without = {'/': true as const, '/a/*': [wheel], '/a/b/*': false as const}
    expect(interactionsFor(without, '/a/b/c')).toBeNull()
    expect(interactionsFor(without, '/a/x/y')).toEqual({steps: [wheel]})
    expect(interactionsFor(without, '/other')).toBeNull()
  })
  test('a query or fragment is tried without; `map` and `settleMs` beside the keys are defaults', () => {
    const config = {map: '.map', settleMs: 50, '/': {steps: [wheel]}, '/x': {map: 'canvas', settleMs: 5, steps: [wheel]}}
    expect(interactionsFor(config, '/?lang=zh')).toEqual({map: '.map', settleMs: 50, steps: [wheel]})
    expect(interactionsFor(config, '/x#top')).toEqual({map: 'canvas', settleMs: 5, steps: [wheel]})
    expect(interactionsFor(config, '/y')).toBeNull()
  })
  test('pattern characters other than * are literal', () => {
    expect(interactionsFor({'/a.b': true, '/c+(d)': [wheel]}, '/axb')).toBeNull()
    expect(interactionsFor({'/a.b': true, '/c+(d)': [wheel]}, '/a.b')).toEqual({})
    expect(interactionsFor({'/a.b': true, '/c+(d)': [wheel]}, '/c+(d)')).toEqual({steps: [wheel]})
  })
})

const page = (body: string) => `<!doctype html><body style="margin:0">${body}<script>performance.mark('first-frame')</script>`
const mapPage = `<!doctype html><body style="margin:0"><canvas width="300" height="200" style="width:300px;height:200px"></canvas><script>
  const g = document.querySelector('canvas').getContext('2d'); let x = 0
  const draw = () => { g.fillStyle = '#123'; g.fillRect(0, 0, 300, 200); g.fillStyle = '#fc0'; g.fillRect(x % 250, 80, 40, 40) }
  draw(); performance.mark('first-frame'); addEventListener('wheel', () => { x += 50; draw() })</script>`

describe('perf.interactions by page', () => {
  test('measureSite and orbcraft-phone-perf --site time the map page and leave the text pages alone', async () => {
    mkdirSync(join(root, '.local'), {recursive: true})
    const dir = mkdtempSync(join(root, '.local', 'perf27-'))
    try {
      mkdirSync(join(dir, 'dist', 'entries'), {recursive: true})
      writeFileSync(join(dir, 'dist', 'index.html'), mapPage)
      writeFileSync(join(dir, 'dist', 'timeline.html'), page('<p>timeline</p>'))
      writeFileSync(join(dir, 'dist', 'entries', 'a.html'), page('<p>entry a</p>'))
      const byPage = {'/': {map: 'canvas', steps: [wheel], settleMs: 50}, '/entries/*': false as const}
      const pages = ['/', '/timeline', '/entries/a']

      // The same steps on every page, as before 0.27.0: the pages without a canvas fail.
      const before = await measureSite({dist: join(dir, 'dist'), vercel: {cleanUrls: true}, pages, runs: 1, preset: 'none', mark: 'first-frame', settleMs: 50, budgets: {interaction: 100000}, interactions: {map: 'canvas', steps: [wheel], settleMs: 50}})
      expect(before.measures.map(row => row.interactions?.map(step => step.failed))).toEqual([[0], [1], [1]])
      expect(before.ok).toBe(false)

      const report = await measureSite({dist: join(dir, 'dist'), vercel: {cleanUrls: true}, pages, runs: 1, preset: 'none', mark: 'first-frame', settleMs: 50, budgets: {interaction: 100000}, interactions: byPage})
      expect(report.measures.map(row => row.interactions?.map(step => step.name))).toEqual([['wheel -100'], undefined, undefined])
      expect(report.measures[0].interactions![0].failed).toBe(0)
      expect(report.issues).toEqual([])
      expect(report.ok).toBe(true)

      // `/timeline` matches no key: it takes none; the catch-all gives it the defaults and fails there, as a page with a
      // missing map should.
      const all = await measureSite({dist: join(dir, 'dist'), vercel: {cleanUrls: true}, pages: ['/timeline'], runs: 1, preset: 'none', mark: 'first-frame', settleMs: 50, interactions: {...byPage, '*': {map: 'canvas', steps: [wheel], settleMs: 50}}})
      expect(all.measures[0].interactions?.[0]).toMatchObject({failed: 1, error: 'no visible canvas'})

      writeFileSync(join(dir, 'site.config.mjs'), `export default {deploy: false, perf: {pages: ${JSON.stringify(pages)}, runs: 1, preset: 'none', mark: 'first-frame', interactions: ${JSON.stringify(byPage)}}}\n`)
      const run = (...extra: string[]) => spawnSync('node', [join(root, 'scripts', 'phone-perf.mjs'), '--site', join(dir, 'site.config.mjs'), '--settle', '50', ...extra], {encoding: 'utf8', timeout: 90000})
      const rows = (out: string) => out.trim().split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line))
      const out = run()
      expect(out.status).toBe(0)
      expect(rows(out.stdout).map(row => [row.page, row.failed, row.interactions?.map((step: {name: string; failed: number}) => [step.name, step.failed])]))
        .toEqual([['/', 0, [['wheel -100', 0]]], ['/timeline', 0, undefined], ['/entries/a', 0, undefined]])
      // `--interact default` keeps the block's own steps, page by page.
      const kept = run('--interact', 'default')
      expect(rows(kept.stdout).map(row => row.interactions?.map((step: {name: string}) => step.name))).toEqual([['wheel -100'], undefined, undefined])
      // A by-page JSON on the command line.
      const given = run('--pages', '/timeline,/', '--interact', JSON.stringify({'/': [wheel], '*': false}), '--map', 'canvas')
      expect(rows(given.stdout).map(row => [row.page, row.interactions?.map((step: {name: string}) => step.name)])).toEqual([['/timeline', undefined], ['/', ['wheel -100']]])
    } finally { rmSync(dir, {recursive: true, force: true}) }
  }, 180000)
})
