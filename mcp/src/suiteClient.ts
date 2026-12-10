// REST client for the suite API (edge or Spring Boot — same contract).
// Authenticates with a service account (SUITE_EMAIL / SUITE_PASSWORD), a pre-issued JWT (SUITE_TOKEN),
// or the demo tenant (SUITE_DEMO=true, for evaluation only). Re-authenticates once on 401.

export interface SuiteConfig { baseUrl: string; token?: string; email?: string; password?: string; demo?: boolean; timeoutMs?: number }

export class SuiteError extends Error { constructor(public status: number, message: string) { super(message) } }

export class SuiteClient {
  private token: string | undefined
  constructor(private cfg: SuiteConfig) { this.token = cfg.token }

  static fromEnv(env: NodeJS.ProcessEnv = process.env): SuiteClient {
    return new SuiteClient({
      baseUrl: (env.SUITE_API_URL ?? 'http://localhost:8080').replace(/\/+$/, ''),
      token: env.SUITE_TOKEN || undefined, email: env.SUITE_EMAIL || undefined, password: env.SUITE_PASSWORD || undefined,
      demo: String(env.SUITE_DEMO ?? '').toLowerCase() === 'true', timeoutMs: Number(env.SUITE_TIMEOUT_MS ?? 120_000),
    })
  }

  get baseUrl() { return this.cfg.baseUrl }

  private async login(): Promise<string> {
    let res: Response
    if (this.cfg.email && this.cfg.password) res = await this.fetchRaw('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: this.cfg.email, password: this.cfg.password }) }, false)
    else if (this.cfg.demo) res = await this.fetchRaw('/api/auth/demo', { method: 'POST' }, false)
    else throw new SuiteError(401, 'No suite credentials: set SUITE_EMAIL and SUITE_PASSWORD (service account), SUITE_TOKEN, or SUITE_DEMO=true')
    if (!res.ok) throw new SuiteError(res.status, `Suite login failed: ${res.status} ${await res.text().catch(() => '')}`.slice(0, 300))
    const j = await res.json() as { token: string }
    this.token = j.token
    return j.token
  }

  private async fetchRaw(path: string, init: RequestInit, auth = true): Promise<Response> {
    const headers = new Headers(init.headers)
    if (auth) { if (!this.token) await this.login(); headers.set('authorization', `Bearer ${this.token}`) }
    return fetch(this.cfg.baseUrl + path, { ...init, headers, signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 120_000) })
  }

  async request(path: string, init: RequestInit = {}): Promise<Response> {
    let res = await this.fetchRaw(path, init)
    if (res.status === 401 && (this.cfg.email || this.cfg.demo)) { this.token = undefined; res = await this.fetchRaw(path, init) }
    if (!res.ok) {
      let msg = res.statusText
      try { const j = await res.json() as any; msg = j.error ?? j.message ?? msg } catch { /* not json */ }
      throw new SuiteError(res.status, `${init.method ?? 'GET'} ${path} -> ${res.status}: ${msg}`)
    }
    return res
  }
  async get<T = any>(path: string): Promise<T> { return (await this.request(path)).json() as Promise<T> }
  async text(path: string): Promise<string> { return (await this.request(path)).text() }
  async post<T = any>(path: string, body?: unknown): Promise<T> {
    return (await this.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })).json() as Promise<T>
  }
  async upload<T = any>(form: FormData): Promise<T> { return (await this.request('/api/snapshots/upload', { method: 'POST', body: form })).json() as Promise<T> }

  /** Latest READY snapshot when none is given. */
  async resolveSnapshot(id?: number | null): Promise<number> {
    if (id) return id
    const list = await this.get<any[]>('/api/snapshots')
    const s = list.find(x => x.status === 'READY')
    if (!s) throw new SuiteError(404, 'No READY snapshot. Upload SAP extracts (upload_sap_extracts) or load the demo landscape (load_demo_landscape).')
    return s.snapshot_id
  }
}
