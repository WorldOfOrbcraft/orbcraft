// One-time, explicit foundation extraction. Never writes to a source repository.
import {readFile, writeFile, mkdir} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {resolve, dirname} from 'node:path'
const root = resolve(import.meta.dirname, '..')
const entries = [
  ['evo', 'src/utils/mapDisplayDetail.ts', 'src/geometry/mapDisplayDetail.ts'],
  ['evo', 'src/utils/projectionGeometry.ts', 'src/geometry/projectionGeometry.ts'],
  ['homo', 'shared/terrainDetail.ts', 'src/terrain/terrainDetail.ts'],
  ['homo', 'shared/coastEstimate.ts', 'src/terrain/coastEstimate.ts'],
  ['homo', 'shared/rasterCoast.ts', 'src/terrain/rasterCoast.ts'],
  ['homo', 'shared/coastBinary.ts', 'src/terrain/coastBinary.ts'],
  ['homo', 'shared/coast.ts', 'src/geometry/coast.ts'],
  ['homo', 'shared/coastComposite.ts', 'src/geometry/coastComposite.ts'],
]
const manifest = []
for (const [project, source, target] of entries) {
  const bytes = await readFile(resolve(root, '..', project, source))
  let code = bytes.toString('utf8').replace(/from 'd3'/g, "from 'd3-geo'").replace(/from'\.\/geography'/g, "from'../core/types'")
  if (target.endsWith('projectionGeometry.ts')) code = code.replace("import type { PaleogeographyFeatureCollection } from '../types'\n", '').replaceAll('PaleogeographyFeatureCollection', 'FeatureCollection')
  await mkdir(dirname(resolve(root, target)), {recursive: true})
  await writeFile(resolve(root, target), `// Extracted from ${project}/${source}; provenance in docs/extraction.json.\n${code}`)
  manifest.push({project, source, target, sourceSha256: createHash('sha256').update(bytes).digest('hex')})
}
await mkdir(resolve(root, 'docs'), {recursive: true})
await writeFile(resolve(root, 'docs/extraction.json'), JSON.stringify({capturedAt: new Date().toISOString(), entries: manifest}, null, 2) + '\n')
