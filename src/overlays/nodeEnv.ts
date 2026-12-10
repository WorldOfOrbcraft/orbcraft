/**
 * Whether a bundler wrote `process.env.NODE_ENV` into the package where the realm has no `process`, as Vite's dev
 * server does in the browser (docs/cull-dev-0156.md). A page loaded without a bundler has neither, and reading it
 * throws there, which says no. The test of a build for development is
 * `(typeof process !== 'undefined' || nodeEnvWritten()) && process.env.NODE_ENV !== 'production'`: a production build
 * makes its right side false and folds it away with this call; nothing else reads NODE_ENV without `process`.
 */
export function nodeEnvWritten(): boolean {
  try {
    return typeof process.env.NODE_ENV === 'string'
  } catch {
    return false
  }
}
