import {buildSearchIndex, buildSearchIndexAsync} from '../../dist/content.js'

// Bilingual documents from a fixed generator: about as much text as a real atlas pack.
function rng(seed: number) {
  let s = seed >>> 0
  return () => {s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296}
}
const r = rng(20261208)
const syllables = ['ka', 'ren', 'thol', 'mir', 'aze', 'dun', 'var', 'ély', 'sto', 'gar', 'ion', 'ush', 'bel', 'ñor', 'quel', 'zan']
const word = () => Array.from({length: 1 + Math.floor(r() * 3)}, () => syllables[Math.floor(r() * syllables.length)]).join('')
const han = (n: number) => Array.from({length: n}, () => String.fromCharCode(0x4e00 + Math.floor(r() * 120))).join('')
const sentence = (n: number) => Array.from({length: n}, word).join(' ')
const documents = Array.from({length: 900}, (_, i) => ({
  ref: `x:entity:e${i}`, kind: i % 3 ? 'entity:place' : 'event',
  fields: {name: [sentence(2), han(3)], alias: i % 4 ? [] : [sentence(1)], summary: [sentence(16), han(30)], body: [sentence(100), han(120)]},
}))

const longTasks: {start: number; duration: number}[] = []
new PerformanceObserver(list => {for (const entry of list.getEntries()) longTasks.push({start: entry.startTime, duration: entry.duration})}).observe({type: 'longtask', buffered: true})
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

let reference: string | undefined

/** Runs one build and reports its time, the frames drawn while it ran and the long tasks in it. */
async function measure(run: () => unknown) {
  await wait(80)
  let frames = 0, timers = 0, counting = true
  const frame = () => {if (counting) {frames++; requestAnimationFrame(frame)}}
  requestAnimationFrame(frame)
  const tick = () => {if (counting) {timers++; setTimeout(tick, 0)}}
  setTimeout(tick, 0)
  await new Promise(requestAnimationFrame)
  frames = 0; timers = 0
  const start = performance.now()
  const index = await run()
  const end = performance.now()
  counting = false
  // Long tasks are reported after they end.
  await wait(150)
  const text = JSON.stringify(index)
  reference ??= text
  const inside = longTasks.filter(task => task.start < end && task.start + task.duration > start)
  // Blocking time: what each long task runs beyond 50 ms.
  const blocking = inside.reduce((sum, task) => sum + Math.max(0, task.duration - 50), 0)
  return {ms: end - start, frames, timers, longTasks: inside.length, longest: Math.max(0, ...inside.map(task => task.duration)), blocking, same: text === reference, bytes: text.length}
}

const searchSlices = {
  documents: documents.length,
  whole: () => measure(() => buildSearchIndex(documents)),
  sliced: (budgetMs?: number) => measure(() => buildSearchIndexAsync(documents, {budgetMs})),
  aborted: async () => {
    const controller = new AbortController()
    const pending = buildSearchIndexAsync(documents, {signal: controller.signal})
    await wait(1)
    controller.abort(new DOMException('closed', 'AbortError'))
    return pending.then(() => 'built', error => (error as Error).name)
  },
}
declare global {interface Window {searchSlices: typeof searchSlices}}
window.searchSlices = searchSlices
document.getElementById('host')!.textContent = 'ready'
