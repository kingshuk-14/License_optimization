// Universal slide-over Drill-Down Drawer with breadcrumb navigation
// (e.g. Landscape > Module: MM > Role: Z_MM_BUYER > Cohort: Core-Only > User: JDOE)
// v1.6: Fiori side panel — Bar header, UI5 Breadcrumbs, transparent header actions.
import { useEffect, useRef } from 'react'
import { Bar, Breadcrumbs as UI5Breadcrumbs, BreadcrumbsItem, Button, Title } from '@ui5/webcomponents-react'
import type { ButtonDomRef } from '@ui5/webcomponents-react'
import '@ui5/webcomponents-icons/dist/full-screen.js'
import '@ui5/webcomponents-icons/dist/decline.js'
import { useApp } from '../context'
import { encodeStack, nodeLabel, useDrill } from './DrillContext'
import { DrillView } from './DrillViews'

export function Breadcrumbs({ slot }: { slot?: string }) {
  const { stack, goto } = useDrill()
  return (
    <UI5Breadcrumbs slot={slot} accessibleName="Drill-down path" onItemClick={e => { e.preventDefault(); const i = Number((e.detail.item as unknown as HTMLElement).dataset.idx); if (!Number.isNaN(i)) goto(i) }}>
      {stack.map((n, i) => <BreadcrumbsItem key={i} data-idx={String(i)}>{nodeLabel(n)}</BreadcrumbsItem>)}
    </UI5Breadcrumbs>
  )
}

export function DrillDrawer() {
  const { stack, isOpen, close } = useDrill()
  const { snapshotId, navigate } = useApp()
  const closeRef = useRef<ButtonDomRef>(null)
  useEffect(() => {
    const on = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [close])
  useEffect(() => { if (isOpen) setTimeout(() => closeRef.current?.focus(), 50) }, [isOpen])
  if (!isOpen || !snapshotId || !stack.length) return null
  const node = stack[stack.length - 1]
  return (
    <div className="fixed inset-0 z-40 flex justify-end" role="dialog" aria-modal="true" aria-label="Drill-down explorer">
      <div className="absolute inset-0" style={{ background: 'var(--sapBlockLayer_Background, #000)', opacity: 0.4 }} onClick={close} />
      <aside className="relative w-full max-w-[1180px] h-full flex flex-col animate-[slidein_.18s_ease-out]" style={{ background: 'var(--sapBackgroundColor)', boxShadow: 'var(--sapContent_Shadow2)' }}>
        <Bar design="Header"
          startContent={<div className="flex flex-col py-1 min-w-0"><Title level="H2" size="H5">Drill-down explorer</Title><Breadcrumbs /></div>}
          endContent={<>
            <Button design="Transparent" icon="full-screen" tooltip="Open in full-page explorer" onClick={() => { navigate('explorer', encodeStack(stack)); close() }}>Full page</Button>
            <Button ref={closeRef} design="Transparent" icon="decline" tooltip="Close (Esc)" accessibleName="Close drill-down" onClick={close} />
          </>}
          style={{ height: 'auto', minHeight: '3.5rem' }} />
        <div className="flex-1 overflow-y-auto p-4"><DrillView key={JSON.stringify(node)} sid={snapshotId} node={node} /></div>
      </aside>
      <style>{`@keyframes slidein{from{transform:translateX(40px);opacity:.4}to{transform:none;opacity:1}}`}</style>
    </div>
  )
}
