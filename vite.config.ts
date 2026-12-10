// Builds the edge worker (Hono) into dist/_worker.js. The React SPA is built by
// frontend/ into dist/ first (see package.json "build").
import build from '@hono/vite-build/cloudflare-pages'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [build({ entry: 'edge/src/index.tsx', emptyOutDir: false })]
})
