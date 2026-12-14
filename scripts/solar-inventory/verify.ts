import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { open, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { solarInventory } from '../../runtime/public/packs/solar/inventory/client.mts'

const [origin, root] = process.argv.slice(2)
if (!origin || !root) throw new Error('Usage: bun scripts/solar-inventory/verify.ts SERVICE_URL INVENTORY_DIR')
const pointer = await readFile(resolve(root, 'current.json'), 'utf8').catch(error => {
  if (error.code === 'ENOENT') return null
  throw error
})
const directory = pointer === null ? root : resolve(root, JSON.parse(pointer).directory)
const digest = (input: string | Uint8Array) => createHash('sha256').update(input).digest('hex')
const bytes = await readFile(resolve(directory, 'manifest.json'))
type Block = {bytes: number; offset: number; uncompressedBytes: number; sha256: string; rowStart: number}
type Shard = {file: string; count: number; blocks: Block[]}
const manifest: {schemaVersion: number; totalRecords: number; shards: Shard[]; elementTableUpdated: string} = JSON.parse(bytes.toString('utf8'))
const hash = digest(bytes)
assert.equal(manifest.schemaVersion, 2)
assert.equal(manifest.shards.reduce((total, shard) => total + shard.count, 0), manifest.totalRecords)
const client = solarInventory(origin)

async function blockRows(shard: Shard, block: Block) {
  const file = await open(resolve(directory, shard.file), 'r')
  try {
    const compressed = Buffer.alloc(block.bytes)
    assert.equal((await file.read(compressed, 0, block.bytes, block.offset)).bytesRead, block.bytes)
    assert.equal(digest(compressed), block.sha256)
    return gunzipSync(compressed, { maxOutputLength: block.uncompressedBytes })
      .toString('utf8').trimEnd().split('\n').map(line => JSON.parse(line))
  } finally {
    await file.close()
  }
}

const firstShard = manifest.shards[0]
const firstRows = await blockRows(firstShard, firstShard.blocks[0])
const first = await client.page({ limit: 10 })
assert.equal(first.inventoryManifestSha256, hash)
assert.equal(first.totalRecords, manifest.totalRecords)
assert.equal(first.shards, manifest.shards.length)
assert.deepEqual(first.records, firstRows.slice(0, 10))
assert.ok(first.nextPageToken)
const second = await client.page({ pageToken: first.nextPageToken, limit: 10 })
assert.deepEqual(second.records, firstRows.slice(10, 20))
await assert.rejects(client.page({ q: 'Ceres', pageToken: first.nextPageToken }), /HTTP 400/)

// Only the verifier knows Solar's v1 cursor layout. The browser uses opaque tokens.
const lastShard = manifest.shards.at(-1)!

const lastBlock = lastShard.blocks.at(-1)!
const position = Buffer.from(`${manifest.shards.length - 1}:${lastBlock.rowStart}`).toString('base64url')
const tail = await client.page({ pageToken: `v1.${hash}.${digest('')}.${position}`, limit: 128 })
assert.equal(tail.nextPageToken, '')
assert.deepEqual(tail.records, await blockRows(lastShard, lastBlock))

const representatives = []
for (const [q, id] of [['Ceres', 'sb:asteroid:1'], ['Pluto', 'sb:asteroid:134340'], ['Earth', 'naif:399']]) {
  const result = await client.page({ q, limit: 500 })
  const row = result.records.find((record: {id: string}) => record.id === id)
  assert.ok(row, `${q} search omitted ${id}`)
  assert.deepEqual(await client.detail(id), row)
  representatives.push({ q, id, source: row.source, category: row.category })
}
assert.deepEqual(await client.detail(tail.records.at(-1).id), tail.records.at(-1))
console.log(JSON.stringify({
  manifestSha256: hash,
  elementTableUpdated: manifest.elementTableUpdated,
  totalRecords: first.totalRecords,
  shards: first.shards,
  first: first.records[0].id,
  last: tail.records.at(-1).id,
  representatives,
}, null, 2))
