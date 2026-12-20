/**
 * Shared content model: worlds (frames, time systems, vocabulary registries), entities and
 * relations, events with comparable measures, dispersals, lineages, region partitions,
 * evidence and chrono scales. Pure TypeScript: no React, no application database and no
 * bundled Earth or setting records. Earth history, deep time and fictional settings are all
 * instances (`earthWorld`, `defineWorld`) and exchange `ContentPack`s.
 */
export * from './types'
export * from './time'
export * from './calendar'
export {localeNumber} from './numberFormat'
export * from './scale'
export * from './evidence'
export * from './registry'
export * from './profiles'
export * from './world'
export * from './entities'
export * from './names'
export * from './ledger'
export * from './legs'
export * from './portals'
export * from './dispersal'
export * from './regions'
export * from './refine'
export * from './topology'
export * from './simplify'
// Named, so that the byte writer and reader encode.ts shares with encodeRecords stay internal.
export {
  REGION_ENCODING_FORMAT, SHARED_REGION_ENCODING_FORMAT, encodeRegionTopology, decodeRegionTopology, encodeRegionLayers, decodeRegionLayers,
  EncodingCheckError, isEncodingCheckError,
  type EncodeOptions, type DecodedRegions, type EncodingCheck, type EncodingProblem,
} from './encode'
// Round-trip equality with rings as cycles (0.24.0).
export {sameRing, sameRegionGeometry, sameRegionLayers} from './sameShape'
export * from './encodeRecords'
export * from './spatial'
export {edgeKey, vertexKey} from './kernel'
export * from './timescales'
export * from './lineage'
export * from './pack'
export * from './packAsync'
// Generated JSON typed without a double cast (0.25.0).
export {fromJson, JsonShapeError, type JsonOf, type JsonCheck} from './json'
export * from './audit'
export * from './search'
export * from './searchIndex'
export * from './timeindex'
export * from './split'
export * from './outline'
// Provenance of items and fields (0.49).
export * from './fieldProvenance'
// Types of the subpath entries, from the main entry too (0.20.0, #180): type-only, so no importer's bytes change.
export type {
  PartitionSeed, PartitionCellPath, PartitionCellsInput, PartitionCells, ShapeStep, PartitionShape, PartitionMask, PartitionBlock,
  SeedPartitionOptions, SeedPartition,
} from './seeds'
export type {PartitionDistance, DistanceCellsOptions} from './seedDistance'
export type {SplitOptions as AntimeridianSplitOptions, PoleSnap} from './antimeridian'
export type {TransformRegionOptions} from './transform'
export type {RepairOptions, RepairAction, RepairReport, RoundingGuardOptions} from './repair'
export type {UnionOptions} from './union'
