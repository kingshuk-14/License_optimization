// Global app context: authenticated principal, active snapshot, hash routing.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, auth, setUnauthorizedHandler } from './api/client'
import type { Principal, Snapshot } from './api/types'

export type Route = 'dashboard' | 'explorer' | 'studio' | 'ecc' | 'reports' | 'snapshots' | 'ruleset'
const ROUTES: Route[] = ['dashboard', 'explorer', 'studio', 'ecc', 'reports', 'snapshots', 'ruleset']

interface Ctx {
  user: Principal | null
  tenantName: string
  login: (token: string, user: Principal, tenantName: string) => void
  logout: () => void
  route: Route
  routeParam: string
  navigate: (r: Route, param?: string) => void
  snapshots: Snapshot[]
  snapshotId: number | null
  snapshot: Snapshot | null
  setSnapshotId: (id: number | null) => void
  refreshSnapshots: () => Promise<Snapshot[]>
  booting: boolean
}

const AppCtx = createContext<Ctx>(null as unknown as Ctx)
export const useApp = () => useContext(AppCtx)

function parseHash(): { route: Route; param: string } {
  const h = window.location.hash.replace(/^#\/?/, '')
  const [r, ...rest] = h.split('/')
  return { route: (ROUTES.includes(r as Route) ? r : 'dashboard') as Route, param: decodeURIComponent(rest.join('/')) }
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<Principal | null>(null)
  const [tenantName, setTenantName] = useState('')
  const [booting, setBooting] = useState(true)
  const [{ route, param }, setLoc] = useState(parseHash)
  const [snapshots, setSnapshots] = useState<Snapshot[]>([])
  const [snapshotId, setSnapshotIdState] = useState<number | null>(() => Number(localStorage.getItem('rise.snapshot')) || null)

  const setSnapshotId = useCallback((id: number | null) => {
    setSnapshotIdState(id)
    id ? localStorage.setItem('rise.snapshot', String(id)) : localStorage.removeItem('rise.snapshot')
  }, [])

  const refreshSnapshots = useCallback(async () => {
    const list = await api.snapshots()
    setSnapshots(list)
    const ready = list.filter(s => s.status === 'READY')
    setSnapshotIdState(cur => {
      const keep = cur && ready.some(s => s.snapshot_id === cur) ? cur : ready[0]?.snapshot_id ?? null
      keep ? localStorage.setItem('rise.snapshot', String(keep)) : localStorage.removeItem('rise.snapshot')
      return keep
    })
    return list
  }, [])

  const logout = useCallback(() => { auth.set(null); setUser(null); setSnapshots([]) }, [])
  const login = useCallback((token: string, u: Principal, t: string) => { auth.set(token); setUser(u); setTenantName(t) }, [])

  useEffect(() => { setUnauthorizedHandler(() => { setUser(null) }) }, [])
  useEffect(() => {
    const on = () => setLoc(parseHash())
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  useEffect(() => {
    if (!auth.token) { setBooting(false); return }
    api.me().then(r => { setUser(r.user); setTenantName(r.tenantName) }).catch(() => auth.set(null)).finally(() => setBooting(false))
  }, [])
  useEffect(() => { if (user) refreshSnapshots().catch(() => undefined) }, [user, refreshSnapshots])

  const navigate = useCallback((r: Route, p?: string) => { window.location.hash = `/${r}${p ? '/' + encodeURIComponent(p) : ''}` }, [])
  const snapshot = useMemo(() => snapshots.find(s => s.snapshot_id === snapshotId) ?? null, [snapshots, snapshotId])

  return (
    <AppCtx.Provider value={{ user, tenantName, login, logout, route, routeParam: param, navigate, snapshots, snapshotId, snapshot, setSnapshotId, refreshSnapshots, booting }}>
      {children}
    </AppCtx.Provider>
  )
}
