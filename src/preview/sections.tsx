import { useState, type ReactNode } from 'react'
import { AlertTriangle, Check, CheckCircle2, Circle, FileWarning, MinusCircle, PenLine, Sparkles, XCircle } from 'lucide-react'
import type { SpecPage, SpecWorkflow } from '../build/spec'
import type { Section, SectionWidth, ValueRef } from '../build/sections'
import type { Column, Item } from '../build/sampleData'
import { decisionText, metaFor } from '../build/sampleData'
import { useApp, type WfState } from './state'
import { Btn, DocumentViewer, ItemActions, ItemsTable, OutputsPage, PageHeader, ReviewPage, SourceNote, StatusBadge, UploadPage } from './pages'
import { EvidenceDock, TracedValue } from './EvidenceViewer'

/* ------------------------------ values ------------------------------ */

/** Parses "$1,234.50", "(145.00)", "-3,980" → number */
export function toNumber(v: unknown): number | null {
  if (typeof v === 'number') return v
  if (typeof v !== 'string') return null
  const t = v.trim()
  const neg = /^\(.*\)$/.test(t) || /^-/.test(t.replace(/^[^\d(-]*/, ''))
  const n = parseFloat(t.replace(/[^\d.]/g, ''))
  if (Number.isNaN(n)) return null
  return neg ? -n : n
}

const money = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/**
 * Shows a reported figure for what it is: money with 2 decimals, a count as a whole
 * number, a percentage, or text as reported. Without a format, a whole number with no
 * currency sign or decimals reads as a count ("40", not "40.00").
 */
export function formatFigure(raw: string, format?: ValueRef['format']): { text: string; num: number | null } {
  const n = toNumber(raw)
  const numeric = n !== null && /\d/.test(raw) && !/[a-z]{3,}/i.test(raw)
  if (format === 'text' || !numeric) return { text: raw, num: n }
  if (format === 'percent') return { text: `${raw.includes('%') ? raw.replace(/\s*%/, '') : n!.toLocaleString('en-US', { maximumFractionDigits: 2 })}%`, num: n }
  const looksCount = !/[.$€£¥]/.test(raw) && Number.isInteger(n)
  if (format === 'number' || (!format && looksCount)) return { text: n!.toLocaleString('en-US', { maximumFractionDigits: 2 }), num: n }
  return { text: money(n!), num: n }
}

/**
 * Totals a numeric column, counting each source record once: one claim that breaks two
 * rules gives two results but is still one amount. Results are the same record when
 * they cite the same location and amount.
 */
export function sumOnce(items: Item[], column: string): number {
  const seen = new Set<string>()
  let t = 0
  for (const i of items) {
    const n = toNumber(i.cols?.[column])
    if (n === null) continue
    const key = i.location ? `${i.location.trim().toLowerCase()}|${n}` : `${i.id}`
    if (seen.has(key)) continue
    seen.add(key)
    t += Math.abs(n)
  }
  return t
}

/** How a column's values read: as its Process block defines it (text when it doesn't say). */
export function columnFormat(col: Column): NonNullable<Column['format']> {
  return col.format ?? 'text'
}

/** "$1,234.50" for money, "1,234" for numbers, "12%" for percentages, text as reported. */
export function formatValue(raw: unknown, format: Column['format'], currency = ''): string {
  const t = raw === undefined || raw === null ? '' : String(raw)
  if (!t.trim() || !format || format === 'text') return t
  const n = toNumber(t)
  if (n === null || !/\d/.test(t) || /[a-z]{3,}/i.test(t)) return t
  if (format === 'percent') return t.includes('%') ? t : `${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}%`
  if (format === 'number') return n.toLocaleString('en-US', { maximumFractionDigits: 2 })
  return `${n < 0 ? '-' : ''}${currency}${money(Math.abs(n))}`
}

/**
 * The subtotal of a group of rows: the first shown column the Process block marks as
 * adding up, in its format. Null when none does, or no row in the group has a value.
 */
export function groupTotal(cols: Column[], items: Item[], currency = ''): { label: string; text: string } | null {
  for (const c of cols) {
    if (c.total !== true) continue
    if (!items.some((i) => toNumber(i.cols?.[c.key]) !== null)) continue
    const n = sumOnce(items, c.key)
    return { label: c.label, text: formatValue(String(n), c.format === 'money' ? 'money' : 'number', currency) }
  }
  return null
}

function figuresOf(wf: SpecWorkflow, s: WfState): Record<string, string> {
  return s.source === 'files' ? (s.figures ?? {}) : { ...(wf.design?.sampleFigures ?? {}), ...(s.figures ?? {}) }
}

/** Resolves a value: counts and sums from the results, or a figure Claude reported. */
function resolve(v: ValueRef, wf: SpecWorkflow, s: WfState): { text: string; num: number | null } {
  const items = s.items.filter((i) => !v.category || i.category === v.category)
  switch (v.source) {
    case 'count':
      return { text: String(items.length), num: items.length }
    case 'open':
    case 'approved':
    case 'dismissed': {
      const n = items.filter((i) => i.status === v.source).length
      return { text: String(n), num: n }
    }
    case 'files':
      return { text: String(s.files.length), num: s.files.length }
    case 'sum': {
      const n = sumOnce(items.filter((i) => i.status !== 'dismissed'), v.column ?? '')
      const col = wf.design?.columns.find((c) => c.key === v.column)
      return { text: formatValue(String(n), col?.format === 'number' ? 'number' : 'money', wf.design?.currency), num: n }
    }
    case 'figure': {
      const raw = figuresOf(wf, s)[v.figure ?? '']
      if (raw === undefined || raw === '') return { text: '—', num: null }
      const spec = wf.design?.figureSpecs?.find((f) => f.key === v.figure)
      const format = v.format ?? (spec ? (spec.type === 'date' ? 'text' : spec.type) : undefined)
      const r = formatFigure(raw, format)
      return format === 'money' && wf.design?.currency && r.num !== null ? { ...r, text: formatValue(raw, 'money', wf.design.currency) } : r
    }
  }
}

/* ------------------------------ layout ------------------------------ */

const widthClass: Record<SectionWidth, string> = {
  full: 'lg:col-span-12',
  twoThirds: 'lg:col-span-8',
  half: 'lg:col-span-6',
  third: 'lg:col-span-4',
}

const NEEDS_RESULTS = new Set(['stats', 'reconciliation', 'findings', 'table', 'records', 'comparison', 'document', 'chart', 'checklist', 'decision', 'missing'])

/** A page Claude composed from sections. */
export function ComposedPage({ page, wf }: { page: SpecPage; wf: SpecWorkflow }) {
  const { state, go } = useApp()
  const s = state[wf.id]
  const sections = page.sections ?? []
  const hasResults = sections.some((x) => NEEDS_RESULTS.has(x.type))
  const uploadPage = wf.pages.find((p) => p.sections?.some((x) => x.type === 'upload'))
  return (
    <div>
      <PageHeader title={page.name} description={page.intro || page.description} />
      {hasResults && <SourceNote wf={wf} />}
      <div className="grid grid-cols-12 gap-4">
        {sections.map((sec, i) => (
          <div key={i} className={`col-span-12 min-w-0 ${widthClass[sec.width ?? (sec.type === 'stats' || sec.type === 'upload' ? 'full' : 'full')]}`}>
            {NEEDS_RESULTS.has(sec.type) && s.status !== 'done' ? (
              <Card title={sec.title ?? defaultTitle(sec)}>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-slate-500">
                  <span>{s.status === 'running' ? 'Processing…' : 'Appears after the workflow runs.'}</span>
                  {uploadPage && uploadPage.id !== page.id && s.status !== 'running' && (
                    <Btn small onClick={() => go({ kind: 'page', pageId: uploadPage.id })}>
                      Add files and run
                    </Btn>
                  )}
                </div>
              </Card>
            ) : (
              <SectionView sec={sec} wf={wf} page={page} sectionKey={`${page.id}#${i}`} />
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

function defaultTitle(sec: Section): string {
  const t: Record<string, string> = {
    stats: 'Summary',
    findings: 'Results',
    table: 'Results',
    records: 'Records',
    comparison: 'Comparison',
    document: 'Document',
    decision: 'Decision',
    missing: 'Documents',
    outputs: 'Outputs',
    signoff: 'Sign-off',
  }
  return t[sec.type] ?? ''
}

function Card({ title, children, actions }: { title?: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="h-full rounded-2xl border border-slate-200 bg-white p-4 md:p-5">
      {(title || actions) && (
        <div className="mb-3 flex items-center gap-2">
          {title && <h2 className="flex-1 text-[14px] font-semibold text-slate-800">{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  )
}

function SectionView({ sec, wf, page, sectionKey }: { sec: Section; wf: SpecWorkflow; page: SpecPage; sectionKey: string }) {
  const app = useApp()
  const s = app.state[wf.id]
  const accent = app.spec.accent
  switch (sec.type) {
    case 'upload':
      return <UploadPage wf={wf} bare />

    case 'stats':
      return (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {sec.values.map((v, i) => {
            const r = resolve(v, wf, s)
            return (
              <div key={i} className="rounded-2xl border border-slate-200 bg-white p-4">
                <div className="text-[12px] font-medium text-slate-500">{v.label}</div>
                <div className="mt-1 truncate text-[22px] font-semibold tracking-tight text-slate-900 tabular-nums">{r.text}</div>
              </div>
            )
          })}
        </div>
      )

    case 'reconciliation': {
      let running: number | null = null
      const rows = sec.lines.map((l) => {
        const r = resolve(l, wf, s)
        let shown = r.num
        if (l.sign === 'total') shown = running
        else if (l.sign === 'add') running = (running ?? 0) + Math.abs(r.num ?? 0)
        else if (l.sign === 'less') running = (running ?? 0) - Math.abs(r.num ?? 0)
        else running = r.num
        return { l, r, shown }
      })
      const last = rows[rows.length - 1]
      const balanced = sec.expectZero && last?.l.sign === 'total' && last.shown !== null ? Math.abs(last.shown) < 0.005 : undefined
      return (
        <Card
          title={sec.title}
          actions={
            balanced === undefined ? undefined : balanced ? (
              <span className="flex items-center gap-1 rounded-full bg-green-50 px-2 py-0.5 text-[11.5px] font-semibold text-green-700">
                <CheckCircle2 size={12} /> Reconciled
              </span>
            ) : (
              <span className="flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-[11.5px] font-semibold text-red-700">
                <AlertTriangle size={12} /> Unreconciled difference
              </span>
            )
          }
        >
          <table className="w-full text-[13px]">
            <tbody>
              {rows.map(({ l, r, shown }, i) => {
                const total = l.sign === 'total'
                const value = total ? (shown === null ? '—' : money(shown)) : l.sign === 'less' ? (r.num === null ? r.text : `(${money(Math.abs(r.num))})`) : r.text
                return (
                  <tr key={i} className={total ? 'border-t border-slate-300 font-semibold' : ''}>
                    <td className={`py-1.5 pr-3 ${l.sign === 'add' || l.sign === 'less' ? 'pl-4 text-slate-600' : 'text-slate-800'}`}>
                      {l.sign === 'add' ? 'Add: ' : l.sign === 'less' ? 'Less: ' : ''}
                      {l.label}
                    </td>
                    <td className={`whitespace-nowrap py-1.5 text-right tabular-nums ${total && balanced === false && i === rows.length - 1 ? 'text-red-700' : 'text-slate-900'}`}>{value}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </Card>
      )
    }

    case 'findings':
      return (
        <Card title={sec.title ?? defaultTitle(sec)}>
          <ReviewPage wf={wf} page={page} bare categories={sec.categories} />
        </Card>
      )

    case 'table': {
      const items = s.items.filter((i) => !sec.categories?.length || sec.categories.includes(i.category))
      return (
        <div>
          {sec.title && <h2 className="mb-2 text-[14px] font-semibold text-slate-800">{sec.title}</h2>}
          <ItemsTable wf={wf} page={page} items={items} columnKeys={sec.columns} groupBy={sec.groupBy} />
        </div>
      )
    }

    case 'records':
      return <RecordsSection wf={wf} page={page} title={sec.title} fields={sec.fields} />

    case 'comparison':
      return (
        <Card title={sec.title ?? defaultTitle(sec)}>
          <div className="space-y-2">
            {s.items.map((it) => (
              <div key={it.id} className="rounded-xl border border-slate-200 p-3">
                <div className="flex items-center gap-2">
                  <span className="flex-1 text-[13px] font-semibold text-slate-800">{it.title}</span>
                  <StatusBadge wf={wf} it={it} />
                </div>
                <div className="mt-2 grid gap-2 md:grid-cols-2">
                  {(
                    [
                      [sec.leftLabel, sec.leftColumn],
                      [sec.rightLabel, sec.rightColumn],
                    ] as const
                  ).map(([label, key], j) => (
                    <div key={j} className={`rounded-lg p-2.5 text-[12.5px] ${j === 0 ? 'bg-slate-50' : 'bg-amber-50/60'}`}>
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{label}</div>
                      <div className="mt-0.5 whitespace-pre-wrap text-slate-800">
                        <TracedValue wf={wf} it={it} field={key}>{it.cols?.[key] === undefined || it.cols?.[key] === '' ? '—' : String(it.cols?.[key])}</TracedValue>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="mt-2">
                  <ItemActions it={it} wf={wf} page={page} />
                </div>
              </div>
            ))}
          </div>
        </Card>
      )

    case 'document':
      if (metaFor(wf).columns.some((c) => c.traced) || s.items.some((i) => i.sources))
        return (
          <div className="md:sticky md:top-0">
            {app.evidence?.wfId === wf.id ? (
              <EvidenceDock wf={wf} inline />
            ) : (
              <Card title={sec.title ?? 'Source document'}>
                <p className="rounded-xl bg-slate-50 px-4 py-8 text-center text-[12.5px] text-slate-500">Click a value marked with a tick to see the document it came from, with the value highlighted.</p>
              </Card>
            )}
          </div>
        )
      return (
        <Card title={sec.title ?? (s.docPreview?.name ?? 'Document')}>
          <div className="h-[460px] overflow-auto rounded-xl bg-slate-100 p-3">
            <DocumentViewer wf={wf} items={s.items} onPick={() => {}} dom={s.source === 'files' || wf.design ? 'generic' : wf.domain} doc={s.docPreview} />
          </div>
        </Card>
      )

    case 'chart': {
      const groups = new Map<string, number>()
      for (const it of s.items) {
        if (sec.measure && it.status === 'dismissed') continue
        const key = sec.groupBy === 'severity' ? it.severity : sec.groupBy === 'status' ? decisionText(wf, it) : it.category
        const add = sec.measure ? Math.abs(toNumber(it.cols?.[sec.measure.column]) ?? 0) : 1
        groups.set(key, (groups.get(key) ?? 0) + add)
      }
      const rows = [...groups.entries()].sort((a, b) => b[1] - a[1])
      const max = Math.max(...rows.map((r) => r[1]), 1)
      return (
        <Card title={sec.title}>
          <div className="space-y-2.5">
            {rows.map(([k, v]) => (
              <div key={k} title={`${k}: ${v}`}>
                <div className="mb-1 flex justify-between gap-3 text-[12px]">
                  <span className="truncate text-slate-600">{k}</span>
                  <span className="shrink-0 tabular-nums text-slate-500">{sec.measure ? formatValue(String(v), wf.design?.columns.find((c) => c.key === sec.measure!.column)?.format === 'number' ? 'number' : 'money', wf.design?.currency) : v}</span>
                </div>
                <div className="h-2.5 rounded-full bg-slate-100">
                  <div className="h-full rounded-full" style={{ width: `${(v / max) * 100}%`, background: accent }} />
                </div>
              </div>
            ))}
            {!rows.length && <div className="text-[12.5px] text-slate-500">No results.</div>}
          </div>
        </Card>
      )
    }

    case 'checklist': {
      const figs = figuresOf(wf, s)
      return (
        <Card title={sec.title}>
          <ul className="space-y-1.5">
            {sec.entries.map((e, i) => {
              const v = e.figure ? figs[e.figure] : undefined
              const t = (v ?? '').toLowerCase()
              const icon = !v ? (
                <Circle size={15} className="text-slate-300" />
              ) : /^(pass|ok|yes|agreed|done|complete)/.test(t) ? (
                <CheckCircle2 size={15} className="text-green-600" />
              ) : /^(fail|exception|no\b|not agreed|error)/.test(t) ? (
                <XCircle size={15} className="text-red-600" />
              ) : /^n\/?a/.test(t) ? (
                <MinusCircle size={15} className="text-slate-400" />
              ) : (
                <AlertTriangle size={15} className="text-amber-600" />
              )
              return (
                <li key={i} className="flex items-start gap-2.5 text-[13px]">
                  <span className="mt-0.5 shrink-0">{icon}</span>
                  <span className="min-w-0 flex-1 text-slate-700">{e.label}</span>
                  {v && <span className="max-w-[45%] shrink-0 text-right text-[12px] text-slate-500">{v}</span>}
                </li>
              )
            })}
          </ul>
        </Card>
      )
    }

    case 'decision':
      return (
        <Card title={sec.title ?? 'Decision'}>
          {wf.decisions.length === 0 ? (
            <div className="text-[12.5px] text-slate-500">This workflow has no decisions.</div>
          ) : (
            <div className="flex items-start gap-2 text-[13px] text-slate-700">
              <Sparkles size={15} className="mt-0.5 shrink-0" style={{ color: accent }} />
              <span>{s.decisionPath ? (s.source === 'files' ? s.decisionPath : `${wf.decisions[0].block.name}: ${s.decisionPath} (sample rule)`) : 'Not evaluated yet.'}</span>
            </div>
          )}
        </Card>
      )

    case 'missing':
      return (
        <Card title={sec.title ?? 'Documents'}>
          <ul className="space-y-1.5 text-[13px]">
            {wf.inputs.map((d) => {
              const miss = s.missing?.some((m) => m.toLowerCase().includes(d.name.toLowerCase()) || d.name.toLowerCase().includes(m.toLowerCase()))
              return (
                <li key={d.id} className="flex items-center gap-2">
                  {miss ? <FileWarning size={15} className="text-amber-600" /> : <Check size={15} className={s.source === 'files' ? 'text-green-600' : 'text-slate-300'} />}
                  <span className="flex-1 text-slate-700">{d.name}</span>
                  <span className="text-[12px] text-slate-500">{miss ? 'Not provided' : s.source === 'files' ? 'Provided' : 'Sample'}</span>
                </li>
              )
            })}
            {s.missing
              ?.filter((m) => !wf.inputs.some((d) => m.toLowerCase().includes(d.name.toLowerCase()) || d.name.toLowerCase().includes(m.toLowerCase())))
              .map((m) => (
                <li key={m} className="flex items-center gap-2">
                  <FileWarning size={15} className="text-amber-600" />
                  <span className="flex-1 text-slate-700">{m}</span>
                  <span className="text-[12px] text-slate-500">Not provided</span>
                </li>
              ))}
          </ul>
        </Card>
      )

    case 'outputs':
      return (
        <Card title={sec.title ?? 'Outputs'}>
          <OutputsPage wf={wf} bare />
        </Card>
      )

    case 'signoff':
      return <SignoffSection wf={wf} title={sec.title} roles={sec.roles} sectionKey={sectionKey} />

    case 'text':
      return (
        <Card title={sec.title}>
          <TextBody body={sec.body} wf={wf} />
        </Card>
      )
  }
}

function RecordsSection({ wf, page, title, fields }: { wf: SpecWorkflow; page: SpecPage; title?: string; fields?: string[] }) {
  const { state, editItem } = useApp()
  const s = state[wf.id]
  const cols = metaFor(wf).columns
  const shown = fields?.length ? cols.filter((c) => fields.includes(c.key)) : cols
  return (
    <div>
      {title && <h2 className="mb-2 text-[14px] font-semibold text-slate-800">{title}</h2>}
      <div className="grid gap-3 md:grid-cols-2">
        {s.items.map((it) => (
          <div key={it.id} className="rounded-2xl border border-slate-200 bg-white p-4">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <div className="text-[13.5px] font-semibold text-slate-800">{it.title}</div>
                <div className="text-[11.5px] text-slate-400">{it.location}</div>
              </div>
              <StatusBadge wf={wf} it={it} />
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              {shown.map((c) => (
                <label key={c.key} className="block">
                  <span className="flex items-center gap-1 text-[11px] font-medium text-slate-500">
                    {c.label}
                    {it.sources?.[c.key] && (
                      <span className="ml-auto text-[10.5px]">
                        <TracedValue wf={wf} it={it} field={c.key}>source</TracedValue>
                      </span>
                    )}
                  </span>
                  <input
                    defaultValue={String(it.cols?.[c.key] ?? '')}
                    onBlur={(e) => e.target.value !== String(it.cols?.[c.key] ?? '') && editItem(wf.id, it.id, { cols: { ...(it.cols ?? {}), [c.key]: e.target.value } })}
                    className={`mt-0.5 w-full rounded-lg border border-slate-200 px-2 py-1.5 text-[12.5px] focus:outline-none focus:ring-2 ${c.align === 'right' ? 'text-right tabular-nums' : ''}`}
                  />
                </label>
              ))}
            </div>
            {it.detail && <p className="mt-2 text-[12px] text-slate-500">{it.detail}</p>}
            <div className="mt-2">
              <ItemActions it={it} wf={wf} page={page} />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function SignoffSection({ wf, title, roles, sectionKey }: { wf: SpecWorkflow; title?: string; roles: string[]; sectionKey: string }) {
  const { state, setUi } = useApp()
  const s = state[wf.id]
  const saved = (s.ui?.[sectionKey] ?? {}) as Record<string, { name: string; at: number }>
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const open = s.items.filter((i) => i.status === 'open').length
  return (
    <Card title={title ?? 'Sign-off'}>
      {open > 0 && <div className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-[12px] text-amber-800">{open} result(s) still open: resolve them before signing off.</div>}
      <div className="space-y-3">
        {roles.map((role) => {
          const done = saved[role]
          return (
            <div key={role} className="flex flex-wrap items-center gap-2">
              <span className="w-28 shrink-0 text-[12.5px] font-medium text-slate-600">{role}</span>
              {done ? (
                <>
                  <span className="flex items-center gap-1.5 text-[13px] text-slate-800">
                    <PenLine size={14} className="text-green-600" /> {done.name}
                  </span>
                  <span className="text-[12px] text-slate-400">{new Date(done.at).toLocaleString()}</span>
                  <button className="ml-auto text-[12px] text-slate-500 hover:underline" onClick={() => setUi(wf.id, sectionKey, { ...saved, [role]: undefined })}>
                    Remove
                  </button>
                </>
              ) : (
                <>
                  <input
                    value={drafts[role] ?? ''}
                    onChange={(e) => setDrafts((d) => ({ ...d, [role]: e.target.value }))}
                    placeholder="Name"
                    className="min-w-0 flex-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[13px] focus:outline-none focus:ring-2"
                  />
                  <Btn small primary disabled={!drafts[role]?.trim() || s.status !== 'done'} onClick={() => setUi(wf.id, sectionKey, { ...saved, [role]: { name: drafts[role].trim(), at: Date.now() } })}>
                    Sign
                  </Btn>
                </>
              )}
            </div>
          )
        })}
      </div>
    </Card>
  )
}

/** Claude-written display text: paragraphs, **bold**, "- " bullets, {{figure:key}} and count placeholders. */
function TextBody({ body, wf }: { body: string; wf: SpecWorkflow }) {
  const { state } = useApp()
  const s = state[wf.id]
  const figs = figuresOf(wf, s)
  const fill = (t: string) =>
    t
      .replace(/\{\{figure:([\w.-]+)\}\}/g, (_, k) => (figs[k] ? formatFigure(figs[k]).text : '—'))
      .replace(/\{\{count\}\}/g, String(s.items.length))
      .replace(/\{\{open\}\}/g, String(s.items.filter((i) => i.status === 'open').length))
      .replace(/\{\{approved\}\}/g, String(s.items.filter((i) => i.status === 'approved').length))
      .replace(/\{\{rejected\}\}/g, String(s.items.filter((i) => i.status === 'dismissed').length))
      // "7 breach(es)" written for any count: say it properly
      .replace(/\b(\d[\d,]*) (\w+)\((e?s)\)/g, (_, n, w, suf) => `${n} ${n === '1' ? w : w + suf}`)
  const inline = (t: string) =>
    fill(t)
      .split(/(\*\*[^*]+\*\*)/g)
      .map((seg, j) => (seg.startsWith('**') && seg.endsWith('**') ? <strong key={j} className="font-semibold text-slate-900">{seg.slice(2, -2)}</strong> : <span key={j}>{seg}</span>))
  const lines = body.split('\n')
  return (
    <div className="space-y-1.5 text-[13px] leading-relaxed text-slate-600">
      {lines.map((l, i) =>
        /^\s*[-•]\s+/.test(l) ? (
          <div key={i} className="flex gap-2 pl-1">
            <span className="mt-[8px] h-1 w-1 shrink-0 rounded-full bg-slate-400" />
            <span>{inline(l.replace(/^\s*[-•]\s+/, ''))}</span>
          </div>
        ) : l.trim() ? (
          <p key={i}>{inline(l)}</p>
        ) : null,
      )}
    </div>
  )
}
