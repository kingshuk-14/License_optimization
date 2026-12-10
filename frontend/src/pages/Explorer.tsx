// Full-page Drill-Down Explorer (same views as the drawer, with deep-linkable URL state).
import { useEffect } from 'react'
import { ToolbarButton } from '@ui5/webcomponents-react'
import '@ui5/webcomponents-icons/dist/org-chart.js'
import '@ui5/webcomponents-icons/dist/group.js'
import '@ui5/webcomponents-icons/dist/drill-down.js'
import '@ui5/webcomponents-icons/dist/documents.js'
import { Layers } from '../fiori/icons'
import { useApp } from '../context'
import { decodeStack, encodeStack, useDrill, type DrillNode } from '../drilldown/DrillContext'
import { Breadcrumbs } from '../drilldown/DrillDrawer'
import { DrillView } from '../drilldown/DrillViews'
import { Empty } from '../components/ui'
import { Page } from '../fiori/Page'

const STARTS: { label: string; icon: string; path: DrillNode[] }[] = [
  { label: 'Direct FUE: Modules → Roles → Users', icon: 'org-chart', path: [{ kind: 'landscape' }] },
  { label: 'All consolidated users', icon: 'group', path: [{ kind: 'landscape' }, { kind: 'users', filter: {}, label: 'All users' }] },
  { label: 'All roles', icon: 'drill-down', path: [{ kind: 'landscape' }, { kind: 'roles', filter: {}, label: 'All roles' }] },
  { label: 'Digital Access summary', icon: 'documents', path: [{ kind: 'daSummary' }] },
]

export function Explorer() {
  const { snapshotId, routeParam, navigate } = useApp()
  const { stack, setStack, isOpen } = useDrill()
  useEffect(() => {
    const s = routeParam ? decodeStack(routeParam) : null
    setStack(s && s.length ? s : [{ kind: 'landscape' }])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeParam])
  useEffect(() => {
    if (!stack.length || isOpen) return
    const enc = encodeStack(stack)
    if (enc !== routeParam) window.history.replaceState(null, '', `#/explorer/${encodeURIComponent(enc)}`)
  }, [stack, routeParam, isOpen])
  if (!snapshotId) return <Page title="Drill-Down Explorer"><Empty icon={<Layers className="w-12 h-12" />} title="Select or load a snapshot first"><button className="btn-primary mt-3" onClick={() => navigate('snapshots')}>Landscape Upload</button></Empty></Page>
  const node = stack[stack.length - 1]
  return (
    <Page title="Drill-Down Explorer" breadcrumbs={<Breadcrumbs />}
      actions={STARTS.map(s => <ToolbarButton key={s.label} design="Transparent" icon={s.icon} text={s.label} onClick={() => setStack(s.path)} />)}>
      {node && <DrillView key={JSON.stringify(node)} sid={snapshotId} node={node} />}
    </Page>
  )
}
