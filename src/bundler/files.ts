// The files of a folder (0.24.0): one walk for the build-time tools that list a build or a source folder —
// precompressAssets, routePreload's public folder, ./site's listOutput and the first-screen budget. Node only.

import {readdirSync} from 'node:fs'
import {join} from 'node:path'

/**
 * Every file under `dir`, as `/`-separated paths relative to it (`assets/index-abc.js`), sorted; none when the folder
 * is missing. Folders are followed, links to files count as files only when `readdir` says so (no link is followed).
 */
export function listFiles(dir: string): string[] {
  const out: string[] = []
  const walk = (at: string, prefix: string) => {
    let entries
    try { entries = readdirSync(at, {withFileTypes: true}) } catch { return }
    for (const entry of entries) {
      if (entry.isDirectory()) walk(join(at, entry.name), prefix + entry.name + '/')
      else if (entry.isFile()) out.push(prefix + entry.name)
    }
  }
  walk(dir, '')
  return out.sort()
}
