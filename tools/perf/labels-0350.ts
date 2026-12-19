// rtk proxy bun tools/perf/labels-0350.ts [path/to/previous/src] [--rounds N]
// 0.35: `layoutLabels` without markers or a cost function asks whether a candidate stays on the canvas only of the
// candidates it tries, so the fallbacks of `withFallbacks` (ten variants of each candidate, which `addAreaLabels`
// gives every area) are not built for a label that finds room. A map frame of area names (the scene of
// labels-0260.ts: 400 wobbly regions of 80 vertices, anchors kept per geometry, `createMapLabels` and `layout`) and
// `layoutLabels` alone over 3000 crowded requests with fallbacks. With a previous source tree
// (`git archive <rev> src | tar -x -C .local/head`, then `.local/head/src`) both run in alternation and every placed
// label (request, candidate, centre and box) must match. "first": the first call in this process (cold); "warm":
// the median over the rounds of a median of 20 calls. Milliseconds per call.
import {join} from 'node:path'
import {mulberry32} from '../../src/core/random'
import {median} from '../../src/perf/stats'
type Api = typeof import('../../src/labels/index')
const args = process.argv.slice(2)
const rounds = Number(args.includes('--rounds') ? args[args.indexOf('--rounds') + 1] : 0) || 9
const previousRoot = args.find(a => !a.startsWith('--') && !/^\d+$/.test(a))
const current: Api = await import('../../src/labels/index')
const previous: Api | undefined = previousRoot ? await import(join(process.cwd(), previousRoot, 'labels/index.ts')) : undefined

const regions = Array.from({length: 400}, (_, i) => {
  const cx = (i % 20) * 50 + 25, cy = Math.floor(i / 20) * 50 + 25
  const ring = Array.from({length: 80}, (_, k) => {const a = 2 * Math.PI * k / 80, r = 20 + 4 * Math.sin(5 * a + i); return [cx + r * Math.cos(a), cy + r * Math.sin(a)]})
  ring.push(ring[0])
  return {id: String(i), text: `Region ${i}`, geometry: {type: 'Polygon' as const, coordinates: [ring.reverse()]}}
})
const plane = (p: [number, number]): [number, number] => [p[0] * 0.8 + 10, p[1] * 0.8 + 10]
const random = mulberry32(7)
const crowd = Array.from({length: 3000}, () => {
  const width = 30 + 50 * random(), height = 10 + 6 * random(), x = 1200 * random(), y = 800 * random()
  return {width, height, x, y, candidates: [x, y, 0, x + width / 2, y, 1, x - width / 2, y, 1, x, y - height, 2, x, y + height, 2]}
})
type Placed = {index: number, candidate: number, x: number, y: number, box: readonly number[]}
const view = (placed: readonly Placed[]) => JSON.stringify(placed.map(({index, candidate, x, y, box}) => [index, candidate, x, y, ...box]))
const cases: {name: string, run: (api: Api) => readonly Placed[]}[] = [
  {name: 'area names, 400 regions, one frame', run: api => {
    const measure = (text: string) => [api.estimateTextWidth(text, '11px sans-serif') + 4, 14] as const
    const labels = api.createMapLabels()
    api.addAreaLabels(labels, regions, plane as never, {measure})
    return labels.layout({width: 900, height: 900}) as unknown as Placed[]
  }},
  {name: 'layoutLabels, 3000 requests with fallbacks', run: api => api.layoutLabels(crowd.map(c => api.withFallbacks({width: c.width, height: c.height, candidates: c.candidates}, api.shrinkOrShift(c.height))), {width: 1200, height: 800}) as Placed[]},
]
for (const c of cases) {
  const apis: [string, Api][] = [['now', current], ...(previous ? [['before', previous] as [string, Api]] : [])]
  const first: Record<string, number> = {}, warm: Record<string, number[]> = {}, results: string[] = []
  for (const [tag, api] of apis) {const t = performance.now(); results.push(view(c.run(api))); first[tag] = performance.now() - t; warm[tag] = []}
  if (results[1] !== undefined && results[0] !== results[1]) throw Error(`${c.name}: placed labels differ from the previous source`)
  for (let round = 0; round < rounds; round++) for (const [tag, api] of apis) {
    const times: number[] = []
    for (let k = 0; k < 20; k++) {const t = performance.now(); c.run(api); times.push(performance.now() - t)}
    warm[tag].push(median(times)!)
  }
  const row: Record<string, unknown> = {name: c.name, placed: JSON.parse(results[0]).length, first: +first.now.toFixed(3), warm: +median(warm.now)!.toFixed(4)}
  if (previous) Object.assign(row, {firstBefore: +first.before.toFixed(3), warmBefore: +median(warm.before)!.toFixed(4), speedup: +(median(warm.before)! / median(warm.now)!).toFixed(2), identical: true})
  console.log(JSON.stringify(row))
}
console.log(`labels-0350: bun ${Bun.version}, ${process.platform}/${process.arch}, ${rounds} rounds${previous ? ', placed labels identical to ' + previousRoot : ''}`)
