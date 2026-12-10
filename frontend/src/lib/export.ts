// 1-click CSV and Excel export (Excel = SpreadsheetML 2003 .xls, opens natively in Excel without extra deps).
export interface ExportColumn { key: string; header: string; get?: (row: any) => unknown }

function cellValue(row: any, c: ExportColumn): string {
  const v = c.get ? c.get(row) : row[c.key]
  if (v == null) return ''
  if (Array.isArray(v)) return v.join('; ')
  if (typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

function save(content: BlobPart, mime: string, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([content], { type: mime }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}

export function exportCsv(rows: any[], cols: ExportColumn[], name: string) {
  const esc = (s: string) => /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  const lines = [cols.map(c => esc(c.header)).join(','), ...rows.map(r => cols.map(c => esc(cellValue(r, c))).join(','))]
  save('\uFEFF' + lines.join('\r\n'), 'text/csv;charset=utf-8', `${name}.csv`)
}

export function exportExcel(rows: any[], cols: ExportColumn[], name: string) {
  const x = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const cell = (v: string) => {
    const n = v !== '' && /^-?\d+(\.\d+)?$/.test(v) && v.length < 15 && !/^0\d/.test(v)
    return `<Cell><Data ss:Type="${n ? 'Number' : 'String'}">${x(v)}</Data></Cell>`
  }
  const xml = `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
<Styles><Style ss:ID="h"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#0F172A" ss:Pattern="Solid"/></Style></Styles>
<Worksheet ss:Name="${x(name.slice(0, 30))}"><Table>
<Row>${cols.map(c => `<Cell ss:StyleID="h"><Data ss:Type="String">${x(c.header)}</Data></Cell>`).join('')}</Row>
${rows.map(r => `<Row>${cols.map(c => cell(cellValue(r, c))).join('')}</Row>`).join('\n')}
</Table></Worksheet></Workbook>`
  save(xml, 'application/vnd.ms-excel', `${name}.xls`)
}
