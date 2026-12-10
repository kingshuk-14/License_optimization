// Reusable TanStack Table grid: global search, per-column filters, sorting, pagination,
// 1-click CSV / Excel export. Supports client-side data or server-side pagination.
import { useMemo, useState, type ReactNode } from 'react'
import {
  flexRender, getCoreRowModel, getFilteredRowModel, getPaginationRowModel, getSortedRowModel, useReactTable,
  type ColumnDef, type SortingState, type ColumnFiltersState
} from '@tanstack/react-table'
import { BusyIndicator, Button, Icon, Input, Option, Select, ToggleButton } from '@ui5/webcomponents-react'
import '@ui5/webcomponents-icons/dist/search.js'
import '@ui5/webcomponents-icons/dist/filter.js'
import '@ui5/webcomponents-icons/dist/excel-attachment.js'
import '@ui5/webcomponents-icons/dist/document-text.js'
import '@ui5/webcomponents-icons/dist/close-command-field.js'
import '@ui5/webcomponents-icons/dist/open-command-field.js'
import '@ui5/webcomponents-icons/dist/navigation-left-arrow.js'
import '@ui5/webcomponents-icons/dist/navigation-right-arrow.js'
import { ArrowDown, ArrowUp, ArrowUpDown } from '../fiori/icons'
import { exportCsv, exportExcel, type ExportColumn } from '../lib/export'
import { cls } from '../lib/format'

export interface ServerState { page: number; size: number; sort?: string; dir?: 'ASC' | 'DESC'; q: string }

interface Props<T> {
  data: T[]
  columns: ColumnDef<T, any>[]
  exportName: string
  exportColumns?: ExportColumn[]
  onRowClick?: (row: T) => void
  pageSize?: number
  loading?: boolean
  toolbar?: ReactNode
  dense?: boolean
  emptyText?: string
  /** Server-side mode: total row count + controlled state + full-export fetcher. */
  server?: { total: number; state: ServerState; onChange: (s: ServerState) => void; fetchAll?: () => Promise<T[]> }
  rowClassName?: (row: T) => string
}

export function DataTable<T>({ data, columns, exportName, exportColumns, onRowClick, pageSize = 15, loading, toolbar, dense, emptyText, server, rowClassName }: Props<T>) {
  const [sorting, setSorting] = useState<SortingState>([])
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([])
  const [globalFilter, setGlobalFilter] = useState('')
  const [showFilters, setShowFilters] = useState(false)
  const [exporting, setExporting] = useState(false)

  const table = useReactTable({
    data, columns,
    state: server
      ? { sorting: server.state.sort ? [{ id: server.state.sort, desc: server.state.dir !== 'ASC' }] : [], pagination: { pageIndex: server.state.page, pageSize: server.state.size } }
      : { sorting, columnFilters, globalFilter },
    manualPagination: !!server, manualSorting: !!server, manualFiltering: !!server,
    pageCount: server ? Math.max(1, Math.ceil(server.total / server.state.size)) : undefined,
    onSortingChange: updater => {
      if (!server) return setSorting(updater)
      const cur: SortingState = server.state.sort ? [{ id: server.state.sort, desc: server.state.dir !== 'ASC' }] : []
      const next = typeof updater === 'function' ? updater(cur) : updater
      server.onChange({ ...server.state, page: 0, sort: next[0]?.id, dir: next[0] ? (next[0].desc ? 'DESC' : 'ASC') : undefined })
    },
    onColumnFiltersChange: setColumnFilters,
    onGlobalFilterChange: setGlobalFilter,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize, pageIndex: 0 } },
  })

  const expCols: ExportColumn[] = useMemo(() => exportColumns ?? columns
    .filter((c: any) => c.accessorKey || c.id)
    .map((c: any) => ({ key: c.accessorKey ?? c.id, header: typeof c.header === 'string' ? c.header : (c.meta?.exportHeader ?? c.accessorKey ?? c.id), get: c.meta?.exportValue })), [columns, exportColumns])

  const doExport = async (kind: 'csv' | 'xls') => {
    setExporting(true)
    try {
      const rows = server?.fetchAll ? await server.fetchAll() : table.getFilteredRowModel().rows.map(r => r.original)
      const name = `${exportName}_${new Date().toISOString().slice(0, 10)}`
      kind === 'csv' ? exportCsv(rows, expCols, name) : exportExcel(rows, expCols, name)
    } finally { setExporting(false) }
  }

  const total = server ? server.total : table.getFilteredRowModel().rows.length
  const pageIdx = table.getState().pagination.pageIndex
  const size = table.getState().pagination.pageSize
  const go = (p: number) => server ? server.onChange({ ...server.state, page: p }) : table.setPageIndex(p)
  const pages = Math.max(1, table.getPageCount())

  return (
    <div className="flex flex-col min-h-0">
      <div className="flex flex-wrap items-center gap-2 pb-2">
        <Input className="flex-1 min-w-[180px] max-w-sm" placeholder="Search all columns…" accessibleName="Search all columns" showClearIcon
          icon={<Icon name="search" />} value={server ? server.state.q : globalFilter}
          onInput={e => { const v = (e.target as unknown as { value: string }).value; server ? server.onChange({ ...server.state, q: v, page: 0 }) : setGlobalFilter(v) }} />
        {!server && <ToggleButton icon="filter" pressed={showFilters} onClick={() => setShowFilters(s => !s)}>Column filters</ToggleButton>}
        {toolbar}
        <div className="ml-auto flex items-center gap-1">
          <span className="text-sm text-slate-500 mr-2">{total.toLocaleString()} rows</span>
          <Button design="Transparent" icon="document-text" disabled={exporting} onClick={() => doExport('csv')} tooltip="Export CSV">CSV</Button>
          <Button design="Transparent" icon="excel-attachment" disabled={exporting} onClick={() => doExport('xls')} tooltip="Export Excel">Excel</Button>
        </div>
      </div>
      <div className="overflow-auto rounded-lg relative" style={{ border: '1px solid var(--sapList_BorderColor)' }}>
        {loading && <div className="absolute inset-0 bg-white/60 flex items-center justify-center z-10"><BusyIndicator active size="M" /></div>}
        <table className={cls('rls-table', dense && 'dense')}>
          <thead className="sticky top-0 z-[1]">
            {table.getHeaderGroups().map(hg => (
              <tr key={hg.id}>
                {hg.headers.map(h => {
                  const canSort = h.column.getCanSort()
                  const s = h.column.getIsSorted()
                  return (
                    <th key={h.id} aria-sort={s === 'asc' ? 'ascending' : s === 'desc' ? 'descending' : undefined}>
                      <button disabled={!canSort} className={cls('inline-flex items-center gap-1 rounded', canSort && 'hover:text-sky-700')} onClick={h.column.getToggleSortingHandler()}>
                        {flexRender(h.column.columnDef.header, h.getContext())}
                        {canSort && (s === 'asc' ? <ArrowUp className="w-3.5 h-3.5 text-sky-700" /> : s === 'desc' ? <ArrowDown className="w-3.5 h-3.5 text-sky-700" /> : <ArrowUpDown className="w-3.5 h-3.5 opacity-30" />)}
                      </button>
                      {showFilters && !server && h.column.getCanFilter() && (
                        <input className="input mt-1 text-xs" style={{ minHeight: '1.625rem' }} aria-label={`Filter ${typeof h.column.columnDef.header === 'string' ? h.column.columnDef.header : h.column.id}`} placeholder="filter"
                          value={(h.column.getFilterValue() as string) ?? ''} onChange={e => h.column.setFilterValue(e.target.value)} />
                      )}
                    </th>
                  )
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {table.getRowModel().rows.map(r => (
              <tr key={r.id} onClick={() => onRowClick?.(r.original)}
                tabIndex={onRowClick ? 0 : undefined} onKeyDown={onRowClick ? e => { if (e.key === 'Enter' && e.target === e.currentTarget) onRowClick(r.original) } : undefined}
                className={cls(onRowClick && 'clickable', rowClassName?.(r.original))}>
                {r.getVisibleCells().map(c => (
                  <td key={c.id}>{flexRender(c.column.columnDef.cell, c.getContext())}</td>
                ))}
              </tr>
            ))}
            {!loading && table.getRowModel().rows.length === 0 && (
              <tr><td colSpan={columns.length} className="text-center text-slate-500" style={{ padding: '2.5rem 0' }}>{emptyText ?? 'No records'}</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between pt-2 text-sm text-slate-600">
        <div className="flex items-center gap-2">
          Rows per page
          <Select accessibleName="Rows per page" style={{ width: '5.5rem' }}
            onChange={e => { const n = Number((e.detail.selectedOption as HTMLElement).dataset.n); server ? server.onChange({ ...server.state, size: n, page: 0 }) : table.setPageSize(n) }}>
            {[10, 15, 25, 50, 100].map(n => <Option key={n} data-n={String(n)} selected={n === size}>{n}</Option>)}
          </Select>
        </div>
        <div className="flex items-center gap-1">
          <span className="mr-2">Page {pageIdx + 1} / {pages}</span>
          <Button design="Transparent" icon="close-command-field" tooltip="First page" accessibleName="First page" disabled={pageIdx === 0} onClick={() => go(0)} />
          <Button design="Transparent" icon="navigation-left-arrow" tooltip="Previous page" accessibleName="Previous page" disabled={pageIdx === 0} onClick={() => go(pageIdx - 1)} />
          <Button design="Transparent" icon="navigation-right-arrow" tooltip="Next page" accessibleName="Next page" disabled={pageIdx >= pages - 1} onClick={() => go(pageIdx + 1)} />
          <Button design="Transparent" icon="open-command-field" tooltip="Last page" accessibleName="Last page" disabled={pageIdx >= pages - 1} onClick={() => go(pages - 1)} />
        </div>
      </div>
    </div>
  )
}
