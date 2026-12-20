// 0.49 ui: the audit of `./react/a11y` (through the site kit's `auditPage` and `keyboardCheck`) over the built sites
// under a folder of checkouts, read only: each `dist` is served from disk on a free port, requests that leave the
// machine are refused, and the first page is audited in light and dark at 1280×800 and at 390×844.
//   bun tests/perf/site-a11y-0490.ts D:/repo [out.json] [site …]
// Needs `bun run build:lib` (dist/site.js) and the Playwright Chromium. Prints a table and writes the findings.
import {existsSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {chromium, type Page} from 'playwright'
import {auditPage, keyboardCheck, serveStatic} from '../../dist/site.js'
import type {A11yReport} from '../../src/react/a11y/audit'
import type {SmokePage} from '../../src/site/smoke'

const [root = 'D:/repo', out, ...only] = process.argv.slice(2)
const SITES = ['arda', 'azeroth', 'continent', 'dune', 'glorantha', 'hyborian', 'lands-between', 'lovecraft', 'megacity', 'nirn', 'ochre',
  'open-worlds', 'orions-arm', 'paradox', 'rune-world', 'sagan4', 'scp', 'serina', 'snaiad', 'stellaris', 'teyvat', 'toril', 'traveller',
  'warhammer', 'westeros'].map(name => `${name}-atlas`).concat('homo', 'solar-clean')
const VIEWS = [{name: 'desktop', width: 1280, height: 800}, {name: 'phone', width: 390, height: 844}] as const

interface Row {site: string; view: string; scheme: string; violations: number; byRule: Record<string, number>; incomplete: number; examples: string[]}
const rows: Row[] = [], keyboard: {site: string; problems: string[]}[] = [], skipped: string[] = []
const browser = await chromium.launch({headless: true})
try {
  for (const site of SITES.filter(name => !only.length || only.includes(name))) {
    const dir = join(root, site, 'dist')
    if (!existsSync(join(dir, 'index.html'))) {skipped.push(`${site}: no dist/index.html`); continue}
    const served = await serveStatic(dir)
    const page = await browser.newPage()
    try {
      await page.route(url => !url.href.startsWith(served.origin) && !url.protocol.startsWith('data') && !url.protocol.startsWith('blob'), route => route.abort())
      for (const view of VIEWS) {
        await page.setViewportSize(view)
        for (const scheme of ['light', 'dark'] as const) {
          await page.emulateMedia({colorScheme: scheme})
          await page.goto(served.origin + '/', {waitUntil: 'load', timeout: 30000})
          await settle(page)
          const report: A11yReport = await auditPage(page, {limit: 200})
          const byRule: Record<string, number> = {}
          for (const finding of report.violations) byRule[finding.rule] = (byRule[finding.rule] ?? 0) + 1
          rows.push({site, view: view.name, scheme, violations: report.violations.length, byRule, incomplete: report.incomplete.length,
            examples: report.violations.slice(0, 6).map(finding => `${finding.rule}: ${finding.message} @ ${finding.selector}`)})
        }
      }
      await page.setViewportSize(VIEWS[0])
      await page.emulateMedia({colorScheme: 'light'})
      await page.goto(served.origin + '/', {waitUntil: 'load', timeout: 30000})
      await settle(page)
      const problems = await keyboardCheck({maxTabs: 40}).run(page as unknown as SmokePage, {route: {path: '/'}, viewport: 'desktop', url: served.origin + '/', timeoutMs: 30000})
      keyboard.push({site, problems: (problems ?? []) as string[]})
    } catch (error) {
      skipped.push(`${site}: ${(error as Error).message.split('\n')[0]}`)
    } finally {
      await page.close()
      await served.close()
    }
  }
} finally {await browser.close()}

async function settle(page: Page) {
  await page.waitForLoadState('networkidle', {timeout: 8000}).catch(() => {})
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
}

const rules = [...new Set(rows.flatMap(row => Object.keys(row.byRule)))].sort()
console.log(['site', 'view', 'scheme', 'violations', ...rules].join('\t'))
for (const row of rows) console.log([row.site, row.view, row.scheme, row.violations, ...rules.map(rule => row.byRule[rule] ?? 0)].join('\t'))
console.log('\nkeyboard')
for (const entry of keyboard) console.log(`${entry.site}\t${entry.problems.length}\t${entry.problems.slice(0, 3).join(' | ')}`)
if (skipped.length) console.log('\nskipped\n' + skipped.join('\n'))
if (out) writeFileSync(out, JSON.stringify({rows, keyboard, skipped}, null, 1))
