import {readdir, readFile, writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {relative, sep} from 'node:path'

const root = new URL('../public/packs/', import.meta.url)
const projects: {name: string; pack: string; lang: string; path: string}[] = []
async function visit(directory: URL) {
  for (const entry of await readdir(directory, {withFileTypes: true})) {
    const path = new URL(encodeURIComponent(entry.name) + (entry.isDirectory() ? '/' : ''), directory)
    if (entry.isDirectory()) await visit(path)
    else if (entry.name.endsWith('.orbcraft.json')) {
      const parts = relative(fileURLToPath(root), fileURLToPath(path)).split(sep)
      const locale = parts.indexOf('locales')
      const {name} = JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''))
      projects.push({name, pack: parts[0], lang: locale < 0 ? 'en' : parts[locale + 1], path: parts.join('/')})
    }
  }
}
await visit(root)
projects.sort((a, b) => a.path.localeCompare(b.path, 'en'))
await writeFile(new URL('projects.json', root), JSON.stringify(projects) + '\n')
