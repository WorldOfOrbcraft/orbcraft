import {describe, expect, test} from 'bun:test'
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import {createServer} from 'node:net'
import {fictionalTimeSystem, formatInCalendar, gregorianCalendar} from '../../src/content/calendar'
import {facetCounts, facetFilter, facetOptions, facetRefs, fieldFacet, parseSearchFacets, searchFacetsOf, searchFacetsOfItems} from '../../src/content/searchFacets'
import {findSource, formatSourcePointer, sourceLabel} from '../../src/content/model'
import {eclipticToEquatorial, equatorialToEcliptic, meanObliquity, meanObliquityArcseconds, OBLIQUITY_IAU1976, OBLIQUITY_IAU2006, centuriesSinceJ2000} from '../../src/geodesy/obliquity'
import {expectNow, runSmokeSteps, type FlowPage} from '../../src/site/flow'
import {freePort, isUnsafePort, parseExcludedPortRanges, portProblem, setReservedPortRanges, UNSAFE_PORTS} from '../../src/site/ports'
import {serveStatic} from '../../src/site/serve'
import {measureLighthouse} from '../../src/site/lighthouse'
import {runSmoke} from '../../src/site/smoke'
import {createElement as h} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {datingConfidenceLabel} from '../../src/content/names'
import {Datings} from '../../src/react/content/Datings.tsx'
import {EvidenceList} from '../../src/react/content/EvidenceList.tsx'
import {EventLedger} from '../../src/react/content/EventLedger.tsx'
import {NameCard} from '../../src/react/model/NameCard.tsx'
import type {Calendar, Claim, ContentEvent, SourceRecord} from '../../src/content/types'

// 0.26.0 lib-site (docs/site-0260.md): ports that browsers accept, smoke flows, short source names, year templates,
// facet options over any items, and the obliquity constants.
const root = fileURLToPath(new URL('../../', import.meta.url))

describe('ports', () => {
  test('the browsers\' unsafe ports are refused, the lists have no duplicates and ascend', () => {
    for (const port of [6669, 6665, 6000, 10080, 4190, 5060, 1, 22, 2049]) expect(isUnsafePort(port)).toBe(true)
    for (const port of [3000, 4173, 5173, 8080, 49152]) expect(isUnsafePort(port)).toBe(false)
    expect([...UNSAFE_PORTS]).toEqual([...new Set(UNSAFE_PORTS)].sort((a, b) => a - b))
  })
  test('netsh output of any language is read as ranges; a range is a problem of its own kind', () => {
    const out = `\nProtocol tcp Port Exclusion Ranges\n\nStart Port    End Port\n----------    --------\n      1433        1433\n      4310        4312     *\n     49752       49851\n\n* - Administered port exclusions.\n`
    expect(parseExcludedPortRanges(out)).toEqual([[1433, 1433], [4310, 4312], [49752, 49851]])
    const ranges = parseExcludedPortRanges(out)
    expect(portProblem(4311, ranges)).toBe('reserved')
    expect(portProblem(6669, ranges)).toBe('unsafe')
    expect(portProblem(4313, ranges)).toBeNull()
  })
  test('freePort skips what is refused and says why when nothing is left', async () => {
    setReservedPortRanges([])
    try {
      expect(isUnsafePort(await freePort())).toBe(false)
      setReservedPortRanges([[1, 65535]])
      await expect(freePort({attempts: 3})).rejects.toThrow(/no port that browsers accept in 3 tries/)
    } finally { setReservedPortRanges(null) }
  })
  test('serveStatic on port 0 listens on a port browsers accept', async () => {
    mkdirSync(join(root, '.local'), {recursive: true})
    const dir = mkdtempSync(join(root, '.local', 'site26-ports-'))
    try {
      writeFileSync(join(dir, 'index.html'), 'ok')
      const served = await serveStatic(dir)
      try { expect(isUnsafePort(served.port)).toBe(false); expect((await fetch(served.origin)).status).toBe(200) } finally { await served.close() }
      // A port that was asked for is used as asked, even a refused one is the caller's choice.
      const probe = createServer(); await new Promise<void>(done => probe.listen(0, '127.0.0.1', () => done()))
      const taken = (probe.address() as {port: number}).port
      await new Promise<void>(done => probe.close(() => done()))
      const again = await serveStatic(dir, {port: taken})
      try { expect(again.port).toBe(taken) } finally { await again.close() }
    } finally { rmSync(dir, {recursive: true, force: true}) }
  })
})

/** A page of the test's own: records what steps did. */
function fakePage(state: {url?: string; title?: string; values?: Record<string, string>; texts?: Record<string, string>; log?: string[]} = {}): FlowPage {
  const log = state.log ?? []
  const locator = (key: string): ReturnType<FlowPage['locator']> => {
    const self: ReturnType<FlowPage['locator']> = {
      first: () => self, nth: () => self,
      click: async () => { log.push(`click ${key}`) }, hover: async () => {}, focus: async () => {},
      fill: async (value: string) => { log.push(`fill ${key}=${value}`); state.values = {...state.values, [key]: value} },
      press: async (k: string) => { log.push(`press ${key} ${k}`) },
      selectOption: async (value: string) => { log.push(`select ${key}=${value}`); state.values = {...state.values, [key]: value} },
      waitFor: async () => { if (key === 'missing') throw new Error('Timeout 5ms exceeded waiting for missing') },
      count: async () => key === 'li' ? 3 : 1, isVisible: async () => key !== 'missing',
      inputValue: async () => state.values?.[key] ?? '', textContent: async () => state.texts?.[key] ?? '',
      getAttribute: async (name: string) => name === 'aria-pressed' ? 'true' : null,
    }
    return self
  }
  return {
    locator, getByRole: (role, o) => locator(`${role}:${String(o?.name ?? '')}`), getByLabel: label => locator(`label:${String(label)}`), getByText: text => locator(`text:${String(text)}`), getByTestId: id => locator(`id:${id}`),
    url: () => state.url ?? 'http://x/en?q=a', title: async () => state.title ?? 'Home', goto: async () => {}, reload: async () => { log.push('reload') }, waitForURL: async () => {}, waitForLoadState: async () => {},
    keyboard: {press: async (k: string) => { log.push(`key ${k}`) }}, evaluate: (async (fn: (a: unknown) => unknown, arg: unknown) => fn.length ? 0 : 0 && arg) as FlowPage['evaluate'], waitForTimeout: async () => {},
  }
}
const visit = {url: 'http://x/', viewport: 'desktop', timeoutMs: 100, path: '/', origin: 'http://x'}

describe('smoke flows (steps)', () => {
  test('steps run in order with their names; the first failure ends the flow and the rest are skipped', async () => {
    const log: string[] = []
    const page = fakePage({log, values: {}, texts: {h1: 'Ocean'}})
    const results = await runSmokeSteps(page, [
      {kind: 'fill', target: {role: 'searchbox', name: 'Search the atlas'}, value: 'pc_ocean'},
      {kind: 'press', target: {role: 'searchbox', name: 'Search the atlas'}, key: 'Enter'},
      {kind: 'press', key: '+'},
      {kind: 'expect', target: 'h1', text: 'Ocean', url: 'q=a', notTitle: /^Entry unavailable/},
      {kind: 'expect', target: 'li', count: {min: 2}},
      {kind: 'wait', target: 'missing', name: 'the card'},
      {kind: 'click', target: 'button'},
    ], visit)
    expect(log).toEqual(['fill searchbox:Search the atlas=pc_ocean', 'press searchbox:Search the atlas Enter', 'key +'])
    expect(results.map(r => [r.name, r.ok, !!r.skipped])).toEqual([
      ['fill role searchbox "Search the atlas"', true, false], ['press Enter on role searchbox "Search the atlas"', true, false], ['press +', true, false],
      ['expect', true, false], ['expect', true, false], ['the card', false, false], ['click button', false, true]])
    expect(results[5].error).toMatch(/missing/)
  })
  test('viewports limit a step; an expectation polls and then says what did not hold', async () => {
    const results = await runSmokeSteps(fakePage(), [{kind: 'click', target: 'a', viewports: ['phone']}, {kind: 'expect', target: 'input', value: 'x', timeoutMs: 30}], visit)
    expect(results[0].skipped).toBe(true)
    expect(results[1].ok).toBe(false)
    expect(results[1].error).toMatch(/input has the value "", not "x" \(after 30 ms\)/)
    await expect(expectNow(fakePage({title: 'Entry unavailable'}), {notTitle: /^Entry unavailable/}, 20)).rejects.toThrow(/the title "Entry unavailable" has/)
    await expect(expectNow(fakePage(), {target: 'button', attribute: {name: 'aria-pressed', value: 'true'}, visible: true})).resolves.toBeUndefined()
  })
})

describe('runSmoke in a browser: steps, title, heading, skip', () => {
  const html = `<!doctype html><title>Atlas</title><body><main><h1>Home</h1><input aria-label="Search" id="q"><button id="go">Go</button><p id="out"></p></main><script>
    const q = document.getElementById('q')
    document.getElementById('go').onclick = () => { history.replaceState(null, '', '/?q=' + q.value); document.getElementById('out').textContent = 'found ' + q.value }
  </script>`
  test('a route\'s steps are timed; one that fails is a problem with its name; heading and title check the page', async () => {
    mkdirSync(join(root, '.local'), {recursive: true})
    const dir = mkdtempSync(join(root, '.local', 'site26-smoke-'))
    try {
      writeFileSync(join(dir, 'index.html'), html)
      const options = {dir, serve: 'static' as const, timeoutMs: 8000, settleMs: 0, viewports: {desktop: {width: 500, height: 400}}, skipWithoutBrowser: true}
      const report = await runSmoke({...options, routes: [
        {path: '/', title: {has: 'Atlas', not: /^Entry unavailable/}, heading: true, steps: [
          {kind: 'fill', target: {label: 'Search'}, value: 'ocean'}, {kind: 'click', target: {role: 'button', name: 'Go'}},
          {kind: 'expect', target: '#out', text: 'found ocean', url: 'q=ocean'}, {kind: 'reload'}, {kind: 'expect', target: '#q', value: '', timeoutMs: 500}]},
        {path: '/', name: 'broken', steps: [{kind: 'click', target: '#nothing', timeoutMs: 300, name: 'the missing button'}, {kind: 'click', target: '#go'}]},
      ]})
      if (report.skipped) return
      expect(report.pages[0].problems).toEqual([])
      expect(report.pages[0].steps!.map(step => step.ok)).toEqual([true, true, true, true, true])
      expect(report.pages[1].problems).toEqual([expect.stringMatching(/^step "the missing button": /)])
      expect(report.pages[1].steps!.map(step => [step.ok, !!step.skipped])).toEqual([[false, false], [false, true]])
      const bad = await runSmoke({...options, routes: [{path: '/', title: {not: 'Atlas'}}]})
      expect(bad.problems[0]).toMatch(/title: .*the title "Atlas" has "Atlas"/)
    } finally { rmSync(dir, {recursive: true, force: true}) }
  }, 60000)
  test('skipWithoutBrowser resolves with skipped when no Chromium starts', async () => {
    const report = await runSmoke({origin: 'http://127.0.0.1:9', routes: ['/'], skipWithoutBrowser: true, perf: {launchBrowser: async () => { throw new Error('No Chromium found') }, closeBrowser: async () => ({closed: true, killed: false})}})
    expect(report).toMatchObject({ok: true, skipped: 'No Chromium found', pages: []})
    await expect(runSmoke({origin: 'http://127.0.0.1:9', routes: ['/'], perf: {launchBrowser: async () => { throw new Error('No Chromium found') }, closeBrowser: async () => ({closed: true, killed: false})}})).rejects.toThrow(/No Chromium/)
  })
})

describe('orbcraft-phone-perf --site reads the configuration\'s perf block', () => {
  test('pages, runs, preset, mark and the steps come from site.config; --interact default keeps its steps', async () => {
    mkdirSync(join(root, '.local'), {recursive: true})
    const dir = mkdtempSync(join(root, '.local', 'site26-perf-'))
    try {
      mkdirSync(join(dir, 'dist'))
      writeFileSync(join(dir, 'dist', 'index.html'), `<!doctype html><body style="margin:0"><a href="/two">two</a><canvas width="300" height="200" style="width:300px;height:200px"></canvas><script>
        const g = document.querySelector('canvas').getContext('2d'); let x = 0
        const draw = () => { g.fillStyle = '#123'; g.fillRect(0, 0, 300, 200); g.fillStyle = '#fc0'; g.fillRect(x % 250, 80, 40, 40) }
        draw(); performance.mark('first-frame'); addEventListener('wheel', () => { x += 50; draw() })</script>`)
      writeFileSync(join(dir, 'dist', 'two.html'), '<!doctype html><p>two</p><script>performance.mark("first-frame")</script>')
      writeFileSync(join(dir, 'site.config.mjs'), `export default {deploy: false, perf: {pages: ['/', '/two'], runs: 1, preset: 'none', mark: 'first-frame', interactions: {map: 'canvas', steps: [{kind: 'wheel', deltaY: -100}], settleMs: 50}}}\n`)
      const run = (...extra: string[]) => spawnSync('node', [join(root, 'scripts', 'phone-perf.mjs'), '--site', join(dir, 'site.config.mjs'), '--settle', '50', ...extra], {encoding: 'utf8', timeout: 90000})
      const out = run()
      const rows = out.stdout.trim().split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line))
      expect(rows.map(row => [row.page, row.runs, row.preset, row.markName])).toEqual([['/', 1, 'none', 'first-frame'], ['/two', 1, 'none', 'first-frame']])
      expect(rows[0].interactions.map((step: {name: string}) => step.name)).toEqual(['wheel -100'])
      const only = run('--pages', '/two', '--interact', 'default')
      const second = only.stdout.trim().split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line))
      expect(second.map(row => row.page)).toEqual(['/two'])
      expect(second[0].interactions.map((step: {name: string}) => step.name)).toEqual(['wheel -100'])
    } finally { rmSync(dir, {recursive: true, force: true}) }
  }, 120000)
})

describe('short source names', () => {
  const sources: SourceRecord[] = [
    {id: 'a', title: 'The Complete Archive of Fate and Other Records, Third Revised Edition', short: {en: 'Archive of Fate', zh: '命运档案'}},
    {id: 'b', title: 'Rune Lore Handbook', short: 'RLH'}, {id: 'c', title: 'Plain Book'}]
  test('the short name in the language, the full title when there is none or when asked', () => {
    expect(sourceLabel(sources[0], 'en')).toBe('Archive of Fate')
    expect(sourceLabel(sources[0], 'zh')).toBe('命运档案')
    expect(sourceLabel({title: 'T', short: {en: 'S'}}, 'zh')).toBe('S')
    expect(sourceLabel(sources[1], 'zh')).toBe('RLH')
    expect(sourceLabel(sources[2], 'en')).toBe('Plain Book')
    expect(sourceLabel(sources[0], 'en', {short: false})).toStartWith('The Complete Archive')
    expect(sourceLabel(undefined, 'en', {fallback: 'zz'})).toBe('zz')
    expect(findSource(new Map(sources.map(s => [s.id, s])), 'b')).toBe(sources[1])
  })
  test('formatSourcePointer uses it by default, in both languages', () => {
    const pointer = {source: 'a', locator: {kind: 'page' as const, page: '12'}}
    expect(formatSourcePointer(pointer, {sources, language: 'en'})).toStartWith('Archive of Fate, ')
    expect(formatSourcePointer(pointer, {sources, language: 'zh'})).toStartWith('命运档案，')
    expect(formatSourcePointer(pointer, {sources, short: false})).toStartWith('The Complete Archive')
    expect(formatSourcePointer({source: 'zzz'}, {sources})).toBe('zzz')
  })
})

describe('short source names in components, renderSource, the ledger\'s kind filter', () => {
  const sources: SourceRecord[] = [{id: 'a', title: 'The Complete Archive of Fate, Third Edition', short: {en: 'Archive of Fate', zh: '命运档案'}}]
  const claim: Claim = {id: 'c', subject: 'x', statement: {en: 'S'}, nature: 'editorial', confidence: 'high', links: [{sourceId: 'a', relation: 'supports', locator: 'ch. 2'}]}
  test('NameCard and EvidenceList show the short name with the title as tooltip; false shows the title', () => {
    const entity = {ref: 'x', type: 'place', name: {en: 'X'}, cites: [{source: 'a', locator: 'p. 4'}]}
    const card = renderToStaticMarkup(h(NameCard, {entity, sources, language: 'zh'}))
    expect(card).toContain('<span class="oc-source-short" title="The Complete Archive of Fate, Third Edition">命运档案</span>，')
    expect(renderToStaticMarkup(h(NameCard, {entity, sources, shortSources: false}))).toContain('The Complete Archive of Fate, Third Edition, ')
    const index = {claims: new Map([['c', claim]]), sources: new Map(sources.map(s => [s.id, s]))} as never
    const list = renderToStaticMarkup(h(EvidenceList, {claimIds: ['c'], index}))
    expect(list).toContain('<span title="The Complete Archive of Fate, Third Edition">Archive of Fate</span>')
    expect(renderToStaticMarkup(h(EvidenceList, {claimIds: ['c'], index, shortSources: false}))).toContain('<span>The Complete Archive of Fate, Third Edition</span>')
    const custom = renderToStaticMarkup(h(EvidenceList, {claimIds: ['c'], index, renderSource: (source, link, label) => h('cite', null, `${label} / ${source?.id} / ${link.sourceId}`)}))
    expect(custom).toContain('<cite>Archive of Fate / a / a</cite>')
  })
  test('EventLedger kindFilter lists the kinds, picks narrow the list, and the registry words them', () => {
    const event = (id: string, kind: string): ContentEvent => ({id, ref: id, kind, title: {en: id}, time: {older: 10, younger: 5, basis: 'historical', display: 'BCE/CE'}} as never)
    const events = [event('e1', 'war'), event('e2', 'treaty'), event('e3', 'war')]
    const plain = renderToStaticMarkup(h(EventLedger, {events, kindFilter: {labels: {war: 'Wars', treaty: {en: 'Treaties'}}}}))
    expect(plain).toContain('data-kind="war" aria-pressed="false">Wars</button>')
    expect(plain).toContain('>Treaties</button>')
    expect(['e1', 'e2', 'e3'].every(id => plain.includes(`>${id}</button>`))).toBe(true)
    const picked = renderToStaticMarkup(h(EventLedger, {events, kindFilter: true, initialPickedKinds: ['treaty']}))
    expect(picked).toContain('>e2</button>')
    expect(picked).not.toContain('>e1</button>')
    expect(picked).toContain('data-kind="treaty" aria-pressed="true"')
    expect(renderToStaticMarkup(h(EventLedger, {events, initialPickedKinds: ['treaty']}))).toContain('>e1</button>')
  })
})

describe('dating confidence', () => {
  test('the built-in levels read in both languages, a profile rewords or adds one, Datings shows it', () => {
    expect(datingConfidenceLabel('firm', 'zh')).toBe('确定')
    expect(datingConfidenceLabel('conventional', 'zh')).toBe('通常说法')
    expect(datingConfidenceLabel('approximate', 'en')).toBe('Approximate')
    expect(datingConfidenceLabel('unknown-level')).toBe('unknown-level')
    const registry = {relabel: {datingConfidences: {firm: {zh: '确凿'}, folk: {en: 'Folk reckoning', zh: '民间算法'}}}}
    expect(datingConfidenceLabel('firm', 'zh', registry)).toBe('确凿')
    expect(datingConfidenceLabel('firm', 'en', registry)).toBe('Firm')
    expect(datingConfidenceLabel('folk', 'zh', registry)).toBe('民间算法')
    const time = {older: 30, younger: 30, basis: 'historical', display: 'BCE/CE'} as never
    const markup = renderToStaticMarkup(h(Datings, {time, language: 'zh', registry, datings: [{id: 'd', label: {en: 'Edition', zh: '版本'}, time, claims: [], confidence: 'firm'}]}))
    expect(markup).toContain('<small class="oc-datings-confidence" data-confidence="firm">确凿</small>')
    expect(renderToStaticMarkup(h(Datings, {time, datings: [{id: 'd', label: {en: 'E'}, time, claims: []}]}))).not.toContain('oc-datings-confidence')
  })
})

describe('year templates', () => {
  const as = fictionalTimeSystem('as', {en: 'AS'}, {id: 'as', label: {en: 'Age of Sail'}, era: {en: 'AS', zh: 'AS'}, eraBefore: {en: 'BAS', zh: 'BAS'}, epochOffset: 1000, grouping: false, yearFormat: {zh: '{year} {era}'}})
  test('Chinese word order is the template\'s; English and the default keep theirs', () => {
    const calendar = as.calendars[0] as Extract<Calendar, {kind: 'year-count'}>
    expect(formatInCalendar(calendar, 0, 'zh')).toBe('1000 AS')
    expect(formatInCalendar(calendar, 0, 'en')).toBe('1000 AS')
    expect(formatInCalendar(calendar, 1500, 'zh')).toBe('500 BAS')
    const plain = {...calendar, yearFormat: undefined}
    expect(formatInCalendar(plain, 0, 'zh')).toBe('AS 1000 年')
    expect(formatInCalendar({...calendar, yearFormat: {zh: '{era}{year}年', en: '{era} {year}'}}, 0, 'zh')).toBe('AS1000年')
    expect(formatInCalendar({...calendar, yearFormat: {en: '{era} {year}'}}, 0, 'en')).toBe('AS 1000')
    expect(formatInCalendar(gregorianCalendar, 1950 - 2000, 'zh')).toBe('公元 2,000 年')
  })
})

describe('facet options and tables over any items', () => {
  const entries = [{id: 'x', basis: 'attested', nature: 'editorial'}, {id: 'y', basis: 'inferred', nature: 'editorial'}, {id: 'z', basis: 'attested', nature: 'illustrative'}, {id: 'w'}]
  const table = searchFacetsOfItems(entries, e => `entities/${e.id}`, {placement: e => e.basis, nature: e => e.nature})
  test('a flat index gives the same table as a pack, and filters, counts and options read it', () => {
    expect(table.refs).toEqual(['entities/x', 'entities/y', 'entities/z'])
    expect(table.facets.placement).toEqual({attested: [0, 2], inferred: [1]})
    const refs = entries.map(e => `entities/${e.id}`)
    const keep = facetFilter(table, refs, {placement: ['attested'], nature: ['editorial']})!
    expect(refs.map((_, i) => keep(i))).toEqual([true, false, false, false])
    expect(facetCounts(table).nature).toEqual({editorial: 2, illustrative: 1})
    const options = facetOptions(table, {language: 'zh'})
    expect(options.filter(o => o.facet === 'nature').map(o => [o.value, o.label, o.count])).toEqual([['editorial', expect.any(String), 2], ['illustrative', expect.any(String), 1]])
    expect(options.find(o => o.value === 'editorial')!.label).not.toBe('editorial')
    expect(facetOptions(table, {only: ['placement'], counts: facetCounts(table, ['entities/y'])}).map(o => [o.value, o.count])).toEqual([['inferred', 1]])
    expect(facetOptions(table, {only: ['placement'], counts: facetCounts(table, ['entities/y']), zero: true}).map(o => o.value)).toEqual(['inferred', 'attested'])
    expect(facetOptions(table, {only: ['nature'], labels: {nature: v => v.toUpperCase()}})[0].label).toBe('EDITORIAL')
  })
  test('a pack\'s table survives JSON and is checked on the way in', () => {
    const pack = {entities: [{ref: 'entities/a', names: [{verification: 'verified', claims: []}], places: [{placement: {basis: 'surveyed'}}]}], claims: []} as never
    const made = searchFacetsOf(pack)
    expect(parseSearchFacets(JSON.stringify(made))).toEqual(made)
    expect(() => parseSearchFacets({format: 'other'})).toThrow(RangeError)
    expect(() => parseSearchFacets({...made, facets: {x: {y: [9]}}})).toThrow(/outside the 1 refs/)
    expect(facetOptions(made, {only: ['placement', 'verification']}).map(o => o.facet)).toEqual(['placement', 'verification'])
  })
})

describe('facets over fields of the site\'s own', () => {
  const pack = {entities: [
    {ref: 'e/a', checks: ['page 12 unclear', ''], placement: {precision: 'town'}, notes: {verification: 'pending'}, places: [{placement: {basis: 'surveyed'}}]},
    {ref: 'e/b', checks: [], placement: {precision: 'country', basis: 'inferred'}, notes: {verification: 'done'}},
    {ref: 'e/c'}], events: [{ref: 'v/1', checks: 'one check'}], claims: [], regionLayers: [{id: 'l', regions: [{id: 'r', checks: ['x']}]}]} as never
  test('a dot path or a function, with present, missing, map and the kinds it covers', () => {
    const table = searchFacetsOf(pack, [
      fieldFacet('checks', 'checks', {present: 'open', missing: 'none'}),
      fieldFacet('verification', 'notes.verification', {on: ['entity'], map: {pending: 'to-check'}}),
      fieldFacet('basis', (item, kind) => kind === 'entity' ? (item as {placement?: {basis?: string}}).placement?.basis ?? 'unstated' : undefined, {on: ['entity']}),
      fieldFacet('precision', 'placement.precision', {map: value => value === 'town' ? undefined : value}),
    ])
    const refs = (facet: string, value: string) => facetRefs(table, facet, value)
    expect(refs('checks', 'open')).toEqual(['e/a', 'v/1', 'regionLayers/l/r'])
    expect(refs('checks', 'none')).toEqual(['e/b', 'e/c', 'regionLayers/l'])
    expect(refs('verification', 'to-check')).toEqual(['e/a'])
    expect(refs('verification', 'done')).toEqual(['e/b'])
    expect(refs('basis', 'unstated')).toEqual(['e/a', 'e/c'])
    expect(refs('basis', 'inferred')).toEqual(['e/b'])
    expect(table.facets.precision).toEqual({country: [expect.any(Number)]})
    // The same table filters and labels as the built-in ones (an unknown facet is worded by its values).
    const keep = facetFilter(table, ['e/a', 'e/b', 'e/c'], {checks: ['open']})!
    expect([0, 1, 2].map(i => keep(i))).toEqual([true, false, false])
    expect(facetOptions(table, {only: ['checks']}).map(o => [o.value, o.count])).toEqual([['none', 3], ['open', 3]])
  })
})

describe('measureLighthouse', () => {
  const closed: unknown[] = []
  const perf = {launchBrowser: async (_path?: string, o?: {debugPort?: boolean}) => ({debug: o?.debugPort}), browserDebugPort: (b: unknown) => (b as {debug?: boolean}).debug ? 9333 : undefined, closeBrowser: async (b: unknown) => { closed.push(b); return {closed: true, killed: false} }}
  const result = (score: number, lcp: number) => ({lhr: {lighthouseVersion: '13.0.0', categories: {performance: {score}, seo: {score: 1}}, audits: {'largest-contentful-paint': {numericValue: lcp}, 'first-contentful-paint': {numericValue: 900.4}, 'total-blocking-time': {numericValue: 10}, 'cumulative-layout-shift': {numericValue: 0.02}, 'speed-index': {numericValue: 1500}, 'total-byte-weight': {numericValue: 123456}}, runWarnings: ['slow']}})
  test('medians of the runs, the port of the browser it started, low scores and failed runs as issues, the browser closed', async () => {
    const calls: {url: string; flags: Record<string, unknown>}[] = []
    const scores = [0.9, 0.5, 0.7]
    const report = await measureLighthouse({origin: 'http://127.0.0.1:9/', pages: ['/', '/about'], runs: 3, categories: ['performance', 'seo'], minScores: {performance: 0.8}, perf: perf as never,
      lighthouse: async (url, flags) => { calls.push({url, flags}); if (url.endsWith('/about') && calls.length > 4) throw new Error('NO_FCP'); return result(scores[(calls.length - 1) % 3], 2000 + calls.length) as never }})
    expect(calls[0]).toMatchObject({url: 'http://127.0.0.1:9/', flags: {port: 9333, output: 'json', onlyCategories: ['performance', 'seo']}})
    expect(report.rows[0]).toMatchObject({page: '/', preset: 'mobile', runs: 3, failed: 0, scores: {performance: 0.7, seo: 1}, version: '13.0.0', warnings: ['slow'], metrics: {fcp: 900, lcp: 2002, tbt: 10, cls: 0.02, speedIndex: 1500, bytes: 123456}})
    expect(report.rows[1]).toMatchObject({page: '/about', failed: 2, error: 'NO_FCP'})
    expect(report.issues.map(issue => `${issue.severity} ${issue.file}: ${issue.message.slice(0, 24)}`)).toEqual(['warning /: performance score 70 < 8', 'warning /about: 2 of 3 runs failed (NO_F'])
    expect(report.ok).toBe(true)
    expect(closed.length).toBe(1)
    const all = await measureLighthouse({origin: 'http://x', runs: 1, perf: perf as never, lighthouse: async () => { throw new Error('boom') }})
    expect(all.ok).toBe(false)
    expect(all.issues[0].severity).toBe('error')
  })
  test('a browser without a debugging port, and a missing lighthouse package, say what is wrong', async () => {
    await expect(measureLighthouse({origin: 'http://x', perf: {...perf, browserDebugPort: () => undefined} as never, lighthouse: async () => undefined})).rejects.toThrow(/no debugging port/)
    await expect(measureLighthouse({dist: undefined, perf: perf as never, lighthouse: async () => undefined})).rejects.toThrow(/pass dist or origin/)
  })
})

describe('obliquity of the ecliptic', () => {
  test('J2000 values and series of the two conventions, against SOFA\'s published check values', () => {
    expect(OBLIQUITY_IAU1976.j2000Arcseconds).toBe(84381.448)
    expect(OBLIQUITY_IAU2006.j2000Arcseconds).toBe(84381.406)
    expect(meanObliquityArcseconds(0, OBLIQUITY_IAU1976)).toBe(84381.448)
    expect(meanObliquityArcseconds()).toBe(84381.406)
    // ERFA/SOFA t_erfa_c: eraObl06(2400000.5, 54388.0) = 0.4090749229387258204, eraObl80 = 0.4090751347643816218.
    const t = centuriesSinceJ2000(2400000.5 + 54388)
    expect(meanObliquity(t, OBLIQUITY_IAU2006)).toBeCloseTo(0.4090749229387258, 14)
    expect(meanObliquity(t, OBLIQUITY_IAU1976)).toBeCloseTo(0.4090751347643816, 14)
    expect(OBLIQUITY_IAU2006.nature).toBe('scientific')
    expect(OBLIQUITY_IAU2006.source.length).toBeGreaterThan(0)
  })
  test('the ecliptic rotation round-trips and moves the pole by the obliquity', () => {
    const v: [number, number, number] = [0.3, -0.5, 0.8]
    const back = eclipticToEquatorial(equatorialToEcliptic(v))
    back.forEach((x, i) => expect(x).toBeCloseTo(v[i], 14))
    const pole = equatorialToEcliptic([0, 0, 1])
    expect(Math.acos(pole[2]) * 3600 * 180 / Math.PI).toBeCloseTo(84381.448, 6)
  })
})
