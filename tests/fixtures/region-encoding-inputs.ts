/**
 * Inputs whose encodings were hashed on 0.15.9's lib-view merge (9fd4fb6), before encodeRecords came to share
 * the byte writer of src/content/encode.ts: region-encoding-bytes-0159.spec.ts checks that every hash still holds.
 */
import {buildRegionTopology, encodeRegionLayers as encodeLayers, encodeRegionTopology, rankRegionTopology} from '../../src/content/index.ts'

// The hashes were taken when rings kept their starts by default; 0.20.0 made junction starts the default (#161), so the
// inputs ask for the old starts and the hashes still say that the byte writer is unchanged.
const encodeRegionLayers = (layers: import('../../src/content/types').RegionLayer | readonly import('../../src/content/types').RegionLayer[], options = {}) => encodeLayers(layers, {ringStarts: true, ...options})

const SIZE = 5
const corners = Array.from({length: SIZE + 1}, (_, i) => Array.from({length: SIZE + 1}, (_, j) => {
  const edge = i === 0 || j === 0 || i === SIZE || j === SIZE
  return [i + (edge ? 0 : ((i * 7 + j * 3) % 5 - 2) * 0.0375), j + (edge ? 0 : ((i * 3 + j * 11) % 7 - 3) * 0.0275)]
}))
const cellRing = (i: number, j: number) => [corners[i][j], corners[i + 1][j], corners[i + 1][j + 1], corners[i][j + 1], corners[i][j]]
const cellShapes = Array.from({length: SIZE * SIZE}, (_, k) => ({type: 'Polygon' as const, coordinates: [cellRing(Math.floor(k / SIZE), k % SIZE)]}))
const pairShape = {type: 'MultiPolygon' as const, coordinates: [[cellRing(0, 0)], [cellRing(4, 4)]]}
function slices(count = 8) {
  return Array.from({length: count}, (_, t) => {
    const regions = []
    for (let k = 0; k < SIZE * SIZE; k++) {
      if (t >= 2 && (k === 0 || k === SIZE * SIZE - 1)) continue
      const holder = `h${(k + (k % 6 === t % 6 ? t : 0)) % 4}`
      regions.push({id: `cell-${k}`, name: {en: `Cell ${k}`, zh: `格 ${k}`}, properties: {holder, tier: k % 3}, claims: k % 4 ? [] : ['c:survey'], geometry: cellShapes[k]})
    }
    if (t >= 2) regions.push({id: 'pair', name: {en: 'Pair'}, properties: {holder: 'h9', tier: 0}, claims: [], geometry: pairShape})
    return {id: `slice-${t}`, title: {en: `Slice ${t}`}, claims: [], time: {older: 1000 - t * 100, younger: 900 - t * 100} as import('../../src/content/types').AgeInterval, regions}
  })
}
/** A partition with irrational corners: no number of places is exact, so coordinates are written as 64-bit numbers. */
// Preserve this legacy byte fixture, which predates the required layer title.
function irrational() {
  const p = (i: number, j: number) => [i * Math.SQRT2 + (i && j ? Math.PI / 100 : 0), j / 3]
  const ring = (i: number, j: number) => [p(i, j), p(i + 1, j), p(i + 1, j + 1), p(i, j + 1), p(i, j)]
  const layer: Omit<import('../../src/content/types').RegionLayer, 'title'> = {id: 'irr', claims: [], regions: [0, 1, 2].map(i => ({id: `r${i}`, name: {en: `R${i}`}, geometry: {type: 'Polygon' as const, coordinates: [ring(i, 0)]}}))}
  return layer as import('../../src/content/types').RegionLayer
}

/** Name → bytes. */
export function encodings() {
  const layers = slices(), one = slices(1)
  const topology = buildRegionTopology(layers, {ringStarts: false})
  const detail = rankRegionTopology(topology, [0.05, 0.2])
  return {
    'slices default': encodeRegionLayers(layers),
    'slices v1': encodeRegionLayers(layers, {version: 1}),
    'slices v2': encodeRegionLayers(layers, {version: 2}),
    'slices digits 2': encodeRegionLayers(layers, {digits: 2}),
    'slices digits 2 v1': encodeRegionLayers(layers, {digits: 2, version: 1}),
    'slice default': encodeRegionLayers(one),
    'slice v2': encodeRegionLayers(one, {version: 2}),
    'topology detail': encodeRegionTopology(topology, {detail}),
    'topology detail v1 digits 3': encodeRegionTopology(topology, {detail, version: 1, digits: 3}),
    'topology digits 1': encodeRegionTopology(topology, {digits: 1}),
    'irrational raw': encodeRegionLayers(irrational()),
    'irrational digits 4': encodeRegionLayers(irrational(), {digits: 4}),
  }
}
