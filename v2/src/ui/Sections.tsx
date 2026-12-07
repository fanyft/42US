import type { ReactNode } from 'react'
import { ArrowDown, ArrowUp, Columns2, Trash2 } from 'lucide-react'
import type { AppDesign, Cell, Field, FileRef, Figure, Row, Section, SectionWidth, Shape, Tone, Value } from '../model'
import { cellText, toNumber } from '../lib/files'
import { FileChip, Markdown, TableView, ValueView, type ShowSource } from './Values'

/**
 * The sections an app screen is made of. Each renders a result of the run, or, before
 * the run gets there, an outline of what will show: the design made visible.
 */

export const ACCENT: Record<AppDesign['accent'], { solid: string; soft: string; text: string; ring: string; bar: string }> = {
  indigo: { solid: 'bg-indigo-600', soft: 'bg-indigo-50', text: 'text-indigo-700', ring: 'ring-indigo-200', bar: '#6366f1' },
  emerald: { solid: 'bg-emerald-600', soft: 'bg-emerald-50', text: 'text-emerald-700', ring: 'ring-emerald-200', bar: '#10b981' },
  sky: { solid: 'bg-sky-600', soft: 'bg-sky-50', text: 'text-sky-700', ring: 'ring-sky-200', bar: '#0ea5e9' },
  violet: { solid: 'bg-violet-600', soft: 'bg-violet-50', text: 'text-violet-700', ring: 'ring-violet-200', bar: '#8b5cf6' },
  rose: { solid: 'bg-rose-600', soft: 'bg-rose-50', text: 'text-rose-700', ring: 'ring-rose-200', bar: '#f43f5e' },
  amber: { solid: 'bg-amber-600', soft: 'bg-amber-50', text: 'text-amber-800', ring: 'ring-amber-200', bar: '#f59e0b' },
  slate: { solid: 'bg-slate-800', soft: 'bg-slate-100', text: 'text-slate-800', ring: 'ring-slate-300', bar: '#475569' },
}

const SPAN: Record<SectionWidth, string> = { full: 'md:col-span-12', twoThirds: 'md:col-span-8', half: 'md:col-span-6', third: 'md:col-span-4' }
export const WIDTH_NAME: Record<SectionWidth, string> = { full: 'Full width', twoThirds: 'Two thirds', half: 'Half', third: 'One third' }
const WIDTH_NEXT: Record<SectionWidth, SectionWidth> = { full: 'twoThirds', twoThirds: 'half', half: 'third', third: 'full' }
const TONE_ROW: Record<Tone, string> = { bad: 'bg-rose-50/80', warn: 'bg-amber-50/80', good: 'bg-emerald-50/60', neutral: '' }
const TONE_TEXT: Record<Tone, string> = { bad: 'text-rose-600', warn: 'text-amber-600', good: 'text-emerald-600', neutral: 'text-slate-900' }
const PALETTE = ['#6366f1', '#10b981', '#f59e0b', '#f43f5e', '#0ea5e9', '#8b5cf6', '#64748b', '#14b8a6']

/** Loose equality for design conditions: "No" matches false, "6045" matches 6045 */
export function matches(v: unknown, want: Cell): boolean {
  if (v === undefined) return false
  const norm = (x: unknown) => {
    if (typeof x === 'boolean') return x ? 'yes' : 'no'
    if (x === null || x === undefined) return ''
    const s = String(x).trim().toLowerCase()
    if (s === 'true') return 'yes'
    if (s === 'false') return 'no'
    return s
  }
  if (Array.isArray(v)) return v.some((x) => norm(x) === norm(want))
  const a = norm(v), b = norm(want)
  if (a === b) return true
  const na = toNumber(a), nb = toNumber(b)
  return na !== null && nb !== null && na === nb
}

function figureText(f: Figure, v: Value | undefined): string | undefined {
  if (!v) return undefined
  if (v.kind === 'record') {
    const field = v.fields.find((x) => x.key === f.column) ?? v.fields[0]
    const x = field ? v.values[field.key] : undefined
    return Array.isArray(x) ? x.join(', ') : cellText(x ?? null, field?.type)
  }
  if (v.kind === 'files') return String(v.files.length)
  if (v.kind !== 'table') return undefined
  const rows = f.where ? v.rows.filter((r) => matches(r[f.where!.column], f.where!.equals)) : v.rows
  const col = v.columns.find((c) => c.key === f.column)
  if (f.agg === 'count') return rows.length.toLocaleString('en-US')
  if (f.agg === 'value') return cellText((rows[0]?.[f.column ?? ''] as Cell) ?? null, col?.type)
  const nums = rows.map((r) => toNumber(r[f.column ?? ''])).filter((n): n is number => n !== null)
  if (!nums.length) return '—'
  const n = f.agg === 'sum' ? nums.reduce((a, b) => a + b, 0) : f.agg === 'average' ? nums.reduce((a, b) => a + b, 0) / nums.length : f.agg === 'min' ? Math.min(...nums) : Math.max(...nums)
  return cellText(Math.round(n * 100) / 100, col?.type === 'number' && !Number.isInteger(n) ? 'money' : col?.type)
}

function groups(v: Extract<Value, { kind: 'table' }>, by: string, sum?: string): { label: string; n: number }[] {
  const m = new Map<string, number>()
  for (const r of v.rows) {
    const raw = r[by]
    const label = typeof raw === 'boolean' ? (raw ? 'Yes' : 'No') : raw === null || raw === undefined || raw === '' ? '(blank)' : String(raw)
    m.set(label, (m.get(label) ?? 0) + (sum ? toNumber(r[sum]) ?? 0 : 1))
  }
  return [...m.entries()].map(([label, n]) => ({ label, n })).sort((a, b) => b.n - a.n).slice(0, 8)
}

/** Yes and agreed read green, No and exceptions red; other groups take the palette */
const colorOf = (label: string, i: number) => (/^(yes|true|agreed?|ok|pass(ed)?)$/i.test(label) ? '#10b981' : /^(no|false|exceptions?|fail(ed)?)$/i.test(label) ? '#f43f5e' : PALETTE[i % PALETTE.length])

function Chart({ s, v, accent }: { s: Section; v: Extract<Value, { kind: 'table' }>; accent: string }) {
  const g = groups(v, s.chart!.by, s.chart!.sum)
  const total = g.reduce((a, b) => a + b.n, 0) || 1
  const fmt = (n: number) => (s.chart!.sum ? n.toLocaleString('en-US', { maximumFractionDigits: 2 }) : n.toLocaleString('en-US'))
  if (!g.length) return <p className="text-[12.5px] italic text-slate-400">Nothing to chart.</p>
  if (s.chart!.kind === 'donut') {
    let acc = 0
    const stops = g.map((x, i) => { const a = acc; acc += (x.n / total) * 360; return `${colorOf(x.label, i)} ${a}deg ${acc}deg` }).join(', ')
    return (
      <div className="flex flex-wrap items-center gap-5">
        <div className="relative h-28 w-28 shrink-0 rounded-full" style={{ background: `conic-gradient(${stops})` }}><div className="absolute inset-[22%] rounded-full bg-white" /></div>
        <ul className="min-w-0 flex-1 space-y-1 text-[12px]">{g.map((x, i) => <li key={x.label} className="flex items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: colorOf(x.label, i) }} /><span className="min-w-0 flex-1 truncate text-slate-700">{x.label}</span><span className="tabular-nums text-slate-500">{fmt(x.n)}</span></li>)}</ul>
      </div>
    )
  }
  const max = Math.max(...g.map((x) => x.n)) || 1
  return (
    <ul className="space-y-1.5 text-[12px]">
      {g.map((x) => (
        <li key={x.label} className="grid grid-cols-[minmax(60px,30%)_1fr_auto] items-center gap-2">
          <span className="truncate text-slate-600">{x.label}</span>
          <span className="h-3 rounded bg-slate-100"><span className="block h-3 rounded" style={{ width: `${Math.max(3, (x.n / max) * 100)}%`, background: /^(yes|true|no|false)$/i.test(x.label) ? colorOf(x.label, 0) : accent }} /></span>
          <span className="tabular-nums text-slate-600">{fmt(x.n)}</span>
        </li>
      ))}
    </ul>
  )
}

const Bar = ({ w = 'w-full', h = 'h-2.5' }: { w?: string; h?: string }) => <span className={`block rounded bg-slate-200/80 ${w} ${h}`} />

/** What a section will look like before the run reaches it */
function Outline({ s, shape, fields }: { s: Section; shape?: Shape; fields?: Field[] }) {
  const cols = (s.columns?.length ? s.columns.map((k) => fields?.find((f) => f.key === k)?.label ?? k) : (fields ?? []).map((f) => f.label)).slice(0, 7)
  switch (s.type) {
    case 'figures':
      return <div className="grid grid-cols-[repeat(auto-fit,minmax(130px,1fr))] gap-3">{s.figures!.map((f, i) => <div key={i} className="rounded-xl bg-slate-50 p-3 ring-1 ring-slate-200"><div className="text-[11.5px] text-slate-500">{f.label}</div><div className="mt-1 text-[20px] font-semibold text-slate-300">—</div></div>)}</div>
    case 'table':
      return (
        <div className="overflow-hidden rounded-xl ring-1 ring-slate-200">
          <div className="flex gap-3 bg-slate-50 px-3 py-2 text-[11.5px] font-semibold text-slate-500">{cols.length ? cols.map((c) => <span key={c} className="min-w-0 flex-1 truncate">{c}</span>) : <span>{shape?.dynamic ?? 'Columns from the run'}</span>}</div>
          {[0, 1, 2].map((i) => <div key={i} className="flex gap-3 border-t border-slate-100 px-3 py-2.5">{(cols.length ? cols : ['', '', '']).map((_, j) => <span key={j} className="min-w-0 flex-1"><Bar w={j % 2 ? 'w-2/3' : 'w-4/5'} /></span>)}</div>)}
        </div>
      )
    case 'chart':
      return <div className="space-y-2">{['w-4/5', 'w-1/2', 'w-1/3'].map((w) => <div key={w} className="grid grid-cols-[30%_1fr] items-center gap-2"><Bar w="w-2/3" /><Bar w={w} h="h-3" /></div>)}</div>
    case 'record':
      return <dl className="grid grid-cols-[minmax(110px,max-content)_1fr] gap-x-4 gap-y-2 text-[12.5px]">{(fields?.length ? fields.map((f) => f.label) : ['', '']).map((l, i) => <div key={i} className="contents"><dt className="text-slate-500">{l || <Bar w="w-20" />}</dt><dd><Bar w="w-1/2" /></dd></div>)}</dl>
    case 'files':
      return <div className="flex gap-2">{[0, 1].map((i) => <span key={i} className="h-7 w-36 rounded-lg bg-slate-100 ring-1 ring-slate-200" />)}</div>
    case 'document':
      return <div className="space-y-2 rounded-xl bg-white p-4 ring-1 ring-slate-200"><Bar w="w-1/3" h="h-3.5" />{['w-full', 'w-11/12', 'w-4/5', 'w-full', 'w-2/3'].map((w, i) => <Bar key={i} w={w} />)}</div>
    default:
      return null
  }
}

export interface SectionCtx {
  value: (name: string) => Value | undefined
  /** Where a value comes from, for the outline */
  shapeOf: (name: string) => { title: string; shape: Shape } | undefined
  action: (s: Section) => ReactNode
  onShow: ShowSource
  onOpenFile: (f: FileRef) => void
  accent: AppDesign['accent']
  /** Show outlines for everything: no run yet */
  outline: boolean
  adjust?: { first: boolean; last: boolean; onMove: (d: -1 | 1) => void; onWidth: (w: SectionWidth) => void; onRemove: () => void }
}

export function SectionView({ s, ctx }: { s: Section; ctx: SectionCtx }) {
  const v = s.from ? ctx.value(s.from) : undefined
  const src = s.from ? ctx.shapeOf(s.from) : undefined
  const figureVals = s.type === 'figures' ? s.figures!.map((f) => figureText(f, ctx.value(f.from))) : []
  const waiting = s.type === 'figures' ? figureVals.every((x) => x === undefined) : s.from ? !v : false
  const a = ACCENT[ctx.accent]
  let body: ReactNode
  if (s.type === 'text') body = <div className="text-[13px] leading-relaxed text-slate-700"><Markdown text={s.text ?? ''} /></div>
  else if (s.type === 'action') body = ctx.action(s)
  else if (waiting) body = <Outline s={s} shape={src?.shape} fields={src?.shape.fields} />
  else if (s.type === 'figures') body = (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(130px,1fr))] gap-3">
      {s.figures!.map((f, i) => (
        <div key={i} className="rounded-xl bg-white p-3 ring-1 ring-slate-200">
          <div className="text-[11.5px] text-slate-500">{f.label}</div>
          <div className={`mt-1 break-words text-[21px] font-semibold leading-tight tabular-nums ${figureVals[i] === undefined ? 'text-slate-300' : TONE_TEXT[f.tone ?? 'neutral']}`}>{figureVals[i] ?? '—'}</div>
        </div>
      ))}
    </div>
  )
  else if (s.type === 'table' && v?.kind === 'table') {
    const shown = s.filter ? { ...v, rows: v.rows.filter((r) => matches(r[s.filter!.column], s.filter!.equals)) } : v
    const rowClass = s.tones?.length ? (r: Row) => { const t = s.tones!.find((t) => matches(r[t.column], t.equals)); return t ? TONE_ROW[t.tone] : '' } : undefined
    body = shown.rows.length ? <TableView value={shown} onShow={ctx.onShow} columns={s.columns} rowClass={rowClass} /> : <p className="text-[12.5px] italic text-slate-400">{s.filter ? 'None.' : 'No rows.'}</p>
  } else if (s.type === 'chart' && v?.kind === 'table') body = <Chart s={s} v={v} accent={a.bar} />
  else if (s.type === 'files' && v) body = v.kind === 'files' ? <div className="flex flex-wrap gap-1.5">{v.files.map((f) => <FileChip key={f.id} f={f} onOpen={ctx.onOpenFile} />)}</div> : <ValueView value={v} onShow={ctx.onShow} onOpenFile={ctx.onOpenFile} />
  else if (v) body = <ValueView value={v} onShow={ctx.onShow} onOpenFile={ctx.onOpenFile} />
  const adj = ctx.adjust
  return (
    <section className={`group relative col-span-12 ${SPAN[s.width]} rounded-2xl bg-white p-4 shadow-card ring-1 ${adj ? 'ring-2 ring-dashed ring-indigo-300' : 'ring-slate-200'}`} data-section={s.type}>
      {(s.title || (waiting && src)) && (
        <header className="mb-3 flex items-baseline gap-2">
          {s.title && <h3 className="text-[13.5px] font-semibold text-slate-900">{s.title}</h3>}
          {waiting && src && <span className="ml-auto text-[11px] text-slate-400">{ctx.outline ? `From “${src.title}”` : `Shows once “${src.title}” is done`}</span>}
        </header>
      )}
      {body}
      {adj && (
        <div className="absolute -top-3 right-3 flex items-center gap-0.5 rounded-lg bg-white p-0.5 text-slate-500 shadow-pop ring-1 ring-slate-200" data-testid="adjust-bar">
          <button disabled={adj.first} onClick={adj.onMove.bind(null, -1)} className="rounded-md p-1 hover:bg-slate-100 disabled:opacity-30" title="Move earlier"><ArrowUp size={13} /></button>
          <button disabled={adj.last} onClick={adj.onMove.bind(null, 1)} className="rounded-md p-1 hover:bg-slate-100 disabled:opacity-30" title="Move later"><ArrowDown size={13} /></button>
          <button onClick={() => adj.onWidth(WIDTH_NEXT[s.width])} className="flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium hover:bg-slate-100" title="Change width"><Columns2 size={13} /> {WIDTH_NAME[s.width]}</button>
          {s.type !== 'action' && <button onClick={adj.onRemove} className="rounded-md p-1 hover:bg-rose-50 hover:text-rose-600" title="Remove"><Trash2 size={13} /></button>}
        </div>
      )}
    </section>
  )
}
