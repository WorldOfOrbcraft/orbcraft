// Active structural stabilisation fields (layer: authored). A field carries part of each connection's internal load
// demand, limited by a local capacity and by the energy available this step. It acts only where the structure is
// judged: models receive demands and return reliefs, and never see masses, velocities or impulses, so switching a
// field on or off cannot change a trajectory until a connection yields or breaks differently.
//
// Demand is the connection's load over its yield limit (1 = at yield; see damage.connectionDemand).
import {setUndoably} from '../core/registration'

export interface FieldRequest {
  demand: number
  /** Most demand the field can carry at this connection. */
  capacity: number
  /** Energy per unit of demand carried for this step (J); default 1. */
  unitCostJ?: number
}
export interface FieldAllocation {
  /** Demand carried per connection. */
  relief: number[]
  /** What each connection asked for before the energy limit. */
  requested: number[]
  energyJ: number
}
export type FieldModel = (requests: readonly FieldRequest[], availableJ: number, settings: Readonly<Record<string, number>>) => FieldAllocation

/**
 * The design model of DriftRelay's selection note: each connection asks min(share × demand, capacity); when the total
 * cost exceeds the energy available every request is scaled by the same ratio. share defaults to 0.6.
 */
export const proportionalField: FieldModel = (requests, availableJ, settings) => {
  const share = settings.share ?? 0.6
  const requested = requests.map(r => Math.max(0, Math.min(share * r.demand, r.capacity)))
  const cost = requested.reduce((sum, q, i) => sum + q * (requests[i].unitCostJ ?? 1), 0)
  const ratio = cost > 0 ? Math.min(1, Math.max(0, availableJ) / cost) : 0
  return {requested, relief: requested.map(q => q * ratio), energyJ: cost * ratio}
}

let models: Map<string, FieldModel> | undefined
const table = () => models ??= new Map([['proportional', proportionalField]])
/** Adds or replaces a field model. Returns the undo (0.48): it puts back the model this call replaced, or removes the name. */
export function registerFieldModel(name: string, model: FieldModel): () => void {return setUndoably(table(), name, model)}
export function getFieldModel(name: string): FieldModel {
  const m = table().get(name)
  if (!m) throw new RangeError('Unknown field model ' + name)
  return m
}
export function listFieldModels(): string[] {return [...table().keys()]}

/** Run a field model; `enabled: false` (field off or unpowered) carries nothing and uses no energy. */
export function allocateField(requests: readonly FieldRequest[], availableJ: number,
  options: {model?: string | FieldModel; enabled?: boolean; settings?: Readonly<Record<string, number>>} = {}): FieldAllocation {
  if (options.enabled === false) return {relief: requests.map(() => 0), requested: requests.map(() => 0), energyJ: 0}
  const model = typeof options.model === 'function' ? options.model : getFieldModel(options.model ?? 'proportional')
  const result = model(requests, availableJ, options.settings ?? {})
  const relief = result.relief.map((r, i) => Math.max(0, Math.min(r, requests[i].demand)))
  return {...result, relief}
}
