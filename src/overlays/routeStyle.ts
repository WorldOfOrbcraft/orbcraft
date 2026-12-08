import type {RouteStatus} from '../content/types'

/** Line dash per route status, in CSS pixels, as drawn by `drawDispersals` and the dispersal legend. */
export const routeDash: Readonly<Record<RouteStatus, readonly number[]>> = {
  'evidenced-waypoints': [],
  inferred: [8, 5],
  schematic: [2, 5],
  /** Not drawn as a line by `dispersalFrames`; the style is for end-point connectors an app may draw. */
  'endpoints-only': [1, 7],
}
export const routeOpacity: Readonly<Record<RouteStatus, number>> = {'evidenced-waypoints': 1, inferred: 0.8, schematic: 0.6, 'endpoints-only': 0.5}
