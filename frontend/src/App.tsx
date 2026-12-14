// v1.7: menu entry "ECC → S/4HANA / RISE" (ECC licence AS-IS and TO-BE projection).
// v1.6: SAP Fiori shell — ShellBar (product title, snapshot context, theme + user menu) and SideNavigation
// inside a NavigationLayout. Routes and pages are unchanged.
import { useEffect, useState } from 'react'
import {
  Avatar, BusyIndicator, Button, NavigationLayout, Option, Select, ShellBar, ShellBarItem, SideNavigation, SideNavigationItem,
  ThemeProvider, UserMenu, UserMenuAccount, UserMenuItem,
} from '@ui5/webcomponents-react'
import '@ui5/webcomponents-icons/dist/overview-chart.js'
import '@ui5/webcomponents-icons/dist/drill-down.js'
import '@ui5/webcomponents-icons/dist/lab.js'
import '@ui5/webcomponents-icons/dist/process.js'
import '@ui5/webcomponents-icons/dist/document-text.js'
import '@ui5/webcomponents-icons/dist/database.js'
import '@ui5/webcomponents-icons/dist/course-book.js'
import '@ui5/webcomponents-icons/dist/menu2.js'
import '@ui5/webcomponents-icons/dist/light-mode.js'
import '@ui5/webcomponents-icons/dist/dark-mode.js'
import { AppProvider, useApp, type Route } from './context'
import { DrillProvider } from './drilldown/DrillContext'
import { DrillDrawer } from './drilldown/DrillDrawer'
import { Dashboard } from './pages/Dashboard'
import { Explorer } from './pages/Explorer'
import { Studio } from './pages/Studio'
import { Snapshots } from './pages/Snapshots'
import { Ruleset } from './pages/Ruleset'
import { Reports } from './pages/Reports'
import { EccTransition } from './pages/EccTransition'
import { Login } from './pages/Login'
import { applyTheme, initialTheme, type ThemeId } from './fiori/theme'

const NAV: { route: Route; label: string; icon: string }[] = [
  { route: 'dashboard', label: 'Executive Dashboard', icon: 'overview-chart' },
  { route: 'explorer', label: 'Drill-Down Explorer', icon: 'drill-down' },
  { route: 'studio', label: 'Simulation Studio', icon: 'lab' },
  { route: 'ecc', label: 'ECC → S/4HANA / RISE', icon: 'process' },
  { route: 'reports', label: 'Client Reports', icon: 'document-text' },
  { route: 'snapshots', label: 'Landscape Upload', icon: 'database' },
  { route: 'ruleset', label: 'FUE Ruleset', icon: 'course-book' },
]

export const APP_LOGO = `data:image/svg+xml,${encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32' width='32' height='32'><rect width='32' height='32' rx='8' fill='#0070f2'/><path d='M8 22l6-8 4 5 6-9' stroke='#fff' stroke-width='3' fill='none' stroke-linecap='round' stroke-linejoin='round'/></svg>")}`

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]!.toUpperCase()).join('') || '?'

export function useTheme() {
  const [theme, setThemeState] = useState<ThemeId>(initialTheme)
  const toggle = () => { const next: ThemeId = theme === 'sap_horizon' ? 'sap_horizon_dark' : 'sap_horizon'; setThemeState(next); void applyTheme(next) }
  return { theme, toggle }
}

function useNarrow(px: number) {
  const [narrow, setNarrow] = useState(() => window.innerWidth < px)
  useEffect(() => {
    const on = () => setNarrow(window.innerWidth < px)
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [px])
  return narrow
}

function Shell() {
  const { user, tenantName, logout, route, navigate, snapshots, snapshotId, setSnapshotId, booting } = useApp()
  const { theme, toggle } = useTheme()
  const narrow = useNarrow(1280)
  const [collapsed, setCollapsed] = useState<boolean | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [opener, setOpener] = useState<HTMLElement | null>(null)

  if (booting) return <div className="h-full flex items-center justify-center"><BusyIndicator active size="L" text="Starting…" /></div>
  if (!user) return <Login theme={theme} onToggleTheme={toggle} />
  const ready = snapshots.filter(s => s.status === 'READY')
  const sideCollapsed = collapsed ?? narrow
  const dark = theme === 'sap_horizon_dark'

  return (
    <>
      <NavigationLayout
        mode={sideCollapsed ? 'Collapsed' : 'Expanded'}
        header={
          <ShellBar
            primaryTitle="RISE License Suite"
            secondaryTitle="SAP licence optimisation · FUE & Digital Access"
            logo={<img src={APP_LOGO} alt="RISE License Suite" />}
            onLogoClick={() => navigate('dashboard')}
            startButton={<Button icon="menu2" design="Transparent" tooltip={sideCollapsed ? 'Expand navigation' : 'Collapse navigation'} accessibleName="Toggle navigation" onClick={() => setCollapsed(!sideCollapsed)} />}
            content={
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-500 whitespace-nowrap">Snapshot</span>
                <Select accessibleName="Active snapshot" style={{ width: narrow ? '16rem' : '24rem' }} disabled={!ready.length}
                  onChange={e => { const v = (e.detail.selectedOption as HTMLElement).dataset.id; setSnapshotId(v ? Number(v) : null) }}>
                  {!ready.length && <Option data-id="" selected>No snapshots — load the demo landscape</Option>}
                  {ready.map(s => <Option key={s.snapshot_id} data-id={String(s.snapshot_id)} selected={s.snapshot_id === snapshotId}>#{s.snapshot_id} · {s.snapshot_name} ({s.stats?.consolidatedUsers ?? '?'} users)</Option>)}
                </Select>
              </div>
            }
            profile={<Avatar initials={initials(user.name)} colorScheme="Accent6" accessibleName={`User menu for ${user.name}`} />}
            onProfileClick={e => { setOpener(e.detail.targetRef); setMenuOpen(true) }}
          >
            <ShellBarItem icon={dark ? 'light-mode' : 'dark-mode'} text={dark ? 'Light theme' : 'Dark theme'} onClick={toggle} />
          </ShellBar>
        }
        sideContent={
          <SideNavigation accessibleName="Main navigation" onSelectionChange={e => { const r = (e.detail.item as HTMLElement).dataset.route as Route | undefined; if (r) navigate(r) }}>
            {NAV.map(n => <SideNavigationItem key={n.route} data-route={n.route} text={n.label} icon={n.icon} selected={route === n.route} />)}
          </SideNavigation>
        }
      >
        <main className="h-full min-w-0" key={route}>
          {route === 'dashboard' && <Dashboard />}
          {route === 'explorer' && <Explorer />}
          {route === 'studio' && <Studio />}
          {route === 'ecc' && <EccTransition />}
          {route === 'reports' && <Reports />}
          {route === 'snapshots' && <Snapshots />}
          {route === 'ruleset' && <Ruleset />}
        </main>
      </NavigationLayout>
      <UserMenu open={menuOpen} opener={opener} onClose={() => setMenuOpen(false)} onSignOutClick={() => { setMenuOpen(false); logout() }}
        accounts={<UserMenuAccount titleText={user.name} subtitleText={tenantName} description={user.role} avatarInitials={initials(user.name)} selected />}
        onItemClick={e => { if ((e.detail.item as HTMLElement).dataset.action === 'theme') toggle() }}>
        <UserMenuItem data-action="theme" icon={dark ? 'light-mode' : 'dark-mode'} text={dark ? 'Light theme (Horizon)' : 'Dark theme (Horizon Dark)'} />
      </UserMenu>
      <DrillDrawer />
    </>
  )
}

export default function App() {
  return <ThemeProvider><AppProvider><DrillProvider><Shell /></DrillProvider></AppProvider></ThemeProvider>
}
