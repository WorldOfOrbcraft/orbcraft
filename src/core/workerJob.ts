/** Decode the legacy {id, job} envelope, including cancellation without a job. */
export function decodeWorkerJob<T>(message: unknown) {
  const {id, cancel, job} = (message ?? {}) as {id?: unknown; cancel?: boolean; job?: T}
  return typeof id === 'number' ? {id, cancel, request: job} : undefined
}
