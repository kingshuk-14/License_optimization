// Typed fetch client with JWT bearer auth. Works against both backends:
//   - Hono edge API (Cloudflare Pages, same origin)
//   - Spring Boot backend (docker-compose: nginx proxies /api -> backend:8080)
import type { AuthResponse, Overview, Page, Scenario, ScenarioDetail, SimImpact, Snapshot, UserRow, Workbench, Profile } from './types'

const BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? ''
const TOKEN_KEY = 'rise.jwt'

export const auth = {
  get token() { return localStorage.getItem(TOKEN_KEY) },
  set(t: string | null) { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY) },
}

export class ApiError extends Error { constructor(public status: number, message: string) { super(message) } }

let onUnauthorized: (() => void) | null = null
export function setUnauthorizedHandler(fn: () => void) { onUnauthorized = fn }

async function request<T>(method: string, path: string, body?: unknown, isForm = false): Promise<T> {
  const headers: Record<string, string> = {}
  if (auth.token) headers.Authorization = `Bearer ${auth.token}`
  if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json'
  const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body) })
  if (res.status === 401 && !path.startsWith('/api/auth/')) { auth.set(null); onUnauthorized?.() }
  if (!res.ok) {
    let msg = res.statusText
    try { const j = await res.json(); msg = j.error ?? j.message ?? msg } catch { /* not json */ }
    throw new ApiError(res.status, msg)
  }
  const ct = res.headers.get('content-type') ?? ''
  return (ct.includes('application/json') ? res.json() : res.text()) as Promise<T>
}

export function qs(params: Record<string, unknown>): string {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v))
  const s = p.toString()
  return s ? `?${s}` : ''
}

/** Downloads a protected file (runbooks, extract packs) through fetch so the bearer token is sent. */
export async function download(path: string, fallbackName: string) {
  const res = await fetch(BASE + path, { headers: auth.token ? { Authorization: `Bearer ${auth.token}` } : {} })
  if (!res.ok) throw new ApiError(res.status, res.statusText)
  const blob = await res.blob()
  const cd = res.headers.get('content-disposition') ?? ''
  const name = /filename="([^"]+)"/.exec(cd)?.[1] ?? fallbackName
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob); a.download = name; a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}

export const api = {
  // auth
  login: (email: string, password: string) => request<AuthResponse>('POST', '/api/auth/login', { email, password }),
  register: (b: { tenantName: string; email: string; password: string; fullName: string }) => request<AuthResponse>('POST', '/api/auth/register', b),
  demoLogin: () => request<AuthResponse>('POST', '/api/auth/demo'),
  me: () => request<{ user: AuthResponse['user']; tenantName: string }>('GET', '/api/auth/me'),
  // contracts / snapshots
  contracts: () => request<any[]>('GET', '/api/contracts'),
  createContract: (b: any) => request<any>('POST', '/api/contracts', b),
  updateContract: (id: number, b: any) => request<any>('PUT', `/api/contracts/${id}`, b),
  ruleset: () => request<{ version: string; rules: any[] }>('GET', '/api/ruleset'),
  snapshots: () => request<Snapshot[]>('GET', '/api/snapshots'),
  deleteSnapshot: (id: number) => request<any>('DELETE', `/api/snapshots/${id}`),
  seedDemo: () => request<{ snapshotId: number; stats: any }>('POST', '/api/snapshots/demo'),
  upload: (fd: FormData) => request<{ snapshotId: number; stats: any }>('POST', '/api/snapshots/upload', fd, true),
  // analytics
  overview: (sid: number) => request<Overview>('GET', `/api/analytics/${sid}/overview`),
  modules: (sid: number, by: 'module' | 'department') => request<any[]>('GET', `/api/analytics/drilldown/${sid}/modules${qs({ by })}`),
  roles: (sid: number, f: Record<string, unknown>) => request<any[]>('GET', `/api/analytics/drilldown/${sid}/roles${qs(f)}`),
  role: (sid: number, role: string) => request<any>('GET', `/api/analytics/drilldown/${sid}/roles/${encodeURIComponent(role)}`),
  cohorts: (sid: number, f: Record<string, unknown>) => request<any[]>('GET', `/api/analytics/drilldown/${sid}/cohorts${qs(f)}`),
  users: (sid: number, f: Record<string, unknown>) => request<Page<UserRow>>('GET', `/api/analytics/drilldown/${sid}/users${qs(f)}`),
  user: (sid: number, id: number) => request<any>('GET', `/api/analytics/drilldown/${sid}/users/${id}`),
  excluded: (sid: number) => request<any[]>('GET', `/api/analytics/drilldown/${sid}/excluded`),
  daInterfaces: (sid: number, f: Record<string, unknown>) => request<any[]>('GET', `/api/analytics/drilldown/${sid}/da/interfaces${qs(f)}`),
  daMonthly: (sid: number, f: Record<string, unknown>) => request<any[]>('GET', `/api/analytics/drilldown/${sid}/da/monthly${qs(f)}`),
  daDocuments: (sid: number, f: Record<string, unknown>) => request<Page<any>>('GET', `/api/analytics/drilldown/${sid}/da/documents${qs(f)}`),
  daDocument: (sid: number, num: string) => request<any>('GET', `/api/analytics/drilldown/${sid}/da/documents/${encodeURIComponent(num)}`),
  // simulations
  workbench: (sid: number) => request<Workbench>('GET', `/api/simulations/workbench/${sid}`),
  preview: (sid: number, actions: any[]) => request<SimImpact>('POST', `/api/simulations/preview/${sid}`, { actions }),
  scenarios: (sid: number) => request<Scenario[]>('GET', `/api/simulations/scenarios${qs({ snapshotId: sid })}`),
  createScenario: (snapshotId: number, scenarioName?: string) => request<ScenarioDetail>('POST', '/api/simulations/scenarios', { snapshotId, scenarioName }),
  scenario: (id: number) => request<ScenarioDetail>('GET', `/api/simulations/scenarios/${id}`),
  renameScenario: (id: number, scenarioName: string) => request<Scenario>('PATCH', `/api/simulations/scenarios/${id}`, { scenarioName }),
  deleteScenario: (id: number) => request<any>('DELETE', `/api/simulations/scenarios/${id}`),
  addActions: (id: number, actions: any | any[]) => request<ScenarioDetail>('POST', `/api/simulations/scenarios/${id}/actions`, actions),
  patchAction: (id: number, actionId: number, b: { enabled?: boolean; params?: any }) => request<ScenarioDetail>('PATCH', `/api/simulations/scenarios/${id}/actions/${actionId}`, b),
  deleteAction: (id: number, actionId: number) => request<ScenarioDetail>('DELETE', `/api/simulations/scenarios/${id}/actions/${actionId}`),
  runAi: (snapshotId: number, profile: Profile, targetFueReduction: number | null) => request<ScenarioDetail>('POST', '/api/simulations/ai/run', { snapshotId, profile, targetFueReduction }),
  cloneScenario: (id: number) => request<ScenarioDetail>('POST', `/api/simulations/scenarios/${id}/clone`, {}),
  compare: (ids: number[]) => request<any>('GET', `/api/simulations/compare${qs({ ids: ids.join(',') })}`),
  // client reports (v1.5)
  get: (path: string) => request<any>('GET', path),
  reportConfig: () => request<{ aiAvailable: boolean; provider: string; model: string; effort: string; reason?: string }>('GET', '/api/reports/config'),
  reportNarrative: (facts: unknown) => request<{ narrative: unknown | null; source: 'ai' | 'unavailable' | 'error'; provider?: string; model?: string; reason?: string }>('POST', '/api/reports/narrative', { facts }),
}
