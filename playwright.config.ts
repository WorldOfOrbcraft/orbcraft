import {defineConfig} from '@playwright/test'
export default defineConfig({
  testDir: './tests/e2e', fullyParallel: true, workers: 3,
  use: {baseURL: 'http://127.0.0.1:5187', viewport: {width: 1280, height: 800}},
  webServer: {command: 'node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5187 --strictPort', url: 'http://127.0.0.1:5187', reuseExistingServer: false},
  projects: [{name: 'chromium', use: {browserName: 'chromium'}}],
})
