import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, ArrowLeft, CheckCircle2, ChevronRight, CircleDashed, FlaskConical, Home, Hourglass, LayoutTemplate, Loader2, Maximize2, MessageSquarePlus, Minimize2, Play, Plus, RefreshCw, Sparkles, Square, Trash2, Wand2, XCircle } from 'lucide-react'
import type { Answer, AppDesign, Block, FileRef, Pending, Project, Run, Screen, Section, SectionWidth, Source } from '../model'
import { kindInfo } from '../blocks'
import { advance, clearFrom, newRun, specsBasis } from '../engine/run'
import { downstream, scopeOrder } from '../engine/graph'
import { valueSummary } from '../engine/values'
import { deleteRun, getFile, runsOf, saveRun } from '../lib/store'
import { blockState } from '../build/compile'
import { designState, displayable, needsPerson, screenOf } from '../build/design'
import { checkSamples, sampleAnswer, samplesState } from '../build/samples'
import { DataForm, PersonForm, ReviewForm, SendForm, valueAt } from './Forms'
import { EvidencePanel, type EvidenceTarget } from './Evidence'
import { FileChip, Markdown, type ShowSource } from './Values'
import { ACCENT, SectionView, type SectionCtx } from './Sections'
import type { Looking } from './Assistant'

/**
 * The app people use, made from the flowchart and Claude's design: its own home,
 * menu and screens. In the builder it sits beside the design panel; “Open app”
 * shows it on its own.
 */

const fmtTime = (t: number) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const stem = (n: string) => n.toLowerCase().replace(/\.[a-z0-9]+$/, '').trim()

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

/** Where the person was in the app, so opening it on its own keeps their place */
const place = new Map<string, { runId?: string; screenId: string }>()

type Status = 'done' | 'waiting' | 'running' | 'failed' | 'todo'

function StatusDot({ s, size = 15 }: { s: Status; size?: number }) {
  if (s === 'done') return <CheckCircle2 size={size} className="shrink-0 text-emerald-500" />
  if (s === 'waiting') return <Hourglass size={size} className="shrink-0 text-amber-500" />
  if (s === 'running') return <Loader2 size={size} className="shrink-0 animate-spin text-indigo-500" />
  if (s === 'failed') return <AlertTriangle size={size} className="shrink-0 text-rose-500" />
  return <CircleDashed size={size} className="shrink-0 text-slate-300" />
}

interface Props {
  project: Project
  setProject: (p: Project) => void
  full: boolean
  onFull: (v: boolean) => void
  /** What the builder is doing right now (building, designing, making samples) */
  work?: string
  onBuild: () => void
  onDesign: () => void
  onSamples: () => void
  /** Tells the builder which run and screen are on view, for feedback */
  onLook?: (l: Looking | undefined) => void
  /** Opens the assistant to give feedback on what is on view */
  onFeedback?: () => void
}

export default function AppView({ project, setProject, full, onFull, work, onBuild, onDesign, onSamples, onLook, onFeedback }: Props) {
  const design = project.app?.design
  const samples = project.app?.samples
  const [runs, setRuns] = useState<Run[]>([])
  const [runId, setRunId] = useState<string | undefined>(() => place.get(project.id)?.runId)
  const [screenId, setScreenId] = useState<string>(() => place.get(project.id)?.screenId ?? 'home')
  useEffect(() => { place.set(project.id, { runId, screenId }) }, [project.id, runId, screenId])
  const [, setTick] = useState(0)
  const [busy, setBusy] = useState(false)
  const [evidence, setEvidence] = useState<EvidenceTarget>()
  const [adjust, setAdjust] = useState(false)
  const [checking, setChecking] = useState(false)
  const abort = useRef<AbortController>(undefined)
  const latest = useRef(project)
  latest.current = project
  const run = runs.find((r) => r.id === runId)

  useEffect(() => {
    let off = false
    void runsOf(project.id).then((rs) => { if (!off) setRuns(rs) })
    return () => { off = true }
  }, [project.id])

  const unbuilt = project.blocks.filter((b) => blockState(project, b) !== 'built')
  const ready = project.blocks.length > 0 && unbuilt.length === 0
  const top = scopeOrder(project, undefined)
  const current = run ? top.find((b) => !run.steps[b.id] || run.steps[b.id].status === 'failed')?.id : undefined
  const screen = design?.screens.find((s) => s.id === screenId)
  const accent = ACCENT[design?.accent ?? 'indigo']
  const screenTitle = screenId === 'home' ? undefined : screen?.title
  useEffect(() => { onLook?.(run ? { run, screen: screenTitle } : undefined) }, [run?.id, run?.status, screenTitle]) // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- running ---------- */

  const go = useCallback(async (r: Run) => {
    abort.current = new AbortController()
    setBusy(true)
    try {
      for (let i = 0; i < 40; i++) {
        await advance(latest.current, r, () => setTick((t) => t + 1), abort.current.signal)
        // A sample run answers its own uploads and questions from the samples
        const s = latest.current.app?.samples
        const p = r.pending
        if (!r.test || r.status !== 'waiting' || !p || !s || r.answers[p.key]) break
        const a = sampleAnswer(latest.current, s, p.blockId, (name) => valueAt(latest.current, r, name, p.path))
        if (!a) break
        r.answers[p.key] = a
      }
    } finally {
      setBusy(false)
      setTick((t) => t + 1)
    }
  }, [])

  // Follow the run to the screen where it needs someone
  const pendingKey = run?.pending?.key
  useEffect(() => {
    if (!run || !design) return
    if (run.pending) { const s = screenOf(design, project, run.pending.blockId); if (s) setScreenId(s.id) }
    else if (run.status === 'done') setScreenId(design.screens[design.screens.length - 1]?.id ?? 'home')
  }, [pendingKey, run?.status, run?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const start = async (test: boolean) => {
    const n = runs.filter((r) => !!r.test === test).length + 1
    const r = newRun(project, test ? `Sample run ${n}` : `Run ${n}`, test)
    await saveRun(r)
    setRuns([r, ...runs])
    setRunId(r.id)
    setEvidence(undefined)
    setScreenId(design?.screens[0]?.id ?? 'home')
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
    if (forget) for (const k of Object.keys(run.answers)) if (k.split('@')[0] === b.id) { run.drafts = { ...run.drafts, [`prev:${k}`]: run.answers[k] }; delete run.answers[k] }
    void go(run)
  }

  /* ---------- checking a sample run against the planted problems ---------- */

  const check = useCallback(async (r: Run) => {
    const s = latest.current.app?.samples
    if (!s?.planted.length) return
    setChecking(true)
    try {
      const c = await checkSamples(latest.current, s, r)
      const p = latest.current
      if (p.app?.samples) setProject({ ...p, app: { ...p.app, samples: { ...p.app.samples, check: c } }, updatedAt: Date.now() })
    } catch { /* shown as not checked */ }
    setChecking(false)
  }, [setProject])
  const pausedAt = run && !busy && run.test && (run.status === 'done' || (run.status === 'waiting' && run.pending?.kind === 'review')) ? `${run.id}:${run.updatedAt}` : undefined
  const checkedFor = useRef<string>(undefined)
  useEffect(() => {
    if (!pausedAt || !run || checkedFor.current === pausedAt || !samples?.planted.length) return
    if (samples.check?.runId === run.id && samples.check.at >= run.updatedAt) return
    checkedFor.current = pausedAt
    void check(run)
  }, [pausedAt]) // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- evidence ---------- */

  const files = useMemo(() => (run ? filesOf(run) : []), [run, run?.updatedAt]) // eslint-disable-line react-hooks/exhaustive-deps
  const show: ShowSource = async ({ source, label, value }) => {
    const ref = files.find((f) => f.name === source.file) ?? files.find((f) => stem(f.name) === stem(source.file)) ?? files.find((f) => stem(f.name).includes(stem(source.file)) || stem(source.file).includes(stem(f.name)))
    const file = ref ? await getFile(ref) : undefined
    setEvidence({ title: '', label, value, source, file })
  }
  const openFile = async (f: FileRef) => {
    const file = await getFile(f)
    setEvidence({ title: '', label: 'File', value: f.name, source: { file: f.name, text: '' } as Source, file })
  }

  /* ---------- design adjustments ---------- */

  const setDesign = (d: AppDesign) => setProject({ ...project, app: { words: project.app?.words ?? '', ...project.app, design: d }, updatedAt: Date.now() })
  const changeSections = (scr: Screen, sections: Section[]) => design && setDesign({ ...design, adjusted: true, screens: design.screens.map((s) => (s.id === scr.id ? { ...s, sections } : s)) })

  /* ---------- what each block shows where people act ---------- */

  const blockStatus = (b: Block): Status => {
    if (!run) return 'todo'
    const p = run.pending
    if (p && (p.blockId === b.id || project.blocks.find((x) => x.id === p.blockId)?.parent === b.id)) return 'waiting'
    const st = run.steps[b.id]
    if (st?.status === 'done' || st?.status === 'skipped') return 'done'
    if (st?.status === 'failed' || (current === b.id && run.status === 'failed')) return 'failed'
    if (busy && current === b.id) return 'running'
    return 'todo'
  }

  const formFor = (p: Pending): ReactNode => {
    if (!run) return null
    const pb = project.blocks.find((x) => x.id === p.blockId)
    const spec = pb?.understanding?.spec
    if (!pb || !spec) return null
    const prev = run.answers[p.key] ?? (run.drafts?.[`prev:${p.key}`] as Answer | undefined)
    return (
      <div className="rounded-xl bg-amber-50/50 p-3 ring-1 ring-amber-200" data-testid="pending">
        <div className="mb-2 text-[11.5px] font-semibold uppercase tracking-wide text-amber-700">{pb.title}{p.path.length ? ` · item ${p.path[0] + 1}` : ''}</div>
        {spec.kind === 'data' && <DataForm spec={spec} answer={prev} onAnswer={(a) => answer(p, a)} />}
        {spec.kind === 'person' && <PersonForm key={p.key} spec={spec} project={project} run={run} path={p.path} answer={prev} onAnswer={(a) => answer(p, a)} onShow={show} />}
        {spec.kind === 'send' && <SendForm spec={spec} run={run} stepKey={p.key} answer={run.answers[p.key]} onAnswer={(a) => answer(p, a)} />}
        {spec.kind === 'review' && <ReviewForm key={p.key} spec={spec} value={valueAt(project, run, spec.of, p.path)} answer={prev} onAnswer={(a) => answer(p, a)} onShow={show} />}
      </div>
    )
  }

  /** What a step will ask, before a run gets there */
  const outlineOf = (b: Block): ReactNode => {
    const spec = b.understanding?.spec
    const kids = project.blocks.filter((x) => x.parent === b.id && needsPerson(project, x))
    const line = spec?.kind === 'data' ? spec.ask : spec?.kind === 'person' ? spec.prompt : spec?.kind === 'review' ? spec.instructions : spec?.kind === 'send' ? spec.message : kids.length ? `For each ${spec?.kind === 'foreach' ? spec.item : 'item'}: ${kids.map((k) => k.title).join(', ')}` : b.words
    return (
      <div className="rounded-xl border border-dashed border-slate-300 p-3">
        <div className="text-[12.5px] font-semibold text-slate-700">{b.title}</div>
        <p className="mt-0.5 text-[12px] text-slate-500">{line}</p>
        {spec?.kind === 'data' && <div className="mt-2 rounded-lg bg-slate-50 py-4 text-center text-[11.5px] text-slate-400">{spec.accepts === 'table' ? 'Drop a spreadsheet here' : 'Drop the documents here'}</div>}
        {spec?.kind === 'person' && <div className="mt-2 grid gap-1.5 sm:grid-cols-2">{spec.fields.map((f) => <div key={f.key} className="text-[11.5px] text-slate-500">{f.label}<span className="mt-0.5 block h-7 rounded-lg bg-slate-50 ring-1 ring-slate-200" /></div>)}</div>}
        {spec?.kind === 'review' && <div className="mt-2 flex flex-wrap gap-1.5 text-[11.5px] text-slate-500">{spec.tickmarks.map((t) => <span key={t.mark} className="rounded-md bg-slate-50 px-1.5 py-0.5 ring-1 ring-slate-200">{t.mark} {t.meaning}</span>)}{spec.signoff && <span className="rounded-md bg-slate-50 px-1.5 py-0.5 ring-1 ring-slate-200">Sign-off</span>}</div>}
      </div>
    )
  }

  const actionFor = (scr: Screen | undefined) => (s: Section): ReactNode => {
    const ids = (s.blocks?.length ? s.blocks : scr?.blocks ?? []).filter((id) => { const b = top.find((x) => x.id === id); return b && needsPerson(project, b) })
    const blocks = ids.map((id) => top.find((b) => b.id === id)!).filter(Boolean)
    if (!blocks.length) return null
    return (
      <div className="space-y-2.5">
        {blocks.map((b) => {
          const st = blockStatus(b)
          if (!run) return <div key={b.id}>{outlineOf(b)}</div>
          if (st === 'waiting' && run.pending && !busy) return <div key={b.id}>{formFor(run.pending)}</div>
          const step = run.steps[b.id]
          const kids = b.kind === 'foreach' ? Object.values(run.steps).filter((x) => x.path.length && project.blocks.find((k) => k.id === x.blockId)?.parent === b.id) : []
          const items = new Set(kids.filter((x) => x.status === 'done').map((x) => x.path[0])).size
          return (
            <div key={b.id} className="flex items-center gap-2.5 rounded-xl bg-slate-50 px-3 py-2.5 ring-1 ring-slate-200">
              <StatusDot s={st} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[12.5px] font-semibold text-slate-800">{b.title}</div>
                <div className="truncate text-[11.5px] text-slate-500">
                  {st === 'done' ? (step?.status === 'skipped' ? 'Not needed this time' : b.kind === 'foreach' ? `${items} item${items === 1 ? '' : 's'} done` : valueSummary(step?.value)) : st === 'running' ? 'Working…' : st === 'failed' ? (step?.error ?? 'Stopped with a problem') : st === 'waiting' ? 'Waiting…' : 'After the steps before it'}
                </div>
                {st === 'done' && step?.value?.kind === 'files' && <div className="mt-1.5 flex flex-wrap gap-1">{step.value.files.slice(0, 6).map((f) => <FileChip key={f.id} f={f} onOpen={openFile} />)}{step.value.files.length > 6 && <span className="text-[11px] text-slate-400">+{step.value.files.length - 6}</span>}</div>}
              </div>
              {st === 'done' && !busy && kindInfo(b.kind).waits && <button onClick={() => redo(b, true)} className="rounded-lg px-2 py-1 text-[11.5px] font-medium text-slate-500 hover:bg-white">Change</button>}
            </div>
          )
        })}
      </div>
    )
  }

  /* ---------- screens ---------- */

  const vals = useMemo(() => new Map(displayable(project).map((d) => [d.name, { title: d.block.title, shape: d.shape }])), [project])
  const screenStatus = (s: Screen): Status => {
    if (!run) return 'todo'
    if (run.pending && screenOf(design!, project, run.pending.blockId)?.id === s.id) return 'waiting'
    const bs = s.blocks.map((id) => top.find((b) => b.id === id)).filter((b): b is Block => !!b)
    const st = bs.map(blockStatus)
    if (st.includes('failed')) return 'failed'
    if (st.includes('running')) return 'running'
    if (bs.length && st.every((x) => x === 'done')) return 'done'
    if (!bs.length) {
      const froms = s.sections.map((x) => x.from).filter((x): x is string => !!x)
      if (froms.length && froms.every((f) => valueAt(project, run, f, []))) return 'done'
    }
    return 'todo'
  }

  const ctxFor = (scr: Screen, i: number, n: number): SectionCtx => ({
    value: (name) => (run ? valueAt(project, run, name, []) : undefined),
    shapeOf: (name) => vals.get(name),
    action: actionFor(scr),
    onShow: show,
    onOpenFile: openFile,
    accent: design?.accent ?? 'indigo',
    outline: !run,
    adjust: adjust && !full ? {
      first: i === 0,
      last: i === n - 1,
      onMove: (d) => { const xs = [...scr.sections]; const [x] = xs.splice(i, 1); xs.splice(i + d, 0, x); changeSections(scr, xs) },
      onWidth: (w: SectionWidth) => changeSections(scr, scr.sections.map((x, j) => (j === i ? { ...x, width: w } : x))),
      onRemove: () => changeSections(scr, scr.sections.filter((_, j) => j !== i)),
    } : undefined,
  })

  // The run needs someone on a screen that isn't showing, or at a step no screen has
  const pending = run?.pending
  const pendingScreen = pending && design ? screenOf(design, project, pending.blockId) : undefined
  const failedStep = run?.status === 'failed' ? Object.values(run.steps).find((s) => s.status === 'failed') : undefined
  const failedBlock = failedStep ? project.blocks.find((b) => b.id === failedStep.blockId) : undefined
  const busyBlock = busy && current ? top.find((b) => b.id === current) : undefined
  const busyKids = busyBlock?.kind === 'foreach' && run ? new Set(Object.values(run.steps).filter((s) => s.path.length && s.status === 'done' && project.blocks.find((k) => k.id === s.blockId)?.parent === busyBlock.id).map((s) => s.path[0])).size : 0

  const statusStrip = run && (
    <>
      {busy && (
        <div className="flex items-center gap-2 rounded-xl bg-white px-3 py-2 text-[12.5px] text-slate-700 ring-1 ring-slate-200" data-testid="working">
          <Loader2 size={14} className="animate-spin text-indigo-500" />
          <span className="min-w-0 flex-1 truncate">Working on “{busyBlock?.title ?? '…'}”{busyBlock?.kind === 'foreach' ? ` · ${busyKids} item${busyKids === 1 ? '' : 's'} done` : ''}</span>
          <button onClick={() => abort.current?.abort()} className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[12px] font-medium text-slate-500 hover:bg-slate-100"><Square size={10} /> Stop</button>
        </div>
      )}
      {!busy && run.status === 'failed' && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl bg-rose-50 px-3 py-2 text-[12.5px] text-rose-800 ring-1 ring-rose-200">
          <AlertTriangle size={14} />
          <span className="min-w-0 flex-1">{failedBlock ? <>Stopped at “{failedBlock.title}”{failedStep?.path.length ? `, item ${failedStep.path[0] + 1}` : ''}: {failedStep?.error}</> : 'Stopped.'}</span>
          <button onClick={() => void go(run)} className="rounded-lg bg-rose-600 px-2.5 py-1 text-[12px] font-semibold text-white">Try again</button>
        </div>
      )}
      {!busy && pending && pendingScreen && pendingScreen.id !== screenId && (
        <button onClick={() => setScreenId(pendingScreen.id)} className="flex w-full items-center gap-2 rounded-xl bg-amber-50 px-3 py-2 text-left text-[12.5px] text-amber-900 ring-1 ring-amber-200">
          <Hourglass size={14} /> <span className="flex-1">Waiting for you on <b>{pendingScreen.title}</b>: {pending.label}</span> <ChevronRight size={14} />
        </button>
      )}
      {!busy && pending && !pendingScreen && <div>{formFor(pending)}</div>}
      {!busy && run.status === 'done' && <div className="rounded-xl bg-emerald-50 px-3 py-2 text-[12.5px] font-medium text-emerald-800 ring-1 ring-emerald-200">Finished {fmtTime(run.updatedAt)}.</div>}
      {run.basis !== specsBasis(project) && !busy && <p className="rounded-xl bg-slate-100 px-3 py-2 text-[12px] text-slate-600">The tool has changed since this run started. Steps still to come use the current version.</p>}
    </>
  )

  const checkCard = samples?.check && run && samples.check.runId === run.id ? <SampleCheckCard samples={samples} checking={checking} onAgain={() => void check(run)} /> : run?.test && checking ? <div className="flex items-center gap-2 rounded-xl bg-white px-3 py-2 text-[12.5px] text-slate-600 ring-1 ring-slate-200"><Loader2 size={13} className="animate-spin" /> Checking the results against the planted problems…</div> : null

  const homeView = design && (
    <div className="mx-auto max-w-[880px] space-y-5">
      <div className={`rounded-3xl ${accent.soft} p-6 ring-1 ${accent.ring}`}>
        <h1 className="text-[24px] font-bold tracking-tight text-slate-900">{design.name}</h1>
        {design.tagline && <p className="mt-1 text-[14px] text-slate-600">{design.tagline}</p>}
        <div className="mt-4 flex flex-wrap gap-2">
          <button onClick={() => void start(false)} disabled={!ready || busy} className={`inline-flex items-center gap-1.5 rounded-xl ${accent.solid} px-4 py-2 text-[13px] font-semibold text-white disabled:opacity-40`} data-testid="new-run"><Plus size={15} /> Start</button>
          {samples && <button onClick={() => void start(true)} disabled={!ready || busy} className="inline-flex items-center gap-1.5 rounded-xl bg-white px-4 py-2 text-[13px] font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 disabled:opacity-40" data-testid="sample-run"><FlaskConical size={15} /> Try it with sample files</button>}
        </div>
      </div>
      {design.intro && <div className="rounded-2xl bg-white p-5 text-[13px] leading-relaxed text-slate-700 shadow-card ring-1 ring-slate-200"><Markdown text={design.intro} /></div>}
      <div className="rounded-2xl bg-white shadow-card ring-1 ring-slate-200">
        <div className="border-b border-slate-100 px-4 py-2.5 text-[12px] font-semibold uppercase tracking-wide text-slate-500">Runs</div>
        {runs.length ? runs.map((r) => (
          <div key={r.id} className="group flex items-center gap-3 border-b border-slate-100 px-4 py-2.5 last:border-0">
            <StatusDot s={r.status === 'done' ? 'done' : r.status === 'waiting' ? 'waiting' : r.status === 'failed' ? 'failed' : 'todo'} />
            <button onClick={() => { setRunId(r.id); setEvidence(undefined); const s = r.pending ? screenOf(design, project, r.pending.blockId) : undefined; setScreenId(s?.id ?? design.screens[0]?.id ?? 'home') }} className="min-w-0 flex-1 text-left">
              <span className="block truncate text-[13px] font-medium text-slate-800">{r.name}{r.test && <span className="ml-2 rounded bg-violet-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-violet-700">sample files</span>}</span>
              <span className="block text-[11.5px] text-slate-400">{fmtTime(r.createdAt)} · {r.status === 'done' ? 'Finished' : r.status === 'waiting' ? r.pending?.label ?? 'Waiting' : r.status === 'failed' ? 'Stopped' : 'In progress'}</span>
            </button>
            <Trash2 size={14} className="hidden shrink-0 cursor-pointer text-slate-300 hover:text-rose-500 group-hover:block" onClick={() => { if (confirm(`Delete ${r.name}?`)) { void deleteRun(r.id); setRuns(runs.filter((x) => x.id !== r.id)); if (runId === r.id) setRunId(undefined) } }} />
          </div>
        )) : <p className="px-4 py-4 text-[12.5px] text-slate-400">No runs yet. {samples ? 'Try it with the sample files first to see every screen working.' : ''}</p>}
      </div>
    </div>
  )

  const screenView = screen && (
    <div className="mx-auto max-w-[1100px] space-y-3">
      <h2 className="text-[19px] font-semibold tracking-tight text-slate-900" data-testid="screen-title">{screen.title}</h2>
      {statusStrip}
      {checkCard && screen.id === (pendingScreen?.id ?? design!.screens[design!.screens.length - 1]?.id) && checkCard}
      {!run && <p className="rounded-xl bg-white px-3 py-2 text-[12px] text-slate-500 ring-1 ring-slate-200">This is how the screen is laid out. Start a run, or try it with the sample files, to see it filled in.</p>}
      <div className="grid grid-cols-12 gap-3">
        {screen.sections.map((s, i) => <SectionView key={s.id} s={s} ctx={ctxFor(screen, i, screen.sections.length)} />)}
      </div>
    </div>
  )

  /* ---------- layout ---------- */

  const nav = design && (
    <nav className="flex shrink-0 gap-1 overflow-x-auto border-b border-slate-200 bg-white p-2 md:w-[210px] md:flex-col md:overflow-visible md:border-b-0 md:border-r">
      <button onClick={() => setScreenId('home')} className={`flex shrink-0 items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[12.5px] font-medium ${screenId === 'home' ? `${accent.soft} ${accent.text}` : 'text-slate-600 hover:bg-slate-50'}`} data-nav="home"><Home size={14} /> Home</button>
      {design.screens.map((s, i) => (
        <button key={s.id} onClick={() => setScreenId(s.id)} className={`flex shrink-0 items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[12.5px] font-medium ${screenId === s.id ? `${accent.soft} ${accent.text}` : 'text-slate-600 hover:bg-slate-50'}`} data-nav={s.nav}>
          {run ? <StatusDot s={screenStatus(s)} size={14} /> : <span className="flex h-[14px] w-[14px] items-center justify-center rounded-full bg-slate-100 text-[9.5px] font-bold text-slate-500">{i + 1}</span>}
          <span className="truncate">{s.nav}</span>
        </button>
      ))}
    </nav>
  )

  const app = design ? (
    <div className={`flex min-h-0 flex-1 flex-col overflow-hidden bg-slate-50 ${full ? '' : 'rounded-2xl shadow-pop ring-1 ring-slate-200'}`} data-testid="app">
      <header className="flex h-[50px] shrink-0 items-center gap-2.5 border-b border-slate-200 bg-white px-3">
        {full && <button onClick={() => onFull(false)} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100" title="Back to Flowbuild"><ArrowLeft size={16} /></button>}
        <span className={`flex h-7 w-7 items-center justify-center rounded-lg ${accent.solid} text-[13px] font-bold text-white`}>{design.name.slice(0, 1).toUpperCase()}</span>
        <span className="truncate text-[14px] font-semibold text-slate-900" data-testid="app-name">{design.name}</span>
        {run && (
          <select value={run.id} onChange={(e) => { setRunId(e.target.value); setEvidence(undefined) }} className="ml-2 max-w-[180px] truncate rounded-lg border border-slate-200 bg-white px-2 py-1 text-[12px] text-slate-600">
            {runs.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        )}
        <span className="ml-auto" />
        {onFeedback && <button onClick={onFeedback} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2 py-1 text-[12px] font-medium text-slate-600 hover:bg-slate-50" title="Tell Claude what should change, from what you see here" data-testid="app-feedback"><MessageSquarePlus size={13} /> Feedback</button>}
        {!full && <button onClick={() => onFull(true)} className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] font-medium text-slate-500 hover:bg-slate-100" data-testid="open-app"><Maximize2 size={13} /> Open app</button>}
        {full && <button onClick={() => onFull(false)} className="hidden items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] font-medium text-slate-500 hover:bg-slate-100 sm:inline-flex"><Minimize2 size={13} /> Back to Flowbuild</button>}
      </header>
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        {nav}
        <main className="min-w-0 flex-1 overflow-auto p-4 md:p-6">{screenId === 'home' || !screen ? homeView : screenView}</main>
        {evidence && (
          <aside className="fixed inset-0 z-30 flex flex-col bg-white md:static md:z-auto md:w-[42%] md:min-w-[360px] md:max-w-[680px] md:border-l md:border-slate-200">
            <EvidencePanel target={evidence} onClose={() => setEvidence(undefined)} />
          </aside>
        )}
      </div>
    </div>
  ) : (
    <div className="flex flex-1 items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
      <div className="max-w-[420px]">
        <LayoutTemplate size={26} className="mx-auto mb-3 text-slate-300" />
        <h3 className="text-[16px] font-semibold text-slate-900">The app comes from your flowchart</h3>
        <p className="mt-1.5 text-[13px] leading-relaxed text-slate-500">When you build, Claude lays out the app’s screens from your words and makes sample files to try it on. Describe what people should see in the panel on the right, or on each block.</p>
        <button onClick={ready ? onDesign : onBuild} disabled={!!work || !project.blocks.length} className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-[13px] font-semibold text-white hover:bg-indigo-700 disabled:opacity-40" data-testid="design-app">
          {work ? <Loader2 size={15} className="animate-spin" /> : <Wand2 size={15} />} {work ?? (ready ? 'Design the app' : 'Build the tool and its app')}
        </button>
      </div>
    </div>
  )

  if (full) return <div className="flex h-full flex-col">{app}</div>

  return (
    <div className="flex h-full min-h-0">
      <div className="flex min-w-0 flex-1 flex-col bg-slate-100/70 p-3 md:p-5">{app}</div>
      <DesignPanel project={project} setProject={setProject} screen={screen} work={work} adjust={adjust} onAdjust={setAdjust} onDesign={onDesign} onSamples={onSamples} onOpenFile={openFile} />
    </div>
  )
}

function SampleCheckCard({ samples, checking, onAgain }: { samples: NonNullable<NonNullable<Project['app']>['samples']>; checking: boolean; onAgain: () => void }) {
  const c = samples.check!
  const caught = c.results.filter((r) => r.caught).length
  return (
    <div className={`rounded-2xl p-4 ring-1 ${caught === c.results.length ? 'bg-emerald-50 ring-emerald-200' : 'bg-amber-50 ring-amber-200'}`} data-testid="sample-check">
      <div className="mb-2 flex items-center gap-2 text-[13px] font-semibold text-slate-900">
        <FlaskConical size={15} /> The sample files had {c.results.length} planted problem{c.results.length === 1 ? '' : 's'}: {caught} caught
        <button onClick={onAgain} disabled={checking} className="ml-auto inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11.5px] font-medium text-slate-500 hover:bg-white/70 disabled:opacity-40">{checking ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />} Check again</button>
      </div>
      <ul className="space-y-1.5 text-[12.5px]">
        {c.results.map((r, i) => (
          <li key={i} className="flex gap-2">
            {r.caught ? <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-emerald-600" /> : <XCircle size={14} className="mt-0.5 shrink-0 text-rose-600" />}
            <span><b className="font-medium text-slate-800">{r.problem}</b>{r.how && <span className="text-slate-600"> — {r.how}</span>}</span>
          </li>
        ))}
      </ul>
      {c.other.length > 0 && <div className="mt-2 border-t border-black/5 pt-2 text-[12px] text-slate-700"><b>Also:</b> {c.other.join(' ')}</div>}
      {caught < c.results.length && <p className="mt-2 text-[11.5px] text-amber-800">To fix what was missed, say in the block’s words what it should check, then build again.</p>}
    </div>
  )
}

function DesignPanel({ project, setProject, screen, work, adjust, onAdjust, onDesign, onSamples, onOpenFile }: { project: Project; setProject: (p: Project) => void; screen?: Screen; work?: string; adjust: boolean; onAdjust: (v: boolean) => void; onDesign: () => void; onSamples: () => void; onOpenFile: (f: FileRef) => void }) {
  const [words, setWords] = useState(project.app?.words ?? '')
  const owner = screen?.blocks.length ? project.blocks.find((b) => b.id === screen.blocks[0]) : undefined
  const [view, setView] = useState(owner?.view ?? '')
  useEffect(() => setWords(project.app?.words ?? ''), [project.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setView(owner?.view ?? ''), [owner?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const state = designState(project)
  const sstate = samplesState(project)
  const ready = project.blocks.length > 0 && project.blocks.every((b) => blockState(project, b) === 'built')
  const design = project.app?.design
  const samples = project.app?.samples
  const hasData = project.blocks.some((b) => b.kind === 'data')
  const saveWords = () => words !== (project.app?.words ?? '') && setProject({ ...project, app: { ...project.app, words }, updatedAt: Date.now() })
  const saveView = () => owner && view !== (owner.view ?? '') && setProject({ ...project, blocks: project.blocks.map((b) => (b.id === owner.id ? { ...b, view: view || undefined } : b)), updatedAt: Date.now() })
  const head = 'mb-1.5 text-[11.5px] font-semibold uppercase tracking-[.06em] text-slate-500'
  const ta = 'w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-[12.5px] leading-relaxed outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100'
  return (
    <aside className="hidden w-[340px] shrink-0 space-y-5 overflow-auto border-l border-slate-200 bg-white p-4 md:block" data-testid="design-panel">
      <div>
        <div className="flex items-center gap-2">
          <span className="text-[15px] font-semibold text-slate-900">The app</span>
          <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${state === 'current' ? 'bg-emerald-50 text-emerald-700' : state === 'stale' ? 'bg-amber-50 text-amber-700' : 'bg-slate-100 text-slate-500'}`}>{state === 'current' ? 'Up to date' : state === 'stale' ? 'Needs updating' : 'Not designed yet'}</span>
        </div>
        <p className="mt-1 text-[12px] leading-relaxed text-slate-500">Claude lays out the screens from the flowchart and your words. Say what people should see; you don’t have to design anything.</p>
        <button onClick={onDesign} disabled={!!work || !ready || state === 'current'} className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[12.5px] font-semibold text-white hover:bg-indigo-700 disabled:opacity-40" data-testid="redesign">
          {work ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />} {work ?? (state === 'none' ? 'Design the app' : 'Update the design')}
        </button>
        {!ready && project.blocks.length > 0 && <p className="mt-1.5 text-[11.5px] text-amber-700">Build the flowchart first; the design follows it.</p>}
      </div>
      <div>
        <div className={head}>The app as a whole</div>
        <textarea value={words} onChange={(e) => setWords(e.target.value)} onBlur={saveWords} placeholder="Who uses it, what the home screen shows, the look. E.g. “For staff auditors; plain and compact; teal; the results screen leads with exceptions.”" className={`${ta} min-h-[90px]`} data-testid="app-words" />
      </div>
      {screen && (
        <div>
          <div className={head}>This screen: {screen.title}</div>
          {owner ? (
            <>
              <textarea value={view} onChange={(e) => setView(e.target.value)} onBlur={saveView} placeholder="What people should see here, e.g. “totals at the top; only the exceptions, in red; the invoice beside them”." className={`${ta} min-h-[80px]`} data-testid="screen-words" />
              <p className="mt-1 text-[11.5px] text-slate-400">Kept with the “{owner.title}” block. Update the design to apply it.</p>
            </>
          ) : <p className="text-[12px] text-slate-500">Describe this screen in “The app as a whole” above.</p>}
          <label className="mt-2 flex cursor-pointer items-center gap-2 text-[12.5px] text-slate-700">
            <input type="checkbox" checked={adjust} onChange={(e) => onAdjust(e.target.checked)} data-testid="adjust" /> Adjust the layout by hand
          </label>
          {adjust && <p className="mt-1 text-[11.5px] text-slate-400">Move, resize or remove sections on the screen. Claude keeps your arrangement when it updates the design.</p>}
        </div>
      )}
      {design?.notes.length ? (
        <div className="rounded-xl bg-sky-50 p-3 ring-1 ring-sky-200">
          <div className="mb-1 text-[12px] font-semibold text-sky-900">Notes from the design</div>
          <ul className="space-y-1 text-[12px] text-sky-900">{design.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
        </div>
      ) : null}
      {hasData && (
        <div>
          <div className="flex items-center gap-2">
            <span className={head + ' mb-0'}>Sample files</span>
            <span className={`ml-auto rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${sstate === 'current' ? 'bg-emerald-50 text-emerald-700' : sstate === 'stale' ? 'bg-amber-50 text-amber-700' : 'bg-slate-100 text-slate-500'}`}>{sstate === 'current' ? 'Ready' : sstate === 'stale' ? 'From an older flowchart' : 'None yet'}</span>
          </div>
          {samples ? (
            <div className="mt-2 space-y-2">
              <p className="text-[12px] leading-relaxed text-slate-600">{samples.scenario}</p>
              <div className="flex flex-wrap gap-1.5" data-testid="sample-files">{samples.files.map((f) => <FileChip key={f.file.id} f={f.file} onOpen={onOpenFile} />)}</div>
              {samples.planted.length > 0 && (
                <details className="text-[12px] text-slate-600">
                  <summary className="cursor-pointer font-medium text-slate-700">{samples.planted.length} problems planted on purpose</summary>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4">{samples.planted.map((x, i) => <li key={i}>{x.problem} <span className="text-slate-400">({x.where})</span></li>)}</ul>
                </details>
              )}
              {samples.check && <p className="text-[12px] text-slate-600">Last check: <b>{samples.check.results.filter((r) => r.caught).length} of {samples.check.results.length}</b> caught.</p>}
            </div>
          ) : <p className="mt-1 text-[12px] text-slate-500">Claude makes a small, realistic set of files with a few problems planted, so you can try the app before using real files.</p>}
          <button onClick={onSamples} disabled={!!work || !ready} className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-[12.5px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40" data-testid="make-samples">
            <Play size={12} /> {samples ? 'Make new sample files' : 'Make sample files'}
          </button>
        </div>
      )}
    </aside>
  )
}
