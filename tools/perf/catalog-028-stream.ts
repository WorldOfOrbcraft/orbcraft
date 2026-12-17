import {readFileSync} from 'node:fs'
import {compressedSize} from '../../src/bundler/size'
import {lcg} from '../../src/core/random'
import {decodePointCatalog, encodePointCatalog, pointCatalogLevels, pointCatalogStream} from '../../src/overlays/pointCatalog'

function fixture() {
  const next = lcg(12345)
  const items = Array.from({length: 4000}, (_, index) => {
    const decimals = index % 4 === 0 ? 2 : 1, scale = 10 ** decimals
    const coordinates = Array.from({length: 3}, () => Math.round((next() - .5) * 200 * scale) / scale)
    return {coordinates, decimals, rank: next()}
  })
  return encodePointCatalog(items, {
    dimensions: 3, coordinates: item => item.coordinates, name: (_, index) => `Point ${index}`,
    levels: pointCatalogLevels(items.length, index => items[index].rank, [400, 2000]),
    attributes: {d: item => item.decimals, rank: item => item.rank},
  })
}

const path = process.argv[2]
const bytes = path ? readFileSync(path) : fixture()
const original = decodePointCatalog(bytes)
if (!original.complete) throw new Error('Input catalogue is truncated')

const items = original.levels.flatMap(level => Array.from({length: level.count}, (_, i) => ({
  level,
  index: i,
  coordinates: Array.from(level.coordinates.subarray(i * original.dimensions, (i + 1) * original.dimensions)),
})))
const options = {
  dimensions: original.dimensions,
  levels: original.levels.map(level => Array.from({length: level.count}, (_, i) => level.start + i)),
  attributes: Object.fromEntries(original.attributes.map(name => [name, (item: typeof items[number]) => item.level.attributes[name][item.index]])),
  name: original.levels[0]?.names ? (item: typeof items[number]) => item.level.names![item.index] : undefined,
}
const rounded = (coordinate: number, decimals: number) => Number(coordinate.toFixed(decimals)) || 0
for (const item of items) {
  const decimals = item.level.attributes.d?.[item.index]
  if (decimals !== undefined) item.coordinates = item.coordinates.map(value => rounded(value, decimals))
}
const scale = Number(process.argv[3] ?? 100)
const fixedOptions = {...options, precision: 'fixed32' as const, scale, coordinates: (item: typeof items[number]) => item.coordinates}
const withDecimals = encodePointCatalog(items, fixedOptions)
const {d: _, ...attributes} = options.attributes
const fixed = encodePointCatalog(items, {...fixedOptions, attributes})
const back = decodePointCatalog(fixed)
let maximumError = 0, exactPoints = 0
for (const item of items) {
  const level = back.levels[original.levels.indexOf(item.level)]
  let exact = true
  for (let axis = 0; axis < original.dimensions; axis++) {
    const error = Math.abs(item.coordinates[axis] - level.coordinates[item.index * original.dimensions + axis])
    maximumError = Math.max(maximumError, error)
    exact &&= error === 0
  }
  if (exact) exactPoints++
}

const chunkBytes = 16 * 1024
let oldPrefix = new Uint8Array(0), oldCopied = 0, oldDecoded = 0
for (let offset = 0; offset < bytes.length; offset += chunkBytes) {
  const next = bytes.subarray(offset, offset + chunkBytes)
  const prefix = new Uint8Array(oldPrefix.length + next.length)
  prefix.set(oldPrefix)
  prefix.set(next, oldPrefix.length)
  oldPrefix = prefix
  oldCopied += oldPrefix.length
  oldDecoded += decodePointCatalog(oldPrefix).levels.reduce((sum, level) => sum + level.count, 0)
}
let offset = 0, newDecoded = 0
const stream = new ReadableStream<Uint8Array>({pull(controller) {
  if (offset >= bytes.length) {controller.close(); return}
  controller.enqueue(bytes.subarray(offset, offset + chunkBytes))
  offset += chunkBytes
}})
for await (const level of pointCatalogStream(stream)) newDecoded += level.count
console.log(JSON.stringify({source: path ?? 'synthetic', points: original.pointCount, scale, maximumError, exactPoints,
  original: {bytes: bytes.length, brotli: compressedSize(bytes)},
  fixedWithDecimalColumn: {bytes: withDecimals.length, brotli: compressedSize(withDecimals)},
  fixed: {bytes: fixed.length, brotli: compressedSize(fixed)},
  streaming: {chunkBytes, prefixBytesPreviouslyCopied: oldCopied, prefixBytesCopied: 0, oldDecoded, newDecoded},
}, null, 2))
