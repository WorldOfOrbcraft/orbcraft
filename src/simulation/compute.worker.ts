import type {SimulationJob} from './worker'
import {diffuseTerrain} from './erosion'
import {reconstructLayers, reconstructPlateDrift} from './tectonics'
import {analyzeDrainage} from './hydrology'
import {illustrativeClimate} from './climate'
self.onmessage = (event: MessageEvent<SimulationJob>) => {
  const job = event.data
  try {
    switch (job.kind) {
      case 'diffusion': {
        const result = diffuseTerrain(job.grid, job.iterations, job.rate)
        self.postMessage({result}, {transfer: [result.values.buffer]})
        break
      }
      case 'tectonics':
        self.postMessage({result: reconstructLayers(job.layers, job.motions, job.timeMyr)})
        break
      case 'plate-drift': {
        const result = reconstructPlateDrift(job.grid, job.layers, job.model, job.timeMyr)
        self.postMessage({result}, {transfer: [result.terrain.values.buffer]})
        break
      }
      case 'drainage': {
        const result = analyzeDrainage(job.grid, job.options)
        self.postMessage({result}, {transfer: [result.receiver.buffer, result.accumulationM2.buffer, result.basinLabels.buffer, result.surface.routing.buffer, result.surface.lakeDepthM.buffer, result.surface.outlet.buffer, result.surface.waterLevel.values.buffer]})
        break
      }
      case 'climate': {
        const result = illustrativeClimate(job.grid, job.options)
        self.postMessage({result}, {transfer: [result.temperatureC.buffer, result.precipitationMm.buffer, result.meanTemperatureC.buffer, result.annualPrecipitationMm.buffer]})
        break
      }
    }
  }
  catch (error) {self.postMessage({error: String(error)})}
}
