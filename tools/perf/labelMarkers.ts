import {lcg} from '../../src/core/random'
// rtk bun tools/perf/labelMarkers.ts
import {layoutLabels} from '../../src/labels/layout'
import {labelMarkers} from '../../src/labels/markers'

for (const large of [false, true]) {
  const random = lcg(37)
  const discs = Array.from({length: 4500}, (_, i) => [random() * 1600, random() * 900, large && i === 1 ? 180 : 3]).flat()
  const requests = Array.from({length: 2400}, () => {
    const x = random() * 1600, y = random() * 900
    return {width: 54, height: 14, candidates: [x, y, 0, x + 40, y, 1, x - 40, y, 2]}
  })
  for (const cost of [Infinity, 2]) {
    const runs: number[] = []
    let checksum = 0
    for (let i = 0; i < 32; i++) {
      const start = performance.now()
      const placed = layoutLabels(requests, {markers: labelMarkers(discs, {cost}), width: 1600, height: 900})
      if (i >= 11) runs.push(performance.now() - start)
      checksum = placed.reduce((v, p) => (Math.imul(v, 31) + p.index * 3 + p.candidate) | 0, 0)
    }
    console.log({large, cost, medianMs: runs.sort((a, b) => a - b)[10].toFixed(2), checksum})
  }
}
