import {expect, test} from 'bun:test'
import {spawn} from 'node:child_process'
import {closeBrowser, killProcessTree, launchBrowser, processAlive} from '../../scripts/phone-perf.mjs'

// 0.16.0 lib-render (docs/render-0160.md, #93): orbcraft-phone-perf never ended when Chrome did not close (Windows).
// Closing now has a time limit, past which the browser's process tree is ended. A browser that hangs is stood in for
// by a Node process that starts a child and both run forever, and by a close() that never settles.

/** A process that starts a child; both run until killed. Resolves to the two ids. */
function hangingTree() {
  const script = `const {spawn} = require('node:child_process');
const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {stdio: 'ignore'});
console.log(child.pid); setInterval(() => {}, 1000)`
  const parent = spawn('node', ['-e', script], {stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true})
  return new Promise<{parent: number; child: number}>((done, fail) => {
    parent.stdout.once('data', data => done({parent: parent.pid!, child: Number(String(data).trim())}))
    parent.once('error', fail)
  })
}
const gone = async (pid: number) => {
  for (let i = 0; i < 50 && processAlive(pid); i++) await new Promise(r => setTimeout(r, 100))
  return !processAlive(pid)
}

test('killProcessTree ends a process and the process it started', async () => {
  const {parent, child} = await hangingTree()
  expect(processAlive(parent)).toBe(true)
  expect(processAlive(child)).toBe(true)
  expect(killProcessTree(parent)).toBe(true)
  expect(await gone(parent)).toBe(true)
  expect(await gone(child)).toBe(true)
  expect(killProcessTree(undefined)).toBe(false)
}, 30000)

// 0.16.0 release: taskkill is run by its full path, so a PATH Windows cannot search (too long, or without System32)
// still ends the tree. Under 0.16.0's lib-render code this run left both processes alive.
test.if(process.platform === 'win32')('killProcessTree ends the tree under a PATH that does not find taskkill', async () => {
  const {parent, child} = await hangingTree()
  const junk = Array.from({length: 1500}, (_, i) => `C:\\nowhere\\x${String(i).padStart(4, '0')}`).join(';')
  const source = `import {killProcessTree} from ${JSON.stringify(new URL('../../scripts/phone-perf.mjs', import.meta.url).href)}
console.log(killProcessTree(${parent}))`
  const run = Bun.spawnSync([process.execPath, '-e', source], {env: {...process.env, PATH: junk, Path: junk}})
  expect(run.stdout.toString().trim()).toBe('true')
  expect(await gone(parent)).toBe(true)
  expect(await gone(child)).toBe(true)
}, 30000)

test('closeBrowser ends the tree of a browser whose close() never settles, within the time limit', async () => {
  const {parent, child} = await hangingTree()
  const hung = {close: () => new Promise(() => {})}
  const start = performance.now()
  const result = await closeBrowser(hung, {pid: parent, timeoutMs: 300})
  expect(performance.now() - start).toBeLessThan(5000)
  expect(result).toEqual({closed: false, killed: true})
  expect(await gone(parent)).toBe(true)
  expect(await gone(child)).toBe(true)
}, 30000)

test('closeBrowser leaves alone a browser that closes', async () => {
  let closed = 0
  expect(await closeBrowser({close: async () => {closed++}}, {pid: process.pid, timeoutMs: 1000})).toEqual({closed: true, killed: false})
  expect(closed).toBe(1)
  expect(processAlive(process.pid)).toBe(true)
  // A close that fails counts as settled: the browser is gone or will not answer either way.
  expect((await closeBrowser({close: async () => {throw new Error('gone')}}, {timeoutMs: 1000})).closed).toBe(true)
})

test('a launched browser has a known process, which close() ends', async () => {
  let browser
  try {browser = await launchBrowser(undefined, {closeTimeoutMs: 5000})} catch (error) {console.warn(`no Chromium, skipped: ${(error as Error).message}`); return}
  const page = await (await browser.newContext()).newPage()
  await page.goto('data:text/html,<p>x')
  expect(await page.evaluate(() => document.body.textContent)).toBe('x')
  const result = await closeBrowser(browser, {timeoutMs: 5000})
  expect(result.closed || result.killed).toBe(true)
}, 60000)
