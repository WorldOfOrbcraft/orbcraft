import {createSpectralGrid, expMomentBasisNegative} from './spectralShiftReconstruction'
import {computeSpectralBudget, computeSpectralMoments} from './spectralShiftRemap'
import {SpectralShiftError, type RemapSpectralOptions, type RemapSpectralResult} from './spectralShiftTypes'
import {PLANCK_CONSTANT_JS} from './transfer'

/** Fixed-grid piecewise constant energy reconstruction, outflow on both sides.
 * Precompute geometry only. Each spectrum and its conservation budget are independent. */
export function preparePcmEnergyShift(options: Pick<RemapSpectralOptions,
  'sourceGrid' | 'targetGrid' | 'shiftFactor' | 'numberDilation' | 'planckConstant'>) {
  const {shiftFactor, numberDilation = 1, planckConstant: h = PLANCK_CONSTANT_JS} = options
  const scale = shiftFactor * numberDilation
  if (![shiftFactor, numberDilation, h, scale].every(x => Number.isFinite(x) && x > 0)) {
    throw new SpectralShiftError('invalid-input', 'Expected positive finite shift, dilation and Planck constant')
  }
  const source = createSpectralGrid(options.sourceGrid.edgesHz)
  const grid = createSpectralGrid((options.targetGrid ?? options.sourceGrid).edgesHz)
  const n = source.count
  const m = grid.count
  const offset = new Uint32Array(n + 1)
  const destination = new Int32Array(n + m + 1)
  const widths = new Float64Array(destination.length)
  const kernels = new Float64Array(destination.length)
  const frequencies = new Float64Array(destination.length)
  const full = new Float64Array(n)
  const logShift = Math.log(shiftFactor)
  let part = 0
  let j = -1
  for (let i = 0; i < n; i++) {
    const a = source.logEdges[i]! + logShift
    const b = source.logEdges[i + 1]! + logShift
    const du = source.logWidths[i]!
    full[i] = expMomentBasisNegative(du)[0]
    let left = 0
    // Virtual cells -1 and m collect losses beyond either edge.
    while (j < m && grid.logEdges[j + 1]! <= a) j++
    for (;;) {
      const end = j === m ? Infinity : grid.logEdges[j + 1]!
      const right = end >= b ? 1 : Math.max(0, Math.min(1, (end - a) / du))
      if (right > left) {
        destination[part] = j
        const width = du * (right - left)
        widths[part] = width
        kernels[part] = expMomentBasisNegative(width)[0]
        frequencies[part++] = source.edgesHz[i]! * Math.exp(du * left)
      }
      if (end >= b) break
      j++
      left = right
    }
    offset[i + 1] = part
  }

  return function remap(bandEnergies: ArrayLike<number>): RemapSpectralResult {
    if (bandEnergies.length !== n) throw new SpectralShiftError('invalid-input', 'Spectrum length does not match grid')
    const srcE = new Float64Array(n)
    const srcN = new Float64Array(n)
    const outE = new Float64Array(m)
    const outN = new Float64Array(m)
    const lowEdge = {escapedEnergy: 0, escapedNumber: 0, clampedEnergy: 0, clampedNumber: 0, inflowEnergy: 0, inflowNumber: 0}
    const highEdge = {...lowEdge}
    for (let i = 0; i < n; i++) {
      const energy = bandEnergies[i]!
      if (!(energy >= 0 && Number.isFinite(energy))) {
        throw new SpectralShiftError('invalid-state', 'Invalid band energy', {index: i})
      }
      const density = energy / source.logWidths[i]!
      srcE[i] = source.logWidths[i]! * density
      srcN[i] = density * full[i]! / source.edgesHz[i]! / h
      for (let k = offset[i]!; k < offset[i + 1]!; k++) {
        const dst = destination[k]!
        const e = scale * (widths[k]! * density)
        const photons = numberDilation * (density * kernels[k]! / frequencies[k]! / h)
        if (dst < 0 || dst === m) {
          const edge = dst < 0 ? lowEdge : highEdge
          edge.escapedEnergy += e
          edge.escapedNumber += photons
        } else {
          outE[dst] = outE[dst]! + e
          outN[dst] = outN[dst]! + photons
        }
      }
    }
    const before = computeSpectralMoments(srcE, srcN, h)
    const after = computeSpectralMoments(outE, outN, h)
    const budget = computeSpectralBudget({before, after, lowEdge, highEdge, numberDilation, shiftFactor})
    return {grid, budget, bandEnergies: outE, bandPhotonNumbers: outN, conserve: 'energy', reconstruction: 'pcm'}
  }
}
