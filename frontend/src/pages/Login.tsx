import { useState } from 'react'
import { Button, Input, Label, Link, ShellBar, ShellBarItem, Title } from '@ui5/webcomponents-react'
import '@ui5/webcomponents-icons/dist/light-mode.js'
import '@ui5/webcomponents-icons/dist/dark-mode.js'
import '@ui5/webcomponents-icons/dist/begin.js'
import { ShieldCheck } from '../fiori/icons'
import { api } from '../api/client'
import { useApp } from '../context'
import { ErrorBox } from '../components/ui'
import type { ThemeId } from '../fiori/theme'

const LOGO = `data:image/svg+xml,${encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32' width='32' height='32'><rect width='32' height='32' rx='8' fill='#0070f2'/><path d='M8 22l6-8 4 5 6-9' stroke='#fff' stroke-width='3' fill='none' stroke-linecap='round' stroke-linejoin='round'/></svg>")}`

export function Login({ theme, onToggleTheme }: { theme: ThemeId; onToggleTheme: () => void }) {
  const { login } = useApp()
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [f, setF] = useState({ email: '', password: '', tenantName: '', fullName: '' })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<unknown>(null)
  const go = async (fn: () => Promise<any>) => { setBusy(true); setErr(null); try { const r = await fn(); login(r.token, r.user, r.tenantName) } catch (e) { setErr(e) } finally { setBusy(false) } }
  const dark = theme === 'sap_horizon_dark'
  const field = (k: keyof typeof f, label: string, type: 'Text' | 'Email' | 'Password' = 'Text', required = true) => (
    <div className="flex flex-col gap-1">
      <Label for={`login-${k}`} required={required} showColon={false}>{label}</Label>
      <Input id={`login-${k}`} type={type} className="w-full" value={f[k]} required={required} onInput={e => setF({ ...f, [k]: (e.target as unknown as { value: string }).value })} />
    </div>
  )
  const submit = () => {
    if (!f.email || !f.password || (mode === 'register' && !f.tenantName)) { setErr(new Error('Please fill in the required fields.')); return }
    if (f.password.length < 8) { setErr(new Error('The password needs at least 8 characters.')); return }
    go(() => mode === 'login' ? api.login(f.email, f.password) : api.register(f))
  }
  return (
    <div className="min-h-full flex flex-col">
      <ShellBar primaryTitle="RISE License Suite" logo={<img src={LOGO} alt="RISE License Suite" />}>
        <ShellBarItem icon={dark ? 'light-mode' : 'dark-mode'} text={dark ? 'Light theme' : 'Dark theme'} onClick={onToggleTheme} />
      </ShellBar>
      <div className="flex-1 grid lg:grid-cols-[1.1fr_1fr] gap-8 items-center max-w-6xl w-full mx-auto px-6 py-10">
        <div className="hidden lg:block space-y-6">
          <Title level="H1" size="H2" wrappingType="Normal">Cut SAP Named-User FUEs and Digital Access spend, with evidence.</Title>
          <ul className="space-y-3 text-slate-700 text-base">
            <li className="flex gap-3"><ShieldCheck className="w-5 h-5 text-emerald-600 mt-0.5" />Assigned FUE ceiling vs. 12-month active usage footprint (AGR_1251 × USOBT_C × SUSG)</li>
            <li className="flex gap-3"><ShieldCheck className="w-5 h-5 text-emerald-600 mt-0.5" />All 9 Digital Access document types, with VBFA, SAP Passport and batch deduplication</li>
            <li className="flex gap-3"><ShieldCheck className="w-5 h-5 text-emerald-600 mt-0.5" />Manual and AI simulators, each change verified by a Zero-Disruption Check, plus PFCG/SU10 runbooks</li>
          </ul>
          <div className="text-xs text-slate-500">Zero-footprint · file-based extracts · multi-tenant</div>
        </div>
        <div className="card w-full max-w-md mx-auto p-8 space-y-5">
          <div><Title level="H2" size="H4">{mode === 'login' ? 'Sign in' : 'Create tenant'}</Title><p className="text-sm text-slate-500 mt-1">Multi-tenant workspace with JWT authentication</p></div>
          <Button design="Emphasized" icon="begin" className="w-full" disabled={busy} onClick={() => go(api.demoLogin)}>Enter Demo Enterprise workspace</Button>
          <div className="flex items-center gap-3 text-xs text-slate-500"><div className="h-px bg-slate-200 flex-1" />or<div className="h-px bg-slate-200 flex-1" /></div>
          <form className="space-y-3" onSubmit={e => { e.preventDefault(); submit() }}>
            {mode === 'register' && <>
              {field('tenantName', 'Company / tenant name')}
              {field('fullName', 'Full name', 'Text', false)}
            </>}
            {field('email', 'E-mail', 'Email')}
            {field('password', 'Password', 'Password')}
            <ErrorBox error={err} />
            <Button design="Default" type="Submit" className="w-full" disabled={busy}>{mode === 'login' ? 'Sign in' : 'Create tenant & sign in'}</Button>
          </form>
          <div className="text-sm text-center text-slate-500">
            {mode === 'login' ? <>New organisation? <Link onClick={() => setMode('register')}>Create a tenant</Link></> : <>Have an account? <Link onClick={() => setMode('login')}>Sign in</Link></>}
          </div>
          <div className="text-xs text-slate-500 text-center">Demo credentials: admin@demo-enterprise.com / RiseDemo!2026</div>
        </div>
      </div>
    </div>
  )
}
