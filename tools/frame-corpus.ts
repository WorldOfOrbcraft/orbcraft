#!/usr/bin/env bun
// The 20-seed corpus of the view culling, three runs: with the frames registered, with none (FRAMELESS=1), and the
// canvas corpus of drawRegions (#68). Until 0.15.8 these were .local/corpus20.mjs and .local/canvas20.mjs, not committed;
// since 0.15.9 (docs/view-0159.md) the three maps no frame knows that 0.15.5 found drawn wrong (Ginzburg VI and IX, Van
// der Grinten IV: `OUTSIDE`, #46) run in each.
//
//   bun tools/frame-corpus.ts [maps|canvas|lobed|framed] [from] [to]      (FRAMELESS=1 for the run without frames)
//
// Since 0.18.0 (docs/proj-0180.md) `lobed` runs the six interrupted and star maps and `framed` the 23 maps given a
// pseudocylindrical frame in 0.18.0, both with their frames registered for the run.
//
// Prints the totals as JSON and exits 1 when anything is drawn otherwise than d3 draws all of it.
import {runCanvasCorpus, runCorpus, runPolarCorpus, CONIC, FRAMED_0180, LOBED, OUTSIDE, TRANSVERSE, WORLD} from '../tests/unit/frame-corpus.ts'

const kind = process.argv[2] ?? 'maps', from = Number(process.argv[3] ?? 1), to = Number(process.argv[4] ?? 20)
const four = [...Object.keys(CONIC), ...Object.keys(TRANSVERSE)], outside = Object.keys(OUTSIDE)
const total: Record<string, Record<string, number>> = {}
const add = (key: string, stats: Record<string, number>) => {
  const t = total[key] ??= {}
  for (const [name, value] of Object.entries(stats)) t[name] = (t[name] ?? 0) + value
}
const started = performance.now()
for (let seed = from; seed <= to; seed++) {
  const base = 20261211 + seed
  if (kind === 'canvas') {
    add('canvas', runCanvasCorpus({views: 450, seed: base, draw: (await import('../src/overlays/regions.ts')).drawRegions, onWrong: ({name, kind}: {name: string; kind: string}) => console.error('wrong', seed, kind, name)}))
    add('canvas outside', runCanvasCorpus({views: 90, seed: base, maps: outside, draw: (await import('../src/overlays/regions.ts')).drawRegions, onWrong: ({name, kind}: {name: string; kind: string}) => console.error('wrong', seed, kind, name)}))
  } else if (kind === 'lobed' || kind === 'framed') {
    const onWrong = ({name, projection}: {name: string; projection: import('d3-geo').GeoProjection}) => console.error('wrong', seed, name, projection.rotate(), projection.scale(), projection.clipAngle())
    const maps = Object.keys(kind === 'lobed' ? LOBED : FRAMED_0180), views = kind === 'lobed' ? 300 : 500
    for (const whole of [false, true]) add(`${kind} whole=${whole}`, runCorpus({views, seed: base, maps, meridians: 0.3, crowd: 0.3, whole, onWrong}))
  } else {
    const onWrong = ({name, projection}: {name: string; projection: import('d3-geo').GeoProjection}) => console.error('wrong', seed, name, projection.rotate(), projection.scale(), projection.clipAngle())
    for (const whole of [false, true]) {
      add(`thirteen whole=${whole}`, runCorpus({views: 650, seed: base, meridians: 0.3, crowd: 0.3, whole, onWrong}))
      add(`winkel whole=${whole}`, runCorpus({views: 100, seed: base, maps: ['geoWinkel3'], meridians: 0.3, crowd: 0.3, whole, onWrong}))
      add(`conic+tm whole=${whole}`, runCorpus({views: 130, seed: base, maps: four, meridians: 0.3, crowd: 0.3, whole, onWrong}))
      add(`outside whole=${whole}`, runCorpus({views: 130, seed: base, maps: outside, meridians: 0.3, crowd: 0.3, whole, onWrong}))
    }
    add('polar', runPolarCorpus({views: 600, seed: base, sharpness: 0.3, meridians: 0.3, onWrong}))
    add('polar four', runPolarCorpus({views: 60, seed: base, sharpness: 0.3, meridians: 0.3, cylinders: four, cylinderShare: 1, onWrong}))
    add('polar winkel', runPolarCorpus({views: 60, seed: base, sharpness: 0.3, meridians: 0.3, cylinders: ['geoWinkel3'], cylinderShare: 1, onWrong}))
    add('polar outside', runPolarCorpus({views: 60, seed: base, sharpness: 0.3, meridians: 0.3, cylinders: outside, cylinderShare: 1, onWrong}))
  }
  console.error(`seed ${seed} done, ${Math.round((performance.now() - started) / 1000)} s`)
}
const wrong = Object.values(total).reduce((sum, t) => sum + (t.wrong ?? 0) + (t.differs ?? 0) + (t.labels ?? 0), 0)
console.log(JSON.stringify({kind, frameless: !!process.env.FRAMELESS, from, to, wrong, total}))
process.exitCode = wrong ? 1 : 0
