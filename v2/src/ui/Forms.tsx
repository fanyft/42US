import { useMemo, useState } from 'react'
import { Check, Loader2, Send, Upload, X } from 'lucide-react'
import type { Answer, Cell, FileRef, PersonField, Project, Run, Spec, Value } from '../model'
import { putFile } from '../lib/store'
import { TableView, type ShowSource } from './Values'
import { valueNames } from '../engine/graph'

/** The value a block can see under a name, at a place in the run */
export function valueAt(project: Project, run: Run, name: string, path: number[]): Value | undefined {
  const names = valueNames(project)
  const id = [...names.entries()].find(([, n]) => n === name)?.[0]
  if (id) {
    for (let n = path.length; n >= 0; n--) {
      const k = n ? `${id}@${path.slice(0, n).join('.')}` : id
      const s = run.steps[k]
      if (s?.value) return s.value
    }
  }
  return undefined
}

const btn = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12.5px] font-semibold disabled:opacity-40'
const primary = `${btn} bg-indigo-600 text-white hover:bg-indigo-700`
const input = 'w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[13px] outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100'

export function DataForm({ spec, answer, onAnswer }: { spec: Extract<Spec, { kind: 'data' }>; answer?: Answer; onAnswer: (a: Answer) => void }) {
  const [files, setFiles] = useState<FileRef[]>(answer?.kind === 'data' ? answer.files : [])
  const [busy, setBusy] = useState(false)
  const [over, setOver] = useState(false)
  const accept = spec.accepts === 'table' ? '.xlsx,.xlsm,.csv,.tsv' : undefined
  const add = async (list: FileList | null) => {
    if (!list?.length) return
    setBusy(true)
    const refs = await Promise.all([...list].map((f) => putFile(f)))
    setFiles((cur) => (spec.multiple || spec.accepts === 'files' ? [...cur, ...refs] : refs.slice(0, 1)))
    setBusy(false)
  }
  return (
    <div>
      <p className="mb-2 text-[13px] text-slate-700">{spec.ask}</p>
      {spec.expect?.length ? <p className="mb-2 text-[12px] text-slate-500">Expected columns: {spec.expect.join(', ')}</p> : null}
      <label
        onDragOver={(e) => { e.preventDefault(); setOver(true) }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); void add(e.dataTransfer.files) }}
        className={`flex cursor-pointer flex-col items-center gap-1 rounded-xl border-2 border-dashed px-4 py-5 text-center text-[12.5px] ${over ? 'border-indigo-400 bg-indigo-50' : 'border-slate-200 bg-slate-50/60 hover:border-slate-300'}`}
      >
        {busy ? <Loader2 size={18} className="animate-spin text-slate-400" /> : <Upload size={18} className="text-slate-400" />}
        <span className="font-medium text-slate-700">Drop {spec.accepts === 'table' ? 'a spreadsheet' : 'files'} here, or click to choose</span>
        <span className="text-slate-400">{spec.accepts === 'table' ? 'Excel or CSV' : 'PDF, Word, Excel, CSV or text'}</span>
        <input type="file" className="hidden" multiple={spec.multiple || spec.accepts === 'files'} accept={accept} onChange={(e) => { void add(e.target.files); e.target.value = '' }} data-testid="upload" />
      </label>
      {files.length > 0 && (
        <ul className="mt-2 space-y-1">
          {files.map((f) => (
            <li key={f.id} className="flex items-center gap-2 text-[12.5px] text-slate-700">
              <Check size={13} className="text-emerald-500" /> <span className="truncate">{f.name}</span>
              <button onClick={() => setFiles(files.filter((x) => x.id !== f.id))} className="ml-auto rounded p-0.5 text-slate-400 hover:bg-slate-100"><X size={13} /></button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3"><button disabled={!files.length || busy} onClick={() => onAnswer({ kind: 'data', files })} className={primary}>Continue</button></div>
    </div>
  )
}

function FieldInput({ f, value, set, table, onShow }: { f: PersonField; value: Cell | string[] | undefined; set: (v: Cell | string[]) => void; table?: Value; onShow?: ShowSource }) {
  const list = Array.isArray(value) ? value : []
  switch (f.type) {
    case 'longtext': return <textarea className={`${input} min-h-[80px]`} value={String(value ?? '')} onChange={(e) => set(e.target.value)} />
    case 'number': return <input type="number" className={input} value={value === null || value === undefined ? '' : String(value)} onChange={(e) => set(e.target.value === '' ? null : Number(e.target.value))} />
    case 'date': return <input type="date" className={input} value={String(value ?? '')} onChange={(e) => set(e.target.value)} />
    case 'confirm': return <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={value === true} onChange={(e) => set(e.target.checked)} /> {f.help || 'Confirmed'}</label>
    case 'choose-one': return (
      <div className="flex flex-wrap gap-1.5">
        {(f.options ?? []).map((o) => <button key={o} onClick={() => set(o)} className={`rounded-lg px-2.5 py-1 text-[12.5px] ring-1 ${value === o ? 'bg-indigo-600 text-white ring-indigo-600' : 'bg-white text-slate-700 ring-slate-200 hover:ring-indigo-300'}`}>{o}</button>)}
      </div>
    )
    case 'choose-many':
    case 'pick-columns': {
      const opts = f.type === 'pick-columns' ? (table?.kind === 'table' ? table.columns.map((c) => ({ key: c.key, label: c.label })) : []) : (f.options ?? []).map((o) => ({ key: o, label: o }))
      if (f.type === 'pick-columns' && !opts.length) return <p className="text-[12px] text-amber-700">The table “{f.from}” isn’t available yet.</p>
      return (
        <div className="flex flex-wrap gap-1.5">
          {opts.map((o) => {
            const on = list.includes(o.key)
            return <button key={o.key} onClick={() => set(on ? list.filter((x) => x !== o.key) : [...list, o.key])} className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[12.5px] ring-1 ${on ? 'bg-indigo-600 text-white ring-indigo-600' : 'bg-white text-slate-700 ring-slate-200 hover:ring-indigo-300'}`}>{on && <Check size={12} />}{o.label}</button>
          })}
        </div>
      )
    }
    case 'pick-rows': {
      if (table?.kind !== 'table') return <p className="text-[12px] text-amber-700">The table “{f.from}” isn’t available yet.</p>
      const all = table.rows.map((r) => r._id)
      return (
        <div>
          <div className="mb-1 flex gap-2 text-[12px]"><button className="text-indigo-600" onClick={() => set(all)}>Select all</button><button className="text-indigo-600" onClick={() => set([])}>Clear</button><span className="text-slate-500">{list.length} of {all.length} selected</span></div>
          <TableView value={table} onShow={onShow} extra={(r) => <input type="checkbox" checked={list.includes(r._id)} onChange={(e) => set(e.target.checked ? [...list, r._id] : list.filter((x) => x !== r._id))} />} />
        </div>
      )
    }
    default: return <input className={input} value={String(value ?? '')} onChange={(e) => set(e.target.value)} />
  }
}

export function PersonForm({ spec, project, run, path, answer, onAnswer, onShow }: { spec: Extract<Spec, { kind: 'person' }>; project: Project; run: Run; path: number[]; answer?: Answer; onAnswer: (a: Answer) => void; onShow?: ShowSource }) {
  const [vals, setVals] = useState<Record<string, Cell | string[]>>(() => {
    if (answer?.kind === 'person') return { ...answer.values }
    const o: Record<string, Cell | string[]> = {}
    for (const f of spec.fields) if (f.default !== undefined) o[f.key] = f.default as Cell
    return o
  })
  const missing = spec.fields.filter((f) => f.required !== false && f.type !== 'confirm' && (vals[f.key] === undefined || vals[f.key] === null || vals[f.key] === '' || (Array.isArray(vals[f.key]) && !(vals[f.key] as string[]).length)))
  return (
    <div>
      <p className="mb-3 text-[13px] text-slate-700">{spec.prompt}</p>
      <div className="space-y-3">
        {spec.fields.map((f) => (
          <div key={f.key}>
            {f.type !== 'confirm' && <div className="mb-1 text-[12px] font-semibold text-slate-600">{f.label}{f.required !== false && <span className="text-rose-500"> *</span>}</div>}
            <FieldInput f={f} value={vals[f.key]} set={(v) => setVals({ ...vals, [f.key]: v })} table={f.from ? valueAt(project, run, f.from, path) : undefined} onShow={onShow} />
            {f.help && f.type !== 'confirm' && <div className="mt-1 text-[11.5px] text-slate-400">{f.help}</div>}
          </div>
        ))}
      </div>
      <div className="mt-4"><button disabled={missing.length > 0} onClick={() => onAnswer({ kind: 'person', values: vals })} className={primary} title={missing.length ? `Still needed: ${missing.map((f) => f.label).join(', ')}` : undefined}>Continue</button></div>
    </div>
  )
}

export function SendForm({ spec, run, stepKey, answer, onAnswer }: { spec: Extract<Spec, { kind: 'send' }>; run: Run; stepKey: string; answer?: Answer; onAnswer: (a: Answer) => void }) {
  const a = answer?.kind === 'send' ? answer : { kind: 'send' as const }
  const draft = run.drafts?.[stepKey] as { input?: unknown; summary?: string } | undefined
  const [reply, setReply] = useState<Record<string, Cell | string[]>>(a.reply ?? {})
  const [files, setFiles] = useState<FileRef[]>(a.files ?? [])
  if (spec.via === 'connector' && !a.approved) {
    return (
      <div>
        <p className="mb-2 text-[13px] text-slate-700">{draft?.summary ?? spec.message}</p>
        <details className="mb-3 text-[12px] text-slate-500"><summary className="cursor-pointer">What will be sent through {spec.tool?.server}</summary><pre className="mt-1 max-h-60 overflow-auto rounded-lg bg-slate-50 p-2 text-[11px]">{JSON.stringify(draft?.input, null, 2)}</pre></details>
        <button onClick={() => onAnswer({ ...a, approved: true })} className={primary}><Send size={13} /> Approve and send</button>
      </div>
    )
  }
  if (!a.sentAt) {
    return (
      <div>
        <p className="mb-3 text-[13px] text-slate-700">{spec.message}</p>
        <button onClick={() => onAnswer({ ...a, sentAt: Date.now() })} className={primary}><Check size={13} /> Mark as sent</button>
      </div>
    )
  }
  return (
    <div>
      <p className="mb-3 text-[13px] text-slate-700">Sent {new Date(a.sentAt).toLocaleDateString()}. Waiting for: {spec.waitFor}</p>
      <div className="space-y-3">
        {(spec.reply ?? []).map((f) => (
          <div key={f.key}>
            <div className="mb-1 text-[12px] font-semibold text-slate-600">{f.label}</div>
            <FieldInput f={f} value={reply[f.key]} set={(v) => setReply({ ...reply, [f.key]: v })} />
          </div>
        ))}
        <label className="inline-flex cursor-pointer items-center gap-1.5 text-[12.5px] text-indigo-600"><Upload size={13} /> Attach the reply
          <input type="file" multiple className="hidden" onChange={async (e) => { const l = e.target.files; if (l) { const refs = await Promise.all([...l].map((f) => putFile(f))); setFiles([...files, ...refs]) } e.target.value = '' }} />
        </label>
        {files.length > 0 && <div className="text-[12px] text-slate-600">{files.map((f) => f.name).join(', ')}</div>}
      </div>
      <div className="mt-3"><button onClick={() => onAnswer({ ...a, received: true, reply, files })} className={primary}><Check size={13} /> Reply received</button></div>
    </div>
  )
}

export function ReviewForm({ spec, value, answer, onAnswer, onShow }: { spec: Extract<Spec, { kind: 'review' }>; value?: Value; answer?: Answer; onAnswer: (a: Answer) => void; onShow?: ShowSource }) {
  const prev = answer?.kind === 'review' ? answer : undefined
  const [marks, setMarks] = useState<Record<string, string>>(prev?.marks ?? {})
  const [notes, setNotes] = useState<Record<string, string>>(prev?.notes ?? {})
  const [name, setName] = useState(prev?.signedBy ?? '')
  const table = useMemo(() => (value?.kind === 'table' ? value : value?.kind === 'record' ? { kind: 'table' as const, columns: value.fields, rows: [{ _id: 'r1', ...(value.values as Record<string, Cell>), ...(value.sources ? { _sources: value.sources } : {}) }] } : undefined), [value])
  if (!table) return <p className="text-[12.5px] text-amber-700">There’s nothing to review: “{spec.of}” isn’t available.</p>
  const done = table.rows.filter((r) => marks[r._id]).length
  return (
    <div>
      <p className="mb-2 text-[13px] text-slate-700">{spec.instructions}</p>
      <div className="mb-2 flex flex-wrap gap-2 text-[12px] text-slate-500">
        {spec.tickmarks.map((t) => <span key={t.mark}><b className={t.exception ? 'text-rose-600' : 'text-slate-700'}>{t.mark}</b> {t.meaning}</span>)}
        <span className="ml-auto">{done} of {table.rows.length} marked</span>
        <button className="text-indigo-600" onClick={() => { const m = { ...marks }; for (const r of table.rows) m[r._id] ??= spec.tickmarks[0].mark; setMarks(m) }}>Mark the rest {spec.tickmarks[0].mark}</button>
      </div>
      <TableView value={table} onShow={onShow} max={500} extra={(r) => (
        <div className="flex min-w-[220px] items-center gap-1">
          {spec.tickmarks.map((t) => (
            <button key={t.mark} title={t.meaning} onClick={() => setMarks({ ...marks, [r._id]: t.mark })} className={`h-6 min-w-6 rounded-md px-1 text-[12px] font-bold ring-1 ${marks[r._id] === t.mark ? (t.exception ? 'bg-rose-600 text-white ring-rose-600' : 'bg-indigo-600 text-white ring-indigo-600') : 'bg-white text-slate-600 ring-slate-200 hover:ring-indigo-300'}`}>{t.mark}</button>
          ))}
          {spec.notes && <input placeholder="Note" value={notes[r._id] ?? ''} onChange={(e) => setNotes({ ...notes, [r._id]: e.target.value })} className="ml-1 w-full min-w-[90px] rounded-md border border-slate-200 px-1.5 py-0.5 text-[12px]" />}
        </div>
      )} />
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {spec.signoff && <input placeholder="Your name, to sign off" value={name} onChange={(e) => setName(e.target.value)} className={`${input} max-w-[240px]`} />}
        <button disabled={done < table.rows.length || (spec.signoff && !name.trim())} onClick={() => onAnswer({ kind: 'review', marks, notes, ...(spec.signoff ? { signedBy: name.trim(), signedAt: Date.now() } : {}) })} className={primary}>
          <Check size={13} /> {spec.signoff ? 'Sign off' : 'Done'}
        </button>
        {done < table.rows.length && <span className="text-[12px] text-slate-500">Mark every row to finish.</span>}
      </div>
    </div>
  )
}
