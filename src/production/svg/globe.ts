import type {Position} from '../../core/geojson'
import {douglasPeucker} from '../../geometry/simplify'
import {RAD, wrapLongitude} from '../../core/angles'

/**
 * Orthographic globe for the SVG writer, with the production camera's conventions (`native/compute/raster.rs`): the
 * view looks at (longitude, latitude), east is right and north is up, and a unit direction is
 * (cos φ sin λ, sin φ, cos φ cos λ). Everything here works on rings and lines of [longitude, latitude] in degrees.
 *
 * Area rings use a fold rather than a clip: a point on the far side is moved radially onto the limb at its own
 * azimuth, and steps between far points follow the limb as circular arcs. The fold is continuous everywhere except at
 * the antipode of the view centre, so the even-odd fill of the folded rings is the visible part of the area, except
 * that an area containing the antipode comes out inverted inside the disc; {@link Globe.antipode} gives the point to
 * test, and the caller adds one full limb circle for such an area. Lines (contours, coast, graticule) are cut at the
 * horizon instead. Inputs are never modified.
 */
export interface GlobeView {
  longitude: number
  latitude: number
  /** Centre of the disc and its radius, in pixels. */
  cx: number
  cy: number
  radius: number
  /** Decimals of the written coordinates. */
  precision: number
  /** Douglas–Peucker tolerance for visible runs, pixels; 0 keeps every point. */
  tolerance: number
  /** Rings entirely on the near side with a smaller area (square pixels) are dropped. */
  minArea: number
}

const TAU = 2*Math.PI

export class Globe {
  readonly a: number; readonly b: number; readonly c: number; readonly d: number
  readonly view: GlobeView
  readonly #scale: number
  readonly #lon: number
  readonly #lat: number
  /** Subpaths written, rings and runs dropped as too small or wholly hidden. */
  stats = {subpaths: 0, points: 0, dropped: 0, hidden: 0}
  constructor(view: GlobeView) {
    this.view = view
    // A fixed nudge far below a pixel keeps the fold's one discontinuity (the antipode) off every grid node, edge and
    // pole row; the containment test of `antipode` uses the same nudged point.
    this.#lon = view.longitude + 1.2345e-7
    this.#lat = Math.max(-90 + 1e-7, Math.min(90 - 1e-7, view.latitude - 0.6789e-7))
    const lon = this.#lon*RAD, lat = this.#lat*RAD
    this.a = Math.cos(lon); this.b = Math.sin(lon); this.c = Math.cos(lat); this.d = Math.sin(lat)
    this.#scale = 10**view.precision
  }

  /** View-frame unit vector of a geographic point: x right, y up, z towards the camera. */
  toView(lon: number, lat: number, out: number[] = [0,0,0]) {
    const p = lat*RAD, l = lon*RAD, cp = Math.cos(p)
    const x = cp*Math.sin(l), y = Math.sin(p), z = cp*Math.cos(l)
    const zz = this.b*x + this.a*z
    out[0] = this.a*x - this.b*z
    out[1] = this.c*y - this.d*zz
    out[2] = this.d*y + this.c*zz
    return out
  }
  /** Rotate a body-fixed vector (x east at 90°E, y north, z at 0°E) into the view frame. */
  rotate(x: number, y: number, z: number, out: number[] = [0,0,0]) {
    const zz = this.b*x + this.a*z
    out[0] = this.a*x - this.b*z
    out[1] = this.c*y - this.d*zz
    out[2] = this.d*y + this.c*zz
    return out
  }
  /** Screen position of a near-side point (no visibility test). */
  screen(lon: number, lat: number): [number, number] {
    const v = this.toView(lon,lat)
    return [this.view.cx + this.view.radius*v[0], this.view.cy - this.view.radius*v[1]]
  }
  /** [longitude, latitude] of the point opposite the view centre, the one place the fold is discontinuous. */
  antipode(): [number, number] {
    return [wrapLongitude(this.#lon + 180), -this.#lat]
  }

  #n(v: number) {return Math.round(v*this.#scale)/this.#scale}
  #fmt(v: number) {
    const r = Math.round(v*this.#scale)/this.#scale
    return (Object.is(r,-0) ? 0 : r).toString().replace(/^(-?)0\./,'$1.')
  }
  #pair(x: number, y: number) {
    const b = this.#fmt(y)
    return this.#fmt(x) + (b[0] === '-' ? '' : ' ') + b
  }

  /** A whole limb circle as one subpath, for an area that contains the antipode (or a far ring around it). */
  circle() {
    const {cx, cy, radius: r} = this.view, R = this.#fmt(r)
    this.stats.subpaths++
    return `M${this.#pair(cx+r,cy)}A${R} ${R} 0 1 0 ${this.#pair(cx-r,cy)}A${R} ${R} 0 1 0 ${this.#pair(cx+r,cy)}Z`
  }

  /** Path data of one closed ring ([lon, lat], first point repeated or not), folded onto the disc. */
  ring(points: readonly Position[]): string {
    let n = points.length
    if (n > 1 && points[0][0] === points[n-1][0] && points[0][1] === points[n-1][1]) n--
    if (n < 3) return ''
    const V = new Float64Array(3*n)
    let front = 0
    const v = [0,0,0]
    for (let i = 0; i < n; i++) {
      this.toView(points[i][0],points[i][1],v)
      V[3*i] = v[0]; V[3*i+1] = v[1]; V[3*i+2] = v[2]
      if (v[2] >= 0) front++
    }
    const {cx, cy, radius: R} = this.view
    if (front === n) {
      const pts: number[][] = new Array(n)
      let area = 0
      for (let i = 0; i < n; i++) pts[i] = [cx + R*V[3*i], cy - R*V[3*i+1]]
      for (let i = 0, j = n-1; i < n; j = i++) area += (pts[j][0]-pts[i][0])*(pts[j][1]+pts[i][1])
      if (Math.abs(area)/2 < this.view.minArea) {this.stats.dropped++; return ''}
      pts.push(pts[0])
      return this.#polyline(pts,true) + 'Z'
    }
    if (front === 0) {
      // Wholly hidden: its fold sweeps the limb 0 or ±2π times; only a ring around the antipode leaves a trace.
      let sweep = 0
      for (let i = 0; i < n; i++) {
        const j = (i+1) % n
        sweep += Math.atan2(V[3*i]*V[3*j+1] - V[3*i+1]*V[3*j], V[3*i]*V[3*j] + V[3*i+1]*V[3*j+1])
      }
      if (Math.abs(sweep) > Math.PI) return this.circle()
      this.stats.hidden++
      return ''
    }
    // Start at a near point so the subpath opens with a move and every far stretch is bracketed by crossings.
    let s = 0
    while (V[3*s+2] < 0) s++
    let out = ''
    let run: number[][] = [[cx + R*V[3*s], cy - R*V[3*s+1]]]
    let arc = 0, arcStart = 0
    const q = [0,0,0]
    const crossing = (i: number, j: number) => {
      const zi = V[3*i+2], zj = V[3*j+2], t = zi/(zi-zj)
      let x = V[3*i] + (V[3*j]-V[3*i])*t, y = V[3*i+1] + (V[3*j+1]-V[3*i+1])*t
      const m = Math.hypot(x,y) || 1
      x /= m; y /= m
      q[0] = x; q[1] = y; q[2] = 0
      return q
    }
    const flushArc = () => {
      // An accumulated limb sweep, split below a full turn; large-arc and sweep flags in SVG's y-down frame.
      if (Math.abs(arc) < 1e-9) {arc = 0; return}
      const Rs = this.#fmt(R)
      const steps = Math.abs(arc) > Math.PI*1.9 ? 2 : 1
      for (let k = 1; k <= steps; k++) {
        const angle = arcStart + arc*k/steps
        const large = Math.abs(arc/steps) > Math.PI ? 1 : 0, sweep = arc > 0 ? 0 : 1
        out += `A${Rs} ${Rs} 0 ${large} ${sweep} ${this.#pair(cx + R*Math.cos(angle), cy - R*Math.sin(angle))}`
        this.stats.points++
      }
      arc = 0
    }
    const flushRun = (first: boolean) => {
      if (run.length > 1 || first) out += this.#polyline(run,first)
      run = []
    }
    let opened = false
    for (let step = 0; step < n; step++) {
      const i = (s+step) % n, j = (i+1) % n
      const fi = V[3*i+2] >= 0, fj = V[3*j+2] >= 0
      if (fi && fj) run.push([cx + R*V[3*j], cy - R*V[3*j+1]])
      else if (fi && !fj) {
        const p = crossing(i,j)
        run.push([cx + R*p[0], cy - R*p[1]])
        flushRun(!opened); opened = true
        arcStart = Math.atan2(p[1],p[0])
        arc = Math.atan2(p[0]*V[3*j+1] - p[1]*V[3*j], p[0]*V[3*j] + p[1]*V[3*j+1])
      } else if (!fi && !fj) {
        arc += Math.atan2(V[3*i]*V[3*j+1] - V[3*i+1]*V[3*j], V[3*i]*V[3*j] + V[3*i+1]*V[3*j+1])
      } else {
        const p = crossing(i,j)
        arc += Math.atan2(V[3*i]*p[1] - V[3*i+1]*p[0], V[3*i]*p[0] + V[3*i+1]*p[1])
        flushArc()
        const px = cx + R*p[0], py = cy - R*p[1]
        run = [[px,py],[cx + R*V[3*j], cy - R*V[3*j+1]]]
      }
    }
    flushRun(!opened)
    return out + 'Z'
  }

  /** Path data of an open or closed line, cut at the horizon into visible runs. */
  line(points: readonly Position[]): string {
    const n = points.length
    if (n < 2) return ''
    const {cx, cy, radius: R} = this.view
    let out = '', run: number[][] = []
    const prev = [0,0,0], cur = [0,0,0]
    this.toView(points[0][0],points[0][1],prev)
    if (prev[2] >= 0) run.push([cx + R*prev[0], cy - R*prev[1]])
    const cut = (t: number) => {
      let x = prev[0] + (cur[0]-prev[0])*t, y = prev[1] + (cur[1]-prev[1])*t
      const m = Math.hypot(x,y) || 1
      x /= m; y /= m
      return [cx + R*x, cy - R*y]
    }
    const flush = () => {
      if (run.length > 1) out += this.#polyline(run,true)
      else if (run.length) this.stats.hidden++
      run = []
    }
    for (let i = 1; i < n; i++) {
      this.toView(points[i][0],points[i][1],cur)
      const fp = prev[2] >= 0, fc = cur[2] >= 0
      if (fp && fc) run.push([cx + R*cur[0], cy - R*cur[1]])
      else if (fp && !fc) {run.push(cut(prev[2]/(prev[2]-cur[2]))); flush()}
      else if (!fp && fc) run = [cut(prev[2]/(prev[2]-cur[2])), [cx + R*cur[0], cy - R*cur[1]]]
      prev[0] = cur[0]; prev[1] = cur[1]; prev[2] = cur[2]
    }
    flush()
    return out
  }

  /** Thin a run in screen space and write it: an absolute move to the first point (or none after an arc), then relative lines. */
  #polyline(pts: number[][], move: boolean): string {
    let keep: Uint8Array | null = null
    if (this.view.tolerance > 0 && pts.length > 2) keep = douglasPeucker(pts, this.view.tolerance)
    let out = '', px = 0, py = 0, started = false, last = ''
    for (let i = 0; i < pts.length; i++) {
      if (keep && !keep[i]) continue
      const x = this.#n(pts[i][0]), y = this.#n(pts[i][1])
      if (!started) {
        // A run that continues a limb arc starts where the arc ended: no command for its first point.
        if (move) {out += 'M' + this.#pair(x,y); this.stats.subpaths++}
        started = true
      } else {
        const dx = x-px, dy = y-py
        if (!dx && !dy) {px = x; py = y; continue}
        const seg = this.#pair(dx,dy)
        out += (last === 'l' && seg[0] === '-' ? '' : last === 'l' ? ' ' : 'l') + seg
        last = 'l'
      }
      this.stats.points++
      px = x; py = y
    }
    return out
  }
}
