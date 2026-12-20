// orbcraft/native: WebAssembly capability probing and the honest list of what
// needs it. Importing this entry loads no kernel.
export {hasWasm, compileWasmUrl, type KernelBackend} from './compute'

/** One native kernel: the Rust crate, the public entry and functions that run
 * it, and whether a TypeScript fallback exists. `requires: 'WebAssembly'` with
 * `fallback: false` means those functions throw where `hasWasm()` is false. */
export interface NativeKernel {
  crate: string
  entry: string
  functions: readonly string[]
  requires: 'WebAssembly'
  fallback: false | string
  /** 'sync': base64 module compiled on first use; 'async': fetched from a URL; 'lazy' (0.42): a base64 module in a
   * chunk of its own, imported on demand and then compiled on first use. */
  loading: 'sync' | 'async' | 'lazy'
}

// Plain literals: unused, the table is dropped by tree shaking.
export const nativeKernels: readonly NativeKernel[] = [
  {crate: 'native/compute/epoch.rs', entry: 'orbcraft/terrain/epochs', functions: ['paintEpochCells', 'paintTerrainEpoch', 'createEarthPainter (orbcraft/paleo/atlas)'], requires: 'WebAssembly', fallback: "TypeScript reference (backend 'ts', automatic without WebAssembly, below 360 × 180 cells while cold, and until loadEpochKernel has loaded the chunk); terrainCells is TypeScript always since 0.41, bit-identical to the crate and tested against it", loading: 'lazy'},
  {crate: 'native/compute/seismic.rs', entry: 'orbcraft/simulation/forces', functions: ['createPlanetForces (seismic waves)'], requires: 'WebAssembly', fallback: 'TypeScript substeps without SIMD, with backend ts or outside the automatic grid budget', loading: 'sync'},
  {crate: 'native/compute/shallow_water.rs', entry: 'orbcraft/simulation/forces', functions: ['createPlanetForces (shallow water)'], requires: 'WebAssembly', fallback: 'Conservative TypeScript substeps without SIMD, with backend ts or outside the automatic grid budget', loading: 'sync'},
  {crate: 'native/compute/impact_rock.rs', entry: 'orbcraft/simulation/impact-rock', functions: ['createImpactRockPainter', 'rockField'], requires: 'WebAssembly', fallback: 'TypeScript surface passes when unavailable, below 128 × 128 sprite pixels while cold, and until loadImpactRockKernel has loaded the chunk (0.44)', loading: 'lazy'},
  {crate: 'native/compute/disc_relief.rs', entry: 'orbcraft/gpu/planet-discs', functions: ['createDiscRelief'], requires: 'WebAssembly', fallback: 'TypeScript slope calculation (the same bytes), also until loadDiscReliefKernel has loaded the chunk (0.44)', loading: 'lazy'},
  {crate: 'native/compute/kernels.rs', entry: 'orbcraft/terrain', functions: ['renderTerrain', 'shadeTerrainPoints', 'reconstructPlateDrift (orbcraft/simulation)'], requires: 'WebAssembly', fallback: 'renderTerrain and shadeTerrainPoints only: TypeScript (backend \'ts\', automatic without WebAssembly). diffuseTerrain (orbcraft/simulation) is TypeScript always since 0.45: a port of the crate\'s diffuse with the same bits, tested against it', loading: 'sync'},
  {crate: 'native/compute/hillshade.rs', entry: 'orbcraft/terrain', functions: ['hillshadeGrid', 'shadeElevationGrid'], requires: 'WebAssembly', fallback: 'TypeScript always (0.45): hillshadeGridF32 repeats the crate in float32 with the same bits (its cos is the crate\'s libm); without WebAssembly or with backend \'ts\' the float64 hillshadeGridInto runs as before; the crate stays the reference it is tested against', loading: 'sync'},
  {crate: 'native/compute/surface.rs', entry: 'orbcraft/terrain', functions: ['paintSurfaceLayers', 'renderTerrain layers'], requires: 'WebAssembly', fallback: 'surfacePainter (streaming TypeScript; also used for oversized imagery and, since 0.30, where the realm has no WebAssembly SIMD)', loading: 'sync'},
  {crate: 'native/compute/mesh.rs', entry: 'orbcraft/terrain/martini', functions: ['adaptiveTerrainMesh (also orbcraft/terrain)'], requires: 'WebAssembly', fallback: 'TypeScript always (0.43): a port with the same vertices and triangles; the crate stays the reference it is tested against', loading: 'sync'},
  {crate: 'native/compute/production.rs', entry: 'orbcraft/production', functions: ['prepare (generated or sampled surface)'], requires: 'WebAssembly', fallback: "none for prepare; valueNoiseTerrain (orbcraft/terrain/value-noise) is TypeScript always since 0.41, bit-identical to the crate's generator and tested against it", loading: 'sync'},
  {crate: 'native/compute/raster.rs', entry: 'orbcraft/production', functions: ['render', 'createRenderer', 'quad'], requires: 'WebAssembly', fallback: 'orbcraft/production/gpu (WebGL2 preview; not byte-identical)', loading: 'sync'},
  {crate: 'native/compute/hex.rs', entry: 'orbcraft/content/hex', functions: ['hexPartition'], requires: 'WebAssembly', fallback: 'TypeScript always (0.43): a port of the flood with the same cells in the same order; the crate stays the reference it is tested against', loading: 'sync'},
  {crate: 'native/compute/contours.rs', entry: 'orbcraft/data/contours', functions: ['contourLines', 'contourAreas', 'contourBands'], requires: 'WebAssembly', fallback: 'TypeScript always (0.40): the entry no longer loads the crate, which stays the reference its pass is tested against', loading: 'sync'},
  {crate: 'native/compute/geometry.rs', entry: 'orbcraft/content', functions: ['region geometry (content/regions: checkRegionTopology, snapRegionLayer, topologyCheck)'], requires: 'WebAssembly', fallback: 'TypeScript always (0.41): a port with the same output; the crate stays the reference it is tested against', loading: 'sync'},
  {crate: 'native/compute/regions.rs', entry: 'orbcraft/content', functions: ['topology-ranked simplification and arc encoding (content/simplify, content/encode, roundingGuard)'], requires: 'WebAssembly', fallback: 'TypeScript always (0.41): a port with the same output; the crate stays the reference it is tested against', loading: 'sync'},
  {crate: 'native/compute/grid.rs', entry: 'orbcraft/simulation', functions: ['analyzeDrainage', 'illustrativeClimate (distance pass)'], requires: 'WebAssembly', fallback: 'TypeScript always (0.41): a port with the same bits (its atan2 and hypot are the crate\'s libm); the crate stays the reference it is tested against', loading: 'sync'},
  {crate: 'native/compute/climate.rs', entry: 'orbcraft/simulation', functions: ['illustrativeClimate'], requires: 'WebAssembly', fallback: "TypeScript always (0.42): a port with the same bits (its exp is the crate's libm); the crate stays the reference it is tested against", loading: 'sync'},
  {crate: 'native/compute/ocean.rs', entry: 'orbcraft/simulation', functions: ['createOcean', 'createCirculation'], requires: 'WebAssembly', fallback: false, loading: 'sync'},
  {crate: 'native/compute/gravity.rs', entry: 'orbcraft/simulation', functions: ['advanceGravity'], requires: 'WebAssembly', fallback: false, loading: 'sync'},
  {crate: 'native/compute/sky.rs', entry: 'orbcraft/simulation', functions: ['sphericalScattering'], requires: 'WebAssembly', fallback: false, loading: 'sync'},
  {crate: 'native/compute/physics.rs', entry: 'orbcraft/physics', functions: ['massProperties', 'stepRigid', 'detectContacts', 'solveLoads', 'permanentShape', 'stepThermal'], requires: 'WebAssembly', fallback: "TypeScript (backend 'ts', automatic without WebAssembly)", loading: 'sync'},
  {crate: 'native/graph', entry: 'orbcraft/graph/kernel', functions: ['createGraphKernel'], requires: 'WebAssembly', fallback: false, loading: 'async'},
]
