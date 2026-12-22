import type {GeoProjection} from 'd3-geo'
import type {Position} from '../core/geojson'
import {capBeyondSide, capState, sphereView} from './caps'
import {RAD} from '../core/angles'


/**
 * For a projection of a sphere as it stands, a function that tells of a position whether d3 may
 * draw a Point there: false only where it surely draws nothing of one, true otherwise (0.15.9,
 * docs/view-0159.md). d3 passes a point on when its clip circle shows it and its clip rectangle
 * holds where it goes; the view's caps tell that of a cap of no width, as they tell it of a line
 * (`capState`), and so does a side of the view that the point lies beyond (`capBeyondSide`, with
 * no edge: the cosine of its length is 1). A
 * point that d3 leaves out leaves out all of the mark drawn for it, the circle of `pointRadius`
 * included, even where that circle would reach into the rectangle.
 *
 * A projection that is not of a sphere, or whose view cannot be told (`cullingState`), gives a
 * function that returns true for every position. A position that is not finite gets true too: no
 * test of the caps holds of it. Make
 * the function again when the projection has changed: the view is read when it is made.
 * Positions of a MultiPoint are told one by one. Nothing here is part of `viewGeometry`, which
 * returns points as they are; an application that does not import this bundles none of it.
 */
export function pointInView(projection: GeoProjection): (position: Position) => boolean {
  const view = typeof (projection as unknown as {rotate?: unknown}).rotate === 'function' ? sphereView(projection) : null
  if (!view) return () => true
  // A cap of no width: its radius 0, cosine 1 and sine 0.
  const cap = Float64Array.of(0, 0, 0, 0, 1, 0)
  return position => {
    const lon = position[0] * RAD, lat = position[1] * RAD, c = Math.cos(lat)
    cap[0] = c * Math.cos(lon); cap[1] = c * Math.sin(lon); cap[2] = Math.sin(lat)
    const state = capState(view, cap, false)
    return state !== 0 && !(state === 2 && capBeyondSide(view.sides!, cap, 1))
  }
}
