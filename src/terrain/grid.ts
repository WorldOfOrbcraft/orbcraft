// 0.35.0: the elevation grid helpers live in core/elevationGrid, below data, terrain and native, so a data decoder
// or a WASM kernel that makes or reads a grid no longer imports terrain (the cycle data → terrain → data). This
// path stays so `@dajiaohuang/orbcraft/terrain/grid` and deep imports keep their names.
export * from '../core/elevationGrid'
