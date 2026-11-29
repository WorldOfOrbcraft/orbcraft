import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'demo-dist',
    rollupOptions: {
      input: {
        index: 'index.html', studio: 'studio.html', engines: 'engines.html',
        graph: 'graph.html', host: 'host.html', gas: 'gas.html', stellaris: 'stellaris.html', thematic: 'thematic.html',
      },
    },
  },
})
