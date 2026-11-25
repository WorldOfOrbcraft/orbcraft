import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    emptyOutDir: true,
    lib: { entry: {orbcraft: 'src/index.ts', react: 'src/react/index.ts', terrain: 'src/terrain/index.ts', adapters: 'src/adapters/index.ts'}, formats: ['es'] },
    rollupOptions: {external: ['react', 'react/jsx-runtime', 'd3-geo']},
  },
})
