import * as pdfjs from 'pdfjs-dist'
import * as pdfWorker from 'pdfjs-dist/build/pdf.worker.mjs'
import { readDocx, readXlsx, writeDocx, writeXlsx, type DocxBlock } from './office'
import type { Cell, Field, FieldType, FileRef, Row, Value } from '../model'
import { getFile, getText, putFile, putText } from './store'
import { slug } from './util'

// Run pdf.js on the main thread: the hosted page cannot load worker scripts from URLs.
;(globalThis as unknown as { pdfjsWorker: unknown }).pdfjsWorker = pdfWorker

const MAX_CHARS = 200_000

/** The text of a file, with "--- page N ---" markers for PDFs. Cached by file id. */
export async function textOf(ref: FileRef): Promise<string> {
  const cached = await getText(ref.id)
  if (cached !== undefined) return cached
  const file = await getFile(ref)
  if (!file) return ''
  const { text, note } = await extractText(file)
  const out = text || (note ? `[${ref.name}: ${note}]` : '')
  await putText(ref.id, out)
  return out
}

export async function extractText(file: File): Promise<{ text: string; note?: string }> {
  const name = file.name.toLowerCase()
  try {
    if (/\.(csv|tsv|txt|md|json|xml|html?)$/.test(name) || file.type.startsWith('text/')) return { text: (await file.text()).slice(0, MAX_CHARS) }
    if (name.endsWith('.pdf') || file.type === 'application/pdf') {
      const doc = await openPdf(file)
      let out = ''
      for (let i = 1; i <= Math.min(doc.numPages, 200) && out.length < MAX_CHARS; i++) {
        const page = await doc.getPage(i)
        const content = await page.getTextContent()
        const rows = new Map<number, { x: number; s: string }[]>()
        for (const it of content.items as { str: string; transform: number[] }[]) {
          if (!it.str?.trim()) continue
          const y = Math.round(it.transform[5])
          const row = rows.get(y) ?? []
          row.push({ x: it.transform[4], s: it.str })
          rows.set(y, row)
        }
        const lines = [...rows.entries()].sort((a, b) => b[0] - a[0]).map(([, r]) => r.sort((a, b) => a.x - b.x).map((c) => c.s).join('  '))
        out += `--- page ${i} ---\n${lines.join('\n')}\n`
      }
      if (!out.replace(/--- page \d+ ---/g, '').trim()) return { text: '', note: 'no selectable text (a scanned PDF?)' }
      return { text: out.slice(0, MAX_CHARS) }
    }
    if (name.endsWith('.xlsx') || name.endsWith('.xlsm')) return { text: readXlsx(new Uint8Array(await file.arrayBuffer())).slice(0, MAX_CHARS) }
    if (name.endsWith('.docx')) return { text: readDocx(new Uint8Array(await file.arrayBuffer())).slice(0, MAX_CHARS) }
    if (/\.(xls|doc)$/.test(name)) return { text: '', note: 'old .xls/.doc format: save it as .xlsx/.docx or PDF' }
    return { text: '', note: 'this file type can’t be read' }
  } catch (e) {
    return { text: '', note: `couldn’t be read (${(e as Error).message})` }
  }
}

const pdfCache = new WeakMap<File, Promise<pdfjs.PDFDocumentProxy>>()
export function openPdf(file: File): Promise<pdfjs.PDFDocumentProxy> {
  let p = pdfCache.get(file)
  if (!p) {
    p = file.arrayBuffer().then((b) => pdfjs.getDocument({ data: new Uint8Array(b) }).promise)
    pdfCache.set(file, p)
  }
  return p
}

/* ---------- spreadsheets ---------- */

export type Grid = { name: string; rows: { n: number; cells: Record<string, string> }[] }

export const colName = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : colName(Math.floor(i / 26) - 1) + String.fromCharCode(65 + (i % 26)))
const colIndex = (ref: string) => [...ref.replace(/\d+$/, '')].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1

export function parseCsv(text: string, sep = ','): string[][] {
  const rows: string[][] = []
  let row: string[] = [], cur = '', q = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++ }
      else if (ch === '"') q = false
      else cur += ch
    } else if (ch === '"') q = true
    else if (ch === sep) { row.push(cur); cur = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(cur); rows.push(row); row = []; cur = ''
    } else cur += ch
  }
  if (cur || row.length) { row.push(cur); rows.push(row) }
  return rows
}

export async function readGrid(file: File): Promise<Grid[]> {
  const name = file.name.toLowerCase()
  if (name.endsWith('.csv') || name.endsWith('.tsv') || file.type === 'text/csv') {
    const rows = parseCsv(await file.text(), name.endsWith('.tsv') ? '\t' : ',')
    return [{ name: file.name, rows: rows.map((r, i) => ({ n: i + 1, cells: Object.fromEntries(r.map((v, j) => [`${colName(j)}${i + 1}`, v])) })) }]
  }
  const text = readXlsx(new Uint8Array(await file.arrayBuffer()))
  const grids: Grid[] = []
  for (const line of text.split('\n')) {
    const sh = line.match(/^=== Sheet: (.*) ===$/)
    if (sh) { grids.push({ name: sh[1], rows: [] }); continue }
    const r = line.match(/^Row (\d+): (.*)$/)
    if (!r || !grids.length) continue
    const cells: Record<string, string> = {}
    for (const m of r[2].matchAll(/([A-Z]+\d+)=("(?:[^"\\]|\\.)*")/g)) {
      try { cells[m[1]] = JSON.parse(m[2]) } catch { /* skip */ }
    }
    grids[grids.length - 1].rows.push({ n: Number(r[1]), cells })
  }
  return grids
}

export const isSheet = (ref: { name: string }) => /\.(csv|tsv|xlsx|xlsm)$/i.test(ref.name)

/** Reads a number the way people write them: $1,284.50, (300.00), 12% */
export function toNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v !== 'string') return null
  const s = v.trim()
  if (!s) return null
  const neg = /^\(.*\)$/.test(s) || /^-/.test(s.replace(/^[^\d(-]+/, ''))
  const clean = s.replace(/[()\s$€£¥,%]/g, '').replace(/^-/, '').replace(/^[A-Z]{3}/i, '')
  if (!/^\d*\.?\d+$/.test(clean)) return null
  const n = Number(clean)
  return Number.isFinite(n) ? (neg ? -n : n) : null
}

function typeOf(values: string[]): FieldType {
  const vs = values.filter((v) => v.trim() !== '')
  if (!vs.length) return 'text'
  if (vs.every((v) => /^\d{4}-\d{2}-\d{2}/.test(v) || /^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(v))) return 'date'
  if (vs.every((v) => toNumber(v) !== null)) {
    if (vs.some((v) => /%$/.test(v.trim()))) return 'percent'
    if (vs.some((v) => /[$€£]|\.\d{2}$/.test(v))) return 'money'
    return 'number'
  }
  return 'text'
}

/** The first table in a sheet: the header is the first row with most cells filled; rows run until a gap. */
export function gridToTable(g: Grid, fileName: string): Extract<Value, { kind: 'table' }> {
  const rows = g.rows.filter((r) => Object.values(r.cells).some((v) => String(v).trim() !== ''))
  if (!rows.length) return { kind: 'table', columns: [], rows: [] }
  const width = Math.max(...rows.slice(0, 20).map((r) => Object.keys(r.cells).length))
  const head = rows.find((r) => Object.values(r.cells).filter((v) => String(v).trim()).length >= Math.max(1, Math.ceil(width * 0.6))) ?? rows[0]
  const cols = Object.entries(head.cells).filter(([, v]) => String(v).trim()).map(([ref, v]) => ({ i: colIndex(ref), label: String(v).trim() })).sort((a, b) => a.i - b.i)
  const used = new Set<string>()
  const keys = cols.map((c) => {
    let k = slug(c.label)
    while (used.has(k)) k += '_'
    used.add(k)
    return k
  })
  const body: { n: number; cells: string[] }[] = []
  for (const r of rows.filter((r) => r.n > head.n)) {
    const cells = cols.map((c) => String(r.cells[`${colName(c.i)}${r.n}`] ?? ''))
    // A totals line under the table ends it
    const filled = cells.filter((v) => v.trim())
    if (filled.length <= 2 && filled.some((v) => /^(sub)?total/i.test(v.trim()))) break
    body.push({ n: r.n, cells })
  }
  const columns: Field[] = cols.map((c, i) => ({ key: keys[i], label: c.label, type: typeOf(body.map((b) => b.cells[i])) }))
  const out: Row[] = body.map((b, ri) => {
    const row: Row = { _id: `r${ri + 1}` }
    const sources: Record<string, { file: string; cell: string; text: string }> = {}
    columns.forEach((c, i) => {
      const raw = b.cells[i]
      row[c.key] = c.type === 'number' || c.type === 'money' || c.type === 'percent' ? toNumber(raw) : raw === '' ? null : raw
      sources[c.key] = { file: fileName, cell: `${colName(cols[i].i)}${b.n}`, text: raw }
    })
    row._sources = sources
    return row
  })
  return { kind: 'table', columns, rows: out }
}

export async function fileToTable(ref: FileRef): Promise<Extract<Value, { kind: 'table' }>> {
  const file = await getFile(ref)
  if (!file) return { kind: 'table', columns: [], rows: [] }
  const grids = await readGrid(file)
  const g = grids.find((g) => g.rows.length > 1) ?? grids[0]
  return g ? gridToTable(g, ref.name) : { kind: 'table', columns: [], rows: [] }
}

/* ---------- writing files ---------- */

const ascii = (s: string) => s.replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[—–]/g, '-').replace(/→/g, '->').replace(/[·•]/g, '-').replace(/×/g, 'x').replace(/✓|✔/g, 'v').replace(/[^\x20-\x7e]/g, '')
const pdfEsc = (s: string) => ascii(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')

export function wrap(text: string, max: number): string[] {
  const out: string[] = []
  let line = ''
  for (const w of text.split(/\s+/)) {
    if ((line + ' ' + w).trim().length > max) { if (line.trim()) out.push(line.trim()); line = w }
    else line += ' ' + w
  }
  if (line.trim()) out.push(line.trim())
  return out.length ? out : ['']
}

export interface PdfLine { text: string; size?: number; bold?: boolean; gap?: number; x?: number }

export function makePdf(lines: PdfLine[]): Blob {
  const pages: string[] = []
  let y = 740, cur = ''
  for (const l of lines) {
    const size = l.size ?? 10
    const step = size * 1.45 + (l.gap ?? 0)
    if (y - step < 60) { pages.push(cur); cur = ''; y = 740 }
    y -= step
    cur += `BT /${l.bold ? 'F2' : 'F1'} ${size} Tf 0.1 0.12 0.16 rg ${l.x ?? 56} ${y.toFixed(1)} Td (${pdfEsc(l.text)}) Tj ET\n`
  }
  pages.push(cur)
  const objs: string[] = []
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>'
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  objs[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>'
  const kids: number[] = []
  pages.forEach((content, i) => {
    const pageId = 5 + i * 2
    kids.push(pageId)
    objs[pageId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${pageId + 1} 0 R >>`
    objs[pageId + 1] = `<< /Length ${content.length} >>\nstream\n${content}endstream`
  })
  objs[2] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`
  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  for (let i = 1; i < objs.length; i++) { offsets[i] = out.length; out += `${i} 0 obj\n${objs[i]}\nendobj\n` }
  const xref = out.length
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`
  for (let i = 1; i < objs.length; i++) out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return new Blob([out], { type: 'application/pdf' })
}

/** Markdown (headings, paragraphs, lists, pipe tables) as pieces of a document */
export function markdownBlocks(md: string): DocxBlock[] {
  const out: DocxBlock[] = []
  const lines = md.replace(/\r/g, '').split('\n')
  let para: string[] = []
  const flush = () => { if (para.length) { out.push({ kind: 'paragraph', text: para.join(' ').trim() }); para = [] } }
  const plain = (s: string) => s.replace(/\*\*(.+?)\*\*/g, '$1').replace(/(^|\W)\*(.+?)\*(?=\W|$)/g, '$1$2').replace(/`(.+?)`/g, '$1')
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    const h = l.match(/^(#{1,6})\s+(.*)$/)
    if (h) { flush(); out.push({ kind: h[1].length === 1 && !out.length ? 'title' : 'heading', text: plain(h[2]) }); continue }
    if (/^\s*\|.*\|\s*$/.test(l)) {
      flush()
      const tbl: string[][] = []
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) {
        const cells = lines[i].trim().slice(1, -1).split('|').map((c) => plain(c.trim()))
        if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) tbl.push(cells)
        i++
      }
      i--
      if (tbl.length) out.push({ kind: 'table', columns: tbl[0], rows: tbl.slice(1) })
      continue
    }
    const li = l.match(/^\s*(?:[-*]|\d+\.)\s+(.*)$/)
    if (li) { flush(); out.push({ kind: 'paragraph', text: '• ' + plain(li[1]) }); continue }
    if (!l.trim()) { flush(); continue }
    para.push(plain(l))
  }
  flush()
  return out
}

export function markdownPdf(md: string): Blob {
  const lines: PdfLine[] = []
  for (const b of markdownBlocks(md)) {
    if (b.kind === 'title') lines.push({ text: b.text, size: 18, bold: true, gap: 6 })
    else if (b.kind === 'heading') lines.push({ text: b.text, size: 13, bold: true, gap: 10 })
    else if (b.kind === 'table') {
      const w = Math.max(8, Math.floor(95 / Math.max(1, b.columns.length)))
      const fmt = (cells: string[]) => cells.map((c) => ascii(c).slice(0, w - 1).padEnd(w)).join('')
      lines.push({ text: fmt(b.columns), bold: true, size: 8, gap: 4 })
      for (const r of b.rows) lines.push({ text: fmt(r), size: 8 })
    } else for (const [i, t] of wrap(b.text, 95).entries()) lines.push({ text: t, gap: i ? 0 : 4 })
  }
  return makePdf(lines)
}

export function cellText(v: Cell | undefined, type?: FieldType): string {
  if (v === null || v === undefined) return ''
  if (typeof v === 'boolean') return v ? 'Yes' : 'No'
  if (typeof v === 'number') {
    if (type === 'money') return v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    if (type === 'percent') return `${v}%`
    if (Number.isInteger(v)) return v.toLocaleString('en-US')
    // Amounts with cents read as amounts: 1,284.50, not 1,284.5
    return Math.round(v * 100) === v * 100 ? v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : v.toLocaleString('en-US', { maximumFractionDigits: 4 })
  }
  return String(v)
}

export function tableMarkdown(t: Extract<Value, { kind: 'table' }>, max = 500): string {
  const head = `| ${t.columns.map((c) => c.label).join(' | ')} |\n| ${t.columns.map(() => '---').join(' | ')} |`
  const body = t.rows.slice(0, max).map((r) => `| ${t.columns.map((c) => cellText(r[c.key] as Cell, c.type).replace(/\|/g, '/')).join(' | ')} |`).join('\n')
  return `${head}\n${body}${t.rows.length > max ? `\n\n(${t.rows.length - max} more rows)` : ''}`
}

export type Format = 'docx' | 'xlsx' | 'pdf' | 'md' | 'csv'

/** Writes an output file and stores it */
export async function writeOutput(format: Format, title: string, markdown: string, tables: { name: string; table: Extract<Value, { kind: 'table' }> }[]): Promise<FileRef> {
  const base = title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Output'
  let blob: Blob
  if (format === 'docx') blob = new Blob([writeDocx(markdownBlocks(markdown)) as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })
  else if (format === 'xlsx') {
    const sheets = tables.length
      ? tables.map(({ name, table }) => ({ name, rows: [{ cells: table.columns.map((c) => c.label), bold: true }, ...table.rows.map((r) => ({ cells: table.columns.map((c) => { const v = r[c.key] as Cell; return typeof v === 'number' ? v : cellText(v, c.type) }) }))] }))
      : [{ name: 'Output', rows: markdown.split('\n').map((l) => ({ cells: [l] })) }]
    blob = new Blob([writeXlsx(sheets) as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  } else if (format === 'pdf') blob = markdownPdf(markdown)
  else if (format === 'csv') {
    const t = tables[0]?.table
    const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
    const text = t ? [t.columns.map((c) => q(c.label)).join(','), ...t.rows.map((r) => t.columns.map((c) => q(cellText(r[c.key] as Cell))).join(','))].join('\n') : markdown
    blob = new Blob([text], { type: 'text/csv' })
  } else blob = new Blob([markdown], { type: 'text/markdown' })
  return putFile(blob, `${base}.${format}`)
}

type DownloadsApi = { save: (r: { filename: string; data: Blob }) => Promise<unknown> }

export async function download(ref: FileRef): Promise<'saved' | 'declined' | 'unavailable'> {
  const file = await getFile(ref)
  if (!file) return 'unavailable'
  const host = (window as unknown as { claude?: { use?: (n: string) => Promise<unknown> } }).claude
  if (host?.use) {
    const api = (await host.use('downloads').catch(() => null)) as DownloadsApi | null
    if (api) {
      try {
        await api.save({ filename: ref.name, data: file })
        return 'saved'
      } catch (e) {
        return (e as { code?: string })?.code === 'declined' ? 'declined' : 'unavailable'
      }
    }
  }
  const url = URL.createObjectURL(file)
  const a = document.createElement('a')
  a.href = url
  a.download = ref.name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
  return 'saved'
}
