import type {SimulationJob} from './worker'
import {diffuseTerrain} from './erosion'
import {reconstructLayers, reconstructPlateDrift} from './tectonics'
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
    }
  }
  catch (error) {self.postMessage({error: String(error)})}
}
