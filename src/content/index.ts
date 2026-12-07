/**
 * Shared content model for events, dispersals, lineages, evidence and time scales.
 * Pure TypeScript: no React, no application database, no bundled Earth or setting data.
 * Producers (Evo, Homo, setting atlases) own their data and exchange `ContentPack`s.
 */
export * from './types'
export * from './time'
export * from './scale'
export * from './evidence'
export * from './ledger'
export * from './dispersal'
export * from './lineage'
export * from './pack'
