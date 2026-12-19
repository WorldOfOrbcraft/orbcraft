/**
 * The consumer sites of tools/sites/upgrade.ts and tools/sites/preflight.ts (0.43: shared): sibling repositories under
 * a root whose package.json takes orbcraft from a vendored `file:` tarball or a GitHub release asset.
 *
 * Config (optional, JSON, default <orbcraft>/.local/sites.json):
 *   { "root": "D:/repo", "exclude": ["solar"],
 *     "push": { "solar-clean": ["orbcraft-0.10", "orbcraft-0.10:main"] },
 *     "scripts": { "homo": ["check", "build"] } }
 */
import {existsSync, readFileSync, readdirSync} from 'node:fs'
import {join, resolve} from 'node:path'

export const PACKAGE = '@dajiaohuang/orbcraft'
export const NAME_RE = /dajiaohuang-orbcraft-([0-9][^"/\\]*?)\.tgz/
export const RELEASE_PREFIX = 'https://github.com/WorldOfOrbcraft/orbcraft/releases/'

export type SitesConfig = {
  root?: string
  exclude?: string[]
  push?: Record<string, string[]>
  scripts?: Record<string, string[]>
}

/** `--name value` from argv, or undefined. */
export function argValue(name: string, argv = process.argv): string | undefined {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 ? argv[i + 1] : undefined
}

/** The config file (`--config`, else .local/sites.json of this checkout) and the sites root (`--root`, the config's, else the checkout's parent). */
export function loadSites(argv = process.argv): {config: SitesConfig; configPath: string; root: string} {
  const here = resolve(import.meta.dir, '../..')
  const configPath = argValue('config', argv) ?? join(here, '.local/sites.json')
  const config: SitesConfig = existsSync(configPath) ? JSON.parse(readFileSync(configPath, 'utf8')) : {}
  const root = resolve(argValue('root', argv) ?? config.root ?? resolve(here, '..'))
  return {config, configPath, root}
}

/** Site directory names under `root` (or exactly `only`), minus the config's exclusions when `only` is not given. */
export function discoverSites(root: string, config: SitesConfig, only?: string[]): string[] {
  const names = only ?? readdirSync(root, {withFileTypes: true}).filter(d => d.isDirectory()).map(d => d.name)
  return names.filter(name => {
    if (!only && config.exclude?.includes(name)) return false
    const pkg = join(root, name, 'package.json')
    if (!existsSync(pkg) || !existsSync(join(root, name, '.git'))) return false
    const text = readFileSync(pkg, 'utf8')
    return text.includes(`"${PACKAGE}": "file:`) || text.includes(`"${PACKAGE}": "${RELEASE_PREFIX}`)
  })
}

/** The orbcraft dependency spec of a parsed package.json. */
export function orbcraftSpec(pkg: {dependencies?: Record<string, string>; devDependencies?: Record<string, string>}): string | undefined {
  return pkg.dependencies?.[PACKAGE] ?? pkg.devDependencies?.[PACKAGE]
}
