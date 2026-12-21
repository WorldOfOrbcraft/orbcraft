import {createHash} from 'node:crypto'
import {createReadStream} from 'node:fs'
import {mkdir, rmdir, unlink, writeFile} from 'node:fs/promises'
import {join, resolve} from 'node:path'
import {mediaLimits, mediaType, videoEncoders} from './formats'
import {AgentFault, fields, record, type ExportOptions, type AgentData, type PreparedScene} from './contracts'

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

function checkOptions(input: unknown, out: string[]): ExportOptions {
  if (input === undefined) return {}
  record(input, 'options')
  fields(input, Object.keys(mediaLimits), 'options')
  for (const key of ['threads', 'sizeMm', 'diameterM'] as const) {
    const value = input[key]
    if (value === undefined) continue
    const {minimum, maximum} = mediaLimits[key]
    const applies = key === 'sizeMm' ? ['print'] : key === 'diameterM' ? ['unreal', 'unity'] : ['mp4', 'webm', 'soundtrack']
    if (!applies.some(format => out.includes(format)))
      throw new AgentFault('invalid_input', key + ' only applies to ' + applies.join(' or '))
    if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum ||
        key === 'threads' && !Number.isInteger(value))
      throw new AgentFault('invalid_input', key + ' must be ' + (key === 'threads' ? 'an integer ' : '') + 'in ' + minimum + '..' + maximum)
  }
  if (input.encoder !== undefined && ((!out.includes('mp4') && !out.includes('soundtrack')) || !videoEncoders.some(e => e === input.encoder)))
    throw new AgentFault('invalid_input', 'MP4 encoder must be ' + videoEncoders.join(', '))
  return input as ExportOptions
}

/** A manifest is the completion marker. A fresh, exclusively created directory belongs to only one request. */
export async function writeAssets(directory: string, state: PreparedScene, rev: number, name: unknown, out: unknown, requested?: unknown): Promise<AgentData> {
  if (typeof name !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(name) || device.test(name))
    throw new AgentFault('invalid_input', 'Use a new folder name of 1 to 64 letters, digits, hyphens or underscores. Avoid device names.')
  if (!Array.isArray(out) || !out.length || out.length > Object.keys(state.files).length || new Set(out).size !== out.length ||
      out.some(key => typeof key !== 'string' || !Object.hasOwn(state.files, key)))
    throw new AgentFault('invalid_input', 'Choose distinct ' + state.kind + ' formats from ' + Object.keys(state.files).join(', '))

  const options = checkOptions(requested, out)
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
      const metadata = await state.write(format, path, options)
      files.push({...metadata, format, file, mimeType:mediaType(file), ...await digest(path)})
    }
    const {reused: _cacheHit, ...summary} = state.summary
    const body = {protocol: 1, rev, kind: state.kind, scene: state.scene, summary, ...(requested !== undefined && {options}), files}
    paths.push(manifest)
    await writeFile(manifest, JSON.stringify(body, null, 2) + '\n', {flag: 'wx'})
    return {folder, files: files.map(item => item.file), manifest,
      assets:files.map(({format,file,mimeType,bytes,sha256})=>({format,file,mimeType,bytes,sha256}))}
  } catch (error) {
    // Never remove a competing writer's file or recurse into unrelated entries.
    if (exists(error) || error instanceof AgentFault && error.code === 'output_exists') paths.pop()
    for (const path of paths) await unlink(path).catch(() => {})
    await rmdir(folder).catch(() => {})
    throw error
  }
}
