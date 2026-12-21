import assert from 'node:assert/strict'
import {median} from '../src/perf/stats'
import * as s from '../src/physics/relativity/spectralShift'

// Same reconstruction, outflow, outputs and full budgets on both paths.
const sourceGrid = s.createSpectralGrid(s.logFrequencyEdges(1e9, 1e16, 256))
const targetGrid = s.createSpectralGrid(s.logFrequencyEdges(2e9, 9e15, 192))
const options = {sourceGrid, targetGrid, shiftFactor: 0.89, numberDilation: 0.8}
const spectra = Array.from({length: 32}, (_, i) => s.projectPlanckSpectrum(sourceGrid, 1000 + 700 * i).bandEnergies)
const start = performance.now()
const prepared = s.preparePcmEnergyShift(options)
const firstPreparationMs = performance.now() - start
const reference = (bandEnergies: Float64Array) =>
  s.remapSpectralSpectrum({...options, bandEnergies, reconstruction: 'pcm', conserve: 'energy'})
for (const input of spectra) assert.deepStrictEqual(prepared(input), reference(input))
let checksum = 0
function measure(fn: typeof reference) {
  const t = performance.now()
  for (let i = 0; i < 512; i++) checksum += fn(spectra[i % spectra.length]!).budget.after.totalEnergy
  return performance.now() - t
}
measure(reference)
measure(prepared)
const base: number[] = []
const fast: number[] = []
for (let i = 0; i < 9; i++) {
  if (i % 2 === 0) base.push(measure(reference))
  fast.push(measure(prepared))
  if (i % 2 === 1) base.push(measure(reference))
}
const referenceMs = median(base)!
const preparedMs = median(fast)!
console.log({firstPreparationMs, referenceMs, preparedMs, speedup: referenceMs / preparedMs, checksum})
