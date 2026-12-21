import {runBinaryConvergence} from '../src/physics/relativity/binaryConvergence'

const options = {
  resolutions: [8, 16, 32] as const, halfExtent: 4, endTime: 0.1,
  punctures: [{mass: 0.5, position: [-1, 0, 0] as const}, {mass: 0.5, position: [1, 0, 0] as const}] as const,
  margin: 2, exclusionRadius: 1, order: 2 as const, cfl: 0.25,
}
const start = performance.now()
const result = runBinaryConvergence(options)
console.log(JSON.stringify({options, elapsedSeconds: (performance.now() - start) / 1000, result}, null, 2))
