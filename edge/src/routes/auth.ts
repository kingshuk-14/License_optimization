// ============================================================================
// /api/auth — tenant registration, login, demo login, current principal
// ============================================================================
import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { AppEnv } from '../types'
import { hashPassword, issueToken, requireAuth, verifyPassword } from '../lib/auth'
import { first, run } from '../lib/sql'

export const DEMO_EMAIL = 'admin@demo-enterprise.com'
export const DEMO_PASSWORD = 'RiseDemo!2026'

const auth = new Hono<AppEnv>()

async function createTenantUser(db: D1Database, tenantName: string, email: string, fullName: string, password: string, role = 'ADMIN') {
  const t = await db.prepare('INSERT INTO tenants (tenant_name) VALUES (?) RETURNING tenant_id').bind(tenantName).first<{ tenant_id: number }>()
  const h = await hashPassword(password)
  const u = await db.prepare('INSERT INTO app_users (tenant_id, email, full_name, password_hash, password_salt, app_role) VALUES (?,?,?,?,?,?) RETURNING app_user_id')
    .bind(t!.tenant_id, email.toLowerCase(), fullName, h.hash, h.salt, role).first<{ app_user_id: number }>()
  return { tenantId: t!.tenant_id, userId: u!.app_user_id }
}

auth.post('/register', async c => {
  const b = await c.req.json<{ tenantName: string; email: string; password: string; fullName: string }>()
  if (!b.tenantName || !b.email || !b.password || b.password.length < 8) throw new HTTPException(400, { message: 'tenantName, email and a password of ≥ 8 characters are required' })
  if (await first(c.env.DB, 'SELECT 1 FROM app_users WHERE email = ?', b.email.toLowerCase())) throw new HTTPException(409, { message: 'Email already registered' })
  if (await first(c.env.DB, 'SELECT 1 FROM tenants WHERE tenant_name = ?', b.tenantName)) throw new HTTPException(409, { message: 'Tenant name already taken' })
  const r = await createTenantUser(c.env.DB, b.tenantName, b.email, b.fullName || b.email, b.password)
  const p = { sub: r.userId, tid: r.tenantId, email: b.email.toLowerCase(), role: 'ADMIN', name: b.fullName || b.email }
  return c.json({ token: await issueToken(c, p), user: p, tenantName: b.tenantName }, 201)
})

auth.post('/login', async c => {
  const b = await c.req.json<{ email: string; password: string }>()
  if (b.email?.toLowerCase() === DEMO_EMAIL) await ensureDemoAccount(c.env.DB)
  const u = await first<any>(c.env.DB, 'SELECT u.*, t.tenant_name FROM app_users u JOIN tenants t ON t.tenant_id = u.tenant_id WHERE u.email = ?', (b.email ?? '').toLowerCase())
  if (!u || !(await verifyPassword(b.password ?? '', u.password_hash, u.password_salt))) throw new HTTPException(401, { message: 'Invalid email or password' })
  const p = { sub: u.app_user_id, tid: u.tenant_id, email: u.email, role: u.app_role, name: u.full_name }
  return c.json({ token: await issueToken(c, p), user: p, tenantName: u.tenant_name })
})

/** One-click access to the shared "Demo Enterprise" tenant. */
auth.post('/demo', async c => {
  await ensureDemoAccount(c.env.DB)
  const u = await first<any>(c.env.DB, 'SELECT u.*, t.tenant_name FROM app_users u JOIN tenants t ON t.tenant_id = u.tenant_id WHERE u.email = ?', DEMO_EMAIL)
  const p = { sub: u.app_user_id, tid: u.tenant_id, email: u.email, role: u.app_role, name: u.full_name }
  return c.json({ token: await issueToken(c, p), user: p, tenantName: u.tenant_name })
})

auth.get('/me', requireAuth, async c => {
  const p = c.get('principal')
  const t = await first<any>(c.env.DB, 'SELECT tenant_name FROM tenants WHERE tenant_id = ?', p.tid)
  return c.json({ user: p, tenantName: t?.tenant_name })
})

export async function ensureDemoAccount(db: D1Database) {
  if (await first(db, 'SELECT 1 FROM app_users WHERE email = ?', DEMO_EMAIL)) return
  try {
    await createTenantUser(db, 'Demo Enterprise AG', DEMO_EMAIL, 'Demo Enterprise Architect', DEMO_PASSWORD)
  } catch (e) {
    // concurrent creation — tolerate unique violations
    if (!(await first(db, 'SELECT 1 FROM app_users WHERE email = ?', DEMO_EMAIL))) throw e
  }
}

export { run }
export default auth
