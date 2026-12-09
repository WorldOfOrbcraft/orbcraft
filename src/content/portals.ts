import {geoCentroid} from 'd3-geo'
import type {LonLat} from '../core/types'
import type {AreaRef, Dispersal, DispersalLeg, PlaceRef} from './types'
import {anchorFrame, isEndpointLeg, legProgress} from './legs'

// Where a leg starts and ends, and the legs that are shown by those two points alone. Apart
// from the routes (`dispersal`): of d3 this takes only the centroid of an area.

export function anchorPosition(anchor: PlaceRef | AreaRef): LonLat {
  return anchor.kind === 'place' ? anchor.position : geoCentroid(anchor.geometry) as LonLat
}

/** Cross-frame and endpoints-only legs active at an age, as departure and arrival markers for each frame. */
export function portalEndpoints(dispersals: readonly Dispersal[], bp: number): {dispersal: Dispersal; leg: DispersalLeg; progress: number; from: {frame?: string; position: LonLat}; to: {frame?: string; position: LonLat}}[] {
  return dispersals.flatMap(dispersal => dispersal.legs.filter(isEndpointLeg).flatMap(leg => {
    const progress = legProgress(leg, bp)
    return progress === 0 ? [] : [{dispersal, leg, progress, from: {frame: anchorFrame(leg, leg.from), position: anchorPosition(leg.from)}, to: {frame: anchorFrame(leg, leg.to), position: anchorPosition(leg.to)}}]
  }))
}
