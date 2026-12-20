// Worker side of `shadeElevationGridAsync` (./shadeAsync.ts), 0.50: one band of rows a request.
import {serveWorkerRpc} from '../core/workerRpc'
import {shadeBand, type ShadeBandJob} from './shadeBand'

serveWorkerRpc<ShadeBandJob, Uint8ClampedArray>(job => shadeBand(job), {
  decode: message => {
    const {id, cancel, job} = (message ?? {}) as {id?: unknown; cancel?: boolean; job?: ShadeBandJob}
    return typeof id === 'number' ? {id, cancel, request: job} : undefined
  },
  transfer: result => [(result as Uint8ClampedArray).buffer],
  errorMessage: error => String(error),
})
