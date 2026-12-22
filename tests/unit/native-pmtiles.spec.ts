import {afterEach, expect, test} from 'bun:test'
import {zxyToTileId} from 'pmtiles'
import {pmtilesSource} from '../../src/data/pmtiles'

const originalFetch = globalThis.fetch
afterEach(() => {globalThis.fetch = originalFetch})

function varint(n: number): number[] {
  const out: number[] = []
  do {const b = n % 128; n = Math.floor(n / 128); out.push(b + (n ? 128 : 0))} while (n)
  return out
}

function fixture(id: number, leaf = false): Uint8Array {
  const dir = Uint8Array.from([1, ...varint(id), 1, 3, 1])
  const root = leaf ? Uint8Array.from([1, ...varint(id), 0, ...varint(dir.length), 1]) : dir
  const bytes = new Uint8Array(127 + root.length + (leaf ? dir.length : 0) + 3)
  bytes.set(new TextEncoder().encode('PMTiles'), 0); bytes[7] = 3
  const v = new DataView(bytes.buffer)
  const put = (i: number, n: number) => v.setBigUint64(i, BigInt(n), true)
  put(8, 127); put(16, root.length); put(40, 127 + root.length); put(48, leaf ? dir.length : 0)
  put(56, bytes.length - 3); put(64, 3)
  bytes[97] = 1; bytes[98] = 1; bytes[101] = 26
  bytes.set(root, 127); if (leaf) bytes.set(dir, 127 + root.length)
  bytes.set([7, 8, 9], bytes.length - 3)
  return bytes
}

function serve(bytes: Uint8Array, calls: string[]) {
  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const range = new Headers(init?.headers).get('range')!
    calls.push(range)
    const match = /^bytes=(\d+)-(\d+)$/.exec(range)!
    const start = Number(match[1]), end = Number(match[2])
    return new Response(bytes.slice(start, end + 1), {status: 206, headers: {'content-range': `bytes ${start}-${end}/${bytes.length}`, 'etag': '"v1"', 'cache-control': 'max-age=60'}})
  }) as unknown as typeof fetch
}

test('reads Hilbert tiles and caches root and leaf directories', async () => {
  for (const [z, x, y] of [[0, 0, 0], [1, 1, 0], [2, 2, 3], [12, 3423, 1763], [26, 40000000, 32000000]]) {
    const calls: string[] = []
    serve(fixture(zxyToTileId(z!, x!, y!), true), calls)
    const source = pmtilesSource('test')
    expect(Array.from(new Uint8Array((await source.read(z!, x!, y!))!.data))).toEqual([7, 8, 9])
    expect((await source.read(z!, x!, y!))!.cacheControl).toBe('max-age=60')
    expect(calls).toHaveLength(5)
  }
})

test('rejects corrupt headers, directories and ignored ranges', async () => {
  const bytes = fixture(0)
  bytes[127] = 0
  serve(bytes, [])
  await expect(pmtilesSource('test').read(0, 0, 0)).rejects.toThrow('entry count')
  globalThis.fetch = (async () => new Response(new Uint8Array(128), {status: 200})) as unknown as typeof fetch
  await expect(pmtilesSource('test').header()).rejects.toThrow('response')
  await expect(pmtilesSource('test').read(27, 0, 0)).rejects.toThrow('coordinates')
})

test('reads gzip directories and tiles and rejects unsupported compression', async () => {
  const compressedTile = Bun.gzipSync(new Uint8Array([7, 8, 9]))
  const root = Bun.gzipSync(Uint8Array.from([1, 0, 1, ...varint(compressedTile.length), 1]))
  const bytes = new Uint8Array(127 + root.length + compressedTile.length)
  bytes.set(fixture(0).subarray(0, 127)); bytes.set(root, 127); bytes.set(compressedTile, 127 + root.length)
  const view = new DataView(bytes.buffer)
  view.setBigUint64(16, BigInt(root.length), true)
  view.setBigUint64(56, BigInt(127 + root.length), true)
  view.setBigUint64(64, BigInt(compressedTile.length), true)
  bytes[97] = 2; bytes[98] = 2
  serve(bytes, [])
  expect(Array.from(new Uint8Array((await pmtilesSource('test').read(0, 0, 0))!.data))).toEqual([7, 8, 9])
  bytes[97] = 3
  await expect(pmtilesSource('test').read(0, 0, 0)).rejects.toThrow('unsupported compression')
})

test('cold concurrent reads share metadata, not mutable tile buffers', async () => {
  const calls: string[] = []
  serve(fixture(0, true), calls)
  const source = pmtilesSource('test')
  const results = await Promise.all(Array.from({length: 128}, () => source.read(0, 0, 0)))
  expect(calls).toHaveLength(3 + results.length)
  expect(new Set(results.map(r => r!.data)).size).toBe(results.length)
  expect(calls.filter(r => r === 'bytes=0-126')).toHaveLength(1)
})

test('failed metadata can be retried and aborting a reader leaves its peers alone', async () => {
  const source = pmtilesSource('test')
  const broken = fixture(0)
  broken[127] = 0
  serve(broken, [])
  await expect(source.read(0,0,0)).rejects.toThrow('entry count')
  serve(fixture(0), [])
  const first = source.read(0,0,0)
  await expect(source.read(0,0,0,AbortSignal.abort())).rejects.toThrow()
  expect(new Uint8Array((await first)!.data)).toEqual(new Uint8Array([7,8,9]))
})
