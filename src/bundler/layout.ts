// The precompressed layout (0.23.0, audit group 15): the one place that knows where precompressAssets() puts its
// copies and how a request finds them. precompressAssets writes by it, vercelBrotliRoutes and the vercel.json lint
// route by it, the first-screen budget measures by it, and the local servers (./site serveStatic, orbcraft-phone-perf)
// serve by it. Pure string functions over URL paths (`/` separators) and an `exists` callback: nothing here touches
// the file system, so it runs anywhere.
//
// Two layouts:
// - `vercel` (the default of precompressAssets): `<dir>/<path>` moves to `<dir>-br/<path>` (Brotli) and
//   `<dir>-identity/<path>` (as built, or stored gzip with `gzipFallback`); the rules rewrite `<dir>/<path>` to one.
// - `sibling`: `<file>.br` (and `<file>.gz`) beside each file, which stays (nginx `brotli_static`, Caddy).

/** Suffix of the folder holding the Brotli copies. */
export const BROTLI_SUFFIX = '-br'
/** Suffix of the folder holding the files as built (the fallback for clients without Brotli). */
export const IDENTITY_SUFFIX = '-identity'

export type PrecompressedSide = 'br' | 'identity'
/** A copy found for a request: its path in the build and the `Content-Encoding` to send it with (null: none). */
export interface PrecompressedCopy {path: string; encoding: 'br' | 'gzip' | null}

/** The two folders of the `vercel` layout for a folder (a path on disk or a URL path; trailing separators dropped). */
export function precompressedPaths(dir: string): {br: string; identity: string} {
  const trimmed = dir.replace(/[\\/]+$/, '')
  return {br: trimmed + BROTLI_SUFFIX, identity: trimmed + IDENTITY_SUFFIX}
}

/** Where `path` (under `folder`, both URL paths) lies in one side of the `vercel` layout, or null when it is not under it. */
export function precompressedPathOf(folder: string, path: string, side: PrecompressedSide): string | null {
  const base = folder.replace(/\/+$/, '')
  if (!path.startsWith(base + '/')) return null
  return base + (side === 'br' ? BROTLI_SUFFIX : IDENTITY_SUFFIX) + path.slice(base.length)
}

/** Whether an `Accept-Encoding` header accepts a coding (by name, ignoring `q=0`). */
export function acceptsEncoding(header: string | undefined | null, coding: 'br' | 'gzip'): boolean {
  if (!header) return false
  for (const part of header.toLowerCase().split(',')) {
    const [name, ...params] = part.split(';').map(each => each.trim())
    if (name !== coding && name !== '*') continue
    const q = params.find(param => param.startsWith('q='))
    if (!q || Number(q.slice(2)) > 0) return true
  }
  return false
}

/**
 * The `vercel` layout copy of a URL path that is not in the build as such: for `/assets/a/b.js`, `/assets-br/a/b.js`
 * (encoding `br`, when `brotli`) or `/assets-identity/a/b.js` (none), trying each folder of the path from the top.
 * Null when there is none. `exists` takes URL paths of the build.
 */
export function findPrecompressed(path: string, brotli: boolean, exists: (path: string) => boolean): PrecompressedCopy | null {
  const parts = path.split('/').filter(Boolean)
  for (let k = 1; k < parts.length; k++) {
    const folder = '/' + parts.slice(0, k).join('/'), rest = '/' + parts.slice(k).join('/')
    if (brotli && exists(folder + BROTLI_SUFFIX + rest)) return {path: folder + BROTLI_SUFFIX + rest, encoding: 'br'}
    if (exists(folder + IDENTITY_SUFFIX + rest)) return {path: folder + IDENTITY_SUFFIX + rest, encoding: null}
  }
  return null
}

/** The `sibling` layout copy of a file that exists: `<path>.br` or `<path>.gz` as the client accepts; null to send it as it is. */
export function findSibling(path: string, accepts: {br?: boolean; gzip?: boolean}, exists: (path: string) => boolean): PrecompressedCopy | null {
  if (accepts.br && exists(path + '.br')) return {path: path + '.br', encoding: 'br'}
  if (accepts.gzip && exists(path + '.gz')) return {path: path + '.gz', encoding: 'gzip'}
  return null
}
