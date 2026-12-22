export type RasterPoint = readonly [number, number]
export type Contour = readonly RasterPoint[]
export type Rgb = readonly [number, number, number]

const samples = 4
const full = (1 << (samples * samples)) - 1
const bits = new Uint8Array(full + 1)
for (let mask = 1; mask <= full; mask++) bits[mask] = bits[mask >>> 1] + (mask & 1)
const packed = ([r, g, b]: Rgb) => new Uint32Array(Uint8Array.of(r, g, b, 255).buffer)[0]

interface Edge {
  first: number
  end: number
  x: number
  y: number
  slope: number
  winding: number
  intersection: number
}

/** Collect sample coverage before painting so joins and overlapping stroke segments cannot darken. */
export class MapRasterSurface {
  readonly pixels: Uint8ClampedArray
  private readonly words: Uint32Array
  private readonly coverage: Uint16Array
  private readonly left: Int32Array
  private readonly right: Int32Array
  private top: number
  private bottom = -1

  constructor(private readonly width: number, private readonly height: number, background: Rgb) {
    this.pixels = new Uint8ClampedArray(width * height * 4)
    this.words = new Uint32Array(this.pixels.buffer)
    this.words.fill(packed(background))
    this.coverage = new Uint16Array(width * height)
    this.left = new Int32Array(height).fill(width)
    this.right = new Int32Array(height).fill(-1)
    this.top = height
  }

  private sampleAt(value: number) {
    return Math.ceil(value * samples - .5)
  }

  private span(row: number, left: number, right: number) {
    const from = Math.max(0, this.sampleAt(left))
    const to = Math.min(this.width * samples, this.sampleAt(right))
    if (from >= to) return
    const y = row >>> 2, first = from >>> 2, last = (to - 1) >>> 2
    const shift = (row & 3) * samples, base = y * this.width
    const startMask = (15 << (from & 3)) & 15, endMask = (1 << (((to - 1) & 3) + 1)) - 1
    if (first === last) this.coverage[base + first] |= (startMask & endMask) << shift
    else {
      this.coverage[base + first] |= startMask << shift
      this.coverage[base + last] |= endMask << shift
      for (let i = base + first + 1; i < base + last; i++) this.coverage[i] |= 15 << shift
    }
    this.top = Math.min(this.top, y)
    this.bottom = Math.max(this.bottom, y)
    this.left[y] = Math.min(this.left[y], first)
    this.right[y] = Math.max(this.right[y], last)
  }

  /** Nonzero winding fill, including holes and projected rings with opposite windings. */
  fill(contours: readonly Contour[], xOffset = 0, yOffset = 0) {
    const edges: Edge[] = []
    for (const contour of contours) for (let i = 0; i < contour.length; i++) {
      const a = contour[i], b = contour[(i + 1) % contour.length]
      if (a[1] === b[1]) continue
      const winding = a[1] < b[1] ? 1 : -1
      const [low, high] = winding === 1 ? [a, b] : [b, a]
      const y = low[1] + yOffset
      const first = Math.max(0, this.sampleAt(y))
      const end = Math.min(this.height * samples, this.sampleAt(high[1] + yOffset))
      if (first < end) edges.push({first, end, x: low[0] + xOffset, y, slope: (high[0] - low[0]) / (high[1] - low[1]), winding, intersection: 0})
    }
    edges.sort((a, b) => a.first - b.first)
    const active: Edge[] = []
    for (let i = 0, row = edges[0]?.first ?? 0; i < edges.length || active.length; row++) {
      if (!active.length && row < edges[i]?.first) row = edges[i].first
      while (i < edges.length && edges[i].first <= row) active.push(edges[i++])
      let remaining = 0
      for (const edge of active) if (edge.end > row) {
        edge.intersection = edge.x + ((row + .5) / samples - edge.y) * edge.slope
        active[remaining++] = edge
      }
      active.length = remaining
      active.sort((a, b) => a.intersection - b.intersection)
      let winding = 0, left = 0
      for (const edge of active) {
        if (!winding) left = edge.intersection
        winding += edge.winding
        if (!winding) this.span(row, left, edge.intersection)
      }
    }
  }

  circle(x: number, y: number, r: number) {
    const first = Math.max(0, this.sampleAt(y - r))
    const end = Math.min(this.height * samples, this.sampleAt(y + r))
    for (let row = first; row < end; row++) {
      const dy = (row + .5) / samples - y
      const half = Math.sqrt(Math.max(0, r * r - dy * dy))
      this.span(row, x - half, x + half)
    }
  }

  private strokeSegment(x: number, y: number, endX: number, endY: number, radius: number) {
    const dx = endX - x, dy = endY - y
    const length = Math.hypot(dx, dy)
    if (!length) return
    const nx = -dy / length * radius, ny = dx / length * radius
    const a = y + ny, b = endY + ny, c = endY - ny, d = y - ny
    const first = Math.max(0, this.sampleAt(Math.min(a, b, c, d)))
    const end = Math.min(this.height * samples, this.sampleAt(Math.max(a, b, c, d)))
    for (let row = first; row < end; row++) {
      // Intersect the sample row with the four edges of the strip around the segment.
      const sy = (row + .5) / samples
      let left = Infinity, right = -Infinity
      if ((sy >= a) !== (sy >= b)) left = right = x + nx + dx * (sy - a) / dy
      if ((sy >= c) !== (sy >= d)) {
        const sx = x - nx + dx * (sy - d) / dy
        left = Math.min(left, sx); right = Math.max(right, sx)
      }
      if ((sy >= a) !== (sy >= d)) {
        const sx = x + nx * (1 - 2 * (sy - a) / (d - a))
        left = Math.min(left, sx); right = Math.max(right, sx)
      }
      if ((sy >= b) !== (sy >= c)) {
        const sx = endX + nx * (1 - 2 * (sy - b) / (c - b))
        left = Math.min(left, sx); right = Math.max(right, sx)
      }
      this.span(row, left, right)
    }
  }

  stroke(points: Contour, radius: number, closed: boolean, roundCaps: boolean, xOffset = 0, yOffset = 0) {
    if (points.length < 2) return
    for (let i = 0; i < points.length; i++) {
      const x = points[i][0] + xOffset, y = points[i][1] + yOffset
      const next = points[i + 1] ?? (closed ? points[0] : undefined)
      if (next) this.strokeSegment(x, y, next[0] + xOffset, next[1] + yOffset, radius)
      if (closed || roundCaps || i > 0 && next) this.circle(x, y, radius)
    }
  }

  paint(color: Rgb) {
    const word = packed(color)
    for (let y = this.top; y <= this.bottom; y++) {
      const base = y * this.width
      for (let i = base + this.left[y], end = base + this.right[y]; i <= end; i++) {
        const mask = this.coverage[i]
        if (mask === full) this.words[i] = word
        else if (mask) {
          const weight = bits[mask] / (samples * samples), offset = i * 4
          for (let channel = 0; channel < 3; channel++) {
            const at = offset + channel
            this.pixels[at] += (color[channel] - this.pixels[at]) * weight
          }
        }
        this.coverage[i] = 0
      }
      this.left[y] = this.width
      this.right[y] = -1
    }
    this.top = this.height
    this.bottom = -1
  }
}
