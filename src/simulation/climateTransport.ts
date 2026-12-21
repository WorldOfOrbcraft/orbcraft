import type {ClimateFlux, ClimateState, ClimateWorld} from './planetClimate'
import {compileClimateTransport} from './climateTransportPlan'

const plans = new WeakMap<ClimateWorld, ReturnType<typeof compileClimateTransport>>()

/** A streamfunction on vertices gives divergence-free volume transport.
 * Coast vertices are fixed to zero. Each internal face is counted once. */
export function climateTransport(
  world: ClimateWorld, state: ClimateState, drivers: ClimateFlux[], caps: number[], airCap: number,
) {
  let plan = plans.get(world)
  if (!plan?.matches(world)) {
    plan = compileClimateTransport(world)
    plans.set(world, plan)
  }
  return plan.run(state, drivers, caps, airCap)
}
