import { useState, type ReactNode } from 'react'
import { CheckCheck, Download, FileText } from 'lucide-react'
import type { Cell, Field, FileRef, Row, Source, Value } from '../model'
import { cellText, download } from '../lib/files'

/* ---------- Markdown ---------- */

function inline(s: string): ReactNode[] {
  const out: ReactNode[] = []
  const re = /\*\*(.+?)\*\*|`(.+?)`|\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g
  let last = 0, m: RegExpExecArray | null, i = 0
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index))
    if (m[1]) out.push(<b key={i++}>{m[1]}</b>)
    else if (m[2]) out.push(<code key={i++} className="rounded bg-slate-100 px-1 text-[0.92em]">{m[2]}</code>)
    else out.push(<a key={i++} href={m[4]} target="_blank" rel="noreferrer noopener" className="text-indigo-600 underline">{m[3]}</a>)
    last = m.index + m[0].length
  }
  if (last < s.length) out.push(s.slice(last))
  return out
}

export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r/g, '').split('\n')
  const out: ReactNode[] = []
  let para: string[] = [], list: string[] = [], k = 0
  const flush = () => {
    if (para.length) { out.push(<p key={k++} className="my-2">{inline(para.join(' '))}</p>); para = [] }
    if (list.length) { out.push(<ul key={k++} className="my-2 list-disc pl-5">{list.map((l, i) => <li key={i}>{inline(l)}</li>)}</ul>); list = [] }
  }
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    const h = l.match(/^(#{1,6})\s+(.*)$/)
    if (h) {
      flush()
      const cls = h[1].length === 1 ? 'mt-1 mb-2 text-[18px] font-bold' : h[1].length === 2 ? 'mt-4 mb-1.5 text-[15px] font-semibold' : 'mt-3 mb-1 text-[13.5px] font-semibold'
      out.push(<div key={k++} className={`${cls} text-slate-900`}>{inline(h[2])}</div>)
      continue
    }
    if (/^\s*\|.*\|\s*$/.test(l)) {
      flush()
      const rows: string[][] = []
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) {
        const cells = lines[i].trim().slice(1, -1).split('|').map((c) => c.trim())
        if (!cells.every((c) => /^:?-{2,}:?$/.test(c))) rows.push(cells)
        i++
      }
      i--
      out.push(
        <div key={k++} className="my-2 overflow-x-auto">
          <table className="w-full border-collapse text-[12px]">
            <thead><tr>{rows[0]?.map((c, j) => <th key={j} className="border border-slate-200 bg-slate-50 px-2 py-1 text-left font-semibold">{inline(c)}</th>)}</tr></thead>
            <tbody>{rows.slice(1).map((r, ri) => <tr key={ri}>{r.map((c, j) => <td key={j} className="border border-slate-200 px-2 py-1 align-top">{inline(c)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      )
      continue
    }
    const li = l.match(/^\s*(?:[-*]|\d+\.)\s+(.*)$/)
    if (li) { if (para.length) flush(); list.push(li[1]); continue }
    if (!l.trim()) { flush(); continue }
    if (list.length) flush()
    para.push(l)
  }
  flush()
  return <div className="text-[13px] leading-relaxed text-slate-700">{out}</div>
}

/* ---------- values ---------- */

export type ShowSource = (s: { source: Source; label: string; value: string; rowId?: string }) => void

export function CellView({ v, f }: { v: Cell | string[] | undefined; f?: Field }) {
  if (Array.isArray(v)) return <>{v.join(', ')}</>
  if (typeof v === 'boolean') return <span className={v ? 'text-emerald-700' : 'text-slate-500'}>{v ? 'Yes' : 'No'}</span>
  const t = cellText(v as Cell, f?.type)
  if (t.length > 160) return <span title={t}>{t.slice(0, 157)}…</span>
  return <>{t}</>
}

function Traced({ row, f, onShow, children }: { row: Row; f: Field; onShow?: ShowSource; children: ReactNode }) {
  const src = (row._sources as Record<string, Source> | undefined)?.[f.key]
  // Only values found in a document link to it; values typed into the selections don't
  if (!src || !onShow || (!f.traced && !src.page && !/\.pdf$/i.test(src.file))) return <>{children}</>
  return (
    <button onClick={() => onShow({ source: src, label: f.label, value: cellText(row[f.key] as Cell, f.type), rowId: row._id })} className="group inline-flex items-center gap-1 rounded px-1 -mx-1 text-left text-indigo-700 hover:bg-indigo-50" title={`Show where it was found: ${src.file}${src.page ? `, page ${src.page}` : ''}`}>
      <CheckCheck size={12} className="shrink-0 text-indigo-400 group-hover:text-indigo-600" />
      {children}
    </button>
  )
}

export function TableView({ value, onShow, max = 200, extra, columns, rowClass }: { value: Extract<Value, { kind: 'table' }>; onShow?: ShowSource; max?: number; extra?: (r: Row) => ReactNode; columns?: string[]; rowClass?: (r: Row) => string }) {
  const [all, setAll] = useState(false)
  const rows = all ? value.rows : value.rows.slice(0, max)
  const picked = columns?.length ? columns.map((k) => value.columns.find((c) => c.key === k)).filter((c): c is Field => !!c) : []
  const cols = picked.length ? picked : value.columns
  if (!value.rows.length) return <p className="text-[12.5px] italic text-slate-400">No rows.</p>
  return (
    <div className="overflow-x-auto rounded-xl ring-1 ring-slate-200">
      <table className="w-full border-collapse text-[12px]">
        <thead className="bg-slate-50 text-left text-slate-500">
          <tr>{cols.map((c) => <th key={c.key} className="whitespace-nowrap border-b border-slate-200 px-2.5 py-1.5 font-semibold">{c.label}{c.traced && <CheckCheck size={11} className="ml-1 inline text-indigo-400" />}</th>)}{extra && <th className="border-b border-slate-200 px-2.5 py-1.5" />}</tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r._id} className={`border-b border-slate-100 last:border-0 ${rowClass?.(r) || 'hover:bg-slate-50/60'}`}>
              {cols.map((c) => (
                <td key={c.key} className={`px-2.5 py-1.5 align-top ${c.type === 'money' || c.type === 'number' || c.type === 'percent' ? 'whitespace-nowrap text-right tabular-nums' : ''}`}>
                  <Traced row={r} f={c} onShow={onShow}><CellView v={r[c.key] as Cell} f={c} /></Traced>
                </td>
              ))}
              {extra && <td className="px-2.5 py-1 align-top">{extra(r)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      {value.rows.length > rows.length && <button onClick={() => setAll(true)} className="w-full border-t border-slate-200 py-1.5 text-[12px] font-medium text-indigo-600 hover:bg-slate-50">Show all {value.rows.length} rows</button>}
    </div>
  )
}

export function FileChip({ f, onOpen }: { f: FileRef; onOpen?: (f: FileRef) => void }) {
  return (
    <button onClick={() => (onOpen ? onOpen(f) : void download(f))} className="inline-flex max-w-full items-center gap-1.5 rounded-lg bg-white px-2 py-1 text-[12px] text-slate-700 ring-1 ring-slate-200 hover:ring-indigo-300" title={onOpen ? 'Open' : 'Download'}>
      <FileText size={13} className="shrink-0 text-slate-400" /><span className="truncate">{f.name}</span>
    </button>
  )
}

export function ValueView({ value, onShow, onOpenFile }: { value: Value; onShow?: ShowSource; onOpenFile?: (f: FileRef) => void }) {
  switch (value.kind) {
    case 'table':
      return (
        <div>
          <TableView value={value} onShow={onShow} />
          {value.meta?.signed_by && <p className="mt-2 text-[12px] text-slate-500">Signed off by <b className="text-slate-700">{value.meta.signed_by}</b> on {value.meta.signed_at?.slice(0, 10)}</p>}
        </div>
      )
    case 'record': {
      const row: Row = { _id: 'r', ...(value.values as Record<string, Cell>), ...(value.sources ? { _sources: value.sources } : {}) }
      return (
        <div>
          <dl className="grid grid-cols-[minmax(110px,max-content)_1fr] gap-x-4 gap-y-1 text-[12.5px]">
            {value.fields.filter((f) => f.key !== '_id').map((f) => (
              <div key={f.key} className="contents">
                <dt className="text-slate-500">{f.label}</dt>
                <dd className="text-slate-800"><Traced row={row} f={f} onShow={onShow}><CellView v={value.values[f.key]} f={f} /></Traced></dd>
              </div>
            ))}
          </dl>
          {value.attachments?.length ? <div className="mt-2 flex flex-wrap gap-1.5">{value.attachments.map((f) => <FileChip key={f.id} f={f} onOpen={onOpenFile} />)}</div> : null}
        </div>
      )
    }
    case 'files':
      return <div className="flex flex-wrap gap-1.5">{value.files.map((f) => <FileChip key={f.id} f={f} onOpen={onOpenFile} />)}</div>
    case 'doc':
      return (
        <div>
          {value.file && (
            <button onClick={() => void download(value.file!)} className="mb-3 inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[12.5px] font-semibold text-white hover:bg-indigo-700">
              <Download size={14} /> Download {value.file.name}
            </button>
          )}
          <div className="max-h-[520px] overflow-auto rounded-xl bg-white p-4 ring-1 ring-slate-200"><Markdown text={value.markdown} /></div>
        </div>
      )
  }
}
