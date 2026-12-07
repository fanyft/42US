import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, CircleDashed, Hourglass, Loader2, Play, Plus, RotateCcw, SkipForward, Square, Trash2 } from 'lucide-react'
import type { Answer, Block, FileRef, Pending, Project, Run, Source, Step } from '../model'
import { kindInfo } from '../blocks'
import { advance, clearFrom, newRun, specsBasis } from '../engine/run'
import { downstream, scopeOrder, stepKey, valueNames } from '../engine/graph'
import { valueSummary } from '../engine/values'
import { deleteRun, getFile, runsOf, saveRun } from '../lib/store'
import { blockState } from '../build/compile'
import { ValueView, type ShowSource } from './Values'
import { DataForm, PersonForm, ReviewForm, SendForm, valueAt } from './Forms'
import { EvidencePanel, type EvidenceTarget } from './Evidence'

const fmtTime = (t: number) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

function StatusIcon({ s }: { s: 'done' | 'skipped' | 'failed' | 'running' | 'waiting' | 'todo' }) {
  if (s === 'done') return <CheckCircle2 size={16} className="text-emerald-500" />
  if (s === 'failed') return <AlertTriangle size={16} className="text-rose-500" />
  if (s === 'running') return <Loader2 size={16} className="animate-spin text-indigo-500" />
  if (s === 'waiting') return <Hourglass size={16} className="text-amber-500" />
  if (s === 'skipped') return <SkipForward size={16} className="text-slate-300" />
  return <CircleDashed size={16} className="text-slate-300" />
}

/** All the files a run has seen, to open a source by name */
function filesOf(run: Run): FileRef[] {
  const out: FileRef[] = []
  const add = (f: FileRef) => { if (!out.some((x) => x.id === f.id)) out.push(f) }
  for (const a of Object.values(run.answers)) {
    if (a.kind === 'data') a.files.forEach(add)
    if (a.kind === 'send') a.files?.forEach(add)
  }
  for (const s of Object.values(run.steps)) {
    if (s.value?.kind === 'files') s.value.files.forEach(add)
    if (s.value?.kind === 'doc' && s.value.file) add(s.value.file)
  }
  return out
}

const stem = (n: string) => n.toLowerCase().replace(/\.[a-z0-9]+$/, '').trim()

interface StageProps {
  project: Project
  run: Run
  block: Block
  current?: string
  busy: boolean
  onAnswer: (p: Pending, a: Answer) => void
  onRedo: (b: Block, forgetAnswer: boolean) => void
  onShow: ShowSource
  onOpenFile: (f: FileRef) => void
}

function stageStatus(run: Run, b: Block, busy: boolean, current?: string): 'done' | 'skipped' | 'failed' | 'running' | 'waiting' | 'todo' {
  const st = run.steps[b.id]
  const inside = (k: string) => k === b.id || (run.steps[k]?.path.length ?? 0) > 0
  if (run.pending && (run.pending.blockId === b.id || (run.pending.path.length && current === b.id))) return 'waiting'
  if (st) return st.status
  if (Object.values(run.steps).some((s) => s.status === 'failed' && s.path.length && current === b.id && inside(s.key))) return 'failed'
  if (busy && current === b.id) return 'running'
  return 'todo'
}

function Stage({ project, run, block: b, current, busy, onAnswer, onRedo, onShow, onOpenFile }: StageProps) {
  const k = kindInfo(b.kind)
  const Icon = k.icon
  const st = run.steps[b.id]
  const status = stageStatus(run, b, busy, current)
  // Finished steps fold away, except results worth seeing at a glance; the step that needs you opens and scrolls into view
  const [open, setOpen] = useState(status === 'waiting' || status === 'failed' || (status === 'done' && (b.kind === 'output' || b.kind === 'foreach' || b.kind === 'review')))
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    if (status === 'waiting' || status === 'failed') { setOpen(true); setTimeout(() => ref.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 60) }
    if (status === 'done' && b.kind === 'output') setOpen(true)
  }, [status, b.kind])
  const pending = run.pending && (run.pending.blockId === b.id || current === b.id) ? run.pending : undefined
  const pendingBlock = pending ? project.blocks.find((x) => x.id === pending.blockId) : undefined
  const pendingSpec = pendingBlock?.understanding?.spec
  const prevAnswer = pending ? (run.answers[pending.key] ?? (run.drafts?.[`prev:${pending.key}`] as Answer | undefined)) : undefined
  // Inside a box: what happened for each item
  const kids = b.kind === 'foreach' ? project.blocks.filter((x) => x.parent === b.id) : []
  const kidSteps = kids.length ? Object.values(run.steps).filter((s) => kids.some((c) => c.id === s.blockId) && s.path.length) : []
  const failedInside = kidSteps.filter((s) => s.status === 'failed')
  const doneItems = new Set(kidSteps.filter((s) => s.status === 'done').map((s) => s.path[0])).size
  const log: Step['log'] = st?.log ?? []
  const liveLog = b.kind === 'foreach' ? kidSteps.flatMap((s) => s.log).slice(-3) : []
  return (
    <section ref={ref} className={`scroll-mt-3 rounded-2xl border bg-white ${status === 'waiting' ? 'border-amber-300 shadow-[0_0_0_3px_rgba(251,191,36,.15)]' : status === 'failed' ? 'border-rose-300' : 'border-slate-200'} shadow-card`} data-stage={b.title}>
      <header className="flex cursor-pointer items-center gap-2.5 px-4 py-3" onClick={() => setOpen(!open)}>
        <StatusIcon s={status} />
        <span className={`flex h-6 w-6 items-center justify-center rounded-lg ${k.color.bg} ${k.color.text} ring-1 ${k.color.ring}`}><Icon size={13} /></span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13.5px] font-semibold text-slate-900">{b.title}</div>
          <div className="truncate text-[11.5px] text-slate-500">
            {status === 'waiting' ? (pending?.path.length ? `Item ${pending.path[0] + 1}: ${pending.label}` : pending?.label) : status === 'skipped' ? 'Skipped: this path wasn’t taken' : status === 'running' ? (b.kind === 'foreach' ? `Working… ${doneItems} item${doneItems === 1 ? '' : 's'} done` : 'Working…') : st?.status === 'done' ? (st.chose ? `Went to “${st.chose}”` : valueSummary(st.value)) : status === 'failed' ? 'Stopped with a problem' : k.name}
          </div>
        </div>
        {st?.status === 'done' && !busy && (
          <span className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
            {(b.kind === 'data' || b.kind === 'person' || b.kind === 'review' || b.kind === 'send') ? (
              <button onClick={() => onRedo(b, true)} className="rounded-lg px-2 py-1 text-[11.5px] font-medium text-slate-500 hover:bg-slate-100" title="Change your answer here; later steps run again">Change</button>
            ) : (
              <button onClick={() => onRedo(b, false)} className="rounded-lg px-2 py-1 text-[11.5px] font-medium text-slate-500 hover:bg-slate-100" title="Do this step and everything after it again"><RotateCcw size={12} className="mr-1 inline" />Run again</button>
            )}
          </span>
        )}
        {open ? <ChevronDown size={15} className="text-slate-400" /> : <ChevronRight size={15} className="text-slate-400" />}
      </header>
      {open && (
        <div className="border-t border-slate-100 px-4 py-3">
          {status === 'running' && liveLog.length > 0 && <ul className="mb-2 space-y-0.5 text-[11.5px] text-slate-500">{liveLog.map((l, i) => <li key={i} className="truncate">{l.text}</li>)}</ul>}
          {pending && pendingSpec && !busy && (
            <div className="rounded-xl bg-amber-50/50 p-3 ring-1 ring-amber-200" data-testid="pending">
              {pending.path.length > 0 && <div className="mb-2 text-[11.5px] font-semibold uppercase tracking-wide text-amber-700">{pendingBlock!.title} · item {pending.path[0] + 1}</div>}
              {pendingSpec.kind === 'data' && <DataForm spec={pendingSpec} answer={prevAnswer} onAnswer={(a) => onAnswer(pending, a)} />}
              {pendingSpec.kind === 'person' && <PersonForm key={pending.key} spec={pendingSpec} project={project} run={run} path={pending.path} answer={prevAnswer} onAnswer={(a) => onAnswer(pending, a)} onShow={onShow} />}
              {pendingSpec.kind === 'send' && <SendForm spec={pendingSpec} run={run} stepKey={pending.key} answer={run.answers[pending.key]} onAnswer={(a) => onAnswer(pending, a)} />}
              {pendingSpec.kind === 'review' && <ReviewForm key={pending.key} spec={pendingSpec} value={valueAt(project, run, pendingSpec.of, pending.path)} answer={prevAnswer} onAnswer={(a) => onAnswer(pending, a)} onShow={onShow} />}
            </div>
          )}
          {(st?.status === 'failed' || failedInside.length > 0) && (
            <div className="mb-2 rounded-xl bg-rose-50 p-3 text-[12.5px] text-rose-800 ring-1 ring-rose-200">
              {st?.error && <p>{st.error}</p>}
              {failedInside.slice(0, 3).map((s) => <p key={s.key}><b>{project.blocks.find((x) => x.id === s.blockId)?.title}, item {s.path[0] + 1}:</b> {s.error}</p>)}
              {failedInside.length > 3 && <p>…and {failedInside.length - 3} more.</p>}
            </div>
          )}
          {st?.status === 'done' && st.value && <ValueView value={st.value} onShow={onShow} onOpenFile={onOpenFile} />}
          {log.length > 0 && st?.status === 'done' && (
            <details className="mt-2 text-[11.5px] text-slate-500"><summary className="cursor-pointer">Notes ({log.length})</summary><ul className="mt-1 space-y-0.5">{log.map((l, i) => <li key={i}>{l.text}</li>)}</ul></details>
          )}
          {status === 'todo' && <p className="text-[12px] italic text-slate-400">Not reached yet.</p>}
        </div>
      )}
    </section>
  )
}

export default function RunView({ project, onBuild }: { project: Project; onBuild: () => void }) {
  const [runs, setRuns] = useState<Run[]>([])
  const [runId, setRunId] = useState<string>()
  const [, setTick] = useState(0)
  const [busy, setBusy] = useState(false)
  const [evidence, setEvidence] = useState<EvidenceTarget>()
  const abort = useRef<AbortController>(undefined)
  const run = runs.find((r) => r.id === runId)

  useEffect(() => {
    let off = false
    void runsOf(project.id).then((rs) => { if (off) return; setRuns(rs); setRunId((cur) => cur ?? rs[0]?.id) })
    return () => { off = true }
  }, [project.id])

  const unbuilt = project.blocks.filter((b) => blockState(project, b) !== 'built')
  const outdated = run && run.basis !== specsBasis(project)

  const go = useCallback(async (r: Run) => {
    abort.current = new AbortController()
    setBusy(true)
    try {
      await advance(project, r, () => setTick((t) => t + 1), abort.current.signal)
    } finally {
      setBusy(false)
      setTick((t) => t + 1)
    }
  }, [project])

  const start = async () => {
    const r = newRun(project, `Run ${runs.length + 1}`)
    await saveRun(r)
    setRuns([r, ...runs])
    setRunId(r.id)
    setEvidence(undefined)
    void go(r)
  }

  const answer = (p: Pending, a: Answer) => {
    if (!run) return
    run.answers[p.key] = a
    void go(run)
  }

  const redo = (b: Block, forget: boolean) => {
    if (!run) return
    clearFrom(project, run, downstream(project, b.id))
    // The old answer stays as a starting point for the new one
    if (forget) for (const k of Object.keys(run.answers)) if (k.split('@')[0] === b.id) { run.drafts = { ...run.drafts, [`prev:${k}`]: run.answers[k] }; delete run.answers[k] }
    void go(run)
  }

  const files = useMemo(() => (run ? filesOf(run) : []), [run, run?.updatedAt])
  const show: ShowSource = async ({ source, label, value }) => {
    const ref = files.find((f) => f.name === source.file) ?? files.find((f) => stem(f.name) === stem(source.file)) ?? files.find((f) => stem(f.name).includes(stem(source.file)) || stem(source.file).includes(stem(f.name)))
    const file = ref ? await getFile(ref) : undefined
    setEvidence({ title: '', label, value, source, file })
  }
  const openFile = async (f: FileRef) => {
    const file = await getFile(f)
    setEvidence({ title: '', label: 'File', value: f.name, source: { file: f.name, text: '' } as Source, file })
  }

  const order = scopeOrder(project, undefined)
  // The stage the run is at: the first top-level block without a result
  const current = run ? order.find((b) => !run.steps[b.id] || run.steps[b.id].status === 'failed')?.id : undefined
  const names = valueNames(project)
  void names

  return (
    <div className="flex h-full min-h-0">
      <aside className="hidden w-[220px] shrink-0 flex-col border-r border-slate-200 bg-white md:flex">
        <div className="p-3">
          <button onClick={start} disabled={busy || unbuilt.length > 0 || !project.blocks.length} className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-2 text-[13px] font-semibold text-white hover:bg-indigo-700 disabled:opacity-40" data-testid="new-run">
            <Plus size={15} /> New run
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto px-2 pb-3">
          {runs.map((r) => (
            <button key={r.id} onClick={() => { setRunId(r.id); setEvidence(undefined) }} className={`group mb-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left ${r.id === runId ? 'bg-indigo-50' : 'hover:bg-slate-50'}`}>
              <StatusIcon s={r.status === 'running' ? (busy && r.id === runId ? 'running' : 'todo') : r.status === 'waiting' ? 'waiting' : r.status === 'done' ? 'done' : 'failed'} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12.5px] font-medium text-slate-800">{r.name}</span>
                <span className="block text-[11px] text-slate-400">{fmtTime(r.createdAt)}</span>
              </span>
              {!(busy && r.id === runId) && <Trash2 size={13} className="hidden shrink-0 text-slate-300 hover:text-rose-500 group-hover:block" onClick={(e) => { e.stopPropagation(); if (confirm(`Delete ${r.name}?`)) { void deleteRun(r.id); setRuns(runs.filter((x) => x.id !== r.id)); if (runId === r.id) setRunId(undefined) } }} />}
            </button>
          ))}
          {!runs.length && <p className="px-2 text-[12px] text-slate-400">No runs yet.</p>}
        </div>
      </aside>
      <main className="min-w-0 flex-1 overflow-auto bg-slate-50/60">
        <div className="mx-auto max-w-[920px] space-y-3 p-4 md:p-6">
          {unbuilt.length > 0 && (
            <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-amber-50 p-4 text-[13px] text-amber-900 ring-1 ring-amber-200">
              <span className="min-w-0 flex-1">{unbuilt.length === project.blocks.length ? 'Build the tool before running it.' : `${unbuilt.length} block${unbuilt.length === 1 ? ' has' : 's have'} changed since the tool was built.`} Claude reads your words and says back what each block will do.</span>
              <button onClick={onBuild} className="rounded-lg bg-amber-600 px-3 py-1.5 text-[12.5px] font-semibold text-white hover:bg-amber-700">Build</button>
            </div>
          )}
          {/* On small screens the run list is a select */}
          <div className="flex items-center gap-2 md:hidden">
            <select className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[13px]" value={runId ?? ''} onChange={(e) => setRunId(e.target.value)}>
              {runs.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
            <button onClick={start} disabled={busy || unbuilt.length > 0} className="rounded-lg bg-indigo-600 px-3 py-1.5 text-[12.5px] font-semibold text-white disabled:opacity-40">New run</button>
          </div>
          {!run ? (
            <div className="rounded-3xl border border-dashed border-slate-300 p-10 text-center">
              <Play size={22} className="mx-auto mb-2 text-slate-300" />
              <p className="text-[14px] font-semibold text-slate-700">Run the tool</p>
              <p className="mt-1 text-[12.5px] text-slate-500">A run follows your flowchart step by step, and stops when it needs you.</p>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[17px] font-semibold text-slate-900">{run.name}</h2>
                <span className="text-[12px] text-slate-400">{fmtTime(run.createdAt)}</span>
                <span className="ml-auto flex items-center gap-2">
                  {busy && <button onClick={() => abort.current?.abort()} className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-[12px] font-medium text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50"><Square size={11} /> Stop</button>}
                  {!busy && (run.status === 'failed' || run.status === 'running') && <button onClick={() => void go(run)} className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 text-[12px] font-semibold text-white hover:bg-indigo-700" data-testid="continue"><Play size={11} /> {run.status === 'failed' ? 'Try again' : 'Continue'}</button>}
                </span>
              </div>
              {outdated && !busy && unbuilt.length === 0 && (
                <p className="rounded-xl bg-slate-100 px-3 py-2 text-[12px] text-slate-600">The tool has changed since this run started. Steps still to come use the current version; use “Run again” on a step to redo it with the changes.</p>
              )}
              {run.status === 'done' && <p className="rounded-xl bg-emerald-50 px-3 py-2 text-[12.5px] font-medium text-emerald-800 ring-1 ring-emerald-200">Finished {fmtTime(run.updatedAt)}.</p>}
              {order.map((b) => (
                <Stage key={b.id} project={project} run={run} block={b} current={current} busy={busy} onAnswer={answer} onRedo={redo} onShow={show} onOpenFile={openFile} />
              ))}
            </>
          )}
        </div>
      </main>
      {evidence && (
        <aside className="fixed inset-0 z-30 flex flex-col bg-white md:static md:z-auto md:w-[44%] md:min-w-[380px] md:max-w-[720px] md:border-l md:border-slate-200">
          <EvidencePanel target={evidence} onClose={() => setEvidence(undefined)} />
        </aside>
      )}
    </div>
  )
}

export { stepKey }
