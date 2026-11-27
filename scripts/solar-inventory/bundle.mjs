import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { bits, byteCount, fields } from '../../public/packs/solar/inventory/search.mjs'

const source = process.argv[2]
const target = new URL('../../public/packs/solar/inventory/snapshot/', import.meta.url)
const manifest = await readFile(join(source, 'manifest.json'))
const { shards, totalRecords } = JSON.parse(manifest)
const filters = Buffer.alloc(shards.length * byteCount)
let total = 0
await mkdir(target, {recursive: true})
for (const [i, shard] of shards.entries()) {
  const bytes = await readFile(join(source, shard.file))
  if (createHash('sha256').update(bytes).digest('hex') !== shard.sha256) throw Error(shard.file)
  const data = gunzipSync(bytes).toString('utf8').trimEnd()
  const lines = data.split('\n')
  if (lines.length !== shard.count) throw Error('Row count: ' + shard.file)
  for (const line of lines) {
    for (const field of fields(JSON.parse(line))) {
      for (const bit of bits(field)) filters[i * byteCount + (bit >> 3)] |= 1 << (bit & 7)
    }
  }
  await writeFile(new URL(shard.file, target), bytes)
  total += lines.length
}
if (total !== totalRecords) throw Error('Total count mismatch')
await writeFile(new URL('manifest.json', target), manifest)
await writeFile(new URL('filters.bgz', target), gzipSync(filters))
console.log(total, 'records bundled')
