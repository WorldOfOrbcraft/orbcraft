// Headless Unreal Engine hand-off: one self-contained PBR GLB sized in metres for the UE glTF importer.
// Lazy production entries only. The source scene is read, never written; scaling happens on a copy.
import {writeFile} from 'node:fs/promises'
import type {Production} from '../production/scene'
import {AgentFault} from './contracts'

/** Accepted target size of the longest axis-aligned extent, in metres. */
export const unrealDiameterRangeM = [0.01, 10000] as const
/** Default the host uses when the caller gives no size: a 2 m globe, 200 Unreal units. */
export const unrealDefaultDiameterM = 2

/** Unreal Engine works in centimetres; its glTF importer converts glTF metres by this factor. */
const CM_PER_M = 100
/** FMath THRESH_POINTS_ARE_SAME (UnrealMathUtility.h): vertices closer than this, in cm, may be welded at mesh build. */
const UE_WELD_CM = 0.00002
const OCCLUSION = 'illustrative concavity estimate from neighbouring grid heights, not a ray-traced bake'

interface Grid {n: number; longest: number; min: number[]; max: number[]}

/** The production grid: 2 pole vertices plus n × (n/2 − 1) rings, canonical faces, finite metres. */
function grid(scene: Production): Grid {
  const n = scene?.settings?.segments, mesh = scene?.mesh
  if (!mesh || !Number.isInteger(n) || n < 4 || n % 2) throw new AgentFault('invalid_input', 'Unreal export needs a production grid with an even segment count of 4 or more')
  const {positions, normals, colors, indices} = mesh, vertices = 2+n*(n/2-1)
  if (positions.length !== 3*vertices || normals.length !== 3*vertices || colors.length < 3*vertices)
    throw new AgentFault('invalid_input', 'Unreal export needs the unedited production grid of ' + vertices + ' vertices')
  if (indices.length !== 6*n*(n/2-1)) throw new AgentFault('invalid_input', 'Unreal export needs the production grid faces')
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < positions.length; i++) {
    const value = positions[i], axis = i % 3
    if (!Number.isFinite(value) || !Number.isFinite(normals[i])) throw new AgentFault('invalid_input', 'Model has a non-finite vertex')
    if (value < min[axis]) min[axis] = value
    if (value > max[axis]) max[axis] = value
  }
  const longest = Math.max(max[0]-min[0], max[1]-min[1], max[2]-min[2])
  if (!(longest > 0)) throw new AgentFault('invalid_input', 'Model has a degenerate size')
  return {n, longest, min, max}
}

/** Shortest edge of the UV surface triangles after scaling, in metres. Pole fans dominate. */
function shortestEdge(positions: Float32Array, n: number) {
  const ring = (row: number, col: number) => row === 0 ? 0 : row === n/2 ? 1+n*(n/2-1) : 1+(row-1)*n+col%n
  let best = Infinity
  const edge = (a: number, b: number) => {
    const x = positions[3*a]-positions[3*b], y = positions[3*a+1]-positions[3*b+1], z = positions[3*a+2]-positions[3*b+2]
    const d = Math.hypot(x, y, z)
    if (d < best) best = d
  }
  for (let row = 0; row < n/2; row++) for (let col = 0; col < n; col++) {
    if (row > 0) edge(ring(row, col), ring(row, col+1))
    edge(ring(row, col), ring(row+1, col))
  }
  return best
}

/**
 * Write `planet-unreal.glb` (any path ending in .glb) for the Unreal Engine glTF importer, failing with
 * EEXIST when the file exists. One mesh, one material and no LOD extension; base colour, tangent-space
 * normal and ORM textures, per-vertex normals and tangents and TEXCOORD_0 come from `gltfPbr`. Positions are
 * uniformly scaled so the longest axis-aligned extent equals `diameterM` metres; textures are baked from the
 * unscaled scene, which uniform scale does not change. Returns metadata only.
 */
export async function writeUnreal(scene: Production, path: string, diameterM: number): Promise<Record<string, unknown>> {
  const [low, high] = unrealDiameterRangeM
  if (typeof diameterM !== 'number' || !Number.isFinite(diameterM) || diameterM < low || diameterM > high)
    throw new AgentFault('invalid_input', 'diameterM must be a finite number from ' + low + ' to ' + high)
  if (typeof path !== 'string' || !/\.glb$/i.test(path)) throw new AgentFault('invalid_input', 'Unreal export path must end in .glb')
  const {n, longest, min, max} = grid(scene)
  const scale = diameterM/longest
  const source = scene.mesh.positions, positions = new Float32Array(source.length)
  for (let i = 0; i < source.length; i++) positions[i] = source[i]*scale
  const scaled: Production = {...scene, mesh: {...scene.mesh, positions}}

  const [{gltfPbr}, {png}] = await Promise.all([import('../production/gltf'), import('../production/png')])
  const bytes = gltfPbr(scaled, {encode: (w, h, pixels) => png(w, h, pixels)})
  await writeFile(path, bytes, {flag: 'wx'})

  const edgeCm = shortestEdge(positions, n)*CM_PER_M
  const side = n+1, rows = n/2+1, pot = (v: number) => (v & (v-1)) === 0
  const dims = [0, 1, 2].map(k => (max[k]-min[k])*scale)
  const warnings: string[] = []
  if (edgeCm < 10*UE_WELD_CM) warnings.push('Shortest edge ' + edgeCm.toExponential(2) + ' cm is near the Unreal weld threshold ' +
    UE_WELD_CM + ' cm; pole triangles may be merged or removed as degenerate. Use a larger diameterM or fewer segments.')
  if (!pot(side) || !pot(rows)) warnings.push('Textures are ' + side + ' x ' + rows + ', not powers of two: Unreal keeps them ' +
    'unstreamed without mips unless Power Of Two Mode is set on the imported textures.')
  return {
    file: 'planet-unreal.glb', bytes: bytes.length, mimeType: 'model/gltf-binary', importer: 'Unreal Engine glTF (Interchange)',
    diameterM, scale, sourceLongestM: longest, sourceRadiusM: scene.settings.radiusM,
    dimensionsM: {x: dims[0], y: dims[1], z: dims[2]},
    gltf: {unit: 'metre', up: '+Y north pole', longitudeZero: '+Z', longitude90E: '+X', handedness: 'right'},
    unreal: {
      unit: 'centimetre', expectedDiameterCm: diameterM*CM_PER_M, axes: 'X = glTF X (longitude 90E), Y = glTF Z (longitude 0), Z = glTF Y (north)',
      handedness: 'left; the importer mirrors glTF Z into Unreal Y and keeps faces outward', verified: false,
      note: 'Axis and unit mapping follow the engine glTF importer convention (metres x 100, Y and Z swapped); not imported on a real editor here.',
    },
    mesh: {meshes: 1, materials: 1, lods: 1, lodExtension: null, vertices: side*rows, triangles: 2*n*(n/2-1), segments: n,
      attributes: ['POSITION', 'NORMAL', 'TANGENT', 'TEXCOORD_0'], indexType: 'uint32', shortestEdgeCm: edgeCm},
    material: {name: 'surface', baseColor: 'texture 0, sRGB', normal: 'texture 1, tangent space, glTF +Y (OpenGL) green',
      occlusionRoughnessMetallic: 'texture 2: R occlusion, G roughness, B metallic', metallicFactor: 1, roughnessFactor: 1,
      sampler: {u: 'repeat', v: 'clamp to edge'}},
    textures: {width: side, height: rows, mimeType: 'image/png', powerOfTwo: pot(side) && pot(rows)},
    data: scene.data ?? scene.source, sourceId: scene.sourceId ?? null, missingSamples: scene.missing,
    occlusion: OCCLUSION, warnings,
    importSettings: {
      editor: 'Content Browser > Import, or drag the .glb; keep the default glTF pipeline (no extra uniform scale, Y up handled by the importer).',
      python: 'docs/agent-unreal.md lists an AssetImportTask script for UnrealEditor-Cmd -run=pythonscript.',
    },
  }
}
