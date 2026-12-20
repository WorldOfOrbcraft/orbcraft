import {createHash} from 'node:crypto'
import {createReadStream} from 'node:fs'
import raster from '../native/rasterBinary'
import kernel from '../native/productionBinary'
import {canonicalJson} from './canonical'
import type {Production, Surface} from './scene'

/**
 * Bumped by hand whenever TypeScript code that shapes pixels, meshes or documents changes output for the same input
 * (palettes, writers, poster sampling, PDF layout). Kernel changes are covered by the WASM digests automatically.
 */
export const PIPELINE_REVISION = 1

export const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex')
export const hashJson = (value: unknown) => sha256(canonicalJson(value))

let engine: {kernels: string; pipeline: number} | undefined
/** The renderer and mesh kernels as shipped, plus the pipeline revision. Part of every input hash. */
export function engineFingerprint() {
  return engine ??= {kernels: sha256(raster + '\n' + kernel).slice(0, 16), pipeline: PIPELINE_REVISION}
}

/** Streamed SHA-256 and size of a file. */
export async function fileDigest(path: string) {
  const hash = createHash('sha256')
  let bytes = 0
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk as Buffer)
    bytes += (chunk as Buffer).length
  }
  return {bytes, sha256: hash.digest('hex')}
}

const meshes = new WeakMap<Surface, string>()
const bytes = (a: ArrayBufferView) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength)
/**
 * SHA-256 of the prepared mesh buffers (positions, normals, sRGB colours, indices), memoised per mesh. Covers any
 * terrain source or material, so custom data hashes as honestly as the built-in recipe.
 */
export function meshDigest(scene: Production) {
  const mesh = scene.mesh
  let digest = meshes.get(mesh)
  if (!digest) {
    const hash = createHash('sha256')
    for (const part of [mesh.positions, mesh.normals, mesh.colors, mesh.indices]) {
      hash.update(String(part.length) + ':')
      hash.update(bytes(part))
    }
    digest = hash.digest('hex')
    meshes.set(mesh, digest)
  }
  return digest
}

const elevations = new WeakMap<Float64Array, string>()
/** SHA-256 of the original elevations (metres above the datum), memoised; `none` without them. */
export function elevationDigest(scene: Production) {
  const values = scene.elevations
  if (!values) return 'none'
  let digest = elevations.get(values)
  if (!digest) { digest = sha256(bytes(values)); elevations.set(values, digest) }
  return digest
}
