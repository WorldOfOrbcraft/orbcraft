import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { mkdir, readFile, copyFile } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

const release = JSON.parse(await readFile('data-release.json', 'utf8'))
const response = await fetch(process.env.DATA_ARCHIVE_URL || release.url)
if (!response.ok) throw new Error(`Archive returned HTTP ${response.status}`)
const hash = createHash('sha256')
let bytes = 0
const stream = Readable.fromWeb(response.body! as import("node:stream/web").ReadableStream<Uint8Array>)
stream.on('data', chunk => {
  hash.update(chunk)
  bytes += chunk.length
  if (bytes > release.bytes) stream.destroy(new Error('Archive exceeds pinned size'))
})
await pipeline(stream, createWriteStream('archive.tgz', { flags: 'wx' }))
if (hash.digest('hex') !== release.sha256 || bytes !== release.bytes) throw new Error('Data release integrity mismatch')
await mkdir('site')
execFileSync('tar', ['-xzf', 'archive.tgz', '-C', 'site'])
await copyFile('data-release.json', 'site/data-release.json')
