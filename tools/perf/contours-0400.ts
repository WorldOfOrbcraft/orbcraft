// rtk proxy bun tools/perf/contours-0400.ts [path/to/previous/src]
// 0.40: /data/contours with its marching-squares pass in TypeScript (before: native/compute/contours.rs). Lines, areas
// and bands of a smooth 1440 × 720 grid with missing nodes, and of the 360 × 180 preview size; the first call (cold) and
// the median of the next five. With a previous source tree (`git archive 6451bef src | tar -x -C .local/head`, then
// `.local/head/src`) both run alternately and their results must serialize the same.
import {join} from 'node:path'
type Contours = typeof import('../../src/data/contours')
const current: Contours = await import('../../src/data/contours')
const previous: Contours | undefined = process.argv[2] ? await import(join(process.cwd(), process.argv[2], 'data/contours.ts')) : undefined
const grid = (w: number, h: number) => ({width: w, height: h, bounds: [-180, -90, 180, 90] as [number, number, number, number], noData: -32768,
  values: Float32Array.from({length: w * h}, (_, i) => i % 997 === 0 ? -32768 : Math.sin(i / 97) * 3000 + Math.cos(i / 1301) * 2000 + Math.sin((i % w) / 17) * 800)})
const levels = [-4000, -2000, -500, 0, 500, 1000, 2000, 3000, 4000]
const median = (t: number[]) => +[...t].sort((a, b) => a - b)[t.length >> 1].toFixed(1)
for (const [w, h] of [[360, 180], [1440, 720]]) {
  const g = grid(w, h)
  for (const [name, run] of [['contourLines', (c: Contours) => c.contourLines(g, levels)], ['contourAreas', (c: Contours) => c.contourAreas(g, levels)],
    ['contourBands', (c: Contours) => c.contourBands(g, levels)]] as const) {
    const times: number[] = [], before: number[] = []
    let first = 0, firstBefore = 0
    for (let n = 0; n < 6; n++) {
      let s = performance.now(); const a = run(current); const t = performance.now() - s
      if (n) times.push(t); else first = t
      if (previous) {
        s = performance.now(); const b = run(previous); const u = performance.now() - s
        if (n) before.push(u); else firstBefore = u
        if (JSON.stringify(a) !== JSON.stringify(b)) throw Error(`${name} ${w}x${h} differs`)
      }
    }
    console.log(JSON.stringify({grid: `${w}x${h}`, levels: levels.length, name, first: +first.toFixed(1), warm: median(times),
      ...(previous ? {previousFirst: +firstBefore.toFixed(1), previousWarm: median(before), same: true} : {})}))
  }
}
