import type {GeoProjection} from 'd3-geo'

// A planar Sphere is its finite outline, streamed through the projection's own clip.
export function planeOutline(projection: GeoProjection, w: number, s: number, e: number, n: number) {
  const stream = projection.stream
  projection.stream = sink => {
    const made = stream.call(projection, sink)
    made.sphere = () => {
      made.polygonStart(); made.lineStart()
      made.point(w, s); made.point(e, s); made.point(e, n); made.point(w, n)
      made.lineEnd(); made.polygonEnd()
    }
    return made
  }
  return projection
}
