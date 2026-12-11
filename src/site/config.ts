// Finding and loading a site's site.config.mjs (0.20.0, #157): `orbcraft-site` and `orbcraft-phone-perf --site` read
// the configuration the same way, and serve the same build from it. Node or Bun.

import {existsSync} from 'node:fs'
import {basename, dirname, join, resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import type {SiteConfig} from './checks'

/** The configuration files looked for, in order (`site.config.ts` under Bun only, which imports TypeScript). */
export function siteConfigFiles(): string[] {
  return ['site.config.mjs', 'site.config.js', ...((globalThis as {process?: {versions?: {bun?: string}}}).process?.versions?.bun ? ['site.config.ts'] : [])]
}

/** The first configuration file in `dir` (default the working directory), or null. */
export function findSiteConfig(dir = process.cwd()): string | null {
  return siteConfigFiles().map(file => resolve(dir, file)).find(file => existsSync(file)) ?? null
}

/**
 * Imports a configuration (`export default defineSite({...})`, or `export const config`): the file given, else the
 * first of siteConfigFiles() in the working directory. `root` defaults to the file's folder, `configFile` is its name.
 */
export async function loadSiteConfig(path?: string): Promise<SiteConfig & {root: string; configFile: string}> {
  const found = path ? resolve(path) : findSiteConfig()
  if (!found || !existsSync(found)) throw new Error(`orbcraft-site: no ${path ?? siteConfigFiles().join(', ')} here (pass --config)`)
  const module = await import(pathToFileURL(found).href)
  const config = module.default ?? module.config
  if (!config || typeof config !== 'object') throw new Error(`orbcraft-site: ${found} has no default export`)
  return {root: dirname(found), configFile: basename(found), ...config}
}

/** The build folder of a configuration, absolute: `vercel.outputDirectory` (default `dist`) under its root. */
export function siteOutputDir(config: SiteConfig): string {
  return join(config.root ?? process.cwd(), (config.vercel && config.vercel.outputDirectory) || 'dist')
}
