import * as pdfjs from 'pdfjs-dist'
import * as pdfWorker from 'pdfjs-dist/build/pdf.worker.mjs'
import { readDocx, readXlsx } from './office'

// Run pdf.js on the main thread: the hosted page cannot load worker scripts from URLs.
;(globalThis as unknown as { pdfjsWorker: unknown }).pdfjsWorker = pdfWorker

const MAX_CHARS = 150_000

/** The text of a file the person adds: text as it is; PDFs, Word and Excel turned into text */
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

