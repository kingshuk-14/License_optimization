import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Built into ../dist (served by Cloudflare Pages alongside the Hono worker).
// In docker-compose the same build is served by nginx and proxies /api to Spring Boot.
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: process.env.FRONTEND_OUT_DIR ?? '../dist', emptyOutDir: true, chunkSizeWarningLimit: 1500,
    // v1.6: UI5 Web Components and the chart library go to their own cacheable chunks; UI5 theme, i18n and
    // CLDR assets stay lazy (loaded only for the active theme / language).
    rollupOptions: {
      output: {
        manualChunks: (id: string) => {
          if (id.includes('node_modules/@ui5/') && !/\/(assets|generated\/assets|json-imports)\//.test(id) && !id.endsWith('.json')) return 'ui5'
          if (/node_modules\/(recharts|d3-|victory-vendor)/.test(id)) return 'charts'
          return undefined
        },
      },
    },
  },
  server: { port: 5173, proxy: { '/api': process.env.VITE_API_PROXY ?? 'http://localhost:3000' } }
})
