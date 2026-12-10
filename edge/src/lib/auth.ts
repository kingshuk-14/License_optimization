// ============================================================================
// Authentication — PBKDF2-SHA256 password hashing (Web Crypto) + HS256 JWT.
// Mirrors the Spring Security JWT filter of the Spring Boot backend.
// ============================================================================
import type { Context, Next } from 'hono'
import { sign, verify } from 'hono/jwt'
import { HTTPException } from 'hono/http-exception'
import type { AppEnv } from '../types'

const ITERATIONS = 100_000
const enc = new TextEncoder()

function toHex(buf: ArrayBuffer | Uint8Array) { return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('') }
function fromHex(h: string) { const a = new Uint8Array(h.length / 2); for (let i = 0; i < a.length; i++) a[i] = parseInt(h.substr(i * 2, 2), 16); return a }

export async function hashPassword(password: string, saltHex?: string): Promise<{ hash: string; salt: string }> {
  const salt = saltHex ? fromHex(saltHex) : crypto.getRandomValues(new Uint8Array(16))
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS }, key, 256)
  return { hash: toHex(bits), salt: toHex(salt) }
}

export async function verifyPassword(password: string, hash: string, salt: string): Promise<boolean> {
  const h = await hashPassword(password, salt)
  if (h.hash.length !== hash.length) return false
  let diff = 0
  for (let i = 0; i < hash.length; i++) diff |= h.hash.charCodeAt(i) ^ hash.charCodeAt(i)
  return diff === 0
}

export interface Principal { sub: number; tid: number; email: string; role: string; name: string }

export function jwtSecret(c: Context<AppEnv>): string {
  return c.env.JWT_SECRET && c.env.JWT_SECRET.length >= 16 ? c.env.JWT_SECRET : 'dev-only-insecure-secret-change-me-2026'
}

export async function issueToken(c: Context<AppEnv>, p: Principal): Promise<string> {
  const now = Math.floor(Date.now() / 1000)
  return sign({ ...p, iat: now, exp: now + 60 * 60 * 12, iss: 'rise-license-suite' }, jwtSecret(c), 'HS256')
}

export async function requireAuth(c: Context<AppEnv>, next: Next) {
  const h = c.req.header('Authorization') ?? ''
  const token = h.startsWith('Bearer ') ? h.slice(7) : (c.req.query('access_token') ?? '')
  if (!token) throw new HTTPException(401, { message: 'Missing bearer token' })
  try {
    const payload = await verify(token, jwtSecret(c), 'HS256') as any
    c.set('principal', { sub: Number(payload.sub), tid: Number(payload.tid), email: payload.email, role: payload.role, name: payload.name })
  } catch {
    throw new HTTPException(401, { message: 'Invalid or expired token' })
  }
  await next()
}

export function requireRole(...roles: string[]) {
  return async (c: Context<AppEnv>, next: Next) => {
    const p = c.get('principal')
    if (!roles.includes(p.role)) throw new HTTPException(403, { message: `Requires role ${roles.join('/')}` })
    await next()
  }
}
