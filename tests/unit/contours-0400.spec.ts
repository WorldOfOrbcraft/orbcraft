import {expect, test} from 'bun:test'
import {batch} from '../../src/native/compute'
import binary from '../../src/native/contoursBinary'
import {cellSegments} from '../../src/data/contourCells'

// 0.40: /data/contours runs its marching-squares pass in TypeScript instead of native/compute/contours.rs, whose
// binary every importer carried. The kernel stays the reference: same segments, same order, same doubles.
const kernel = batch(binary)
let seed = 40017
const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648

function viaKernel(values: Float64Array, w: number, h: number, t: number, pad: boolean, noData?: number) {
  return [...kernel(0, 5 + values.length, data => { data.set([w, h, t, +pad, noData ?? NaN]); data.set(values, 5) })]
}

test('the TypeScript pass gives the kernel\'s segments on 2,000 grids', () => {
  for (let n = 0; n < 2000; n++) {
    const w = 2 + Math.floor(random() * 14), h = 2 + Math.floor(random() * 10)
    const levels = [0, 1, 2, 3, 4][Math.floor(random() * 5)]
    const values = Float64Array.from({length: w * h}, () => {
      const r = random()
      if (r < .04) return NaN
      if (r < .07) return -9999
      if (r < .08) return -Infinity
      if (r < .09) return Infinity
      if (r < .12) return -0
      return levels ? Math.floor(random() * levels) : (random() - .5) * 100
    })
    const noData = random() < .5 ? -9999 : undefined
    for (const t of [0, .5, 1, 2, -0, (random() - .5) * 100]) for (const pad of [false, true]) {
      expect(cellSegments({values, w, h, noData}, t, pad)).toEqual(viaKernel(values, w, h, t, pad, noData))
    }
  }
})
