import type { OutputDoc, SampleInput } from './design'
import { writeDocx, writeXlsx, type DocxBlock, type SheetData } from './office'

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
import type { Item } from './sampleData'

/** Generates small, real files for the preview's output actions. */

const ascii = (s: string) =>
  s
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[—–]/g, '-')
    .replace(/→/g, '->')
    .replace(/[·•]/g, '-')
    .replace(/×/g, 'x')
    .replace(/[^\x20-\x7e]/g, '')

const pdfEsc = (s: string) => ascii(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')

function wrap(text: string, max: number): string[] {
  const out: string[] = []
  let line = ''
  for (const w of text.split(/\s+/)) {
    if ((line + ' ' + w).trim().length > max) {
      out.push(line.trim())
      line = w
    } else line += ' ' + w
  }
  if (line.trim()) out.push(line.trim())
  return out
}

interface PdfLine {
  text: string
  size?: number
  bold?: boolean
  color?: [number, number, number]
  gap?: number
}

export function makePdf(lines: PdfLine[]): Blob {
  const pageH = 792
  const pages: string[] = []
  let y = 740
  let cur = ''
  for (const l of lines) {
    const size = l.size ?? 10
    const step = size * 1.45 + (l.gap ?? 0)
    if (y - step < 60) {
      pages.push(cur)
      cur = ''
      y = 740
    }
    y -= step
    const [r, g, b] = l.color ?? [0.1, 0.12, 0.16]
    cur += `BT /${l.bold ? 'F2' : 'F1'} ${size} Tf ${r} ${g} ${b} rg 56 ${y.toFixed(1)} Td (${pdfEsc(l.text)}) Tj ET\n`
  }
  pages.push(cur)

  const objs: string[] = []
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>'
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  objs[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>'
  const kids: number[] = []
  pages.forEach((content, i) => {
    const pageId = 5 + i * 2
    const contentId = pageId + 1
    kids.push(pageId)
    objs[pageId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 ${pageH}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`
    objs[contentId] = `<< /Length ${content.length} >>\nstream\n${content}endstream`
  })
  objs[2] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`

  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  for (let i = 1; i < objs.length; i++) {
    offsets[i] = out.length
    out += `${i} 0 obj\n${objs[i]}\nendobj\n`
  }
  const xref = out.length
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`
  for (let i = 1; i < objs.length; i++) out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return new Blob([out], { type: 'application/pdf' })
}

export interface ReportInput {
  appName: string
  outputName: string
  description: string
  workflowName: string
  files: string[]
  items: Item[]
  columns: { key: string; label: string }[]
  /** The decision as the reviewer's words put it (with any override); defaults to Approved / Rejected */
  decision?: (it: Item) => string
}

/** Every result goes in the report with its decision: the reviewer's decisions are part of the record. */
const included = (items: Item[]) => items
const defaultDecision = (it: Item) => (it.status === 'approved' ? 'Approved' : it.status === 'dismissed' ? 'Rejected' : 'Not yet decided')

const tallyOf = (items: Item[], textOf: (it: Item) => string) => {
  const t = new Map<string, number>()
  for (const it of items) t.set(textOf(it), (t.get(textOf(it)) ?? 0) + 1)
  return [...t].sort((a, b) => Number(a[0] === 'Not yet decided') - Number(b[0] === 'Not yet decided')).map(([k, n]) => `${n} ${k.toLowerCase()}`).join(', ')
}

export function buildPdf(r: ReportInput): Blob {
  const items = included(r.items)
  const lines: PdfLine[] = [
    { text: r.outputName, size: 18, bold: true },
    { text: `${r.appName} - ${r.workflowName}`, size: 10, color: [0.4, 0.45, 0.52], gap: 2 },
    { text: `Generated ${new Date().toLocaleString()}  |  Source: ${r.files.join(', ') || 'n/a'}`, size: 9, color: [0.4, 0.45, 0.52] },
    { text: ' ', size: 6 },
    ...wrap(r.description, 95).map((t) => ({ text: t, size: 10 })),
    { text: ' ', size: 8 },
    { text: `${items.length} ${items.length === 1 ? 'result' : 'results'}: ${tallyOf(items, r.decision ?? defaultDecision)}`, size: 12, bold: true, gap: 4 },
  ]
  items.forEach((it, i) => {
    lines.push({ text: `${i + 1}. [${it.category}] ${it.title}`, size: 10.5, bold: true, gap: 6, color: it.severity === 'high' ? [0.7, 0.1, 0.1] : [0.1, 0.12, 0.16] })
    lines.push({ text: `   ${it.location}  |  Decision: ${(r.decision ?? defaultDecision)(it)}`, size: 9, color: [0.4, 0.45, 0.52] })
    wrap(it.detail, 100).forEach((t) => lines.push({ text: `   ${t}`, size: 9.5 }))
    if (it.note) lines.push({ text: `   Reviewer note: ${it.note}`, size: 9.5, color: [0.2, 0.3, 0.6] })
  })
  return makePdf(lines)
}

export function buildCsv(r: ReportInput): Blob {
  const items = included(r.items)
  const cols = [...r.columns.map((c) => c.label), 'Decision', 'Detail', 'Reviewer note']
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const rows = items.map((it) =>
    [...r.columns.map((c) => (it.cols && c.key in it.cols ? it.cols[c.key] : (it as unknown as Record<string, unknown>)[c.key])), (r.decision ?? defaultDecision)(it), it.detail, it.note ?? '']
      .map(esc)
      .join(','),
  )
  return new Blob(['﻿' + [cols.map(esc).join(','), ...rows].join('\r\n')], { type: 'text/csv' })
}

export function buildHtml(r: ReportInput, forWord = false): Blob {
  const items = included(r.items)
  const e = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${e(r.outputName)}</title>
<style>body{font-family:Calibri,Arial,sans-serif;color:#111827;max-width:780px;margin:40px auto;line-height:1.5}h1{font-size:24px;margin:0}
.meta{color:#6b7280;font-size:13px}table{border-collapse:collapse;width:100%;margin-top:16px;font-size:13px}th,td{border:1px solid #e5e7eb;padding:6px 8px;text-align:left;vertical-align:top}th{background:#f3f4f6}</style></head>
<body><h1>${e(r.outputName)}</h1><p class="meta">${e(r.appName)} · ${e(r.workflowName)} · Generated ${new Date().toLocaleString()}</p>
<p>${e(r.description)}</p><table><tr><th>#</th><th>Item</th><th>Type</th><th>Location</th><th>Detail</th><th>Status</th></tr>
${items.map((it, i) => `<tr><td>${i + 1}</td><td>${e(it.title)}</td><td>${e(it.category)}</td><td>${e(it.location)}</td><td>${e(it.detail)}${it.note ? `<br><i>Note: ${e(it.note)}</i>` : ''}</td><td>${e((r.decision ?? defaultDecision)(it))}</td></tr>`).join('')}
</table></body></html>`
  return new Blob([html], { type: forWord ? 'application/msword' : 'text/html' })
}

export function buildOutput(format: string, r: ReportInput): { blob: Blob; ext: string } {
  switch ((format || 'PDF').toLowerCase()) {
    case 'excel': {
      const items = included(r.items)
      const cols = [...r.columns.map((c) => c.label), 'Decision', 'Detail', 'Reviewer note']
      const rows = items.map((it) => ({ cells: [...r.columns.map((c) => String((it.cols && c.key in it.cols ? it.cols[c.key] : (it as unknown as Record<string, unknown>)[c.key]) ?? '')), (r.decision ?? defaultDecision)(it), it.detail, it.note ?? ''] }))
      const bytes = writeXlsx([{ name: r.outputName, rows: [{ cells: [r.outputName], bold: true }, { cells: [`${r.appName} · ${r.workflowName}`] }, { cells: [] }, { cells: cols, bold: true }, ...rows] }])
      return { blob: new Blob([bytes as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), ext: 'xlsx' }
    }
    case 'csv':
      return { blob: buildCsv(r), ext: 'csv' }
    case 'word': {
      const items = included(r.items)
      const blocks: DocxBlock[] = [
        { kind: 'title', text: r.outputName },
        { kind: 'subtitle', text: `${r.appName} · ${r.workflowName} · generated ${new Date().toLocaleString()}` },
        ...(r.description ? [{ kind: 'paragraph' as const, text: r.description }] : []),
        {
          kind: 'table',
          columns: ['#', 'Item', 'Type', 'Location', 'Detail', 'Decision'],
          rows: items.map((it, i) => [String(i + 1), it.title, it.category, it.location, `${it.detail}${it.note ? `\nNote: ${it.note}` : ''}`, (r.decision ?? defaultDecision)(it)]),
        },
      ]
      return { blob: new Blob([writeDocx(blocks) as BlobPart], { type: DOCX }), ext: 'docx' }
    }
    case 'html':
      return { blob: buildHtml(r), ext: 'html' }
    default:
      return { blob: buildPdf(r), ext: 'pdf' }
  }
}

type DownloadsApi = { save: (r: { filename: string; data: Blob }) => Promise<unknown> }
type ClaudeHost = { use?: (name: string) => Promise<unknown> }

/** Saves a file: through the host's downloads capability when hosted as an artifact, else a normal link. */
export async function download(blob: Blob, filename: string): Promise<'saved' | 'declined' | 'unavailable'> {
  const host = (window as unknown as { claude?: ClaudeHost }).claude
  if (host?.use) {
    const api = (await host.use('downloads').catch(() => null)) as DownloadsApi | null
    if (api) {
      try {
        await api.save({ filename, data: blob })
        return 'saved'
      } catch (e) {
        return (e as { code?: string })?.code === 'declined' ? 'declined' : 'unavailable'
      }
    }
    if (import.meta.env.VITE_HOSTED) return 'unavailable'
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
  return 'saved'
}

/* ---------- outputs written by Claude (OutputDoc) ---------- */


export function buildFromDoc(format: string, doc: OutputDoc, appName: string): { blob: Blob; ext: string } {
  const f = (format || 'PDF').toLowerCase()
  if (f === 'excel') {
    // one worksheet per section (a template's tabs map to sections)
    const sheets: SheetData[] = doc.sections.map((sec, i) => ({
      name: sec.heading || `Sheet ${i + 1}`,
      rows: [
        ...(i === 0 ? [{ cells: [doc.title], bold: true }, { cells: [`${appName} · generated ${new Date().toLocaleString()}`] }, { cells: [] }] : []),
        ...(sec.heading ? [{ cells: [sec.heading], bold: true }] : []),
        ...sec.paragraphs.map((p) => ({ cells: [p] })),
        ...(sec.table ? [{ cells: [] }, { cells: sec.table.columns, bold: true }, ...sec.table.rows.map((r) => ({ cells: r }))] : []),
      ],
    }))
    return { blob: new Blob([writeXlsx(sheets) as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), ext: 'xlsx' }
  }
  if (f === 'csv') {
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
    const lines: string[] = [esc(doc.title), esc(`${appName} · generated ${new Date().toLocaleString()}`), '']
    for (const s of doc.sections) {
      if (s.heading) lines.push(esc(s.heading))
      s.paragraphs.forEach((p) => lines.push(esc(p)))
      if (s.table) {
        lines.push(s.table.columns.map(esc).join(','))
        s.table.rows.forEach((r) => lines.push(r.map(esc).join(',')))
      }
      lines.push('')
    }
    return { blob: new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv' }), ext: 'csv' }
  }
  if (f === 'pdf' || f === 'other' || !f) {
    const lines: { text: string; size?: number; bold?: boolean; color?: [number, number, number]; gap?: number }[] = [
      { text: doc.title, size: 18, bold: true },
      { text: `${appName} - generated ${new Date().toLocaleString()}`, size: 9, color: [0.4, 0.45, 0.52], gap: 2 },
    ]
    for (const s of doc.sections) {
      if (s.heading) lines.push({ text: s.heading, size: 12.5, bold: true, gap: 10 })
      s.paragraphs.forEach((p) => wrap(p, 98).forEach((t) => lines.push({ text: t, size: 10 })))
      if (s.table) {
        const widths = s.table.columns.map((c, i) => Math.min(28, Math.max(c.length, ...s.table!.rows.map((r) => (r[i] ?? '').length))))
        const fmtRow = (r: string[]) => r.map((v, i) => (v ?? '').slice(0, widths[i]).padEnd(widths[i])).join('  ')
        lines.push({ text: fmtRow(s.table.columns), size: 8.5, bold: true, gap: 4 })
        s.table.rows.forEach((r) => lines.push({ text: fmtRow(r), size: 8.5 }))
      }
    }
    return { blob: makePdf(lines), ext: 'pdf' }
  }
  if (f === 'word') {
    const blocks: DocxBlock[] = [{ kind: 'title', text: doc.title }, { kind: 'subtitle', text: `${appName} · generated ${new Date().toLocaleString()}` }]
    for (const sec of doc.sections) {
      if (sec.heading) blocks.push({ kind: 'heading', text: sec.heading })
      sec.paragraphs.forEach((p) => blocks.push({ kind: 'paragraph', text: p }))
      if (sec.table) blocks.push({ kind: 'table', columns: sec.table.columns, rows: sec.table.rows })
    }
    return { blob: new Blob([writeDocx(blocks) as BlobPart], { type: DOCX }), ext: 'docx' }
  }
  const e = (x: string) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${e(doc.title)}</title>
<style>body{font-family:Calibri,Arial,sans-serif;color:#111827;max-width:820px;margin:40px auto;line-height:1.5}h1{font-size:24px;margin:0}.meta{color:#6b7280;font-size:13px}h2{font-size:17px;margin-top:24px}table{border-collapse:collapse;width:100%;font-size:13px}th,td{border:1px solid #e5e7eb;padding:6px 8px;text-align:left;vertical-align:top}th{background:#f3f4f6}</style></head>
<body><h1>${e(doc.title)}</h1><p class="meta">${e(appName)} · generated ${new Date().toLocaleString()}</p>
${doc.sections
  .map(
    (s) =>
      `${s.heading ? `<h2>${e(s.heading)}</h2>` : ''}${s.paragraphs.map((p) => `<p>${e(p)}</p>`).join('')}${
        s.table ? `<table><tr>${s.table.columns.map((c) => `<th>${e(c)}</th>`).join('')}</tr>${s.table.rows.map((r) => `<tr>${r.map((c) => `<td>${e(c)}</td>`).join('')}</tr>`).join('')}</table>` : ''
      }`,
  )
  .join('\n')}
</body></html>`
  return { blob: new Blob([html], { type: 'text/html' }), ext: 'html' }
}

/* ---------- sample input files written by Claude ---------- */


/** The file name a sample input is rendered under. */
export function sampleFileName(input: SampleInput): string {
  const ext = input.name.split('.').pop()?.toLowerCase() ?? ''
  const base = input.name.replace(/\.[^.]+$/, '')
  if (input.kind === 'table') return ext === 'csv' || ext === 'xlsx' ? input.name : `${base}.xlsx`
  return ext === 'pdf' ? input.name : `${base}.pdf`
}

/** Renders one of Claude's sample inputs as a real file the app can read (PDF, XLSX or CSV). */
export function sampleInputToFile(input: SampleInput): File {
  const ext = input.name.split('.').pop()?.toLowerCase() ?? ''
  if (input.kind === 'table' && input.table) {
    if (ext === 'csv') {
      const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
      const sh = input.table.sheets[0]
      const text = [sh.columns, ...sh.rows].map((r) => r.map(esc).join(',')).join('\r\n')
      return new File([text], input.name, { type: 'text/csv' })
    }
    const name = sampleFileName(input)
    const bytes = writeXlsx(input.table.sheets.map((sh) => ({ name: sh.name, rows: [{ cells: sh.columns, bold: true }, ...sh.rows.map((r) => ({ cells: r }))] })))
    return new File([bytes as BlobPart], name, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  }
  const d = input.document ?? { title: input.name, sections: [] }
  const lines: PdfLine[] = [
    { text: d.title, size: 15, bold: true },
    { text: 'SAMPLE DOCUMENT - fictional data created for testing', size: 8, color: [0.7, 0.1, 0.1], gap: 2 },
  ]
  for (const sec of d.sections) {
    if (sec.heading) lines.push({ text: sec.heading, size: 11.5, bold: true, gap: 8 })
    sec.lines.forEach((l) => wrap(l, 100).forEach((t) => lines.push({ text: t, size: 9.5 })))
    if (sec.table) {
      const widths = sec.table.columns.map((c, i) => Math.min(30, Math.max(c.length, ...sec.table!.rows.map((r) => (r[i] ?? '').length))))
      const fmtRow = (r: string[]) => r.map((v, i) => (v ?? '').slice(0, widths[i]).padEnd(widths[i])).join('  ')
      lines.push({ text: fmtRow(sec.table.columns), size: 8.5, bold: true, gap: 4 })
      sec.table.rows.forEach((r) => lines.push({ text: fmtRow(r), size: 8.5 }))
    }
  }
  const name = sampleFileName(input)
  return new File([makePdf(lines)], name, { type: 'application/pdf' })
}
