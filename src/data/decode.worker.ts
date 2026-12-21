import {decodeWorkerJob} from '../core/workerJob'
// Worker side of `createTileDecoder` (./decodeWorker.ts), 0.50: the page's own decoders, run here.
import {serveWorkerRpc} from '../core/workerRpc'
import {decodeTileJob, transferablesOf, type DecodeJob, type DecodeResult} from './decodeJobs'

serveWorkerRpc<DecodeJob, DecodeResult>(job => decodeTileJob(job), {
  decode: decodeWorkerJob<DecodeJob>,
  transfer: result => transferablesOf(result as DecodeResult),
  errorMessage: error => error instanceof Error ? `${error.name}: ${error.message}` : String(error),
})
