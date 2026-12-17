import {createHash} from 'node:crypto'
import {createReadStream} from 'node:fs'
import {mkdir, rmdir, unlink, writeFile} from 'node:fs/promises'
import {join, resolve} from 'node:path'
import {AgentFault, type AgentData, type PreparedScene} from './contracts'

const device = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i
const exists = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'EEXIST'

async function digest(path: string) {
  const hash = createHash('sha256')
  let bytes = 0
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk)
    bytes += chunk.length
  }
  return {bytes, sha256: hash.digest('hex')}
}

/** A manifest is the completion marker. A fresh, exclusively created directory belongs to only one request. */
export async function writeAssets(directory: string, state: PreparedScene, rev: number, name: unknown, out: unknown): Promise<AgentData> {
  if (typeof name !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(name) || device.test(name))
    throw new AgentFault('invalid_input', 'Use a new folder name of 1 to 64 letters, digits, hyphens or underscores. Avoid device names.')
  if (!Array.isArray(out) || !out.length || out.length > Object.keys(state.files).length || new Set(out).size !== out.length ||
      out.some(key => typeof key !== 'string' || !Object.hasOwn(state.files, key)))
    throw new AgentFault('invalid_input', 'Choose distinct ' + state.kind + ' formats from ' + Object.keys(state.files).join(', '))

  const root = resolve(directory), folder = join(root, name), manifest = join(folder, 'manifest.json')
  await mkdir(root, {recursive: true})
  try { await mkdir(folder) } catch (error) {
    if (exists(error)) throw new AgentFault('output_exists', 'Output already exists. Choose a new name.')
    throw error
  }
  const paths: string[] = []
  const files = []
  try {
    for (const format of out) {
      const file = state.files[format], path = join(folder, file)
      paths.push(path)
      const metadata = await state.write(format, path)
      files.push({...metadata, format, file, ...await digest(path)})
    }
    const {reused: _cacheHit, ...summary} = state.summary
    const body = {protocol: 1, rev, kind: state.kind, scene: state.scene, summary, files}
    paths.push(manifest)
    await writeFile(manifest, JSON.stringify(body, null, 2) + '\n', {flag: 'wx'})
    return {folder, files: files.map(item => item.file), manifest}
  } catch (error) {
    // Never remove a competing writer's file or recurse into unrelated entries.
    if (exists(error)) paths.pop()
    for (const path of paths) await unlink(path).catch(() => {})
    await rmdir(folder).catch(() => {})
    throw error
  }
}
