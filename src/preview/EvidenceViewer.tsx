import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { CheckCheck, ChevronLeft, ChevronRight, FileText, Loader2, X } from 'lucide-react'
import type { SpecWorkflow } from '../build/spec'
import { metaFor, type Item } from '../build/sampleData'
import { useApp } from './state'
import type { ItemSource } from '../build/design'
import { colName, openPdf, readGrid, extractText, type Grid } from '../build/fileText'
import { formatValue, toNumber } from './sections'

/**
 * Shows where a value was found: the document itself (PDF pages, spreadsheet cells or
 * text) with the value highlighted, the way an auditor ticks a figure back to support.
 */

/** Ways the same value can be printed: "$4,250.00", "4250.00", "4,250", "(4,250.00)". */
export function variantsOf(text: string): string[] {
  const out = [text.trim()]
  const bare = text.replace(/[^\d.,()-]/g, '').trim()
  if (bare && bare !== text.trim()) out.push(bare)
  const n = toNumber(text)
  if (n !== null) {
    const a = Math.abs(n)
    const two = a.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    out.push(two, two.replace(/,/g, ''))
    if (Number.isInteger(a)) out.push(a.toLocaleString('en-US'), String(a))
    // European style: 4.250,00
    out.push(a.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
  }
  return [...new Set(out.filter((x) => x.length >= 1))]
}

const isNumChar = (c: string | undefined) => !!c && /[\d]/.test(c)

/** Every place `quote` occurs in `s`, not inside a longer number. */
function occurrences(s: string, quote: string): [number, number][] {
  const out: [number, number][] = []
  const hay = s.toLowerCase()
  const needle = quote.toLowerCase()
  if (!needle) return out
  let i = hay.indexOf(needle)
  while (i >= 0) {
    const before = s[i - 1]
    const after = s[i + needle.length]
    const numeric = /\d/.test(needle)
    const okBefore = !numeric || !(isNumChar(before) || ((before === ',' || before === '.') && isNumChar(s[i - 2])))
    const okAfter = !numeric || !(isNumChar(after) || ((after === ',' || after === '.') && isNumChar(s[i + needle.length + 1])))
    if (okBefore && okAfter) out.push([i, i + needle.length])
    i = hay.indexOf(needle, i + 1)
  }
  return out
}

const nearWords = (near?: string) => (near ?? '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 2)

/* ------------------------------ PDF ------------------------------ */

type TextItem = { str: string; transform: number[]; width: number; height: number }
type Box = { left: number; top: number; width: number; height: number }

let measureCtx: CanvasRenderingContext2D | null = null
const measure = (s: string) => {
  measureCtx ??= document.createElement('canvas').getContext('2d')
  if (!measureCtx) return s.length
  measureCtx.font = '10px Helvetica, Arial, sans-serif'
  return measureCtx.measureText(s).width
}

/** Finds the value on a page: the occurrence on the line with the "near" words if there are several. */
function findOnPage(items: TextItem[], source: ItemSource): { spans: { item: TextItem; from: number; to: number }[] } | null {
  let s = ''
  const at: { item: TextItem; start: number }[] = []
  for (const it of items) {
    at.push({ item: it, start: s.length })
    s += it.str + ' '
  }
  const itemAt = (pos: number) => {
    let k = 0
    while (k + 1 < at.length && at[k + 1].start <= pos) k++
    return at[k]
  }
  const words = nearWords(source.near)
  for (const v of variantsOf(source.text)) {
    const occ = occurrences(s, v)
    if (!occ.length) continue
    const lineText = (pos: number) => {
      const y = itemAt(pos).item.transform[5]
      return items.filter((x) => Math.abs(x.transform[5] - y) < 3).map((x) => x.str).join(' ').toLowerCase()
    }
    const score = (o: [number, number]) => (words.length ? words.filter((w) => lineText(o[0]).includes(w)).length : 0)
    const best = [...occ].sort((a, b) => score(b) - score(a))[0]
    const spans: { item: TextItem; from: number; to: number }[] = []
    for (const a of at) {
      const end = a.start + a.item.str.length
      if (end <= best[0] || a.start >= best[1]) continue
      spans.push({ item: a.item, from: Math.max(0, best[0] - a.start), to: Math.min(a.item.str.length, best[1] - a.start) })
    }
    if (spans.length) return { spans }
  }
  return null
}

function PdfView({ file, source }: { file: File; source: ItemSource }) {
  const holder = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [pageNo, setPageNo] = useState<number>()
  const [pages, setPages] = useState(0)
  const [boxes, setBoxes] = useState<Box[]>([])
  const [found, setFound] = useState<number | null>()
  const [err, setErr] = useState<string>()
  const [size, setSize] = useState<{ w: number; h: number }>()
  /** 1 = the page fits the panel's width; opens zoomed in so the figure is readable */
  const [zoom, setZoom] = useState(1.6)

  // Which page holds the value: the page Claude named if it's there, else the first page that has it
  useEffect(() => {
    let off = false
    setFound(undefined)
    setPageNo(undefined)
    openPdf(file)
      .then(async (doc) => {
        if (off) return
        setPages(doc.numPages)
        const order = [...Array(Math.min(doc.numPages, 60)).keys()].map((i) => i + 1)
        if (source.page && source.page <= doc.numPages) order.sort((a, b) => (a === source.page ? -1 : b === source.page ? 1 : 0))
        for (const n of order) {
          const page = await doc.getPage(n)
          const tc = await page.getTextContent()
          if (findOnPage(tc.items as TextItem[], source)) {
            if (!off) {
              setFound(n)
              setPageNo(n)
            }
            return
          }
        }
        if (!off) {
          setFound(null)
          setPageNo(source.page && source.page <= doc.numPages ? source.page : 1)
        }
      })
      .catch((e: Error) => !off && setErr(e.message))
    return () => {
      off = true
    }
  }, [file, source])

  // Draw the page and box the value
  useEffect(() => {
    if (!pageNo) return
    let off = false
    let task: { cancel: () => void; promise: Promise<unknown> } | undefined
    openPdf(file).then(async (doc) => {
      const page = await doc.getPage(pageNo)
      if (off || !canvas.current || !holder.current) return
      const base = page.getViewport({ scale: 1 })
      const room = holder.current.parentElement?.clientWidth ?? holder.current.clientWidth
      const scale = (Math.max(280, room - 4) / base.width) * zoom
      const vp = page.getViewport({ scale })
      const dpr = window.devicePixelRatio || 1
      const c = canvas.current
      c.width = Math.floor(vp.width * dpr)
      c.height = Math.floor(vp.height * dpr)
      c.style.width = `${vp.width}px`
      c.style.height = `${vp.height}px`
      setSize({ w: vp.width, h: vp.height })
      const t = page.render({ canvasContext: c.getContext('2d')!, viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined, canvas: c } as never) as unknown as { cancel: () => void; promise: Promise<unknown> }
      task = t
      await t.promise.catch(() => {})
      if (off) return
      const tc = await page.getTextContent()
      const hit = findOnPage(tc.items as TextItem[], source)
      const out: Box[] = []
      for (const sp of hit?.spans ?? []) {
        const [, , cc, d, e, f] = sp.item.transform
        const h = sp.item.height || Math.hypot(cc, d) || 10
        const full = measure(sp.item.str) || 1
        const x0 = e + (sp.item.width * measure(sp.item.str.slice(0, sp.from))) / full
        const x1 = e + (sp.item.width * measure(sp.item.str.slice(0, sp.to))) / full
        const m = vp.transform
        const pt = (x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
        const [a1, b1] = pt(x0, f - h * 0.28)
        const [a2, b2] = pt(x1, f + h * 0.95)
        out.push({ left: Math.min(a1, a2) - 3, top: Math.min(b1, b2) - 2, width: Math.abs(a2 - a1) + 6, height: Math.abs(b2 - b1) + 4 })
      }
      if (!off) setBoxes(out)
    })
    return () => {
      off = true
      task?.cancel()
    }
  }, [file, source, pageNo, zoom])

  useEffect(() => {
    if (boxes.length) holder.current?.querySelector('[data-hit]')?.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' })
  }, [boxes])

  if (err) return <p className="p-4 text-[12.5px] text-red-700">Couldn’t open the PDF: {err}</p>
  return (
    <div>
      <div className="sticky -top-3 z-10 -mx-3 -mt-3 mb-2 flex items-center gap-2 bg-slate-100/95 px-3 py-2 text-[11.5px] text-slate-500 backdrop-blur">
        {found === undefined ? (
          <span className="inline-flex items-center gap-1"><Loader2 size={12} className="animate-spin" /> Looking for “{source.text}”…</span>
        ) : found === null ? (
          <span className="rounded bg-amber-50 px-1.5 py-0.5 font-medium text-amber-800 ring-1 ring-amber-200">“{source.text}” isn’t printed anywhere in this file</span>
        ) : (
          <span className="rounded bg-yellow-100 px-1.5 py-0.5 font-medium text-yellow-900 ring-1 ring-yellow-300">Found on page {found}</span>
        )}
        <span className="ml-auto inline-flex items-center gap-0.5">
          <button onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)))} className="rounded px-1.5 font-semibold hover:bg-slate-100" title="Zoom out">−</button>
          <button onClick={() => setZoom(1)} className="rounded px-1 tabular-nums hover:bg-slate-100" title="Fit the page to the panel">{Math.round(zoom * 100)}%</button>
          <button onClick={() => setZoom((z) => Math.min(4, +(z + 0.25).toFixed(2)))} className="rounded px-1.5 font-semibold hover:bg-slate-100" title="Zoom in">+</button>
        </span>
        {pages > 1 && pageNo && (
          <span className="inline-flex items-center gap-1">
            <button disabled={pageNo <= 1} onClick={() => setPageNo(pageNo - 1)} className="rounded p-0.5 hover:bg-slate-100 disabled:opacity-30" title="Previous page"><ChevronLeft size={14} /></button>
            Page {pageNo} of {pages}
            <button disabled={pageNo >= pages} onClick={() => setPageNo(pageNo + 1)} className="rounded p-0.5 hover:bg-slate-100 disabled:opacity-30" title="Next page"><ChevronRight size={14} /></button>
          </span>
        )}
      </div>
      <div ref={holder} className="relative rounded-md bg-white shadow-md ring-1 ring-slate-200" style={size ? { width: size.w, height: size.h } : { minHeight: 300 }}>
        <canvas ref={canvas} className="block" />
        {pageNo === found &&
          boxes.map((b, i) => (
            <span key={i} data-hit className="pointer-events-none absolute rounded-[3px] bg-yellow-300/40 ring-2 ring-amber-500 evidence-pulse" style={b} />
          ))}
      </div>
    </div>
  )
}

/* ------------------------------ grids ------------------------------ */

function sameValue(cell: string, text: string) {
  const a = cell.trim().toLowerCase()
  const b = text.trim().toLowerCase()
  if (!a) return false
  if (a === b) return true
  const na = toNumber(a)
  const nb = toNumber(b)
  return na !== null && nb !== null && Math.abs(na - nb) < 0.005 && /\d/.test(a)
}

function GridView({ file, source }: { file: File; source: ItemSource }) {
  const [grids, setGrids] = useState<Grid[]>()
  const [err, setErr] = useState<string>()
  const holder = useRef<HTMLDivElement>(null)
  useEffect(() => {
    readGrid(file).then(setGrids, (e: Error) => setErr(e.message))
  }, [file])
  const hit = useMemo(() => {
    if (!grids) return undefined
    const words = nearWords(source.near)
    let best: { g: number; ref: string; score: number } | undefined
    grids.forEach((g, gi) =>
      g.rows.forEach((r) =>
        Object.entries(r.cells).forEach(([ref, v]) => {
          const exact = source.cell && ref === source.cell.toUpperCase().replace(/^.*!/, '')
          if (!exact && !sameValue(v, source.text)) return
          if (exact && !sameValue(v, source.text) && best) return
          const rowText = Object.values(r.cells).join(' ').toLowerCase()
          const score = (exact ? 10 : 0) + (sameValue(v, source.text) ? 5 : 0) + words.filter((w) => rowText.includes(w)).length
          if (!best || score > best.score) best = { g: gi, ref, score }
        }),
      ),
    )
    return best ?? null
  }, [grids, source])
  useEffect(() => {
    if (hit) holder.current?.querySelector('[data-hit]')?.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' })
  }, [hit])
  if (err) return <p className="p-4 text-[12.5px] text-red-700">Couldn’t open the file: {err}</p>
  if (!grids) return <p className="flex items-center gap-1 p-4 text-[12.5px] text-slate-500"><Loader2 size={13} className="animate-spin" /> Opening…</p>
  const g = grids[hit?.g ?? 0]
  if (!g) return <p className="p-4 text-[12.5px] text-slate-500">The file has no cells.</p>
  const width = Math.max(1, ...g.rows.map((r) => Math.max(...Object.keys(r.cells).map((k) => colIndex(k.replace(/\d+$/, ''))), 0) + 1))
  return (
    <div>
      <div className="mb-2 text-[11.5px]">
        {hit ? (
          <span className="rounded bg-yellow-100 px-1.5 py-0.5 font-medium text-yellow-900 ring-1 ring-yellow-300">Found in {grids.length > 1 ? `${g.name}!` : 'cell '}{hit.ref}</span>
        ) : (
          <span className="rounded bg-amber-50 px-1.5 py-0.5 font-medium text-amber-800 ring-1 ring-amber-200">“{source.text}” isn’t in any cell of this file</span>
        )}
      </div>
      <div ref={holder} className="max-h-[70vh] overflow-auto rounded-md bg-white ring-1 ring-slate-200">
        <table className="border-collapse text-[11.5px]">
          <thead className="sticky top-0 bg-slate-100 text-slate-500">
            <tr>
              <th className="border border-slate-200 px-1.5" />
              {[...Array(Math.min(width, 40)).keys()].map((i) => (
                <th key={i} className="border border-slate-200 px-2 font-medium">{colName(i)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {g.rows.slice(0, 500).map((r) => (
              <tr key={r.n}>
                <td className="border border-slate-200 bg-slate-50 px-1.5 text-right text-slate-400">{r.n}</td>
                {[...Array(Math.min(width, 40)).keys()].map((i) => {
                  const ref = `${colName(i)}${r.n}`
                  const on = hit?.ref === ref
                  return (
                    <td key={i} data-hit={on || undefined} className={`max-w-[220px] truncate whitespace-nowrap border border-slate-200 px-2 py-0.5 ${on ? 'bg-yellow-200 font-semibold text-slate-900 outline outline-2 outline-amber-500' : 'text-slate-700'}`}>
                      {r.cells[ref] ?? ''}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

const colIndex = (letters: string) => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1

/* ------------------------------ text ------------------------------ */

function TextView({ file, source }: { file: File; source: ItemSource }) {
  const [text, setText] = useState<string>()
  const holder = useRef<HTMLDivElement>(null)
  useEffect(() => {
    extractText(file).then((r) => setText(r.text || r.note || ''))
  }, [file])
  const hit = useMemo(() => {
    if (!text) return null
    const words = nearWords(source.near)
    for (const v of variantsOf(source.text)) {
      const occ = occurrences(text, v)
      if (!occ.length) continue
      const score = (o: [number, number]) => words.filter((w) => text.slice(Math.max(0, o[0] - 80), o[1] + 80).toLowerCase().includes(w)).length
      return [...occ].sort((a, b) => score(b) - score(a))[0]
    }
    return null
  }, [text, source])
  useEffect(() => {
    if (hit) holder.current?.querySelector('mark')?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [hit])
  if (text === undefined) return <p className="flex items-center gap-1 p-4 text-[12.5px] text-slate-500"><Loader2 size={13} className="animate-spin" /> Opening…</p>
  return (
    <div ref={holder} className="max-h-[75vh] overflow-auto rounded-md bg-white px-4 py-4 shadow-md ring-1 ring-slate-200">
      <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-[1.6] text-slate-700">
        {hit ? (
          <>
            {text.slice(0, hit[0])}
            <mark className="rounded bg-yellow-200 px-0.5 font-semibold text-slate-900 outline outline-2 outline-amber-500">{text.slice(hit[0], hit[1])}</mark>
            {text.slice(hit[1])}
          </>
        ) : (
          text
        )}
      </pre>
    </div>
  )
}

/* ------------------------------ panel ------------------------------ */

export function SourceView({ file, source }: { file?: File; source: ItemSource }) {
  if (!file)
    return (
      <div className="rounded-lg bg-amber-50 p-4 text-[12.5px] leading-relaxed text-amber-900 ring-1 ring-amber-200">
        <b>{source.file}</b> isn’t open in this session (files you upload stay in the browser only until the page reloads). Add it again on the upload page to see it here.
        <div className="mt-2 text-amber-800">Recorded as printed: “{source.text}”{source.page ? `, page ${source.page}` : ''}{source.cell ? `, cell ${source.cell}` : ''}{source.near ? `, next to “${source.near}”` : ''}.</div>
      </div>
    )
  const n = file.name.toLowerCase()
  if (n.endsWith('.pdf') || file.type === 'application/pdf') return <PdfView file={file} source={source} />
  if (/\.(xlsx|xlsm|csv|tsv)$/.test(n)) return <GridView file={file} source={source} />
  return <TextView file={file} source={source} />
}

export interface EvidenceTarget {
  title: string
  label: string
  value: string
  source: ItemSource
  file?: File
}

/** The document panel: which value, where it was found, and the page with it highlighted. */
export function EvidencePanel({ target, onClose, onStep, position }: { target: EvidenceTarget; onClose: () => void; onStep?: (d: -1 | 1) => void; position?: string }) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-start gap-2 border-b border-slate-200 px-4 py-3">
        <FileText size={16} className="mt-0.5 shrink-0 text-slate-400" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-semibold text-slate-800" title={target.source.file}>{target.source.file}</div>
          <div className="mt-0.5 text-[12px] text-slate-500">
            {target.title} · {target.label}: <b className="font-semibold text-slate-700">{target.value}</b>
            {target.source.near ? <> · next to “{target.source.near}”</> : null}
          </div>
        </div>
        {onStep && (
          <span className="flex items-center gap-0.5 text-[11px] text-slate-500">
            <button onClick={() => onStep(-1)} className="rounded p-1 hover:bg-slate-100" title="Previous value"><ChevronLeft size={15} /></button>
            {position}
            <button onClick={() => onStep(1)} className="rounded p-1 hover:bg-slate-100" title="Next value"><ChevronRight size={15} /></button>
          </span>
        )}
        <button onClick={onClose} className="rounded p-1 text-slate-500 hover:bg-slate-100" title="Close"><X size={16} /></button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto bg-slate-100/70 p-3">
        <SourceView key={`${target.source.file}|${target.source.text}|${target.source.page}`} file={target.file} source={target.source} />
      </div>
    </div>
  )
}

/* ------------------------------ in the app ------------------------------ */

/** Every traced value in a workflow's results, in table order: what the panel's arrows step through. */
function tracedValues(wf: SpecWorkflow, items: Item[]): { itemId: string; field: string }[] {
  const keys = metaFor(wf).columns.map((c) => c.key)
  return items.flatMap((it) => keys.filter((k) => it.sources?.[k]).map((k) => ({ itemId: it.id, field: k })))
}

/** The panel for the value the user clicked (or null when none is open for this workflow). */
export function EvidenceDock({ wf, inline }: { wf: SpecWorkflow; inline?: boolean }) {
  const { evidence, showSource, state, fileFor } = useApp()
  if (!evidence || evidence.wfId !== wf.id) return null
  const items = state[wf.id]?.items ?? []
  const it = items.find((i) => i.id === evidence.itemId)
  const source = it?.sources?.[evidence.field]
  if (!it || !source) return null
  const col = metaFor(wf).columns.find((c) => c.key === evidence.field)
  const all = tracedValues(wf, items)
  const at = all.findIndex((x) => x.itemId === it.id && x.field === evidence.field)
  const step = (d: -1 | 1) => {
    const next = all[(at + d + all.length) % all.length]
    if (next) showSource(wf.id, next.itemId, next.field)
  }
  return (
    <div className={inline ? 'h-[78vh] overflow-hidden rounded-2xl border border-slate-200 bg-white' : 'h-full'}>
      <EvidencePanel
        target={{ title: it.title, label: col?.label ?? evidence.field, value: formatValue(it.cols?.[evidence.field] ?? '', col?.format, wf.design?.currency), source, file: fileFor(wf.id, source.file) }}
        onClose={() => showSource(wf.id, null)}
        onStep={all.length > 1 ? step : undefined}
        position={`${at + 1} / ${all.length}`}
      />
    </div>
  )
}

/**
 * A value read from a document: click it to see the page with the value highlighted.
 * Values Claude couldn't find in any document are marked so nobody assumes they were checked.
 */
export function TracedValue({ wf, it, field, children }: { wf: SpecWorkflow; it: Item; field: string; children: ReactNode }) {
  const { evidence, showSource } = useApp()
  const col = metaFor(wf).columns.find((c) => c.key === field)
  const src = it.sources?.[field]
  if (!src) {
    if (!col?.traced || it.cols?.[field] === undefined || it.cols?.[field] === '') return <>{children}</>
    return (
      <span className="inline-flex items-center gap-1" title="Not found in any document">
        {children}
        <span className="rounded-full bg-slate-100 px-1 text-[9.5px] font-semibold text-slate-500">not found</span>
      </span>
    )
  }
  const on = evidence?.itemId === it.id && evidence.field === field
  return (
    <button
      onClick={(e) => {
        e.stopPropagation()
        showSource(wf.id, on ? null : it.id, field)
        // the panel narrows the table: keep the clicked value in view
        const el = e.currentTarget
        setTimeout(() => el.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' }), 80)
      }}
      title={`Found in ${src.file}${src.page ? `, page ${src.page}` : ''}${src.cell ? `, cell ${src.cell}` : ''}: click to see it`}
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1 py-0.5 font-medium tabular-nums transition ${on ? 'bg-yellow-200 text-slate-900 ring-2 ring-amber-500' : 'text-emerald-800 ring-1 ring-emerald-200 hover:bg-emerald-50'}`}
    >
      <CheckCheck size={12} className={on ? 'text-amber-700' : 'text-emerald-600'} />
      {children}
    </button>
  )
}
