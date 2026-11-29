import {spawnSync} from 'node:child_process'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const [source, output] = process.argv.slice(2)
if (!source) throw Error('Usage: node scripts/solar-inventory/bundle.mjs SOURCE_DIR [OUTPUT_DIR]')
const target = output ? resolve(output) : fileURLToPath(new URL('../../public/packs/solar/inventory/snapshot/', import.meta.url))
const result = spawnSync('go', ['run', '.', resolve(source), target], {cwd: new URL('.', import.meta.url), stdio: 'inherit'})
if (result.error) throw result.error
process.exitCode = result.status ?? 1
