import {WorkerPool} from '../render/workerRpc'
import type {ElevationGrid} from '../core/elevationGrid'
import type {VectorLayer} from '../core/types'
import type {KinematicPlate, PlateDriftResult, PlateMotion} from './tectonics'
import type {DrainageAnalysis, DrainageOptions} from './hydrology'
import type {IllustrativeClimate, IllustrativeClimateOptions} from './climate'
export type SimulationJob =
  | {kind: 'diffusion'; grid: ElevationGrid; iterations: number; rate: number}
  | {kind: 'tectonics'; layers: readonly VectorLayer[]; motions: Record<string, PlateMotion>; timeMyr: number}
  | {kind: 'plate-drift'; grid: ElevationGrid; layers: VectorLayer[]; model: readonly KinematicPlate[]; timeMyr: number}
  | {kind: 'drainage'; grid: ElevationGrid; options: DrainageOptions}
  | {kind: 'climate'; grid: ElevationGrid; options: IllustrativeClimateOptions}
type Results = {diffusion: ElevationGrid; tectonics: VectorLayer[]; 'plate-drift': PlateDriftResult; drainage: DrainageAnalysis; climate: IllustrativeClimate}
export type SimulationResult = Results[keyof Results]
// 0.23.0 (audit group 18): jobs run on a pool of reused Workers (./render/worker `WorkerPool`) instead of a new Worker
// per job, so modules load and WebAssembly compiles once per Worker. An aborted job still stops at once: its Worker is
// terminated (the computations are synchronous and cannot read a cancel message) and the pool starts another.
let pool: WorkerPool<SimulationJob, SimulationResult> | null = null
const simulationPool = () => pool ??= new WorkerPool<SimulationJob, SimulationResult>({
  create: () => typeof Worker === 'function' ? new Worker(new URL('./compute.worker.ts', import.meta.url), {type: 'module'}) : null,
  encode: (id, job) => ({id, job}),
  replyError: error => Error(error),
  workerError: event => Error(event.message),
})

/** A cancellable isolated computation; simulation never runs in the render loop. */
export function runSimulation<J extends SimulationJob>(job: J, signal?: AbortSignal): Promise<Results[J['kind']]> {
  return simulationPool().call(job, {signal, terminateOnAbort: true}) as Promise<Results[J['kind']]>
}

/** Terminates the Workers kept for `runSimulation` (they are also let go after 30 s idle); the next job starts anew. */
export function releaseSimulationWorkers(): void {
  pool?.dispose()
  pool = null
}
