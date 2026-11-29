import { bits, byteCount, fields } from './search.mjs'

const root = new URL('./snapshot/', import.meta.url)
let directoryPromise
export function snapshotDirectory() {
  directoryPromise ??= fetch(new URL('current.json', root), {cache: 'no-cache'}).then(async response => {
    if (response.status === 404) return root // Previously published flat snapshots.
    if (!response.ok) throw Error(`Snapshot pointer: HTTP ${response.status}`)
    const {directory} = await response.json()
    return new URL(directory + '/', root)
  }).catch(error => {directoryPromise = undefined; throw error})
  return directoryPromise
}

async function load(file, signal) {
  const response = await fetch(new URL(file, await snapshotDirectory()), { signal })
  if (!response.ok) throw Error(`Snapshot file ${file}: HTTP ${response.status}`)
  return response
}

async function unpack(file, signal) {
  const response = await load(file, signal)
  return new Response(response.body.pipeThrough(new DecompressionStream('gzip')))
}

let manifest, hash, filters, lastShard, lastRows
export const snapshotInventory = {
  async page({ q, pageToken, signal }) {
    if (!manifest) {
      const bytes = await (await load('manifest.json', signal)).arrayBuffer()
      hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
        byte => byte.toString(16).padStart(2, '0')).join('')
      manifest = JSON.parse(new TextDecoder().decode(bytes))
    }
    const term = q.trim().toLowerCase()
    if (term && !filters) filters = new Uint8Array(await (await unpack('filters.bgz', signal)).arrayBuffer())
    const positions = bits(term)
    let [i, offset] = pageToken ? pageToken.split('/').map(Number) : [0, 0]
    const records = [], limit = 50
    for (; i < manifest.shards.length; i++, offset = 0) {
      if (term && !positions.every(bit => filters[i * byteCount + (bit >> 3)] & (1 << (bit & 7)))) continue
      const file = manifest.shards[i].file
      if (lastShard !== file) {
        const blob = await (await load(file, signal)).blob()
        const blocks = await Promise.all(manifest.shards[i].blocks.map(({ offset, bytes }) => {
          const compressed = blob.slice(offset, offset + bytes).stream()
          return new Response(compressed.pipeThrough(new DecompressionStream('gzip'))).text()
        }))
        signal.throwIfAborted()
        lastRows = blocks.join('').trimEnd().split('\n').map(line => JSON.parse(line))
        lastShard = file
      }
      for (; offset < lastRows.length; offset++) {
        const row = lastRows[offset]
        if (term && !fields(row).includes(term)) continue
        if (records.length === limit) return { records, limit, totalRecords: manifest.totalRecords,
          inventoryManifestSha256: hash, nextPageToken: `${i}/${offset}` }
        records.push(row)
      }
    }
    return { records, limit, totalRecords: manifest.totalRecords, inventoryManifestSha256: hash }
  }
}
