import {expect, test} from 'bun:test'
import {decodePointCatalog, encodePointCatalog, pointCatalogLevels, pointCatalogStream, type PointCatalogStreamLevel} from '../../src/overlays/cloud'

const points = [[-2.125, 3.25], [0, 0.001], [9.125, -8.125]]
const names = ['星', '', '\uFEFFSol']
const options = {
  coordinates: (point: number[]) => point,
  levels: [[0], [], [2, 1]],
  attributes: {['__proto__']: (_: number[], index: number) => index},
  name: (_: number[], index: number) => names[index],
}

function chunks(bytes: Uint8Array, step: number) {
  let offset = 0
  return new ReadableStream<Uint8Array>({pull(controller) {
    if (offset >= bytes.length) {controller.close(); return}
    controller.enqueue(bytes.subarray(offset, offset + step))
    offset += step
  }})
}

for (const precision of ['float32', 'float64', 'fixed32'] as const) {
  test(`decodes ${precision} from arbitrary chunk boundaries with complete level metadata`, async () => {
    const encoded = encodePointCatalog(points, {...options, precision, scale: precision === 'fixed32' ? [8, 1, 1000] : undefined})
    const whole = decodePointCatalog(encoded)
    const seen: PointCatalogStreamLevel[] = []
    for await (const level of pointCatalogStream(new Response(chunks(encoded, 1)))) seen.push(level)
    expect(seen).toEqual(whole.levels.map((level, levelIndex) => ({...level, dimensions: 2, levelIndex, levelCount: 3, pointCount: 3})))
    expect(seen.map(level => level.names)).toEqual([[names[0]], [], [names[2], names[1]]])
    expect(new DataView(encoded.buffer).getUint16(4, true)).toBe(precision === 'fixed32' ? 2 : 1)
  })
}

test('emits the first level without waiting for the next and unlocks after early return', async () => {
  const encoded = encodePointCatalog(points, options)
  const view = new DataView(encoded.buffer)
  const firstHeader = 32 // 20-byte prefix, u16 plus nine attribute bytes, then alignment.
  const firstEnd = firstHeader + 8 + view.getUint32(firstHeader + 4, true)
  let cancelled = false
  const source = new ReadableStream<Uint8Array>({start(controller) {
    controller.enqueue(encoded.slice(0, firstEnd))
  }, cancel() {cancelled = true}})
  const iterator = pointCatalogStream(source)
  expect((await iterator.next()).value).toMatchObject({count: 1, levelIndex: 0, levelCount: 3})
  await iterator.return(undefined)
  expect(cancelled).toBe(true)
  expect(source.locked).toBe(false)
})

test('aborts a pending read and rejects truncated headers and bodies', async () => {
  let cancelled: unknown
  const source = new ReadableStream<Uint8Array>({cancel(reason) {cancelled = reason}})
  const controller = new AbortController(), reason = new Error('cancelled')
  const next = pointCatalogStream(source, {signal: controller.signal}).next()
  controller.abort(reason)
  await expect(next).rejects.toBe(reason)
  expect(cancelled).toBe(reason)
  expect(source.locked).toBe(false)

  const encoded = encodePointCatalog(points, options)
  for (const truncated of [encoded.subarray(0, 17), encoded.subarray(0, 31), encoded.subarray(0, -1)]) {
    const read = async () => {for await (const _ of pointCatalogStream(chunks(truncated, 5))) { /* drain */ }}
    await expect(read()).rejects.toThrow('stream is truncated')
  }
})

test('nearest fixed32 rounding bounds error and rejects invalid scale and coordinates', () => {
  const rows = [[-0.187, 0.187], [-0x80000000 / 8, 0x7fffffff / 8]]
  const encode = (values: number[][], scale: number | number[] | undefined) => encodePointCatalog(values, {
    coordinates: point => point, precision: 'fixed32', scale,
  })
  const {coordinates} = decodePointCatalog(encode(rows, 8)).levels[0]
  expect(coordinates).toEqual(new Float64Array([-0.125, 0.125, ...rows[1]]))
  for (const scale of [undefined, 0, -1, Infinity, NaN, [], [1, 2]]) expect(() => encode(rows, scale)).toThrow('scale')
  for (const value of [Infinity, NaN, 0x80000000 / 8, -0x80000001 / 8]) expect(() => encode([[value, 0]], 8)).toThrow('coordinate')
})

test('validates the body boundary before decoding arrays and rejects malformed scale and names', async () => {
  function invalid(change: (view: DataView) => void) {
    const bytes = encodePointCatalog([[1, 2]], {coordinates: point => point, precision: 'fixed32', scale: 10, name: () => 'a'})
    change(new DataView(bytes.buffer))
    return bytes
  }
  for (const [change, message] of [
    [(view: DataView) => view.setUint32(28, 8, true), 'level length'],
    [(view: DataView) => view.setUint32(24, 5, true), 'point count'],
    [(view: DataView) => view.setFloat64(32, Infinity, true), 'scale'],
    [(view: DataView) => view.setUint32(52, 100, true), 'name offsets'],
  ] as const) {
    const bytes = invalid(change)
    expect(() => decodePointCatalog(bytes)).toThrow(message)
    await expect(pointCatalogStream(chunks(bytes, 3)).next()).rejects.toThrow(message)
  }
})

test('default encoder preserves the v1 binary format', () => {
  const bytes = encodePointCatalog([[1, -2]], {coordinates: point => point})
  expect(Buffer.from(bytes).toString('hex')).toBe('4f504354010002040000000001000000010000000000000001000000080000000000803f000000c0')
})

test('a retained level does not hold a chunk containing neighboring levels', async () => {
  const bytes = encodePointCatalog(points, options)
  const iterator = pointCatalogStream(chunks(bytes, bytes.length))
  const first = await iterator.next()
  if (first.done) throw new Error('Expected a first level')
  const {coordinates, attributes} = first.value
  expect(coordinates.buffer).not.toBe(bytes.buffer)
  expect(coordinates.buffer.byteLength).toBeLessThan(bytes.byteLength)
  expect(attributes['__proto__']).toEqual(new Float32Array([0]))
  await iterator.return(undefined)
})

test('growing prefixes wait for complete UTF-8 column names and header padding', () => {
  const bytes = encodePointCatalog(points, {...options, attributes: {'亮度': () => 1, other: () => 2}})
  let prefix = decodePointCatalog(bytes.subarray(0, 20))
  for (let i = 21; i <= bytes.length; i++) {
    prefix = decodePointCatalog(bytes.subarray(0, i), prefix)
    expect(prefix.byteLength).toBeLessThanOrEqual(i)
    expect(prefix.complete).toBe(i === bytes.length)
    if (i < 40) expect(prefix.byteLength).toBe(0)
  }
  expect(prefix).toEqual(decodePointCatalog(bytes))
  expect(() => decodePointCatalog(bytes.subarray(0, 24), prefix)).toThrow('does not match')
})

test('legacy reserved bits and invalid level sizes cannot remove data', () => {
  const bytes = encodePointCatalog(points, options)
  const original = decodePointCatalog(bytes)
  bytes[10] |= 0x40
  bytes[11] = 1
  expect(decodePointCatalog(bytes)).toEqual(original)
  expect(pointCatalogLevels(5, i => i, [2, NaN])).toEqual([[0, 1], [], [2, 3, 4]])
  expect(() => encodePointCatalog([[1]], {coordinates: row => row, precision: 'fixed32', scale: 10})).toThrow('finite number')
})

test('abort while suspended at yield releases the reader before the consumer resumes', async () => {
  let reason: unknown
  const bytes = encodePointCatalog(points, options)
  const source = new ReadableStream<Uint8Array>({start(controller) {controller.enqueue(bytes)}, cancel(value) {reason = value}})
  const controller = new AbortController()
  const iterator = pointCatalogStream(source, {signal: controller.signal})
  expect((await iterator.next()).done).toBe(false)
  controller.abort(new Error('stopped'))
  expect(reason).toBe(controller.signal.reason)
  expect(source.locked).toBe(false)
  await expect(iterator.next()).rejects.toBe(reason)
})
