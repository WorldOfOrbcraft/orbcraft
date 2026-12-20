// Browser and package tests import built URLs. Resolve their contracts from the source entries.
declare module '*/dist/content-frames.js' {
  const entry: typeof import('../src/content/frames')
  export = entry
}
declare module '*/dist/content.js' {
  const entry: typeof import('../src/content/index')
  export = entry
}
declare module '*/dist/data-cache.js' {
  const entry: typeof import('../src/data/cache')
  export = entry
}
declare module '*/dist/data-concurrency.js' {
  const entry: typeof import('../src/data/concurrency')
  export = entry
}
declare module '*/dist/data-mvt.js' {
  const entry: typeof import('../src/data/mvt')
  export = entry
}
declare module '*/dist/data-persistent.js' {
  const entry: typeof import('../src/data/persistent')
  export = entry
}
declare module '*/dist/data-points.js' {
  const entry: typeof import('../src/data/points')
  export = entry
}
declare module '*/dist/data-shards.js' {
  const entry: typeof import('../src/data/shards')
  export = entry
}
declare module '*/dist/data-stream.js' {
  const entry: typeof import('../src/data/stream')
  export = entry
}
declare module '*/dist/data-terrain-tiles.js' {
  const entry: typeof import('../src/data/terrainTiles')
  export = entry
}
declare module '*/dist/data-topojson.js' {
  const entry: typeof import('../src/data/topojson')
  export = entry
}
declare module '*/dist/data-verified.js' {
  const entry: typeof import('../src/data/verified')
  export = entry
}
declare module '*/dist/data-xyz.js' {
  const entry: typeof import('../src/data/xyz')
  export = entry
}
declare module '*/dist/editor.js' {
  const entry: typeof import('../src/editor/index')
  export = entry
}
declare module '*/dist/orbcraft.js' {
  const entry: typeof import('../src/index')
  export = entry
}
declare module '*/dist/overlays-pick.js' {
  const entry: typeof import('../src/overlays/pick')
  export = entry
}
declare module '*/dist/labels.js' {
  const entry: typeof import('../src/labels/index')
  export = entry
}
declare module '*/dist/themes.js' {
  const entry: typeof import('../src/overlays/theme')
  export = entry
}
declare module '*/dist/overlays.js' {
  const entry: typeof import('../src/overlays/index')
  export = entry
}
declare module '*/dist/projections.js' {
  const entry: typeof import('../src/projections/index')
  export = entry
}
declare module '*/dist/react-camera.js' {
  const entry: typeof import('../src/react/camera')
  export = entry
}
declare module '*/dist/react-shell.js' {
  const entry: typeof import('../src/react/shell/index')
  export = entry
}
declare module '*/dist/react-map-ui.js' {
  const entry: typeof import('../src/react/mapUi/index')
  export = entry
}
declare module '*/dist/react-graph.js' {
  const entry: typeof import('../src/react/graph')
  export = entry
}
declare module '*/dist/projections-catalog.js' {
  const entry: typeof import('../src/projections/catalog')
  export = entry
}
declare module '*/dist/react-content.js' {
  const entry: typeof import('../src/react/content/index')
  export = entry
}
declare module '*/dist/react-model.js' {
  const entry: typeof import('../src/react/model/index')
  export = entry
}
declare module '*/dist/react-popup.js' {
  const entry: typeof import('../src/react/MapPopup')
  export = entry
}
declare module '*/dist/react-ui.js' {
  const entry: typeof import('../src/react/ui/index')
  export = entry
}
declare module '*/dist/react.js' {
  const entry: typeof import('../src/react/index')
  export = entry
}
declare module '*/dist/render-worker.js' {
  const entry: typeof import('../src/render/frameScheduler')
  export = entry
}
declare module '*/dist/server.js' {
  const entry: typeof import('../src/server/http')
  export = entry
}
declare module '*/dist/simulation.js' {
  const entry: typeof import('../src/simulation/index')
  export = entry
}
declare module '*/dist/terrain-grid.js' {
  const entry: typeof import('../src/terrain/grid')
  export = entry
}
declare module '*/dist/terrain.js' {
  const entry: typeof import('../src/terrain/index')
  export = entry
}
declare module '*/dist/three-planet.js' {
  const entry: typeof import('../src/three/PlanetObject')
  export = entry
}
declare module '*/dist/view-interact.js' {
  const entry: typeof import('../src/view/interact')
  export = entry
}
declare module '*/dist/view.js' {
  const entry: typeof import('../src/view/index')
  export = entry
}
declare module '*/dist/react-a11y.js' {
  const entry: typeof import('../src/react/a11y/index')
  export = entry
}
declare module '*/dist/site.js' {
  const entry: typeof import('../src/site/index')
  export = entry
}
