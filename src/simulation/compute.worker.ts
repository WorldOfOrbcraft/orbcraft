import type {SimulationJob, SimulationResult} from './worker'
import {serveWorkerRpc} from '../render/workerRpc'
import {diffuseTerrain} from './erosion'
import {reconstructLayers, reconstructPlateDrift} from './tectonics'
import {analyzeDrainage, type DrainageAnalysis} from './hydrology'
import {illustrativeClimate, type IllustrativeClimate} from './climate'
import type {ElevationGrid} from '../core/elevationGrid'
import type {PlateDriftResult} from './tectonics'

function compute(job: SimulationJob): SimulationResult {
  switch (job.kind) {
    case 'diffusion': return diffuseTerrain(job.grid, job.iterations, job.rate)
    case 'tectonics': return reconstructLayers(job.layers, job.motions, job.timeMyr)
    case 'plate-drift': return reconstructPlateDrift(job.grid, job.layers, job.model, job.timeMyr)
    case 'drainage': return analyzeDrainage(job.grid, job.options)
    case 'climate': return illustrativeClimate(job.grid, job.options)
  }
}
/** The result's typed arrays, moved to the page rather than copied. */
function transfer(result: unknown, job: SimulationJob): Transferable[] {
  switch (job.kind) {
    case 'diffusion': return [(result as ElevationGrid).values.buffer]
    case 'plate-drift': return [(result as PlateDriftResult).terrain.values.buffer]
    case 'drainage': {
      const r = result as DrainageAnalysis
      return [r.receiver.buffer, r.accumulationM2.buffer, r.basinLabels.buffer, r.surface.routing.buffer, r.surface.lakeDepthM.buffer, r.surface.outlet.buffer, r.surface.waterLevel.values.buffer]
    }
    case 'climate': {
      const r = result as IllustrativeClimate
      return [r.temperatureC.buffer, r.precipitationMm.buffer, r.meanTemperatureC.buffer, r.annualPrecipitationMm.buffer]
    }
    default: return []
  }
}
serveWorkerRpc<SimulationJob, SimulationResult>(compute, {
  decode: message => {
    const {id, cancel, job} = (message ?? {}) as {id?: unknown; cancel?: boolean; job?: SimulationJob}
    return typeof id === 'number' ? {id, cancel, request: job} : undefined
  },
  transfer: (result, job) => transfer(result, job),
  errorMessage: error => String(error),
})
