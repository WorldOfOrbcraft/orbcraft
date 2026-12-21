type Pair = [Float64Array, Float64Array]

/** Private to one integration. Share twiddles and convolution kernel across modes. */
export function planWaveTransform(n: number) {
  const radix = (n & (n - 1)) === 0
  const size = radix ? n : 2 ** Math.ceil(Math.log2(2 * n - 1))
  if (size > 0x40000000) throw new RangeError('Wave transform exceeds supported workspace')
  const cos = new Float64Array(size / 2)
  const sin = new Float64Array(size / 2)
  for (let k = 0; k < size / 2; k++) {
    cos[k] = Math.cos(2 * Math.PI * k / size)
    sin[k] = Math.sin(2 * Math.PI * k / size)
  }
  function fft(re: Float64Array, im: Float64Array, inverse: boolean) {
    for (let i = 0, j = 0; i < size; i++) {
      if (i < j) {
        const x = re[i]!, y = im[i]!
        re[i] = re[j]!
        im[i] = im[j]!
        re[j] = x
        im[j] = y
      }
      let bit = size >>> 1
      while (bit && (j & bit)) { j ^= bit; bit >>>= 1 }
      j ^= bit
    }
    for (let width = 2; width <= size; width *= 2) {
      const half = width / 2, stride = size / width
      for (let base = 0; base < size; base += width) for (let k = 0; k < half; k++) {
        const a = base + k, b = a + half
        const c = cos[k * stride]!, s = inverse ? sin[k * stride]! : -sin[k * stride]!
        const x = c * re[b]! - s * im[b]!, y = s * re[b]! + c * im[b]!
        re[b] = re[a]! - x
        im[b] = im[a]! - y
        re[a]! += x
        im[a]! += y
      }
    }
    if (inverse) for (let i = 0; i < size; i++) {
      re[i]! /= size
      im[i]! /= size
    }
  }
  if (radix) return (re: Float64Array, im: Float64Array, inverse: boolean): Pair => {
    const x = re.slice(), y = im.slice()
    fft(x, y, inverse)
    return [x, y]
  }

  // Bluestein: 2jk = j² + k² − (j−k)². Pad only the convolution,
  // keeping physical frequencies on the original n-point sampling grid.
  const c = new Float64Array(n), s = new Float64Array(n)
  const kr = new Float64Array(size), ki = new Float64Array(size)
  for (let k = 0, square = 0; k < n; k++) {
    const phase = Math.PI * square / n
    kr[k] = c[k] = Math.cos(phase)
    ki[k] = s[k] = Math.sin(phase)
    if (k) {
      kr[size - k] = c[k]!
      ki[size - k] = s[k]!
    }
    square = (square + 2 * k + 1) % (2 * n)
  }
  fft(kr, ki, false)
  const x = new Float64Array(size), y = new Float64Array(size)
  return (re: Float64Array, im: Float64Array, inverse: boolean): Pair => {
    // IDFT(z) = conjugate(DFT(conjugate(z))) / n.
    const sign = inverse ? -1 : 1, scale = inverse ? 1 / n : 1
    x.fill(0, n)
    y.fill(0, n)
    for (let k = 0; k < n; k++) {
      x[k] = re[k]! * c[k]! + sign * im[k]! * s[k]!
      y[k] = sign * im[k]! * c[k]! - re[k]! * s[k]!
    }
    fft(x, y, false)
    for (let k = 0; k < size; k++) {
      const a = x[k]!
      x[k] = a * kr[k]! - y[k]! * ki[k]!
      y[k] = a * ki[k]! + y[k]! * kr[k]!
    }
    fft(x, y, true)
    const real = new Float64Array(n), imaginary = new Float64Array(n)
    for (let k = 0; k < n; k++) {
      real[k] = scale * (x[k]! * c[k]! + y[k]! * s[k]!)
      imaginary[k] = sign * scale * (y[k]! * c[k]! - x[k]! * s[k]!)
    }
    return [real, imaginary]
  }
}
