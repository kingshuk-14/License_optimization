// Fiori Dynamic Page: title bar (heading, subheading, one emphasized action at most), collapsible header
// with KPIs, scrolling content. Used by every top-level page.
import type { ReactElement, ReactNode } from 'react'
import { DynamicPage, DynamicPageHeader, DynamicPageTitle, Text, Title, Toolbar } from '@ui5/webcomponents-react'

export function Page({ title, subtitle, actions, header, headerPinned, children, snappedSubtitle, breadcrumbs }: {
  title: string; breadcrumbs?: ReactElement; subtitle?: ReactNode; snappedSubtitle?: ReactNode; /** ToolbarButton / ToolbarItem elements */ actions?: ReactNode; header?: ReactNode; headerPinned?: boolean; children: ReactNode
}) {
  return (
    <DynamicPage
      className="rls-page"
      headerPinned={headerPinned}
      hidePinButton={!header}
      titleArea={
        <DynamicPageTitle
          breadcrumbs={breadcrumbs}
          heading={<Title level="H1" size="H3" wrappingType="Normal">{title}</Title>}
          snappedHeading={<Title level="H1" size="H5" wrappingType="None">{title}</Title>}
          subheading={subtitle ? (typeof subtitle === 'string' ? <Text className="rls-subheading">{subtitle}</Text> : <div>{subtitle}</div>) : undefined}
          snappedSubheading={snappedSubtitle ? <Text className="rls-subheading">{snappedSubtitle}</Text> : undefined}
          actionsBar={actions ? <Toolbar design="Transparent">{actions}</Toolbar> : undefined}
        />
      }
      headerArea={header ? <DynamicPageHeader>{header}</DynamicPageHeader> : undefined}
    >
      <div className="space-y-4">{children}</div>
    </DynamicPage>
  )
}

/** Responsive KPI strip for the Dynamic Page header. */
export function KpiStrip({ children, min = '8rem' }: { children: ReactNode; min?: string }) {
  return <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(auto-fit, minmax(${min}, 1fr))` }}>{children}</div>
}
