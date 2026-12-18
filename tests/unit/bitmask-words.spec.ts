import {expect, test} from 'bun:test'
import {unpackBitmask} from '../../src/terrain/grid'

// The word-table expansion (0.28) against a bit-by-bit reference, flipped or not, aligned or not.
function reference(bytes: Uint8Array, width: number, height: number, flipY: boolean, on: number, off: number) {
  const cells = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const index = y * width + x, row = flipY ? height - 1 - y : y
    cells[row * width + x] = bytes[index >> 3] & (128 >> (index & 7)) ? on : off
  }
  return cells
}

test('unpackBitmask matches a bit-by-bit expansion', () => {
  let seed = 11
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  for (const [width, height] of [[512, 64], [1024, 3], [520, 17], [37, 29], [8, 1], [4096, 4]]) {
    const bytes = Uint8Array.from({length: Math.ceil(width * height / 8)}, (_, i) => i % 7 === 0 ? 0 : i % 5 === 0 ? 255 : Math.floor(random() * 256))
    for (const flipY of [false, true]) for (const [on, off] of [[255, 0], [1, 0], [0, 255], [7, 300], [-1, 2.7]]) {
      expect(Array.from(unpackBitmask(bytes, width, height, {flipY, on, off}))).toEqual(Array.from(reference(bytes, width, height, flipY, on, off)))
    }
  }
})
