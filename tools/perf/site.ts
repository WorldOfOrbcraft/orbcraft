// Loads pages the way a visitor's browser does and reports what each visit cost: paints,
// layout shifts, long tasks, requests and bytes. One method for every site, so that the
// numbers of different sites, and of one site before and after a change, can be compared.
//
//   bun tools/perf/site.ts --config sites.json [--profile mobile,desktop] [--runs 3]
//                           [--only name,name] [--out visits.jsonl] [--table table.md]
//
// sites.json: {"sites": [{"name": "atlas", "base": "https://example.org", "pages": ["/", "/map"]}]}
//
// Every visit starts with an empty cache in a new browser context. The `mobile` profile is a
// mid-range phone on slow 4G as Lighthouse applies it in the browser (processor four times
// slower, 562.5 ms added per request, 1.47 Mbit/s down); `desktop` is 40 ms and 10 Mbit/s.
// The processor of this machine is the unit: compare runs made on the same machine at rest.
import {chromium} from '@playwright/test'
import {appendFileSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {dirname} from 'node:path'
import {blockingTime, median as statsMedian} from '../../src/perf/stats'
import {PRESETS} from '../../scripts/phone-perf.mjs'

// The throttling is orbcraft-phone-perf's presets (0.23.0, audit group 17): `mobile` here is its `mobile-devtools`,
// `desktop` its `desktop`. What stays here is this tool's own: the visit lasts until the page is quiet (capMs), and
// bytes are reported by kind.
const PROFILES = {
  mobile: {...PRESETS['mobile-devtools'], capMs: 90000},
  desktop: {...PRESETS.desktop, capMs: 45000},
}
/** The main thread and the network have been still this long before a visit counts as over. */
const QUIET_MS = 2500
/** Connections that stay open by design do not keep a visit going. */
const STREAMS = new Set(['eventsource', 'websocket'])
type Visit = {fcp: number; lcp: number; lcpElement: string; cls: number; shifts: number; longTasks: [number, number][]}
declare global {interface Window {__visit: Visit}}
type Entries = {
  paint: PerformanceEntry
  longtask: PerformanceEntry
  'largest-contentful-paint': PerformanceEntry & {element?: Element; url?: string}
  'layout-shift': PerformanceEntry & {hadRecentInput: boolean; value: number}
}
const KIND: Record<string, 'script' | 'style' | 'font' | 'image' | 'data' | 'document'> = {script: 'script', stylesheet: 'style', font: 'font', image: 'image', media: 'image', fetch: 'data', xhr: 'data', document: 'document'}

function options(argv: string[]) {
  const out: Record<string, string> = {profile: 'mobile,desktop', runs: '3'}
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--') || i + 1 >= argv.length) throw new Error(`Unexpected argument ${argv[i]}`)
    out[argv[i].slice(2)] = argv[++i]
  }
  if (!out.config) throw new Error('Usage: bun tools/perf/site.ts --config sites.json [--profile mobile,desktop] [--runs 3] [--only name] [--out file.jsonl] [--table file.md]')
  return out
}

/** Runs in the page before any of its scripts. */
function collect() {
  const visit: Visit = window.__visit = {fcp: 0, lcp: 0, lcpElement: '', cls: 0, shifts: 0, longTasks: []}
  const observe = <K extends keyof Entries>(type: K, each: (value: Entries[K]) => void) => {try {new PerformanceObserver(list => list.getEntries().forEach(entry => each(entry as Entries[K]))).observe({type, buffered: true})} catch {}}
  observe('paint', entry => {if (entry.name === 'first-contentful-paint') visit.fcp = entry.startTime})
  observe('largest-contentful-paint', entry => {
    visit.lcp = entry.startTime
    const element = entry.element
    visit.lcpElement = element ? element.tagName.toLowerCase() + (element.id ? `#${element.id}` : '') + (typeof element.className === 'string' && element.className ? `.${element.className.trim().split(/\s+/)[0]}` : '') : entry.url ? 'image' : ''
  })
  // Cumulative layout shift: the largest session window (shifts less than 1 s apart, at most 5 s long).
  let windowValue = 0, windowStart = 0, windowLast = 0
  observe('layout-shift', entry => {
    if (entry.hadRecentInput) return
    if (windowValue && entry.startTime - windowLast < 1000 && entry.startTime - windowStart < 5000) windowValue += entry.value
    else {windowValue = entry.value; windowStart = entry.startTime}
    windowLast = entry.startTime
    visit.shifts++
    if (windowValue > visit.cls) visit.cls = windowValue
  })
  observe('longtask', entry => {visit.longTasks.push([entry.startTime, entry.duration])})
}

async function visit(browser: import('playwright').Browser, url: string, profile: typeof PROFILES.mobile) {
  const context = await browser.newContext({viewport: profile.viewport, deviceScaleFactor: profile.deviceScaleFactor, isMobile: profile.isMobile, hasTouch: profile.hasTouch})
  try {
    await context.addInitScript(collect)
    const page = await context.newPage()
    const cdp = await context.newCDPSession(page)
    await cdp.send('Network.enable')
    await cdp.send('Network.emulateNetworkConditions', {offline: false, latency: profile.rttMs, downloadThroughput: profile.downKbps * 1024 / 8, uploadThroughput: profile.upKbps * 1024 / 8})
    if (profile.cpu > 1) await cdp.send('Emulation.setCPUThrottlingRate', {rate: profile.cpu})

    const bytes = {total: 0, script: 0, style: 0, font: 0, image: 0, data: 0, document: 0, other: 0}
    const open = new Set<import('playwright').Request>(), sizes: Promise<void>[] = []
    let requests = 0, failed = 0, errors = 0, lastNetwork = Date.now()
    page.on('request', request => {
      if (request.url().startsWith('data:') || request.url().startsWith('blob:')) return
      requests++
      lastNetwork = Date.now()
      if (!STREAMS.has(request.resourceType())) open.add(request)
    })
    page.on('requestfinished', request => {
      if (open.delete(request)) lastNetwork = Date.now()
      sizes.push(request.sizes().then(size => {
        const transferred = size.responseHeadersSize + size.responseBodySize
        bytes.total += transferred
        bytes[KIND[request.resourceType()] ?? 'other'] += transferred
      }, () => {}))
    })
    page.on('requestfailed', request => {
      if (open.delete(request)) lastNetwork = Date.now()
      if (!/ERR_ABORTED|NS_BINDING_ABORTED/.test(request.failure()?.errorText ?? '')) failed++
    })
    page.on('response', response => {if (response.status() >= 400) failed++})
    page.on('pageerror', () => {errors++})
    page.on('console', message => {if (message.type() === 'error') errors++})

    const started = Date.now()
    let navigation = 'load'
    try {await page.goto(url, {waitUntil: 'load', timeout: profile.capMs})} catch (error) {navigation = String((error as Error).message).split('\n')[0].slice(0, 120)}
    // Over when neither a request nor a long task has ended for QUIET_MS, or at the cap.
    let state
    for (;;) {
      state = await page.evaluate(() => ({now: performance.now(), visit: window.__visit, navigation: performance.getEntriesByType('navigation')[0]?.toJSON(), nodes: document.querySelectorAll('*').length}))
      const lastTask = state.visit.longTasks.reduce((end: number, [start, duration]) => Math.max(end, start + duration), 0)
      const stillFor = Math.min(state.now - lastTask, Date.now() - lastNetwork)
      if ((open.size === 0 && stillFor >= QUIET_MS) || Date.now() - started > profile.capMs) break
      await page.waitForTimeout(250)
    }
    const ended = Date.now() - started
    await Promise.all(sizes)
    const {fcp, lcp, lcpElement, cls, shifts, longTasks} = state.visit
    // Blocking time: what every long task runs beyond 50 ms, counted from first contentful paint.
    const tbt = blockingTime(longTasks, {from: fcp})
    let longest = 0, longAfterPaint = 0
    for (const [start, duration] of longTasks) {
      longest = Math.max(longest, duration)
      if (start + duration - Math.max(start, fcp) > 50) longAfterPaint++
    }
    return {
      navigation, ttfb: state.navigation?.responseStart ?? 0, fcp, lcp, lcpElement, cls, shifts, tbt, longest, longTasks: longAfterPaint,
      loaded: state.navigation?.loadEventEnd ?? 0, quietAt: Math.max(0, ended - QUIET_MS), capped: ended > profile.capMs,
      requests, failed, errors, nodes: state.nodes, bytes,
      // What was still loading when the visit was cut off, to tell a stream from a stalled request.
      pending: [...open].slice(0, 5).map(request => `${request.resourceType()} ${request.url().split('?')[0].slice(0, 120)}`),
    }
  } finally {
    await context.close()
  }
}

const median = (values: number[]) => statsMedian(values) ?? 0
const round = (value: number, digits = 0) => +value.toFixed(digits)

const args = options(process.argv.slice(2))
const config = JSON.parse(readFileSync(args.config, 'utf8'))
const only = args.only ? new Set(args.only.split(',')) : null
const profiles = args.profile.split(',').map(name => {if (!PROFILES[name as keyof typeof PROFILES]) throw new Error(`Unknown profile ${name}`); return [name, PROFILES[name as keyof typeof PROFILES]] as const})
const runs = Math.max(1, Number(args.runs) || 3)
if (args.out) {mkdirSync(dirname(args.out), {recursive: true}); writeFileSync(args.out, '')}

const browser = await chromium.launch()
const summaries = []
try {
  for (const site of config.sites) {
    if (only && !only.has(site.name)) continue
    for (const path of site.pages ?? ['/']) {
      const url = new URL(path, site.base).href
      for (const [profileName, profile] of profiles) {
        const visits: Awaited<ReturnType<typeof visit>>[] = []
        for (let run = 0; run < runs; run++) {
          const result = await visit(browser, url, profile)
          visits.push(result)
          if (args.out) appendFileSync(args.out, JSON.stringify({site: site.name, page: path, profile: profileName, run, ...result}) + '\n')
        }
        const of = (pick: (v: typeof visits[number]) => number) => median(visits.map(pick))
        const summary = {
          site: site.name, page: path, profile: profileName, runs,
          ttfb: round(of(v => v.ttfb)), fcp: round(of(v => v.fcp)), lcp: round(of(v => v.lcp)), cls: round(of(v => v.cls), 3), tbt: round(of(v => v.tbt)), longest: round(of(v => v.longest)),
          loaded: round(of(v => v.loaded)), quietAt: round(of(v => v.quietAt)), requests: of(v => v.requests), failed: of(v => v.failed), errors: of(v => v.errors), nodes: of(v => v.nodes),
          kb: round(of(v => v.bytes.total) / 1024, 1), scriptKb: round(of(v => v.bytes.script) / 1024, 1), dataKb: round(of(v => v.bytes.data) / 1024, 1),
          lcpElement: visits[visits.length >> 1].lcpElement, capped: visits.some(v => v.capped), navigation: visits.find(v => v.navigation !== 'load')?.navigation ?? 'load',
        }
        summaries.push(summary)
        console.log(JSON.stringify(summary))
      }
    }
  }
} finally {
  await browser.close()
}

if (args.table) {
  const lines = ['| 站点 | 页面 | 设备 | LCP ms | FCP ms | CLS | TBT ms | 最长任务 ms | 安静于 ms | 请求 | 传输 KB | 脚本 KB | 数据 KB | 备注 |', '|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|']
  for (const s of summaries) {
    const notes = [s.navigation !== 'load' ? s.navigation : '', s.capped ? '到上限仍未安静' : '', s.failed ? `${s.failed} 个请求失败` : '', s.errors ? `${s.errors} 条错误` : ''].filter(Boolean).join('；')
    lines.push(`| ${s.site} | ${s.page} | ${s.profile} | ${s.lcp} | ${s.fcp} | ${s.cls} | ${s.tbt} | ${s.longest} | ${s.quietAt} | ${s.requests} | ${s.kb} | ${s.scriptKb} | ${s.dataKb} | ${notes} |`)
  }
  mkdirSync(dirname(args.table), {recursive: true})
  writeFileSync(args.table, lines.join('\n') + '\n')
}
