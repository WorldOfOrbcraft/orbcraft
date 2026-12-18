import {RAD} from '../core/angles'

export const surfaceTileShader = `
uniform sampler2D uTileAtlas;
uniform sampler2D uTileIndex;

ivec3 surfaceSlot(ivec2 key, ivec2 grid) {
  key.x = (key.x + grid.x) % grid.x;
  key.y = clamp(key.y, 0, grid.y - 1);
  return ivec3(round(texelFetch(uTileIndex, key, 0).rgb * 255.0));
}

vec3 surfaceTap(ivec2 pixel, ivec2 grid, int side, vec3 fallback) {
  int width = grid.x * side;
  pixel.x = (pixel.x + width) % width;
  pixel.y = clamp(pixel.y, 0, grid.y * side - 1);
  ivec2 key = pixel / side;
  ivec3 slot = surfaceSlot(key, grid);
  if (slot.z == 0) return fallback;
  return texelFetch(uTileAtlas, slot.xy * side + pixel - key * side, 0).rgb;
}

vec3 sampleDetail(vec2 uv, vec3 baseColor) {
  ivec2 grid = textureSize(uTileIndex, 0);
  if (any(lessThanEqual(grid, ivec2(0)))) return baseColor;
  vec2 cell = vec2(fract(uv.x), clamp(uv.y, 0.0, 1.0)) * vec2(grid);
  ivec2 key = min(ivec2(cell), grid - 1);
  vec4 entry = texelFetch(uTileIndex, key, 0);
  if (entry.b == 0.0) return baseColor;
  int side = int(exp2(round(entry.a * 255.0)));
  vec2 tile = (cell - vec2(key)) * float(side);
  float edge = 8.0;
  float amount = 1.0;
  if (tile.x < edge && surfaceSlot(key + ivec2(-1, 0), grid).z == 0)
    amount = min(amount, smoothstep(0.0, edge, tile.x));
  if (float(side) - tile.x < edge && surfaceSlot(key + ivec2(1, 0), grid).z == 0)
    amount = min(amount, smoothstep(0.0, edge, float(side) - tile.x));
  if (tile.y < edge && surfaceSlot(key + ivec2(0, -1), grid).z == 0)
    amount = min(amount, smoothstep(0.0, edge, tile.y));
  if (float(side) - tile.y < edge && surfaceSlot(key + ivec2(0, 1), grid).z == 0)
    amount = min(amount, smoothstep(0.0, edge, float(side) - tile.y));

  vec3 detail;
  if (all(greaterThanEqual(tile, vec2(0.5))) && all(lessThanEqual(tile, vec2(float(side) - 0.5)))) {
    vec2 atlasPixel = round(entry.rg * 255.0) * float(side) + tile;
    detail = texture(uTileAtlas, atlasPixel / vec2(textureSize(uTileAtlas, 0))).rgb;
  } else {
    // Cross-tile bilinear interpolation, including the antimeridian.
    vec2 p = cell * float(side) - 0.5;
    ivec2 i = ivec2(floor(p));
    vec2 f = fract(p);
    detail = mix(
      mix(surfaceTap(i, grid, side, baseColor), surfaceTap(i + ivec2(1, 0), grid, side, baseColor), f.x),
      mix(surfaceTap(i + ivec2(0, 1), grid, side, baseColor), surfaceTap(i + ivec2(1, 1), grid, side, baseColor), f.x), f.y);
  }
  return mix(baseColor, detail, amount);
}
`

export interface SurfaceTileManifest {
  width: number
  height: number
  columns: number
  rows: number
  tileSize: number
}

interface Tile {
  key: number
  col: number
  row: number
  lon: number
  lat: number
  margin: number
}

export interface SurfaceTileSource {
  manifest: SurfaceTileManifest | ((signal: AbortSignal) => SurfaceTileManifest | Promise<SurfaceTileManifest>)
  /** Return a north-up bitmap. Ownership transfers to the cache, which closes it after upload or discard. */
  tile(column: number, row: number, signal: AbortSignal): ImageBitmap | Promise<ImageBitmap>
}

export interface SurfaceTileOptions {
  source: SurfaceTileSource
  onChange?: () => void
  minRadiusPx?: number
  maxConcurrent?: number
  maxAtlasSize?: number
  maxSlotsPerAxis?: number
  retryDelayMs?: number
}

export interface SurfaceTileViewportCenter {
  x: number
  y: number
}

type View = [longitude: number, latitude: number, radiusPx: number, width: number, height: number, centerX: number, centerY: number]

/** Builds an HTTP source with caller-defined URLs; no scheme, imagery format, or directory is assumed. */
export function fetchSurfaceTileSource(
  manifestUrl: string | URL,
  tileUrl: (column: number, row: number) => string | URL,
): SurfaceTileSource {
  async function response(url: string | URL, signal: AbortSignal) {
    const result = await fetch(url, {signal})
    if (!result.ok) throw new Error('Surface source HTTP ' + result.status)
    return result
  }
  return {
    async manifest(signal) {
      return (await response(manifestUrl, signal)).json()
    },
    async tile(column, row, signal) {
      const blob = await (await response(tileUrl(column, row), signal)).blob()
      signal.throwIfAborted()
      return createImageBitmap(blob, {
        imageOrientation: 'none', colorSpaceConversion: 'none', premultiplyAlpha: 'none',
      })
    },
  }
}

function option(value: number | undefined, fallback: number, min: number, max: number, integer = true) {
  const n = value ?? fallback
  if (!Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) {
    throw new RangeError('Invalid surface tile cache option: ' + n)
  }
  return n
}

function readManifest(value: unknown, maxTextureSize: number): SurfaceTileManifest {
  if (!value || typeof value !== 'object') throw new Error('Invalid surface manifest')
  const {width, height, columns, rows, tileSize} = value as SurfaceTileManifest
  if (![width, height, columns, rows, tileSize].every(x => Number.isSafeInteger(x) && x > 0)
      || width !== columns * tileSize || height !== rows * tileSize || width !== height * 2
      || columns > maxTextureSize || rows > maxTextureSize || columns * rows > 8192
      || tileSize < 64 || tileSize > Math.min(maxTextureSize, 1024) || (tileSize & (tileSize - 1))) {
    throw new Error('Unsupported surface grid')
  }
  return {width, height, columns, rows, tileSize}
}

function gridTiles({columns, rows}: SurfaceTileManifest): Tile[] {
  const width = 2 * Math.PI / columns
  const height = Math.PI / rows
  return Array.from({length: columns * rows}, (_, key) => {
    const col = key % columns
    const row = Math.floor(key / columns)
    const lat = Math.PI / 2 - (row + 0.5) * height
    // A conservative angular distance from the tile centre to any part of its footprint.
    const nearestEquator = Math.max(0, Math.abs(lat) - height / 2)
    const margin = height / 2 + width / 2 * Math.cos(nearestEquator)
    return {key, col, row, lon: -Math.PI + (col + 0.5) * width, lat, margin}
  })
}

function visibleTiles(tiles: Tile[], [lon, lat, radius, width, height, centerX, centerY]: View, limit: number) {
  const centerLon = lon * RAD
  const centerLat = lat * RAD
  const sin = Math.sin(centerLat)
  const cos = Math.cos(centerLat)
  const left = -centerX / radius
  const right = (width - centerX) / radius
  const bottom = (centerY - height) / radius
  const top = centerY / radius
  const midX = (left + right) / 2
  const midY = (bottom + top) / 2
  const scale = Math.max(1, Math.hypot(midX, midY))
  const aimX = midX / scale, aimY = midY / scale
  const aimZ = Math.sqrt(Math.max(0, 1 - aimX * aimX - aimY * aimY))
  const candidates = []
  for (const tile of tiles) {
    const delta = tile.lon - centerLon
    const east = Math.cos(tile.lat) * Math.sin(delta)
    const along = Math.cos(tile.lat) * Math.cos(delta)
    const north = Math.sin(tile.lat) * cos - along * sin
    const facing = Math.sin(tile.lat) * sin + along * cos
    if (facing < -tile.margin
        || east < left - tile.margin || east > right + tile.margin
        || north < bottom - tile.margin || north > top + tile.margin) continue
    candidates.push({tile, facing: facing * aimZ + east * aimX + north * aimY})
  }
  return candidates.sort((a, b) => b.facing - a.facing).slice(0, limit).map(({tile}) => tile.key)
}

export function createSurfaceTiles(gl: WebGL2RenderingContext, options: SurfaceTileOptions) {
  const {source, onChange} = options
  const minRadiusPx = option(options.minRadiusPx, 850, 0, Number.MAX_SAFE_INTEGER, false)
  const maxConcurrent = option(options.maxConcurrent, 4, 1, 64)
  const maxAtlasSize = option(options.maxAtlasSize, 4096, 64, 16384)
  const maxSlotsPerAxis = option(options.maxSlotsPerAxis, 8, 1, 255)
  const retryDelayMs = option(options.retryDelayMs, 15000, 1, 2147483647)
  const atlas = gl.createTexture()
  const index = gl.createTexture()
  if (!atlas || !index) {
    if (atlas) gl.deleteTexture(atlas)
    if (index) gl.deleteTexture(index)
    throw new Error('Unable to create surface textures')
  }

  const maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number
  const abort = new AbortController()
  const loaded = new Map<number, number>()
  const pending = new Map<number, AbortController>()
  const failed = new Map<number, number>()
  let manifest: SurfaceTileManifest | undefined
  let initialization: Promise<void> | undefined
  let tiles: Tile[] = []
  let desired = new Set<number>()
  let atlasAxis = 0
  let atlasReady = false
  let detailActive = false
  let disposed = false
  let latest: View | undefined
  let retryTimer: ReturnType<typeof setTimeout> | undefined

  function textureUpload(texture: WebGLTexture, upload: () => void) {
    const previousTexture = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null
    const previousBuffer = gl.getParameter(gl.PIXEL_UNPACK_BUFFER_BINDING) as WebGLBuffer | null
    const pixelStore = [
      [gl.UNPACK_ALIGNMENT, 4], [gl.UNPACK_ROW_LENGTH, 0],
      [gl.UNPACK_SKIP_PIXELS, 0], [gl.UNPACK_SKIP_ROWS, 0],
      [gl.UNPACK_FLIP_Y_WEBGL, false], [gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false],
      [gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE],
    ] as const
    const previous = pixelStore.map(([key]) => gl.getParameter(key) as number | boolean)
    try {
      gl.bindTexture(gl.TEXTURE_2D, texture)
      gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null)
      pixelStore.forEach(([key, value]) => gl.pixelStorei(key, Number(value)))
      upload()
    } finally {
      pixelStore.forEach(([key], i) => gl.pixelStorei(key, Number(previous[i])))
      gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, previousBuffer)
      gl.bindTexture(gl.TEXTURE_2D, previousTexture)
    }
  }

  function allocate(texture: WebGLTexture, width: number, height: number, linear: boolean, data: Uint8Array | null) {
    textureUpload(texture, () => {
      const filter = linear ? gl.LINEAR : gl.NEAREST
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, data)
    })
  }

  // A complete, invalid index lets the shader fall through while metadata is pending or detail is inactive.
  const blankIndex = gl.createTexture()
  if (!blankIndex) {
    gl.deleteTexture(atlas)
    gl.deleteTexture(index)
    throw new Error('Unable to create fallback surface index')
  }
  allocate(atlas, 1, 1, true, new Uint8Array(4))
  allocate(blankIndex, 1, 1, false, new Uint8Array(4))

  function writeIndex(key: number, slot?: number) {
    const {col, row} = tiles[key]
    const bytes = slot === undefined ? new Uint8Array(4) : Uint8Array.of(
      slot % atlasAxis, Math.floor(slot / atlasAxis), 255, Math.log2(manifest!.tileSize),
    )
    textureUpload(index!, () => gl.texSubImage2D(gl.TEXTURE_2D, 0, col, row, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, bytes))
  }

  function cacheTile(key: number, image: ImageBitmap) {
    if (!atlasReady) {
      const side = atlasAxis * manifest!.tileSize
      allocate(atlas!, side, side, true, null)
      atlasReady = true
    }
    const capacity = atlasAxis * atlasAxis
    const occupied = new Set(loaded.values())
    let slot = 0
    while (occupied.has(slot)) slot++
    if (slot === capacity) {
      // Insert order is least recently used. Keep the currently visible working set whenever possible.
      for (const [old, oldSlot] of loaded) {
        if (desired.has(old)) continue
        slot = oldSlot
        writeIndex(old)
        loaded.delete(old)
        break
      }
    }
    if (slot === capacity) return
    const size = manifest!.tileSize
    textureUpload(atlas!, () => gl.texSubImage2D(
      gl.TEXTURE_2D, 0, (slot % atlasAxis) * size, Math.floor(slot / atlasAxis) * size,
      gl.RGBA, gl.UNSIGNED_BYTE, image,
    ))
    writeIndex(key, slot)
    loaded.set(key, slot)
  }

  function pump() {
    if (disposed || !detailActive) return
    const now = Date.now()
    let retry = Infinity
    for (const key of desired) {
      if (pending.size >= maxConcurrent) break
      if (loaded.has(key) || pending.has(key)) continue
      const retryAt = failed.get(key) ?? 0
      if (retryAt > now) {
        retry = Math.min(retry, retryAt)
        continue
      }
      const controller = new AbortController()
      pending.set(key, controller)
      void load(key, controller.signal)
    }
    if (retry < Infinity && retryTimer === undefined) {
      retryTimer = setTimeout(() => { retryTimer = undefined; pump() }, retry - now)
    }
  }

  async function load(key: number, signal: AbortSignal) {
    const {col, row} = tiles[key]
    let image: ImageBitmap | undefined
    try {
      image = await source.tile(col, row, signal)
      if (disposed || signal.aborted || !desired.has(key)) return
      if (image.width !== manifest!.tileSize || image.height !== manifest!.tileSize) throw new Error('Unexpected surface tile dimensions')
      cacheTile(key, image)
      failed.delete(key)
      onChange?.()
    } catch {
      if (!disposed && !signal.aborted && desired.has(key)) failed.set(key, Date.now() + retryDelayMs)
    } finally {
      image?.close()
      pending.delete(key)
      pump()
    }
  }

  function setView(view: View) {
    const [, lat, radius, width, height, x, y] = view
    const outside = Math.hypot(x - Math.max(0, Math.min(width, x)), y - Math.max(0, Math.min(height, y))) > radius
    const active = Boolean(manifest && view.every(Number.isFinite) && Math.abs(lat) <= 90
      && radius >= minRadiusPx && radius > 0 && width > 0 && height > 0 && !outside)
    const changed = detailActive !== active
    detailActive = active
    desired = new Set(active ? visibleTiles(tiles, view, atlasAxis ** 2) : [])
    for (const [key, controller] of pending) if (!desired.has(key)) controller.abort()
    if (!active) {
      clearTimeout(retryTimer)
      retryTimer = undefined
    }
    if (changed) onChange?.()
    for (const key of desired) {
      const slot = loaded.get(key)
      if (slot !== undefined) {
        loaded.delete(key)
        loaded.set(key, slot)
      }
    }
    pump()
  }

  return {
    initialize(): Promise<void> {
      if (disposed) return Promise.resolve()
      return initialization ??= Promise.resolve().then(async () => {
        if (disposed) return
        const raw = typeof source.manifest === 'function' ? await source.manifest(abort.signal) : source.manifest
        if (disposed) return
        const data = readManifest(raw, maxTextureSize)
        atlasAxis = Math.min(maxSlotsPerAxis, Math.floor(Math.min(maxAtlasSize, maxTextureSize) / data.tileSize))
        if (atlasAxis === 0) throw new Error('Surface atlas budget is smaller than one tile')
        tiles = gridTiles(data)
        allocate(index, data.columns, data.rows, false, new Uint8Array(data.columns * data.rows * 4))
        manifest = data
        if (latest) setView(latest)
      }).catch(error => {
        initialization = undefined
        if (!disposed) throw error
      })
    },
    update(longitude: number, latitude: number, radiusPx: number, width: number, height: number,
      center?: SurfaceTileViewportCenter): void {
      if (disposed) return
      const next: View = [longitude, latitude, radiusPx, width, height, center?.x ?? width / 2, center?.y ?? height / 2]
      if (latest && next.every((value, i) => value === latest![i])) return
      latest = next
      setView(next)
    },
    bind(atlasUnit: number, indexUnit: number): void {
      if (disposed) return
      const active = gl.getParameter(gl.ACTIVE_TEXTURE) as number
      gl.activeTexture(gl.TEXTURE0 + atlasUnit)
      gl.bindTexture(gl.TEXTURE_2D, atlas)
      gl.activeTexture(gl.TEXTURE0 + indexUnit)
      gl.bindTexture(gl.TEXTURE_2D, detailActive ? index : blankIndex)
      gl.activeTexture(active)
    },
    dispose(): void {
      if (disposed) return
      disposed = true
      abort.abort()
      clearTimeout(retryTimer)
      loaded.clear()
      for (const controller of pending.values()) controller.abort()
      pending.clear()
      desired.clear()
      failed.clear()
      manifest = undefined
      tiles = []
      gl.deleteTexture(atlas)
      gl.deleteTexture(index)
      gl.deleteTexture(blankIndex)
    },
    stats() {
      return {loaded: loaded.size, pending: pending.size, total: tiles.length, width: manifest?.width ?? 0}
    },
  }
}
