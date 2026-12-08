import { useCallback, useEffect, useRef, useState } from 'react'
import { ReactFlowProvider } from '@xyflow/react'
import { ChevronDown, LayoutGrid, Loader2, Plus, Sparkles, Square, Trash2, Workflow } from 'lucide-react'
import type { Blueprint, ChatMessage } from './model'
import { newBlueprint, useBlueprints } from './store'
import { applyChanges, askAssistant, clarify, designFlow, writePrompts } from './design'
import { layout } from './layout'
import { getSample } from './lib/claude'
import { uid } from './lib/util'
import Canvas from './ui/Canvas'
import StepPanel from './ui/StepPanel'
import { Assistant, Overview, Questions, Start } from './ui/Panels'
import { exampleBlueprint } from './example'
import { buildPackage, writePackage } from './package'
import PackageView, { YourFiles } from './ui/PackageView'

function Menu({ all, current, onOpen, onNew, onDelete }: { all: Blueprint[]; current: Blueprint; onOpen: (id: string) => void; onNew: () => void; onDelete: () => void }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="relative min-w-0">
      <button onClick={() => setOpen(!open)} className="flex min-w-0 items-center gap-1 rounded-lg px-2 py-1 text-[14px] font-semibold text-slate-800 hover:bg-slate-100" data-testid="menu"><span className="truncate">{current.name}</span><ChevronDown size={14} className="shrink-0 text-slate-400" /></button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute left-0 top-9 z-50 w-[280px] rounded-xl bg-white p-1.5 shadow-pop ring-1 ring-slate-200">
            {all.map((b) => <button key={b.id} onClick={() => { onOpen(b.id); setOpen(false) }} className={`block w-full truncate rounded-lg px-2.5 py-1.5 text-left text-[13px] ${b.id === current.id ? 'bg-indigo-50 font-semibold text-indigo-800' : 'text-slate-700 hover:bg-slate-50'}`}>{b.name}</button>)}
            <div className="my-1 border-t border-slate-100" />
            <button onClick={() => { onNew(); setOpen(false) }} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] text-slate-700 hover:bg-slate-50" data-testid="new"><Plus size={14} /> New blueprint</button>
            <button onClick={() => { if (confirm(`Delete “${current.name}”?`)) onDelete(); setOpen(false) }} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] text-rose-700 hover:bg-rose-50"><Trash2 size={14} /> Delete this one</button>
          </div>
        </>
      )}
    </div>
  )
}

export default function App() {
  const { bp: stored, setBp, all, open, add, remove } = useBlueprints()
  const [claudeOk, setClaudeOk] = useState<boolean>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [sel, setSel] = useState<string>()
  const [focus, setFocus] = useState<{ ids: string[]; n: number }>({ ids: [], n: 0 })
  const [assistant, setAssistant] = useState(false)
  const [thinking, setThinking] = useState(false)
  const [chatError, setChatError] = useState<string>()
  const [view, setView] = useState<'flow' | 'package'>('flow')
  const [openFile, setOpenFile] = useState<{ id: string; n: number }>()
  const showFile = (id: string) => { setOpenFile((o) => ({ id, n: (o?.n ?? 0) + 1 })); setView('package') }
  const abort = useRef<AbortController>(undefined)
  const latest = useRef<Blueprint | undefined>(stored)
  latest.current = stored

  useEffect(() => { void getSample().then((s) => setClaudeOk(!!s)) }, [])
  // Always have something open
  useEffect(() => { if (!stored) add(all.length ? all[0] : newBlueprint()) }, [stored]) // eslint-disable-line react-hooks/exhaustive-deps
  // Work cut off by a reload isn't still going
  useEffect(() => {
    const b = latest.current
    if (b?.steps.some((s) => s.writing) || b?.files?.some((f) => f.writing)) setBp({ ...b, stage: b.stage === 'designing' ? 'ready' : b.stage, steps: b.steps.map((s) => (s.writing ? { ...s, writing: false, error: 'Stopped before the prompt was written.' } : s)), files: b.files?.map((f) => (f.writing ? { ...f, writing: false, error: 'Stopped before the file was written.' } : f)) })
  }, [stored?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const get = useCallback(() => latest.current!, [])
  const update = useCallback((f: (b: Blueprint) => Blueprint) => { const next = { ...f(latest.current!), updatedAt: Date.now() }; latest.current = next; setBp(next) }, [setBp])
  const set = useCallback((b: Blueprint) => { latest.current = b; setBp(b) }, [setBp])

  const design = useCallback(async () => {
    abort.current = new AbortController()
    const signal = abort.current.signal
    const before = get()
    setBusy(true); setError(undefined); setSel(undefined)
    set({ ...before, stage: 'designing', steps: [], links: [], error: undefined })
    try {
      const drawn = await designFlow(get(), signal)
      set(drawn)
      setFocus((f) => ({ ids: [], n: f.n + 1 }))
      await writePrompts(get, update, drawn.steps.filter((s) => s.kind === 'ai').map((s) => s.id), signal)
      update((b) => ({ ...b, stage: 'ready' }))
      if (!signal.aborted) await buildPackage(get, update, signal)
    } catch (e) {
      const msg = (e as Error).message
      if (get().steps.length) update((b) => ({ ...b, stage: 'ready', steps: b.steps.map((s) => (s.writing ? { ...s, writing: false, error: msg } : s)), files: (b.files ?? []).map((f) => (f.writing ? { ...f, writing: false, error: msg } : f)) }))
      else { set({ ...before, stage: before.questions ? 'questions' : 'brief' }); setError(msg) }
    }
    setBusy(false)
  }, [get, set, update])

  const ask = useCallback(async () => {
    abort.current = new AbortController()
    setBusy(true); setError(undefined)
    try {
      const r = await clarify(get(), abort.current.signal)
      update((b) => ({ ...b, name: r.name, questions: r.questions, stage: 'questions' }))
      setBusy(false)
      if (!r.questions.length) await design()
    } catch (e) { setError((e as Error).message); setBusy(false) }
  }, [get, update, design])

  const writeOne = useCallback(async (id: string) => {
    await writePrompts(get, update, [id])
  }, [get, update])

  const pkg = useCallback(async () => {
    abort.current = new AbortController()
    setBusy(true); setError(undefined)
    try { await buildPackage(get, update, abort.current.signal) } catch (e) { setError((e as Error).message) }
    setBusy(false)
  }, [get, update])

  const writeFiles = useCallback(async (ids: string[], notes?: Map<string, string>) => {
    await writePackage(get, update, ids, undefined, notes)
  }, [get, update])

  /** A script for a step that has none: planned from the step and written */
  const addScript = useCallback(async (stepId: string) => {
    const s = get().steps.find((x) => x.id === stepId)
    if (!s) return
    let path = `scripts/${s.title.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'step'}.py`
    for (let i = 2; get().files?.some((f) => f.path === path); i++) path = path.replace(/(_\d+)?\.py$/, `_${i}.py`)
    const f = { id: uid('f'), path, role: 'script' as const, about: `The code for “${s.title}”: ${s.does}${s.detail ? ` ${s.detail}` : ''}`, step: s.id }
    update((b) => ({ ...b, files: [...(b.files ?? []), f] }))
    showFile(f.id)
    await writePackage(get, update, [f.id])
  }, [get, update])

  const send = useCallback(async (text: string) => {
    abort.current = new AbortController()
    const mine: ChatMessage = { id: uid('m'), role: 'you', text, at: Date.now() }
    const history = get().chat ?? []
    update((b) => ({ ...b, chat: [...(b.chat ?? []), mine] }))
    setThinking(true); setChatError(undefined)
    try {
      const r = await askAssistant(get(), text, history, abort.current.signal)
      update((b) => ({ ...b, chat: [...(b.chat ?? []), { id: uid('m'), role: 'claude', text: r.reply, ...(r.changes.length ? { changes: r.changes, status: 'proposed' as const } : {}), at: Date.now() }] }))
    } catch (e) { setChatError((e as Error).message) }
    setThinking(false)
  }, [get, update])

  const applyChat = useCallback(async (m: ChatMessage, only: number[]) => {
    const picked = (m.changes ?? []).filter((_, i) => only.includes(i))
    const r = applyChanges(get(), picked)
    const outcome = [...r.done, ...r.skipped.map((s) => `Couldn’t: ${s}`)]
    set({ ...r.bp, chat: (r.bp.chat ?? []).map((x) => (x.id === m.id ? { ...x, status: 'applied' as const, outcome } : x)) })
    const changed = r.bp.steps.filter((s) => s.changed).map((s) => s.id)
    setFocus((f) => ({ ids: changed, n: f.n + 1 }))
    if (r.rewrite.size || r.rewriteFiles.size) {
      setBusy(true)
      if (r.rewrite.size) await writePrompts(get, update, [...r.rewrite.keys()], undefined, r.rewrite)
      if (r.rewriteFiles.size) await writePackage(get, update, [...r.rewriteFiles.keys()], undefined, r.rewriteFiles)
      setBusy(false)
    }
  }, [get, set, update])

  const openExample = () => { const ex = exampleBlueprint(); add(ex); setSel(undefined) }
  const importFile = (text: string) => {
    try {
      const j = JSON.parse(text) as { flowbuild?: number; blueprint?: Blueprint }
      if (!j.blueprint?.steps) throw new Error()
      add({ ...j.blueprint, id: uid('bp'), updatedAt: Date.now() })
    } catch { setError('That file isn’t a saved Flowbuild blueprint.') }
  }

  if (!stored) return null
  const bp = stored
  const step = bp.steps.find((s) => s.id === sel)
  const marked = bp.steps.filter((s) => s.changed)
  const writing = bp.steps.filter((s) => s.writing).length
  const writingFiles = (bp.files ?? []).filter((f) => f.writing).length
  const nFiles = (bp.files ?? []).length
  const showStep = (id: string) => { setView('flow'); setSel(id); setFocus((f) => ({ ids: [id], n: f.n + 1 })) }

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-[52px] shrink-0 items-center gap-2 border-b border-slate-200 bg-white px-3">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white"><Workflow size={16} /></span>
        <span className="hidden text-[14px] font-semibold text-slate-900 sm:inline">Flowbuild</span>
        <span className="hidden h-5 w-px bg-slate-200 sm:block" />
        <Menu all={all} current={bp} onOpen={(id) => { open(id); setSel(undefined) }} onNew={() => { add(newBlueprint()); setSel(undefined) }} onDelete={() => remove(bp.id)} />
        <span className="ml-auto" />
        {claudeOk === false && <span className="hidden text-[12px] text-amber-700 sm:inline">Claude isn’t available in this view</span>}
        {(busy || writing > 0 || writingFiles > 0) && (
          <span className="inline-flex items-center gap-1.5 rounded-lg bg-violet-50 px-2.5 py-1 text-[12px] font-medium text-violet-800" data-testid="working">
            <Loader2 size={13} className="animate-spin" /> {bp.steps.length === 0 ? 'Designing…' : writing ? `Writing ${writing} prompt${writing === 1 ? '' : 's'}…` : writingFiles ? `Writing ${writingFiles} file${writingFiles === 1 ? '' : 's'}…` : 'Working…'}
            {busy && <button onClick={() => abort.current?.abort()} className="ml-1 rounded p-0.5 hover:bg-violet-100" title="Stop"><Square size={11} /></button>}
          </span>
        )}
        {(bp.stage === 'ready' || bp.stage === 'designing') && bp.steps.length > 0 && (
          <>
            <div className="flex rounded-xl bg-slate-100 p-0.5">
              {(['flow', 'package'] as const).map((v) => <button key={v} onClick={() => setView(v)} className={`rounded-lg px-3 py-1 text-[12.5px] font-semibold ${view === v ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`} data-view={v}>{v === 'flow' ? 'Flowchart' : `Package${nFiles ? ` · ${nFiles}` : ''}`}</button>)}
            </div>
            {view === 'flow' && <button onClick={() => { update((b) => layout(b)); setFocus((f) => ({ ids: [], n: f.n + 1 })) }} className="hidden items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-[12.5px] font-semibold text-slate-700 hover:bg-slate-50 sm:inline-flex" title="Lay the flowchart out again"><LayoutGrid size={13} /> Tidy</button>}
            <button onClick={() => setAssistant(!assistant)} className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[12.5px] font-semibold ${assistant ? 'border-indigo-200 bg-indigo-50 text-indigo-700' : 'border-slate-200 text-slate-700 hover:bg-slate-50'}`} data-testid="assistant"><Sparkles size={13} /> Change the design</button>
          </>
        )}
      </header>

      {bp.stage === 'brief' && <Start bp={bp} files={<YourFiles bp={bp} onChange={set} />} onChange={set} onAsk={() => void ask()} onDesign={() => void design()} busy={busy} error={error} recent={all} onOpen={open} onExample={openExample} onImport={importFile} />}
      {bp.stage === 'questions' && <Questions bp={bp} onChange={set} onDesign={() => void design()} onBack={() => set({ ...bp, stage: 'brief' })} busy={busy} />}
      {(bp.stage === 'designing' || bp.stage === 'ready') && bp.steps.length > 0 && view === 'package' && (
        <div className="min-h-0 flex-1"><PackageView bp={bp} onChange={update} busy={busy} onBuild={() => void pkg()} onWrite={(ids, notes) => void writeFiles(ids, notes)} onStep={showStep} open={openFile} /></div>
      )}
      {(bp.stage === 'designing' || bp.stage === 'ready') && (bp.steps.length === 0 || view === 'flow') && (
        bp.steps.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center" data-testid="designing">
            <Loader2 size={26} className="animate-spin text-indigo-500" />
            <div className="text-[16px] font-semibold text-slate-800">Designing the flowchart…</div>
            <div className="max-w-[420px] text-[13px] text-slate-500">Claude is working out the steps, what the AI should and shouldn’t do, and where a person checks. Then it writes each AI step’s prompt.</div>
            <button onClick={() => abort.current?.abort()} className="text-[12.5px] text-slate-500 hover:underline">Stop</button>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col md:flex-row">
            <div className="relative h-[55vh] min-w-0 md:h-auto md:flex-1">
              {marked.length > 0 && (
                <div className="absolute left-1/2 top-3 z-10 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full bg-white py-1 pl-3 pr-1 text-[12px] text-slate-700 shadow-pop ring-1 ring-violet-200" data-testid="changes-bar">
                  <Sparkles size={13} className="text-violet-600" /> {marked.length} step{marked.length === 1 ? '' : 's'} changed, marked in purple
                  <button onClick={() => update((b) => ({ ...b, steps: b.steps.map(({ changed: _, ...s }) => s) }))} className="rounded-full px-2.5 py-1 font-semibold text-violet-700 hover:bg-violet-50">Clear marks</button>
                </div>
              )}
              <ReactFlowProvider key={bp.id}>
                <Canvas bp={bp} selected={sel} onSelect={setSel} onMove={set} focus={focus} />
              </ReactFlowProvider>
            </div>
            <aside className="min-h-0 flex-1 border-t border-slate-200 bg-white md:w-[420px] md:flex-none md:border-l md:border-t-0">
              {step
                ? <StepPanel key={step.id} bp={bp} step={step} onChange={(s) => update((b) => ({ ...b, steps: b.steps.map((x) => (x.id === s.id ? s : x)) }))} onClose={() => setSel(undefined)} onWrite={() => void writeOne(step.id)} onOpenFile={showFile} onAddScript={() => void addScript(step.id)} />
                : <Overview bp={bp} onChange={set} onSelect={(id) => { setSel(id); setFocus((f) => ({ ids: [id], n: f.n + 1 })) }} onPackage={() => setView('package')} />}
            </aside>
          </div>
        )
      )}

      {assistant && bp.stage !== 'brief' && bp.stage !== 'questions' && (
        <Assistant bp={bp} busy={busy || writing > 0} thinking={thinking} error={chatError} onSend={(t) => void send(t)} onApply={(m, only) => void applyChat(m, only)} onDiscard={(m) => update((b) => ({ ...b, chat: (b.chat ?? []).map((x) => (x.id === m.id ? { ...x, status: 'discarded' as const } : x)) }))} onClose={() => setAssistant(false)} onStop={() => abort.current?.abort()} />
      )}
    </div>
  )
}
