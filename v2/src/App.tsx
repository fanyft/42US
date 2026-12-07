import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ReactFlowProvider, useReactFlow } from '@xyflow/react'
import { AlertTriangle, AppWindow, Sparkles, ChevronDown, FileUp, LayoutGrid, Loader2, Pencil, Plus, ScrollText, Square, Trash2, Wand2, Workflow } from 'lucide-react'
import type { Block, BlockKind, Project } from './model'
import { KINDS, kindInfo } from './blocks'
import Canvas, { DND, NODE_W, absPos } from './ui/Canvas'
import { BlockPanel, ConnectorsNote, EdgePanel } from './ui/BlockPanel'
import AppView from './ui/AppView'
import Assistant, { type Looking } from './ui/Assistant'
import { blockState, buildProject } from './build/compile'
import { draftFromProcedure, layout } from './build/draft'
import { designApp, designState } from './build/design'
import { makeSamples, samplesState } from './build/samples'
import { byId, enclosing, upstream } from './engine/graph'
import { deleteProject, loadIndex, loadProject, newProject, saveIndex, saveProject, putFile } from './lib/store'
import { getSample } from './lib/claude'
import { textOf } from './lib/files'
import { uid } from './lib/util'
import { exampleProject } from './example'

function useProject(): [Project, (p: Project) => void, (id: string) => void, () => void, () => void] {
  const [project, setProject] = useState<Project>(() => {
    const ix = loadIndex()
    const p = (ix.activeId && loadProject(ix.activeId)) || (ix.list[0] && loadProject(ix.list[0].id))
    if (p) return p
    const fresh = newProject()
    saveProject(fresh)
    saveIndex({ ...loadIndex(), activeId: fresh.id })
    return fresh
  })
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const update = useCallback((p: Project) => {
    setProject(p)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => saveProject(p), 250)
  }, [])
  const open = useCallback((id: string) => {
    const p = loadProject(id)
    if (!p) return
    saveIndex({ ...loadIndex(), activeId: id })
    setProject(p)
  }, [])
  const create = useCallback(() => {
    const p = newProject()
    saveProject(p)
    saveIndex({ ...loadIndex(), activeId: p.id })
    setProject(p)
  }, [])
  const remove = useCallback(() => {
    deleteProject(project.id)
    const ix = loadIndex()
    const next = ix.list[0] && loadProject(ix.list[0].id)
    if (next) { saveIndex({ ...ix, activeId: next.id }); setProject(next) }
    else create()
  }, [project.id, create])
  return [project, update, open, create, remove]
}

function ProjectMenu({ project, onRename, onOpen, onCreate, onDelete, onExample }: { project: Project; onRename: (n: string) => void; onOpen: (id: string) => void; onCreate: () => void; onDelete: () => void; onExample: () => void }) {
  const [open, setOpen] = useState(false)
  const list = loadIndex().list
  return (
    <div className="relative">
      <button onClick={() => setOpen(!open)} className="flex max-w-[240px] items-center gap-1.5 rounded-lg px-2 py-1 text-[14px] font-semibold text-slate-900 hover:bg-slate-100" data-testid="project-menu">
        <span className="truncate">{project.name}</span> <ChevronDown size={14} className="shrink-0 text-slate-400" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute left-0 top-full z-50 mt-1 w-[280px] rounded-xl border border-slate-200 bg-white p-1.5 shadow-pop">
            <div className="max-h-[300px] overflow-auto">
              {list.map((m) => (
                <button key={m.id} onClick={() => { onOpen(m.id); setOpen(false) }} className={`block w-full truncate rounded-lg px-2.5 py-1.5 text-left text-[13px] ${m.id === project.id ? 'bg-indigo-50 font-semibold text-indigo-700' : 'text-slate-700 hover:bg-slate-50'}`}>{m.name}</button>
              ))}
            </div>
            <div className="mt-1 border-t border-slate-100 pt-1">
              <button onClick={() => { const n = prompt('Name this tool', project.name); if (n?.trim()) onRename(n.trim()); setOpen(false) }} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] text-slate-700 hover:bg-slate-50"><Pencil size={13} /> Rename</button>
              <button onClick={() => { onCreate(); setOpen(false) }} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] text-slate-700 hover:bg-slate-50"><Plus size={13} /> New tool</button>
              <button onClick={() => { onExample(); setOpen(false) }} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] text-slate-700 hover:bg-slate-50" data-testid="add-example"><ScrollText size={13} /> Add the Invoice vouching example</button>
              <button onClick={() => { if (confirm(`Delete “${project.name}” and its runs?`)) onDelete(); setOpen(false) }} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] text-rose-600 hover:bg-rose-50"><Trash2 size={13} /> Delete</button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

function Palette({ onAdd }: { onAdd: (k: BlockKind) => void }) {
  return (
    <aside className="hidden w-[208px] shrink-0 overflow-auto border-r border-slate-200 bg-white p-3 md:block">
      <div className="mb-2 px-1 text-[11px] font-semibold uppercase tracking-[.08em] text-slate-400">Blocks</div>
      <div className="space-y-1">
        {KINDS.map((k) => {
          const Icon = k.icon
          return (
            <button
              key={k.kind}
              draggable
              onDragStart={(e) => { e.dataTransfer.setData(DND, k.kind); e.dataTransfer.effectAllowed = 'move' }}
              onClick={() => onAdd(k.kind)}
              className="flex w-full items-start gap-2 rounded-xl px-2 py-1.5 text-left hover:bg-slate-50"
              title="Drag onto the flowchart, or click to add"
              data-kind={k.kind}
            >
              <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg ${k.color.bg} ${k.color.text} ring-1 ${k.color.ring}`}><Icon size={13} /></span>
              <span className="min-w-0">
                <span className="block text-[12.5px] font-semibold text-slate-800">{k.name}</span>
                <span className="block text-[11px] leading-snug text-slate-500">{k.line}</span>
              </span>
            </button>
          )
        })}
      </div>
      <div className="mt-4 px-1"><ConnectorsNote /></div>
    </aside>
  )
}

function ToolPanel({ project, onChange, onDraft, drafting }: { project: Project; onChange: (p: Project) => void; onDraft: (text: string) => void; drafting: boolean }) {
  const [proc, setProc] = useState(project.procedure ?? '')
  const [reading, setReading] = useState(false)
  useEffect(() => setProc(project.procedure ?? ''), [project.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const issues = project.blocks.filter((b) => b.understanding?.cannot.length)
  const states = project.blocks.map((b) => blockState(project, b))
  return (
    <div className="space-y-5 p-4">
      <div>
        <div className="text-[16px] font-semibold text-slate-900">{project.name}</div>
        <p className="mt-1 text-[12.5px] leading-relaxed text-slate-500">Draw the process with the blocks on the left, in any order, as often as you need. Describe each block in your own words; Claude builds the tool from them.</p>
      </div>
      <div className="grid grid-cols-3 gap-2 text-center">
        {[['Blocks', project.blocks.length], ['Built', states.filter((s) => s === 'built').length], ['To build', states.filter((s) => s !== 'built').length]].map(([l, n]) => (
          <div key={l} className="rounded-xl bg-slate-50 py-2 ring-1 ring-slate-200"><div className="text-[17px] font-semibold text-slate-900">{n}</div><div className="text-[11px] text-slate-500">{l}</div></div>
        ))}
      </div>
      {issues.length > 0 && (
        <div className="rounded-xl bg-amber-50 p-3 ring-1 ring-amber-200">
          <div className="mb-1 flex items-center gap-1.5 text-[12px] font-semibold text-amber-900"><AlertTriangle size={13} /> Claude flagged</div>
          <ul className="space-y-1 text-[12px] text-amber-900">{issues.map((b) => <li key={b.id}><b>{b.title}:</b> {b.understanding!.cannot[0]}</li>)}</ul>
        </div>
      )}
      <div>
        <div className="mb-1 flex items-center">
          <span className="text-[11.5px] font-semibold uppercase tracking-[.06em] text-slate-500">Documented procedure</span>
          <label className="ml-auto inline-flex cursor-pointer items-center gap-1 text-[12px] font-medium text-indigo-600">
            {reading ? <Loader2 size={12} className="animate-spin" /> : <FileUp size={12} />} Upload
            <input type="file" className="hidden" accept=".pdf,.docx,.txt,.md" onChange={async (e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (!f) return
              setReading(true)
              const text = await textOf(await putFile(f))
              setReading(false)
              setProc(text)
              onChange({ ...project, procedure: text, updatedAt: Date.now() })
            }} />
          </label>
        </div>
        <textarea value={proc} onChange={(e) => setProc(e.target.value)} onBlur={() => proc !== (project.procedure ?? '') && onChange({ ...project, procedure: proc || undefined, updatedAt: Date.now() })} placeholder="Paste the firm’s procedure for this test, if there is one. Claude reads it as background for every block." className="min-h-[140px] w-full rounded-xl border border-slate-200 px-3 py-2 text-[12.5px] leading-relaxed outline-none focus:border-indigo-400" data-testid="procedure" />
        <button disabled={!proc.trim() || drafting} onClick={() => { if (!project.blocks.length || confirm('Replace the flowchart with a new draft from the procedure?')) onDraft(proc) }} className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[12.5px] font-semibold text-white hover:bg-indigo-700 disabled:opacity-40" data-testid="draft">
          {drafting ? <Loader2 size={13} className="animate-spin" /> : <ScrollText size={13} />} {drafting ? 'Drafting the flowchart…' : 'Draft the flowchart from it'}
        </button>
      </div>
      {project.blocks.length > 1 && <button onClick={() => onChange(layout(project))} className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-slate-600 hover:text-slate-900"><LayoutGrid size={13} /> Tidy the layout</button>}
    </div>
  )
}

function Designer({ project, setProject, building, onBuild, onDraft, drafting, focus }: { project: Project; setProject: (p: Project) => void; building?: string; onBuild: (only?: Set<string>) => void; onDraft: (text: string) => void; drafting: boolean; focus?: number }) {
  const [sel, setSel] = useState<string>()
  const [selEdge, setSelEdge] = useState<string>()
  const rf = useReactFlow()
  const changed = project.blocks.filter((b) => b.changed)
  // Asked to show what the assistant changed: frame those blocks and open the first
  useEffect(() => {
    if (!focus) return
    const ids = project.blocks.filter((b) => b.changed).map((b) => b.id)
    if (!ids.length) return
    setSel(project.blocks.find((b) => b.changed && b.kind !== 'foreach')?.id ?? ids[0])
    setSelEdge(undefined)
    const t = setTimeout(() => void rf.fitView({ nodes: ids.map((id) => ({ id })), padding: 0.35, duration: 400, maxZoom: 1.1 }), 80)
    return () => clearTimeout(t)
  }, [focus]) // eslint-disable-line react-hooks/exhaustive-deps
  const clearMarks = () => setProject({ ...project, blocks: project.blocks.map(({ changed: _, ...b }) => b), edges: project.edges.map(({ changed: _, ...e }) => e), updatedAt: Date.now() })
  const block = project.blocks.find((b) => b.id === sel)
  const edge = project.edges.find((e) => e.id === selEdge)

  const add = useCallback((kind: BlockKind, pos?: { x: number; y: number }) => {
    let at = pos
    if (!at) {
      const el = document.querySelector('.react-flow')?.getBoundingClientRect()
      const c = el ? rf.screenToFlowPosition({ x: el.left + el.width / 2, y: el.top + el.height / 2 }) : { x: 0, y: 0 }
      at = { x: c.x - NODE_W / 2 + (project.blocks.length % 4) * 16, y: c.y - 40 + (project.blocks.length % 4) * 16 }
    }
    const b: Block = { id: uid('b'), kind, title: kindInfo(kind).name, words: '', x: Math.round(at.x), y: Math.round(at.y), ...(kind === 'foreach' ? { w: 560, h: 320 } : {}) }
    // Dropped inside a box: it goes in the box
    const map = byId(project)
    const box = kind === 'foreach' ? undefined : project.blocks.filter((x) => x.kind === 'foreach').map((x) => ({ x, a: absPos(x, map) })).find(({ x, a }) => at!.x + NODE_W / 2 > a.x && at!.x + NODE_W / 2 < a.x + (x.w ?? 560) && at!.y + 30 > a.y && at!.y + 30 < a.y + (x.h ?? 320))
    if (box) { b.parent = box.x.id; b.x = Math.round(at.x - box.a.x); b.y = Math.round(at.y - box.a.y) }
    setProject({ ...project, blocks: [...project.blocks, b], updatedAt: Date.now() })
    setSel(b.id)
    setSelEdge(undefined)
  }, [project, setProject, rf])

  const changeBlock = (b: Block) => setProject({ ...project, blocks: project.blocks.map((x) => (x.id === b.id ? b : x)), updatedAt: Date.now() })
  const deleteBlock = (id: string) => {
    const gone = new Set([id])
    for (const b of project.blocks) if (b.parent && gone.has(b.parent)) gone.add(b.id)
    setProject({ ...project, blocks: project.blocks.filter((b) => !gone.has(b.id)), edges: project.edges.filter((e) => !gone.has(e.from) && !gone.has(e.to)), updatedAt: Date.now() })
    setSel(undefined)
  }

  return (
    <div className="flex h-full min-h-0">
      <Palette onAdd={(k) => add(k)} />
      <div className="relative min-w-0 flex-1">
        {changed.length > 0 && (
          <div className="absolute left-1/2 top-3 z-10 flex -translate-x-1/2 items-center gap-2 rounded-full bg-white py-1 pl-3 pr-1 text-[12px] text-slate-700 shadow-pop ring-1 ring-violet-200" data-testid="changes-bar">
            <Sparkles size={13} className="text-violet-600" />
            <span>The assistant changed {changed.length} block{changed.length === 1 ? '' : 's'}, marked in purple. Click one to see what changed.</span>
            <button onClick={clearMarks} className="rounded-full px-2.5 py-1 font-semibold text-violet-700 hover:bg-violet-50" data-testid="clear-marks">Clear marks</button>
          </div>
        )}
        <Canvas
          project={project}
          selected={sel}
          selectedEdge={selEdge}
          building={building}
          onChange={setProject}
          onSelect={setSel}
          onSelectEdge={setSelEdge}
          onAdd={add}
          empty={<>
            <h3 className="text-[16px] font-semibold text-slate-900">Draw your process</h3>
            <p className="mt-1.5 text-[13px] leading-relaxed text-slate-500">Drag blocks from the left and connect them with arrows. Use each kind as often as you need, or not at all. Describe each step in your own words.</p>
            <label className="mt-4 inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-[13px] font-medium text-slate-700 hover:bg-slate-50">
              {drafting ? <Loader2 size={15} className="animate-spin" /> : <ScrollText size={15} />} {drafting ? 'Drafting from your procedure…' : 'Or start from a documented procedure'}
              <input type="file" className="hidden" accept=".pdf,.docx,.txt,.md" disabled={drafting} onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onDraft(await textOf(await putFile(f))) }} />
            </label>
            <div className="mt-4 flex flex-wrap justify-center gap-1.5 md:hidden">{KINDS.map((k) => <button key={k.kind} onClick={() => add(k.kind)} className="rounded-lg bg-slate-100 px-2 py-1 text-[12px]">{k.name}</button>)}</div>
          </>}
        />
      </div>
      <aside className="hidden w-[380px] shrink-0 border-l border-slate-200 bg-white md:block" data-testid="panel">
        {block ? (
          <BlockPanel key={block.id} project={project} block={block} building={building === block.id} onChange={changeBlock} onDelete={() => deleteBlock(block.id)} onBuild={() => {
            const ids = new Set([block.id, ...upstream(project, block.id).map((x) => x.block.id), ...enclosing(block, byId(project)).map((x) => x.id)])
            onBuild(ids)
          }} />
        ) : edge ? (
          <EdgePanel project={project} edge={edge} onChange={(e) => setProject({ ...project, edges: project.edges.map((x) => (x.id === e.id ? e : x)), updatedAt: Date.now() })} onDelete={() => { setProject({ ...project, edges: project.edges.filter((x) => x.id !== edge.id), updatedAt: Date.now() }); setSelEdge(undefined) }} />
        ) : (
          <ToolPanel project={project} onChange={setProject} onDraft={onDraft} drafting={drafting} />
        )}
      </aside>
    </div>
  )
}

export default function App() {
  const [project, setProject, open, create, remove] = useProject()
  const [tab, setTab] = useState<'design' | 'app'>('design')
  const [full, setFull] = useState(false)
  const [work, setWork] = useState<string>()
  const [building, setBuilding] = useState<string>()
  const [buildMsg, setBuildMsg] = useState<string>()
  const [claudeOk, setClaudeOk] = useState<boolean>()
  const [drafting, setDrafting] = useState(false)
  const [info, setInfo] = useState<string[]>()
  const [readyNote, setReadyNote] = useState(false)
  const [assistant, setAssistant] = useState(false)
  // The run and screen on view in the app, so feedback can be about them
  const [looking, setLooking] = useState<Looking>()
  const [forgot, setForgot] = useState<string>()
  const [focus, setFocus] = useState(0)
  const showChanges = () => { setFull(false); setTab('design'); setAssistant(false); setReadyNote(false); setFocus((n) => n + 1) }
  const abort = useRef<AbortController>(undefined)
  const latest = useRef(project)
  latest.current = project

  useEffect(() => { void getSample().then((s) => setClaudeOk(!!s)) }, [])

  const addExample = useCallback(async (openIt: boolean) => {
    const ex = await exampleProject()
    saveProject(ex)
    if (openIt) open(ex.id)
  }, [open])
  // The example comes with Flowbuild: added once, and opened if nothing else is there yet
  useEffect(() => {
    try {
      if (localStorage.getItem('fb2.example')) return
      localStorage.setItem('fb2.example', '1')
    } catch { return }
    const cur = latest.current
    void addExample(!cur.blocks.length && cur.name === 'Untitled tool')
  }, [addExample])

  const toBuild = useMemo(() => project.blocks.filter((b) => blockState(project, b) !== 'built'), [project])
  const next = !project.blocks.length ? undefined : toBuild.length ? `Build ${toBuild.length} block${toBuild.length === 1 ? '' : 's'}` : designState(project) !== 'current' ? (project.app?.design ? 'Update the app' : 'Design the app') : project.blocks.some((b) => b.kind === 'data') && samplesState(project) !== 'current' ? 'Make sample files' : undefined

  const build = useCallback(async (only?: Set<string>): Promise<boolean> => {
    abort.current = new AbortController()
    setBuildMsg(undefined)
    let n = 0
    let ok = true
    try {
      await buildProject(latest.current, (p, b, phase, err) => {
        if (phase === 'start') { setBuilding(b.id); n++ }
        if (phase === 'done') {
          // Keep edits made while building: take this block's new understanding (and branch labels) onto the latest project
          const cur = latest.current
          const next: Project = { ...cur, blocks: cur.blocks.map((x) => (x.id === b.id ? { ...x, understanding: b.understanding } : x)), edges: cur.edges.map((e) => ({ ...e, label: p.edges.find((y) => y.id === e.id)?.label ?? e.label })), updatedAt: Date.now() }
          latest.current = next
          setProject(next)
        }
        if (phase === 'failed') setBuildMsg(`Couldn’t build “${b.title}”: ${err}`)
      }, abort.current.signal, only)
    } catch { ok = false /* message already shown */ }
    setBuilding(undefined)
    void n
    return ok && !abort.current.signal.aborted
  }, [setProject])

  const setApp = useCallback((app: Partial<NonNullable<Project['app']>>) => {
    const cur = latest.current
    const next: Project = { ...cur, app: { words: cur.app?.words ?? '', ...cur.app, ...app }, updatedAt: Date.now() }
    latest.current = next
    setProject(next)
  }, [setProject])

  const design = useCallback(async (): Promise<boolean> => {
    abort.current = new AbortController()
    setBuildMsg(undefined)
    setWork('Designing the app…')
    try {
      setApp({ design: await designApp(latest.current, abort.current.signal) })
      return true
    } catch (e) {
      if (!abort.current.signal.aborted) setBuildMsg(`Couldn’t design the app: ${(e as Error).message}`)
      return false
    } finally {
      setWork(undefined)
    }
  }, [setApp])

  const samples = useCallback(async (): Promise<boolean> => {
    abort.current = new AbortController()
    setBuildMsg(undefined)
    setWork('Making sample files…')
    try {
      setApp({ samples: await makeSamples(latest.current, (t) => setWork(`${t}…`), abort.current.signal) })
      return true
    } catch (e) {
      if (!abort.current.signal.aborted) setBuildMsg(`Couldn’t make sample files: ${(e as Error).message}`)
      return false
    } finally {
      setWork(undefined)
    }
  }, [setApp])

  /** Everything outstanding: the blocks, then the app's design, then sample files */
  const buildAll = useCallback(async () => {
    let p = latest.current
    if (p.blocks.some((b) => blockState(p, b) !== 'built') && !(await build())) return
    p = latest.current
    if (p.blocks.some((b) => blockState(p, b) !== 'built')) return
    let designed = false
    if (designState(p) !== 'current') { if (!(await design())) return; designed = true }
    p = latest.current
    if (p.blocks.some((b) => b.kind === 'data') && samplesState(p) !== 'current' && !(await samples())) return
    if (designed) setReadyNote(true)
  }, [build, design, samples])

  const draft = useCallback(async (text: string) => {
    if (!text.trim()) return
    setDrafting(true)
    setBuildMsg(undefined)
    try {
      const r = await draftFromProcedure(latest.current, text)
      setProject(r.project)
      setInfo(['Claude drafted the flowchart from the procedure. Check each block’s words, then build.', ...r.notes])
    } catch (e) {
      setBuildMsg(`Couldn’t draft the flowchart: ${(e as Error).message}`)
    }
    setDrafting(false)
  }, [setProject])

  const seen = (full || tab === 'app') && looking && forgot !== looking.run.id + (looking.screen ?? '') ? looking : undefined
  const assistantPanel = assistant && (
    <Assistant
      project={project}
      getProject={() => latest.current}
      setProject={(p) => { latest.current = p; setProject(p) }}
      building={!!building || !!work}
      onClose={() => setAssistant(false)}
      onApplied={(p, andBuild) => { latest.current = p; setProject(p); if (andBuild) void buildAll() }}
      looking={seen}
      onForget={() => seen && setForgot(seen.run.id + (seen.screen ?? ''))}
      top={full ? 0 : 52}
      onShow={showChanges}
    />
  )
  const feedback = () => { setForgot(undefined); setAssistant(true) }

  if (full) return (
    <>
      <AppView key={project.id} project={project} setProject={(p) => { latest.current = p; setProject(p) }} full onFull={setFull} work={work} onBuild={() => void buildAll()} onDesign={() => void design()} onSamples={() => void samples()} onLook={setLooking} onFeedback={feedback} />
      {assistantPanel}
    </>
  )

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-[52px] shrink-0 items-center gap-2 border-b border-slate-200 bg-white px-3">
        <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-600 text-white"><Workflow size={16} /></span>
        <span className="hidden text-[14px] font-bold text-slate-900 sm:block">Flowbuild</span>
        <span className="mx-1 hidden h-5 w-px bg-slate-200 sm:block" />
        <ProjectMenu project={project} onRename={(name) => setProject({ ...project, name, updatedAt: Date.now() })} onOpen={open} onCreate={create} onDelete={remove} onExample={() => void addExample(true)} />
        <nav className="ml-2 flex rounded-xl bg-slate-100 p-0.5">
          {(['design', 'app'] as const).map((t) => (
            <button key={t} onClick={() => setTab(t)} className={`rounded-lg px-3 py-1 text-[12.5px] font-semibold ${tab === t ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`} data-tab={t}>
              {t === 'design' ? 'Flowchart' : 'App'}
            </button>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          {claudeOk === false && <span className="hidden text-[12px] text-amber-700 lg:block">Claude is only available when this opens in Claude.</span>}
          {building || work ? (
            <button onClick={() => abort.current?.abort()} className="inline-flex max-w-[360px] items-center gap-1.5 rounded-xl bg-slate-100 px-3 py-1.5 text-[12.5px] font-semibold text-slate-700" title="Stop" data-testid="working-on">
              <Loader2 size={14} className="shrink-0 animate-spin" /> <span className="truncate">{building ? `Building “${project.blocks.find((b) => b.id === building)?.title}”` : work}</span> <Square size={11} className="shrink-0" />
            </button>
          ) : (
            <button onClick={() => void buildAll()} disabled={!next} className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-1.5 text-[12.5px] font-semibold text-white hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-500" data-testid="build">
              <Wand2 size={14} /> {next ?? 'Built'}
            </button>
          )}
          <button onClick={() => setAssistant(!assistant)} className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[12.5px] font-semibold ${assistant ? 'border-indigo-200 bg-indigo-50 text-indigo-700' : 'border-slate-200 text-slate-700 hover:bg-slate-50'}`} data-testid="assistant"><Sparkles size={13} /> <span className="hidden sm:inline">Assistant</span></button>
          {tab === 'design' && <button onClick={() => setTab('app')} className="hidden items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-[12.5px] font-semibold text-slate-700 hover:bg-slate-50 sm:inline-flex"><AppWindow size={13} /> See the app</button>}
        </div>
      </header>
      {buildMsg && (
        <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-[12.5px] text-amber-900">
          <AlertTriangle size={14} /> <span className="flex-1">{buildMsg}</span>
          <button onClick={() => setBuildMsg(undefined)} className="text-amber-700 hover:underline">Dismiss</button>
        </div>
      )}
      {readyNote && tab === 'design' && (
        <div className="flex items-center gap-2 border-b border-emerald-200 bg-emerald-50 px-4 py-2 text-[12.5px] text-emerald-900" data-testid="ready-note">
          <AppWindow size={14} /> <span className="flex-1 font-medium">The app is ready: Claude laid out its screens{project.app?.samples ? ' and made sample files to try it on' : ''}.</span>
          <button onClick={() => { setTab('app'); setReadyNote(false) }} className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[12px] font-semibold text-white hover:bg-emerald-700">See the app</button>
          <button onClick={() => setReadyNote(false)} className="text-emerald-700 hover:underline">Dismiss</button>
        </div>
      )}
      {info && (
        <div className="flex items-start gap-2 border-b border-sky-200 bg-sky-50 px-4 py-2 text-[12.5px] text-sky-900" data-testid="info">
          <ScrollText size={14} className="mt-0.5 shrink-0" />
          <ul className="flex-1 space-y-0.5">{info.map((t, i) => <li key={i} className={i ? 'text-sky-800' : 'font-medium'}>{i ? '• ' : ''}{t}</li>)}</ul>
          <button onClick={() => setInfo(undefined)} className="text-sky-700 hover:underline">Dismiss</button>
        </div>
      )}
      {assistantPanel}
      <div className="min-h-0 flex-1">
        {tab === 'design' ? (
          <ReactFlowProvider key={project.id}>
            <Designer project={project} setProject={setProject} building={building} onBuild={(only) => void build(only)} onDraft={(t) => void draft(t)} drafting={drafting} focus={focus} />
          </ReactFlowProvider>
        ) : (
          <AppView key={project.id} project={project} setProject={(p) => { latest.current = p; setProject(p) }} full={false} onFull={setFull} work={work} onBuild={() => void buildAll()} onDesign={() => void design()} onSamples={() => void samples()} onLook={setLooking} onFeedback={feedback} />
        )}
      </div>
    </div>
  )
}
