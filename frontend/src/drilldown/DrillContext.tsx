// Universal drill-down navigation model: a breadcrumb stack of typed nodes.
// Any chart / table can open() a new path or push() a deeper level.
import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'

export type DrillNode =
  | { kind: 'landscape'; label?: string }
  | { kind: 'tier'; tier: string; basis: 'assigned' | 'active' | 'contracted'; label?: string }
  | { kind: 'module'; module?: string; department?: string; label?: string }
  | { kind: 'roles'; filter: Record<string, string>; label?: string }
  | { kind: 'role'; role: string; label?: string }
  | { kind: 'cohorts'; filter: Record<string, string>; label?: string }
  | { kind: 'users'; filter: Record<string, string>; label?: string }
  | { kind: 'user'; userId: number; label?: string }
  | { kind: 'daSummary'; label?: string }
  | { kind: 'daType'; docType: string; label?: string }
  | { kind: 'daInterface'; interfaceId: number; name: string; docType?: string; label?: string }
  | { kind: 'daDocs'; filter: Record<string, string>; label?: string }
  | { kind: 'daDoc'; docNumber: string; label?: string }
  | { kind: 'excluded'; label?: string }

export function nodeLabel(n: DrillNode): string {
  if (n.label) return n.label
  switch (n.kind) {
    case 'landscape': return 'Landscape'
    case 'tier': return `Tier: ${n.tier}`
    case 'module': return n.module ? `Module: ${n.module}` : `Dept: ${n.department}`
    case 'roles': return 'Roles'
    case 'role': return `Role: ${n.role}`
    case 'cohorts': return 'Cohorts'
    case 'users': return 'Users'
    case 'user': return `User #${n.userId}`
    case 'daSummary': return 'Digital Access'
    case 'daType': return `Doc type: ${n.docType}`
    case 'daInterface': return `Interface: ${n.name}`
    case 'daDocs': return 'Documents'
    case 'daDoc': return `Doc: ${n.docNumber}`
    case 'excluded': return 'Excluded accounts'
  }
}

interface DrillCtx {
  stack: DrillNode[]
  isOpen: boolean
  open: (path: DrillNode[] | DrillNode) => void
  push: (n: DrillNode) => void
  goto: (index: number) => void
  close: () => void
  setStack: (s: DrillNode[]) => void
}
const Ctx = createContext<DrillCtx>(null as unknown as DrillCtx)
export const useDrill = () => useContext(Ctx)

export function DrillProvider({ children }: { children: ReactNode }) {
  const [stack, setStack] = useState<DrillNode[]>([])
  const [isOpen, setOpen] = useState(false)
  const open = useCallback((p: DrillNode[] | DrillNode) => { setStack(Array.isArray(p) ? p : [p]); setOpen(true) }, [])
  const push = useCallback((n: DrillNode) => setStack(s => [...s, n]), [])
  const goto = useCallback((i: number) => setStack(s => s.slice(0, i + 1)), [])
  const close = useCallback(() => setOpen(false), [])
  return <Ctx.Provider value={{ stack, isOpen, open, push, goto, close, setStack }}>{children}</Ctx.Provider>
}

/** Serialises a drill path for the full-page explorer URL. */
export const encodeStack = (s: DrillNode[]) => btoa(unescape(encodeURIComponent(JSON.stringify(s))))
export const decodeStack = (s: string): DrillNode[] | null => { try { return JSON.parse(decodeURIComponent(escape(atob(s)))) } catch { return null } }
