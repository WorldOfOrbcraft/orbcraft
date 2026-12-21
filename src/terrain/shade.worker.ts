import {decodeWorkerJob} from '../core/workerJob'
// Worker side of `shadeElevationGridAsync` (./shadeAsync.ts), 0.50: one band of rows a request.
import {serveWorkerRpc} from '../core/workerRpc'
import {shadeBand, type ShadeBandJob} from './shadeBand'

serveWorkerRpc<ShadeBandJob, Uint8ClampedArray>(job => shadeBand(job), {
  decode: decodeWorkerJob<ShadeBandJob>,
  transfer: result => [(result as Uint8ClampedArray).buffer],
  errorMessage: error => String(error),
})
