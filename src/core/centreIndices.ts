export const positiveInteger = (value: number) => Number.isInteger(value) && value >= 1

/**
 * For each of `out` output cells tiling `count` source cells from `first`, the source cell holding the output cell's
 * centre: first + ⌊(i + ½) · count / out⌋, in exact integer arithmetic, wrapped into [0, period) when a period is given.
 */
export function centreIndices(first: number, count: number, out: number, period?: number): Int32Array {
  if (!positiveInteger(count) || !positiveInteger(out) || out > count) throw new RangeError('centreIndices: 1 ≤ out ≤ count')
  const indices = new Int32Array(out)
  for (let i = 0; i < out; i++) {
    const index = first + Math.floor(((2 * i + 1) * count) / (2 * out))
    indices[i] = period ? ((index % period) + period) % period : index
  }
  return indices
}
