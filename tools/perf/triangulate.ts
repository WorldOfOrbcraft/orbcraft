import earcut from 'earcut'
import {triangulate} from '../../src/geometry/polygonMesh'

for (const [shape, n] of [['convex', 32], ['convex', 256], ['convex', 2048], ['concave', 128], ['concave', 512]] as const) {
  const flat: number[] = []
  for (let i = 0; i < n; i++) {
    const angle = 2 * Math.PI * i / n
    const radius = shape === 'concave' && i % 2 ? 0.7 : 1
    flat.push(radius * Math.cos(angle), radius * Math.sin(angle))
  }
  const iterations = shape === 'concave' ? Math.max(5, Math.floor(1000 / n)) : Math.max(100, Math.floor(200000 / n))
  const holes: number[] = []
  const expected = earcut(flat, holes)
  const result = triangulate(flat, holes)
  if (result.length !== expected.length || result.some((v, i) => v !== expected[i])) throw Error('index mismatch')
  function median(fn: typeof triangulate) {
    let checksum = 0
    const times = Array.from({length: 9}, () => {
      const start = performance.now()
      for (let i = 0; i < iterations; i++) checksum += fn(flat, holes)[i % expected.length]
      return performance.now() - start
    })
    return {ms: times.sort((a, b) => a - b)[4], checksum}
  }
  const baseline = median(earcut), optimized = median(triangulate)
  console.log({shape, n, iterations, baseline, optimized, speedup: baseline.ms / optimized.ms})
}
