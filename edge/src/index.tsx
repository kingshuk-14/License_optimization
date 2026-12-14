// ============================================================================
// RISE & S/4HANA License Optimization Suite — Edge API (Hono on Cloudflare Pages)
// The React SPA (frontend/) is built into dist/ and served as static assets;
// this worker serves /api/** and falls back to index.html for client routes.
// ============================================================================
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { HTTPException } from 'hono/http-exception'
import type { AppEnv } from './types'
import { requireAuth } from './lib/auth'
import authRoutes from './routes/auth'
import snapshotRoutes from './routes/snapshots'
import analyticsRoutes from './routes/analytics'
import simulationRoutes from './routes/simulations'
import reportRoutes from './routes/reports'
import eccRoutes from './routes/ecc'
import { openApiSpec } from './openapi'

const app = new Hono<AppEnv>()

app.use('/api/*', cors({ origin: '*', allowHeaders: ['Authorization', 'Content-Type'], allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] }))

app.get('/api/health', c => c.json({ status: 'UP', service: 'rise-license-suite-edge', time: new Date().toISOString() }))
app.get('/api/openapi.json', c => c.json(openApiSpec))
app.get('/api/docs', c => c.html(`<!doctype html><html><head><title>API Docs</title><link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5/swagger-ui.css"></head>
<body><div id="ui"></div><script src="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
<script>SwaggerUIBundle({ url: '/api/openapi.json', dom_id: '#ui', persistAuthorization: true })</script></body></html>`))

app.route('/api/auth', authRoutes)
app.use('/api/*', requireAuth)
app.route('/api', snapshotRoutes)
app.route('/api/analytics', analyticsRoutes)
app.route('/api/simulations', simulationRoutes)
app.route('/api/reports', reportRoutes)
app.route('/api/ecc', eccRoutes)

app.notFound(async c => {
  if (c.req.path.startsWith('/api/')) return c.json({ error: 'Not found', path: c.req.path }, 404)
  // SPA fallback: serve index.html for client-side routes
  const env = c.env as any
  if (env.ASSETS) return env.ASSETS.fetch(new Request(new URL('/index.html', c.req.url).toString()))
  return c.text('Not found', 404)
})

app.onError((err, c) => {
  if (err instanceof HTTPException) return c.json({ error: err.message, status: err.status }, err.status)
  console.error(err)
  return c.json({ error: String((err as any)?.message ?? err), status: 500 }, 500)
})

export default app
