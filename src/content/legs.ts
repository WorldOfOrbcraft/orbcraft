import type {AreaRef, DispersalLeg, PlaceRef} from './types'

// What a page asks of a leg before any route is drawn. Kept apart from the routes themselves
// (`dispersal`), which bring great-circle interpolation with them: a first screen that only
// tells legs apart takes this file alone.

/**
 * Progress of a leg at an age (a BP): 0 before it starts, 1 after it ends, linear between.
 * The linear clock is a display convention, not a claim about travel speed.
 */
export function legProgress(leg: DispersalLeg, bp: number): number {
  const {older, younger} = leg.time
  if (bp >= older) return older === younger && bp === older ? 1 : 0
  if (bp <= younger) return 1
  return (older - bp) / (older - younger)
}

/** Frame id of an anchor: its own, else the leg's world frame, else undefined (the primary frame). */
export function anchorFrame(leg: DispersalLeg, anchor: PlaceRef | AreaRef): string | undefined {
  return anchor.frame ?? (typeof leg.frame === 'object' && 'world' in leg.frame ? leg.frame.world : undefined)
}
/** Legs whose ends lie in different frames (portals, interplanetary travel) have no drawable route. */
export function isCrossFrameLeg(leg: DispersalLeg): boolean {return anchorFrame(leg, leg.from) !== anchorFrame(leg, leg.to)}
/** Legs drawn only as departure and arrival markers: cross-frame legs and `endpoints-only` legs. */
export function isEndpointLeg(leg: DispersalLeg): boolean {return leg.routeStatus === 'endpoints-only' || isCrossFrameLeg(leg)}
