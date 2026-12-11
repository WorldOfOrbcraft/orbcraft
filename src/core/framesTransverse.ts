// The frame of d3-geo's transverse Mercator map (`docs/frames-more-0155.md`; in the core since 0.15.9, `docs/view-0159.md`): a frame that reads its own bounds
// (`FrameReading`), so that the code below comes into a bundle with the frame and not with the culling. Nothing is
// imported but types.
import type {FrameBox as ViewFrame, FrameReading, ProjectionFrame} from './frames'

// π / 2 and 2π as JavaScript computes them, the bands of the share of the sphere, and the relative room on x.
const HALF_PI = 1.5707963267948966, TAU = 6.283185307179586, BANDS = 64, ROOM = 1e-12

/** As d3-geo 3.1 has it (transverseMercatorRaw): Mercator with x and y exchanged, y the turned longitude turned back. */
function transverseMercatorRaw(lambda: number, phi: number): [number, number] {
  return [Math.log(Math.tan((HALF_PI + phi) / 2)), -lambda]
}

/**
 * x is g of the turned latitude, rising, and y is minus the turned longitude. Over a cap that keeps clear of the poles
 * and of the cut, x lies between g of its least and its most latitude and y between minus its eastern and minus its
 * western longitude; everything d3 passes to the clip rectangle of what the cap holds is the map of a point of the cap.
 */
const reading: FrameReading = {
  raw: transverseMercatorRaw,
  // Judging a line the first time costs less than drawing it whole below about a fifth of the sphere
  // (docs/frames-core-0155.md).
  first: 0.2,
  beyond(frame: ViewFrame, west: number, east: number, least: number, most: number): boolean {
    const x0 = transverseMercatorRaw(0, Math.asin(least))[0], x1 = transverseMercatorRaw(0, Math.asin(most))[0]
    const rx = ROOM * Math.max(Math.abs(x0), Math.abs(x1)) + 1e-12, ry = ROOM * Math.max(Math.abs(west), Math.abs(east)) + 1e-12
    return x1 + rx < frame.left || x0 - rx > frame.right || -west + ry < frame.bottom || -east - ry > frame.top
  },
  share(frame: ViewFrame): number {
    // 64 bands of latitude of equal area: a band whose x at its middle the rectangle holds counts with the longitudes
    // whose y it holds.
    let sum = 0
    for (let i = 0; i < BANDS; i++) {
      const x = transverseMercatorRaw(0, Math.asin((2 * i + 1) / BANDS - 1))[0]
      if (x >= frame.left && x <= frame.right) sum += Math.max(0, Math.min(TAU / 2, -frame.bottom) - Math.max(-TAU / 2, -frame.top))
    }
    return sum / (TAU * BANDS)
  },
}

/**
 * The frame of d3-geo's transverse Mercator map (`geoTransverseMercator`). d3 turns the sphere for it a quarter turn
 * more about the middle of the map than its `rotate()` reports (it adds 90° to the third angle, and takes it off again
 * when asked): the frame says so (`roll`), and the culling takes the turn d3 applies for a map that is the formula on
 * the sphere turned so. Register it (`registerProjectionFrame`) to have such maps culled; until then they are not culled
 * at all, since they do not turn the sphere as they say.
 */
export const transverseMercatorFrame: ProjectionFrame = {shape: 'transverse', raw: transverseMercatorRaw, roll: 90, read: () => reading}
