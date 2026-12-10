import type {ElevationGrid} from '../terrain/grid'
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
/** A cancellable isolated computation; simulation never runs in the render loop. */
export function runSimulation<J extends SimulationJob>(job: J, signal?: AbortSignal): Promise<Results[J['kind']]> {
  if (signal?.aborted) return Promise.reject(signal.reason)
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./compute.worker.ts', import.meta.url), {type: 'module'})
    const cleanup = () => {worker.terminate(); signal?.removeEventListener('abort', abort)}
    const abort = () => {cleanup(); reject(signal?.reason)}
    signal?.addEventListener('abort', abort, {once: true})
    worker.onmessage = (event: MessageEvent<{result?: Results[J['kind']]; error?: string}>) => {cleanup(); if (event.data.error) reject(Error(event.data.error)); else resolve(event.data.result!)}
    worker.onerror = event => {cleanup(); reject(Error(event.message))}
    worker.postMessage(job)
  })
}
