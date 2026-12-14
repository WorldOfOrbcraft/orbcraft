// Where a projection draws a position, asked through its stream: the one probe of the library (0.23.0). Kept apart
// from the projection registry (no imports), so that labels, guides and the view extent bring no projection with it.

/** The part of a d3 `GeoStream` a probe hands the projection. */
export interface ProbeSink {
  point(x: number, y: number, z?: number): void
  lineStart(): void
  lineEnd(): void
  polygonStart(): void
  polygonEnd(): void
  sphere?(): void
}
/**
 * What a probe asks: a d3 projection (its `stream` clips the far side of a globe, beyond a clip angle or extent) or any
 * function of a position to pixels, which is taken as it says.
 */
export interface ProbeProjection {
  (point: [number, number]): [number, number] | null | undefined
  stream?(sink: ProbeSink): {point(x: number, y: number, z?: number): void}
}
export interface StreamProbeOptions {
  /**
   * True: a position that only the clip rectangle (`clipExtent`) cuts away is still shown, off the canvas. The
   * rectangle is taken off while the stream is made and put back at once (the projection is left as it was).
   */
  offCanvas?: boolean
}
export interface StreamProbe {
  /** The pixel where the position is drawn (a new array), or null where it is not drawn or not finite. */
  project(point: readonly number[]): [number, number] | null
  /** Whether the position is drawn at a finite pixel; allocates nothing. `x` and `y` then hold the pixel. */
  shown(point: readonly number[]): boolean
  /** The pixel of the last position asked (NaN where it was not drawn). */
  readonly x: number
  readonly y: number
}

const noop = () => {}
/**
 * The core of every probe: where a projection's stream draws positions (d3 clipping included). The smallest form
 * (about 200 B minified), for code that only ever has a d3 projection (`visiblePointProjector`, `invertPoint`,
 * `localFrame`); `streamProbe` adds the clip-rectangle option and plain functions on top of it.
 */
export function streamPointProbe(projection: {stream(sink: ProbeSink): {point(x: number, y: number, z?: number): void}}): StreamProbe {
  let x = NaN, y = NaN
  const stream = projection.stream({point(px, py) {x = px; y = py}, lineStart: noop, lineEnd: noop, polygonStart: noop, polygonEnd: noop, sphere: noop})
  const shown = (point: readonly number[]) => {x = y = NaN; stream.point(point[0], point[1]); return Number.isFinite(x) && Number.isFinite(y)}
  return {shown, project: point => {x = y = NaN; stream.point(point[0], point[1]); return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null}, get x() {return x}, get y() {return y}}
}
/**
 * A probe of where the projection draws positions: through its stream when it has one (what d3 draws, clipping
 * included; `streamPointProbe`), else by calling it with the caller's own position. Non-finite pixels are not drawn.
 * Make one per projection state and ask it many times: the stream is made once, and `shown` allocates nothing.
 */
export function streamProbe(projection: ProbeProjection, options: StreamProbeOptions = {}): StreamProbe {
  if (typeof projection.stream === 'function') {
    // Off the canvas: the stream is made without the clip rectangle, which is put back at once.
    const d3 = projection as unknown as {clipExtent?: (extent?: unknown) => unknown}
    const clip = options.offCanvas && d3.clipExtent ? d3.clipExtent() : null
    if (clip) d3.clipExtent!(null)
    const probe = streamPointProbe(projection as Parameters<typeof streamPointProbe>[0])
    if (clip) d3.clipExtent!(clip)
    return probe
  }
  let x = NaN, y = NaN
  const shown = (point: readonly number[]) => {const at = projection(point as [number, number]); x = at ? at[0] : NaN; y = at ? at[1] : NaN; return Number.isFinite(x) && Number.isFinite(y)}
  return {shown, project: point => shown(point) ? [x, y] : null, get x() {return x}, get y() {return y}}
}
