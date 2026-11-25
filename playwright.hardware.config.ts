import {defineConfig} from '@playwright/test'

export default defineConfig({
  name: 'hardware', testDir: './tests', testMatch: ['**/hardware/gpu.spec.ts', '**/e2e/perf.spec.ts'], workers: 1,
  use: {baseURL: 'http://127.0.0.1:5196', channel: 'chromium', launchOptions: {
    args: ['--enable-gpu', '--use-angle=d3d11'],
  }},
  webServer: {command: 'node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5196 --strictPort', url: 'http://127.0.0.1:5196'},
})
