import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    copyPublicDir: false,
    emptyOutDir: true,
    lib: {
      entry: {
        orbcraft: 'src/index.ts',
        react: 'src/react/index.ts',
        terrain: 'src/terrain/index.ts',
        adapters: 'src/adapters/index.ts',
        three: 'src/three/index.ts',
        data: 'src/data/index.ts',
        editor: 'src/editor/index.ts',
        simulation: 'src/simulation/index.ts',
        worlds: 'src/worlds/index.ts',
        procedural: 'src/procedural/index.ts',
        integrations: 'src/integrations/index.ts',
        'integration-engines': 'src/integrations/bridges.ts',
        'integration-tiles': 'src/integrations/tiles.ts',
        'integration-maplibre': 'src/integrations/maplibre.ts',
        'integration-cesium': 'src/integrations/cesium.ts',
        'integration-openglobus': 'src/integrations/openglobus.ts',
        'integration-itowns': 'src/integrations/itowns.ts',
        'integration-procedural': 'src/integrations/procedural.ts',
        'integration-three-globe': 'src/integrations/three-globe.ts',
      },
      formats: ['es'],
    },
    rollupOptions: {external: id => !id.includes('?url') && ['react', 'd3-geo', 'three', 'earcut', 'geotiff', 'pmtiles', '@mapbox/martini', '3d-tiles-renderer', 'cesium', 'maplibre-gl', '@openglobus/og', 'procedural-planets', 'three-globe', 'itowns'].some(name => id === name || id.startsWith(name + '/'))},
  },
})
