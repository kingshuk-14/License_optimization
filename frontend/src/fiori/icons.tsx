// SAP icon font (UI5 Web Components icons) behind the component names the pages already use,
// so every page shows the Fiori icon set. Icons inherit the surrounding text colour
// (like the previous line icons); Tailwind size/colour classes still apply.
import { Icon } from '@ui5/webcomponents-react'
import { cls } from '../lib/format'
import '@ui5/webcomponents-icons/dist/line-chart.js'
import '@ui5/webcomponents-icons/dist/alert.js'
import '@ui5/webcomponents-icons/dist/sort-ascending.js'
import '@ui5/webcomponents-icons/dist/sort-descending.js'
import '@ui5/webcomponents-icons/dist/sort.js'
import '@ui5/webcomponents-icons/dist/arrow-right.js'
import '@ui5/webcomponents-icons/dist/bar-chart.js'
import '@ui5/webcomponents-icons/dist/course-book.js'
import '@ui5/webcomponents-icons/dist/ai.js'
import '@ui5/webcomponents-icons/dist/product.js'
import '@ui5/webcomponents-icons/dist/accept.js'
import '@ui5/webcomponents-icons/dist/sys-enter-2.js'
import '@ui5/webcomponents-icons/dist/navigation-left-arrow.js'
import '@ui5/webcomponents-icons/dist/navigation-right-arrow.js'
import '@ui5/webcomponents-icons/dist/close-command-field.js'
import '@ui5/webcomponents-icons/dist/open-command-field.js'
import '@ui5/webcomponents-icons/dist/upload-to-cloud.js'
import '@ui5/webcomponents-icons/dist/copy.js'
import '@ui5/webcomponents-icons/dist/database.js'
import '@ui5/webcomponents-icons/dist/download.js'
import '@ui5/webcomponents-icons/dist/full-screen.js'
import '@ui5/webcomponents-icons/dist/attachment-zip-file.js'
import '@ui5/webcomponents-icons/dist/source-code.js'
import '@ui5/webcomponents-icons/dist/excel-attachment.js'
import '@ui5/webcomponents-icons/dist/documents.js'
import '@ui5/webcomponents-icons/dist/document-text.js'
import '@ui5/webcomponents-icons/dist/filter.js'
import '@ui5/webcomponents-icons/dist/lab.js'
import '@ui5/webcomponents-icons/dist/measure.js'
import '@ui5/webcomponents-icons/dist/compare.js'
import '@ui5/webcomponents-icons/dist/key.js'
import '@ui5/webcomponents-icons/dist/drill-down.js'
import '@ui5/webcomponents-icons/dist/overview-chart.js'
import '@ui5/webcomponents-icons/dist/chain-link.js'
import '@ui5/webcomponents-icons/dist/synchronize.js'
import '@ui5/webcomponents-icons/dist/locked.js'
import '@ui5/webcomponents-icons/dist/log.js'
import '@ui5/webcomponents-icons/dist/org-chart.js'
import '@ui5/webcomponents-icons/dist/media-play.js'
import '@ui5/webcomponents-icons/dist/add.js'
import '@ui5/webcomponents-icons/dist/refresh.js'
import '@ui5/webcomponents-icons/dist/begin.js'
import '@ui5/webcomponents-icons/dist/scissors.js'
import '@ui5/webcomponents-icons/dist/search.js'
import '@ui5/webcomponents-icons/dist/shield.js'
import '@ui5/webcomponents-icons/dist/delete.js'
import '@ui5/webcomponents-icons/dist/trend-down.js'
import '@ui5/webcomponents-icons/dist/disconnected.js'
import '@ui5/webcomponents-icons/dist/person-placeholder.js'
import '@ui5/webcomponents-icons/dist/employee-rejections.js'
import '@ui5/webcomponents-icons/dist/group.js'
import '@ui5/webcomponents-icons/dist/edit.js'
import '@ui5/webcomponents-icons/dist/decline.js'
import '@ui5/webcomponents-icons/dist/sys-cancel-2.js'

type IconProps = { className?: string; title?: string }
export type IconComponent = (p: IconProps) => JSX.Element

const make = (name: string): IconComponent => {
  const C = ({ className, title }: IconProps) => (
    <Icon name={name} className={cls('rls-icon', !/(^|\s)w-/.test(className ?? '') && 'w-4', !/(^|\s)h-/.test(className ?? '') && 'h-4', className)} accessibleName={title} mode={title ? 'Image' : 'Decorative'} />
  )
  return C
}

export const Activity = make('line-chart')
export const AlertTriangle = make('alert')
export const ArrowDown = make('sort-descending')
export const ArrowUp = make('sort-ascending')
export const ArrowUpDown = make('sort')
export const ArrowRight = make('arrow-right')
export const BarChart3 = make('bar-chart')
export const BookOpen = make('course-book')
export const Bot = make('ai')
export const Boxes = make('product')
export const Check = make('accept')
export const CheckCircle2 = make('sys-enter-2')
export const ChevronLeft = make('navigation-left-arrow')
export const ChevronRight = make('navigation-right-arrow')
export const ChevronsLeft = make('close-command-field')
export const ChevronsRight = make('open-command-field')
export const CloudUpload = make('upload-to-cloud')
export const Copy = make('copy')
export const Database = make('database')
export const Download = make('download')
export const Expand = make('full-screen')
export const FileArchive = make('attachment-zip-file')
export const FileJson = make('source-code')
export const FileSpreadsheet = make('excel-attachment')
export const FileStack = make('documents')
export const FileText = make('document-text')
export const Filter = make('filter')
export const FlaskConical = make('lab')
export const Gauge = make('measure')
export const GitCompare = make('compare')
export const KeyRound = make('key')
export const Layers = make('drill-down')
export const LayoutDashboard = make('overview-chart')
export const Link2 = make('chain-link')
export const Loader2 = make('synchronize')
export const Lock = make('locked')
export const LogOut = make('log')
export const Network = make('org-chart')
export const Play = make('media-play')
export const Plus = make('add')
export const RefreshCw = make('refresh')
export const Rocket = make('begin')
export const Scissors = make('scissors')
export const Search = make('search')
export const ShieldAlert = make('shield')
export const ShieldCheck = make('shield')
export const Sparkles = make('ai')
export const Trash2 = make('delete')
export const TrendingDown = make('trend-down')
export const Unplug = make('disconnected')
export const User = make('person-placeholder')
export const UserX = make('employee-rejections')
export const Users = make('group')
export const Wand2 = make('edit')
export const X = make('decline')
export const XCircle = make('sys-cancel-2')
