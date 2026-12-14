import {dirname, join, parse} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
export async function dependencyRoot(name:string, parent?:URL) {
  const entry = parent ? createRequire(new URL('package.json', parent)).resolve(name) : fileURLToPath(import.meta.resolve(name))
  let directory = dirname(entry)
  while (directory !== parse(directory).root) {
    try {const pkg = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8')); if (pkg.name === name) return pathToFileURL(directory + '/')}
    catch (error) {if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error}
    directory = dirname(directory)
  }
  throw Error(`Cannot locate installed dependency ${name}`)
}
