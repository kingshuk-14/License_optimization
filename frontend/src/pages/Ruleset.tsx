import type { ColumnDef } from '@tanstack/react-table'
import { MessageStrip } from '@ui5/webcomponents-react'
import { KpiStrip, Page } from '../fiori/Page'
import { api } from '../api/client'
import { DataTable } from '../components/DataTable'
import { ErrorBox, Kpi, Spinner, TierBadge } from '../components/ui'
import { useAsync } from '../lib/hooks'

const cols: ColumnDef<any, any>[] = [
  { accessorKey: 'auth_object', header: 'Auth Object', cell: i => <span className="font-mono text-xs font-semibold">{i.getValue()}</span> },
  { accessorKey: 'auth_field', header: 'Field', cell: i => <span className="font-mono text-xs">{i.getValue()}</span> },
  { accessorKey: 'val_low', header: 'LOW', cell: i => <span className="font-mono text-xs">{i.getValue()}</span> },
  { accessorKey: 'val_high', header: 'HIGH', cell: i => <span className="font-mono text-xs">{i.getValue()}</span> },
  { accessorKey: 'fue_tier', header: 'FUE Tier', cell: i => <TierBadge tier={i.getValue()} /> },
  { accessorKey: 'tier_priority', header: 'Priority' },
  { accessorKey: 'fue_weight', header: 'Weight' },
  { accessorKey: 'description', header: 'Description' },
]

export function Ruleset() {
  const { data, loading, error } = useAsync(() => api.ruleset(), [])
  const title = 'FUE Classification Ruleset'
  if (loading) return <Page title={title}><Spinner /></Page>
  if (error) return <Page title={title}><ErrorBox error={error} /></Page>
  const by = (t: string) => data!.rules.filter(r => r.fue_tier === t).length
  return (
    <Page title={title} subtitle={`Versioned ruleset ${data!.version} · ${data!.rules.length} rules`}
      header={<KpiStrip>
        <Kpi label="Rules" value={data!.rules.length} />
        <Kpi label="Developer (2.0)" value={by('DEVELOPER')} tone="violet" /><Kpi label="Advanced (1.0)" value={by('ADVANCED')} tone="rose" />
        <Kpi label="Core (0.2)" value={by('CORE')} tone="amber" /><Kpi label="Self-Service (1/30)" value={by('SELF_SERVICE')} tone="emerald" />
      </KpiStrip>}>
      <MessageStrip design="Information" hideCloseButton>
        Ruleset {data!.version} is aligned to the SAP S/4HANA Cloud PE Service Description Guide (v11 2024) capability lists — it is <b>not</b> SAP's STAR / Note 3113382 classification. AGR_1251 values, wildcards (<code>*</code>, <code>VA*</code>) and LOW–HIGH ranges are matched against these rules; a user's tier is the highest tier across all assigned roles.
      </MessageStrip>
      <div className="card p-4"><DataTable data={data!.rules} columns={cols} exportName={`fue_ruleset_${data!.version}`} pageSize={25} dense /></div>
    </Page>
  )
}
