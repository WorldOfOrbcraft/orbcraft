import {copyFile, mkdir, unlink, writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {engineFingerprint, fileDigest, hashJson, meshDigest, sha256} from './digest'
import {createPngWriter, pngWithMetadata} from './pngStream'
import {posterLayout, projectedRaster, type PosterSize, type ProjectedView} from './projected'
import type {Production} from './scene'

export {posterLayout, paperSizes, projectedRaster, type PosterSize, type PaperSize, type ProjectedView, type ProjectedRaster} from './projected'

export interface PosterOptions extends PosterSize, ProjectedView {
  /** Rows painted per band. Default 256. */
  band?: number
}
export interface PosterResult {
  width: number
  height: number
  dpi: number
  channels: 3 | 4
  bytes: number
  /** Hash of the inputs that determine the pixels. */
  input: string
  view: ReturnType<typeof projectedRaster>['view']
}

function raster(scene: Production, options: PosterOptions) {
  const layout = posterLayout(options)
  const image = projectedRaster(scene, layout.width, layout.height, options)
  const input = hashJson({engine: engineFingerprint(), mesh: meshDigest(scene), width: layout.width, height: layout.height, dpi: layout.dpi, view: image.view})
  return {layout, image, input}
}

/** A single poster PNG streamed band by band; memory stays at one band of pixels whatever the size. */
export async function writePoster(scene: Production, path: string, options: PosterOptions = {}): Promise<PosterResult> {
  const {layout, image, input} = raster(scene, options)
  const band = options.band ?? 256
  if (!Number.isInteger(band) || band < 1 || band > 4096) throw RangeError('Invalid band')
  const writer = await createPngWriter(path, image.width, image.height, image.channels,
    {dpi: layout.dpi, colour: image.view.colour, text: {Software: 'Orbcraft', Source: scene.data ?? scene.source}})
  try {
    const buffer = new Uint8Array(band*image.width*image.channels)
    for (let y = 0; y < image.height; y += band) {
      const rows = Math.min(band, image.height - y)
      await writer.write(image.rows(y, rows, rows === band ? buffer : undefined))
    }
    const {bytes} = await writer.end()
    return {width: image.width, height: image.height, dpi: layout.dpi, channels: image.channels, bytes, input, view: image.view}
  } catch (error) {
    await writer.abort()
    await unlink(path).catch(() => {})
    throw error
  }
}

export interface PosterTile {
  row: number
  column: number
  x: number
  y: number
  width: number
  height: number
  file: string
  input: string
  sha256: string
  bytes: number
}
export interface PosterTileIndex {
  format: 'orbcraft-tiles/1'
  width: number
  height: number
  dpi: number
  tile: number
  /** Overlap in pixels shared by neighbouring tiles, for print panels that are glued or trimmed. */
  overlap: number
  view: PosterResult['view']
  tiles: PosterTile[]
}

/**
 * A poster cut into PNG tiles (`tiles/r<row>-c<column>.png`) plus `tiles.json`, for wall panels or large-format
 * printers. Each tile's input hash covers the whole view and its rectangle, so `reuse` copies unchanged tiles of an
 * earlier run (any view change re-renders everything; a different tile grid reuses nothing).
 */
export async function writePosterTiles(scene: Production, folder: string, options: PosterOptions & {tile?: number; overlap?: number} = {},
  reuse?: {index: PosterTileIndex; folder: string}): Promise<PosterTileIndex & {rendered: number; reused: number}> {
  const {layout, image, input} = raster(scene, options)
  const tile = options.tile ?? 4096, overlap = options.overlap ?? 0
  if (!Number.isInteger(tile) || tile < 256 || tile > 16384 || !Number.isInteger(overlap) || overlap < 0 || overlap >= tile/2)
    throw RangeError('Invalid tile or overlap')
  await mkdir(join(folder, 'tiles'))
  const prior = new Map(reuse?.index.tiles.map(t => [t.input, t]))
  const tiles: PosterTile[] = []
  let rendered = 0, reused = 0
  const rows = Math.ceil(image.height/tile), columns = Math.ceil(image.width/tile)
  for (let r = 0; r < rows; r++) {
    const y = Math.max(0, r*tile - overlap), height = Math.min(image.height, (r + 1)*tile + overlap) - y
    // One band for the tile row, then cut columns out of it.
    let band: Uint8Array | undefined
    for (let c = 0; c < columns; c++) {
      const x = Math.max(0, c*tile - overlap), width = Math.min(image.width, (c + 1)*tile + overlap) - x
      const file = `tiles/r${r}-c${c}.png`, key = hashJson({poster: input, x, y, width, height})
      const old = prior.get(key)
      if (old && reuse) {
        const check = await fileDigest(join(reuse.folder, old.file)).catch(() => undefined)
        if (check?.sha256 === old.sha256) {
          await copyFile(join(reuse.folder, old.file), join(folder, file))
          tiles.push({...old, row: r, column: c, file})
          reused++
          continue
        }
      }
      band ??= image.rows(y, height)
      const stride = image.width*image.channels, cut = new Uint8Array(width*height*image.channels)
      for (let k = 0; k < height; k++) cut.set(band.subarray(k*stride + x*image.channels, k*stride + (x + width)*image.channels), k*width*image.channels)
      const bytes = pngWithMetadata(width, height, cut, image.channels, {dpi: layout.dpi, colour: image.view.colour})
      await writeFile(join(folder, file), bytes, {flag: 'wx'})
      tiles.push({row: r, column: c, x, y, width, height, file, input: key, sha256: sha256(bytes), bytes: bytes.length})
      rendered++
    }
  }
  const index: PosterTileIndex = {format: 'orbcraft-tiles/1', width: image.width, height: image.height, dpi: layout.dpi, tile, overlap,
    view: image.view, tiles}
  await writeFile(join(folder, 'tiles.json'), JSON.stringify(index, null, 1) + '\n', {flag: 'wx'})
  return {...index, rendered, reused}
}
