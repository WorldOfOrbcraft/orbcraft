// 0.35.0: ring assembly is planar geometry and lives in geometry/nestRings, so data's contour and shapefile readers
// and simulation's drainage basins no longer import content (the cycle content → data → content). Kept for imports
// of this path and for `./content`, which re-exports it.
export * from '../geometry/nestRings'
