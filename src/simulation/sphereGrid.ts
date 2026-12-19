// 0.35.0: the sphere grid metrics live in core/sphereGrid, so native/grid (the WASM grid kernel) no longer imports
// simulation (the cycle native → simulation → native). Kept for imports of this path.
export * from '../core/sphereGrid'
