import * as pdfjs from 'pdfjs-dist'
import { readDocx, readXlsx } from './office'
import * as pdfWorker from 'pdfjs-dist/build/pdf.worker.mjs'

// Run pdf.js on the main thread: the hosted page cannot load worker scripts from URLs.
;(globalThis as unknown as { pdfjsWorker: unknown }).pdfjsWorker = pdfWorker

const MAX_CHARS = 60_000

/** Reads the text of an uploaded file so Claude can work with it. Returns '' when the format can't be read. */
export async function extractText(file: File): Promise<{ text: string; note?: string }> {
  const name = file.name.toLowerCase()
  try {
    if (/\.(csv|tsv|txt|md|json|xml|html?)$/.test(name) || file.type.startsWith('text/')) {
      return { text: (await file.text()).slice(0, MAX_CHARS) }
    }
    if (name.endsWith('.pdf') || file.type === 'application/pdf') {
      const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise
      let out = ''
      for (let i = 1; i <= Math.min(doc.numPages, 40) && out.length < MAX_CHARS; i++) {
        const page = await doc.getPage(i)
        const content = await page.getTextContent()
        // Rebuild lines from text positions so tables stay readable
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
      if (!out.replace(/--- page \d+ ---/g, '').trim()) return { text: '', note: 'no selectable text (scanned PDF?)' }
      return { text: out.slice(0, MAX_CHARS) }
    }
    if (name.endsWith('.xlsx') || name.endsWith('.xlsm')) return { text: readXlsx(new Uint8Array(await file.arrayBuffer())).slice(0, MAX_CHARS) }
    if (name.endsWith('.docx')) return { text: readDocx(new Uint8Array(await file.arrayBuffer())).slice(0, MAX_CHARS) }
    if (/\.(xls|doc)$/.test(name)) return { text: '', note: 'old .xls/.doc format: save it as .xlsx/.docx (or PDF) and upload again' }
    return { text: '', note: 'unsupported file type' }
  } catch (e) {
    return { text: '', note: `could not be read (${(e as Error).message})` }
  }
}

const pdfCache = new WeakMap<File, Promise<pdfjs.PDFDocumentProxy>>()

/** Opens a PDF once per file, for showing its pages. */
export function openPdf(file: File): Promise<pdfjs.PDFDocumentProxy> {
  let p = pdfCache.get(file)
  if (!p) {
    p = file.arrayBuffer().then((b) => pdfjs.getDocument({ data: new Uint8Array(b) }).promise)
    pdfCache.set(file, p)
  }
  return p
}

export type Grid = { name: string; rows: { n: number; cells: Record<string, string> }[] }

/** A spreadsheet or CSV as grids of cells by reference ("C7"), for showing where a value was found. */
export async function readGrid(file: File): Promise<Grid[]> {
  const name = file.name.toLowerCase()
  if (name.endsWith('.csv') || name.endsWith('.tsv')) {
    const text = await file.text()
    const sep = name.endsWith('.tsv') ? '\t' : ','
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
    return [{ name: file.name, rows: rows.slice(0, 2000).map((r, i) => ({ n: i + 1, cells: Object.fromEntries(r.map((v, j) => [`${colName(j)}${i + 1}`, v])) })) }]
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

export const colName = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : colName(Math.floor(i / 26) - 1) + String.fromCharCode(65 + (i % 26)))
