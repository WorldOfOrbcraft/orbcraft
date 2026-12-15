// 0.26.0 lib-labels: names of areas without a painter (`addAreaLabels`) over a frame sequence, anchors kept per
// geometry against worked out every frame, and the rim option of the graticule against the default. Methods alternate
// over rounds; medians are printed. Run: `bun tools/perf/labels-0260.ts` (no limits: the numbers are only printed).
import {geoAzimuthalEquidistant, geoEquirectangular} from 'd3-geo'
import {graticule} from '../../src/guides/index.ts'
import {addAreaLabels, createMapLabels, graticuleLabelRequests, regionLabelAnchors, regionLabelCandidates, labelProjector, nudgeOffsets, estimateTextWidth} from '../../src/labels/index.ts'

const median = (xs: number[]) => xs.slice().sort((a, b) => a - b)[Math.floor(xs.length / 2)]
const time = (fn: () => void) => {const t = performance.now(); fn(); return performance.now() - t}
// 400 wobbly regions of 80 vertices on a 20 × 20 grid of a 1000 × 1000 plane.
const regions = Array.from({length: 400}, (_, i) => {
  const cx = (i % 20) * 50 + 25, cy = Math.floor(i / 20) * 50 + 25
  const ring = Array.from({length: 80}, (_, k) => {const a = 2 * Math.PI * k / 80, r = 20 + 4 * Math.sin(5 * a + i); return [cx + r * Math.cos(a), cy + r * Math.sin(a)]})
  ring.push(ring[0])
  return {id: String(i), text: `Region ${i}`, geometry: {type: 'Polygon' as const, coordinates: [ring.reverse()]}}
})
const plane = (p: [number, number]): [number, number] => [p[0] * 0.8 + 10, p[1] * 0.8 + 10]
const measure = (text: string) => [estimateTextWidth(text, '11px sans-serif') + 4, 14] as const
const rounds = 9, frames = 20
const kept: number[] = [], every: number[] = []
for (let round = 0; round < rounds; round++) {
  kept.push(time(() => {for (let f = 0; f < frames; f++) {const labels = createMapLabels(); addAreaLabels(labels, regions, plane, {measure}); labels.layout({width: 900, height: 900})}}) / frames)
  every.push(time(() => {
    for (let f = 0; f < frames; f++) {
      const labels = createMapLabels(), to = labelProjector(plane as never)
      for (const r of regions) {
        const [w, h] = measure(r.text), anchors = regionLabelAnchors(r.geometry)
        labels.add({kind: 'region', width: w, height: h, candidates: regionLabelCandidates(anchors, to, w, h, {offsets: nudgeOffsets(w, h)}), data: {kind: 'region', text: r.text, id: r.id}})
      }
      labels.layout({width: 900, height: 900})
    }
  }) / frames)
}
console.log(`400 areas, ${frames} frames, ${rounds} rounds (ms per frame, median): anchors kept per geometry ${median(kept).toFixed(1)}; worked out every frame ${median(every).toFixed(1)}`)

const lines = graticule({step: [30, 30]}), p = geoAzimuthalEquidistant().rotate([0, -90]).clipAngle(80).scale(110).translate([250, 250])
const wide = geoEquirectangular().scale(100).translate([300, 200])
const gm = (t: string) => [t.length * 6, 12] as const
const run = (rim: 'only' | 'also' | false, proj: never, extent: [[number, number], [number, number]]) => time(() => {for (let k = 0; k < 200; k++) graticuleLabelRequests(lines, proj, {measure: gm, extent, rim})}) / 200
const off: number[] = [], also: number[] = [], only: number[] = []
for (let round = 0; round < rounds; round++) {
  off.push(run(false, p as never, [[0, 0], [500, 500]])); also.push(run('also', p as never, [[0, 0], [500, 500]])); only.push(run('only', p as never, [[0, 0], [500, 500]]))
}
console.log(`graticule labels, polar view, 17 lines (ms per call, median): rim off ${median(off).toFixed(3)}; also ${median(also).toFixed(3)}; only ${median(only).toFixed(3)}`)
const wideOff: number[] = [], wideRim: number[] = []
for (let round = 0; round < rounds; round++) {wideOff.push(run(false, wide as never, [[0, 0], [600, 400]])); wideRim.push(run('also', wide as never, [[0, 0], [600, 400]]))}
console.log(`graticule labels, plate carrée (ms per call, median): rim off ${median(wideOff).toFixed(3)}; also ${median(wideRim).toFixed(3)}`)
