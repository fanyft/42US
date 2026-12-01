import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AppWindow,
  Bell,
  Check,
  CloudUpload,
  Download,
  Globe,
  Home,
  KeyRound,
  LayoutDashboard,
  ListChecks,
  Loader2,
  Menu,
  Paperclip,
  Search,
  Send,
  Sparkles,
  Table2,
  X,
} from 'lucide-react'
import type { AppSpec, PageKind, SpecBlock, SpecWorkflow } from '../build/spec'
import { DOMAIN_META, generateItems } from '../build/sampleData'
import { buildOutput, download } from '../build/files'
import { AppContext, firstResultPage, uploadPage, useApp as useAppCtx, type AppCtx, type Route, type WfState } from './state'
import { DashboardPage, GenericPage, OutputsPage, ReviewPage, TablePage, UploadPage } from './pages'

const kindIcon: Record<PageKind, typeof Home> = {
  upload: CloudUpload,
  review: ListChecks,
  dashboard: LayoutDashboard,
  table: Table2,
  generic: AppWindow,
}

type Modal =
  | { kind: 'run'; wf: SpecWorkflow; step: number }
  | { kind: 'connect'; tool: string; then: () => void }
  | { kind: 'browse'; wf: SpecWorkflow; connector: SpecBlock; picked: string[] }
  | { kind: 'send'; wf: SpecWorkflow; connector: SpecBlock }

const initState = (spec: AppSpec): Record<string, WfState> =>
  Object.fromEntries(spec.workflows.map((w) => [w.id, { files: [], status: 'empty', items: [], generated: {}, sent: {} } as WfState]))

export default function GeneratedApp({ spec }: { spec: AppSpec }) {
  const [state, setState] = useState(() => initState(spec))
  const [route, setRoute] = useState<Route>({ kind: 'home' })
  const [modal, setModal] = useState<Modal | null>(null)
  const [toasts, setToasts] = useState<{ id: number; msg: string }[]>([])
  const [connected, setConnected] = useState<Record<string, boolean>>({})
  const [generating, setGenerating] = useState<Record<string, boolean>>({})
  const [navOpen, setNavOpen] = useState(false)
  const navigate = useCallback((r: Route) => {
    setRoute(r)
    setNavOpen(false)
  }, [])

  const toast = useCallback((msg: string) => {
    const id = Date.now() + Math.random()
    setToasts((t) => [...t, { id, msg }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 2800)
  }, [])

  const patch = useCallback((wfId: string, fn: (s: WfState) => WfState) => setState((st) => ({ ...st, [wfId]: fn(st[wfId]) })), [])

  const withConnection = useCallback(
    (tool: string, then: () => void) => {
      if (connected[tool]) then()
      else setModal({ kind: 'connect', tool, then })
    },
    [connected],
  )

  // Run animation
  useEffect(() => {
    if (modal?.kind !== 'run') return
    const wf = modal.wf
    const total = wf.processes.length + wf.decisions.length + 1
    if (modal.step < total) {
      const t = setTimeout(() => setModal({ ...modal, step: modal.step + 1 }), 900)
      return () => clearTimeout(t)
    }
    const t = setTimeout(() => {
      setModal(null)
      const next = firstResultPage(wf)
      if (next) setRoute({ kind: 'page', pageId: next.id })
      else if (wf.outputs.length) setRoute({ kind: 'outputs', wfId: wf.id })
      toast('Processing complete')
    }, 600)
    return () => clearTimeout(t)
  }, [modal, toast])

  const ctx: AppCtx = useMemo(
    () => ({
      spec,
      state,
      route,
      go: navigate,
      generating,
      toast,
      addFiles: (wfId, files) => files.length && patch(wfId, (s) => ({ ...s, files: [...new Set([...s.files, ...files])], status: s.status === 'done' ? 'done' : 'ready' })),
      removeFile: (wfId, name) => patch(wfId, (s) => ({ ...s, files: s.files.filter((f) => f !== name), status: s.files.length > 1 ? s.status : 'empty' })),
      run: (wfId) => {
        const wf = spec.workflows.find((w) => w.id === wfId)!
        const items = generateItems(wf)
        const open = items.filter((i) => i.status === 'open').length
        const d = wf.decisions[0]
        const decisionPath = d ? (open > 0 ? `${d.paths[0]?.label ?? 'Yes'} — ${open} item(s) need review` : `${d.paths[1]?.label ?? 'No'} — nothing to review`) : undefined
        patch(wfId, (s) => ({ ...s, status: 'running', items, generated: {}, decisionPath, files: s.files.length ? s.files : DOMAIN_META[wf.domain].fileNames }))
        setModal({ kind: 'run', wf, step: 0 })
        setTimeout(() => patch(wfId, (s) => ({ ...s, status: 'done', runAt: Date.now() })), (wf.processes.length + wf.decisions.length + 1) * 900 + 500)
      },
      setItemStatus: (wfId, itemId, status) => patch(wfId, (s) => ({ ...s, items: s.items.map((i) => (i.id === itemId ? { ...i, status } : i)), generated: {} })),
      editItem: (wfId, itemId, p) => patch(wfId, (s) => ({ ...s, items: s.items.map((i) => (i.id === itemId ? { ...i, ...p } : i)), generated: {} })),
      generate: (wf, o) => {
        setGenerating((g) => ({ ...g, [o.id]: true }))
        setTimeout(() => {
          setGenerating((g) => ({ ...g, [o.id]: false }))
          patch(wf.id, (s) => ({ ...s, generated: { ...s.generated, [o.id]: Date.now() } }))
          toast(`${o.name} is ready`)
        }, 1400)
      },
      downloadOutput: (wf, o) => {
        const s = state[wf.id]
        const { blob, ext } = buildOutput(o.fields.format, {
          appName: spec.name,
          outputName: o.name,
          description: o.instructions,
          workflowName: wf.name,
          files: s.files,
          items: s.items.filter((i) => i.category !== 'Within threshold'),
          columns: DOMAIN_META[wf.domain].columns,
        })
        download(blob, `${o.name.replace(/[^\w-]+/g, '_')}.${ext}`).then((r) => {
          if (r === 'unavailable') toast('Downloads aren’t available in this view')
        })
      },
      markSent: (wfId, cid) => patch(wfId, (s) => ({ ...s, sent: { ...s.sent, [cid]: Date.now() } })),
      send: (wf, c) => withConnection(c.fields.tool || c.name, () => setModal({ kind: 'send', wf, connector: c })),
      browse: (wf, c) => withConnection(c.fields.tool || c.name, () => setModal({ kind: 'browse', wf, connector: c, picked: [] })),
    }),
    [spec, state, route, generating, toast, patch, withConnection, navigate],
  )

  const currentWf =
    route.kind === 'page' ? spec.workflows.find((w) => w.pages.some((p) => p.id === route.pageId)) : route.kind === 'outputs' ? spec.workflows.find((w) => w.id === route.wfId) : undefined
  const currentPage = route.kind === 'page' ? currentWf?.pages.find((p) => p.id === route.pageId) : undefined
  const initials = spec.name
    .split(/\s+/)
    .filter((w) => /^[A-Za-z]/.test(w))
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('')

  return (
    <AppContext.Provider value={ctx}>
      <div className="relative flex h-full overflow-hidden bg-[#f7f8fa] text-slate-900">
        {/* Sidebar */}
        {navOpen && <div className="absolute inset-0 z-20 bg-slate-900/25 md:hidden" onClick={() => setNavOpen(false)} />}
        <aside className={`absolute inset-y-0 left-0 z-30 flex w-[248px] shrink-0 flex-col border-r border-slate-200 bg-white transition-transform duration-200 md:static md:w-[232px] md:translate-x-0 ${navOpen ? 'translate-x-0 shadow-pop' : '-translate-x-full'}`}>
          <div className="flex items-center gap-2.5 px-4 py-4">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg text-[12px] font-bold text-white" style={{ background: spec.accent }}>
              {initials || 'A'}
            </span>
            <span className="line-clamp-2 text-[13.5px] font-semibold leading-tight">{spec.name}</span>
          </div>
          <nav className="scroll-thin flex-1 overflow-y-auto px-2.5 pb-4">
            <NavItem icon={Home} label="Home" active={route.kind === 'home'} onClick={() => navigate({ kind: 'home' })} accent={spec.accent} soft={spec.accentSoft} />
            {spec.workflows.map((w) => (
              <div key={w.id} className="mt-4">
                <div className="px-2.5 pb-1 text-[10.5px] font-semibold uppercase tracking-[.1em] text-slate-400">{w.name}</div>
                {w.pages.map((p) => (
                  <NavItem
                    key={p.id}
                    icon={kindIcon[p.kind]}
                    label={p.name}
                    active={route.kind === 'page' && route.pageId === p.id}
                    onClick={() => navigate({ kind: 'page', pageId: p.id })}
                    accent={spec.accent}
                    soft={spec.accentSoft}
                    badge={p.kind !== 'upload' && state[w.id].status === 'done' ? state[w.id].items.filter((i) => i.status === 'open').length : undefined}
                  />
                ))}
                {(w.outputs.length > 0 || w.pushConnectors.length > 0) && (
                  <NavItem
                    icon={Download}
                    label="Outputs"
                    active={route.kind === 'outputs' && route.wfId === w.id}
                    onClick={() => navigate({ kind: 'outputs', wfId: w.id })}
                    accent={spec.accent}
                    soft={spec.accentSoft}
                  />
                )}
              </div>
            ))}
          </nav>
          <div className="flex items-center gap-2.5 border-t border-slate-100 px-4 py-3">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-200 text-[11px] font-semibold text-slate-600">AM</span>
            <div className="min-w-0">
              <div className="truncate text-[12.5px] font-medium">Alex Morgan</div>
              <div className="truncate text-[11px] text-slate-400">{spec.audience ? spec.audience.replace(/^\w/, (c) => c.toUpperCase()) : 'Team member'}</div>
            </div>
          </div>
        </aside>

        {/* Main */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-14 shrink-0 items-center gap-3 border-b border-slate-200 bg-white px-4 md:px-6">
            <button onClick={() => setNavOpen(true)} className="-ml-1 rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 md:hidden" aria-label="Open menu">
              <Menu size={20} />
            </button>
            <div className="min-w-0 truncate text-[12.5px] text-slate-400">
              {currentWf ? (
                <>
                  {currentWf.name} <span className="mx-1">/</span>
                  <span className="font-medium text-slate-700">{currentPage?.name ?? 'Outputs'}</span>
                </>
              ) : (
                <span className="font-medium text-slate-700">Home</span>
              )}
            </div>
            <div className="ml-auto hidden w-64 items-center gap-2 rounded-lg md:flex border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[12.5px] text-slate-400">
              <Search size={14} /> Search…
            </div>
            <button className="relative ml-auto rounded-lg p-2 text-slate-500 hover:bg-slate-100 md:ml-0" onClick={() => toast('No new notifications')}>
              <Bell size={16} />
            </button>
          </div>
          <main className="scroll-thin flex-1 overflow-y-auto px-4 py-5 md:px-8 md:py-7">
            {route.kind === 'home' && <HomePage />}
            {currentWf && currentPage?.kind === 'upload' && <UploadPage page={currentPage} wf={currentWf} />}
            {currentWf && currentPage?.kind === 'review' && <ReviewPage page={currentPage} wf={currentWf} />}
            {currentWf && currentPage?.kind === 'dashboard' && <DashboardPage page={currentPage} wf={currentWf} />}
            {currentWf && currentPage?.kind === 'table' && <TablePage page={currentPage} wf={currentWf} />}
            {currentWf && currentPage?.kind === 'generic' && <GenericPage page={currentPage} wf={currentWf} />}
            {currentWf && route.kind === 'outputs' && <OutputsPage wf={currentWf} />}
          </main>
        </div>

        {modal && <ModalView modal={modal} setModal={setModal} spec={spec} onConnected={(tool) => setConnected((c) => ({ ...c, [tool]: true }))} />}

        <div className="pointer-events-none absolute bottom-5 left-1/2 z-50 flex -translate-x-1/2 flex-col items-center gap-2">
          {toasts.map((t) => (
            <div key={t.id} className="flex animate-fade-in items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-[13px] text-white shadow-pop">
              <Check size={14} className="text-green-400" /> {t.msg}
            </div>
          ))}
        </div>
      </div>
    </AppContext.Provider>
  )
}

function NavItem({ icon: Icon, label, active, onClick, accent, soft, badge }: { icon: typeof Home; label: string; active: boolean; onClick: () => void; accent: string; soft: string; badge?: number }) {
  return (
    <button
      onClick={onClick}
      className={`mt-0.5 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] transition ${active ? 'font-semibold' : 'text-slate-600 hover:bg-slate-50'}`}
      style={active ? { background: soft, color: accent } : undefined}
    >
      <Icon size={16} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {badge !== undefined && badge > 0 && <span className="rounded-full bg-amber-100 px-1.5 text-[10.5px] font-semibold text-amber-700">{badge}</span>}
    </button>
  )
}

function HomePage() {
  const { spec, state, go } = useAppCtx()
  return (
    <div className="mx-auto max-w-5xl">
      <div className="rounded-3xl p-5 text-white md:p-7" style={{ background: `linear-gradient(135deg, ${spec.accent}, ${spec.accent}d9)` }}>
        <div className="text-[12.5px] font-medium text-white/70">Welcome back, Alex</div>
        <h1 className="mt-1 text-[22px] font-semibold leading-tight tracking-tight md:text-[26px]">{spec.name}</h1>
        <p className="mt-2 max-w-2xl text-[14px] leading-relaxed text-white/85">{spec.purpose}</p>
      </div>
      <h2 className="mb-3 mt-7 text-[13px] font-semibold uppercase tracking-[.08em] text-slate-400">What would you like to do?</h2>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {spec.workflows.map((w) => {
          const s = state[w.id]
          const start = uploadPage(w) ?? w.pages[0]
          const open = s.items.filter((i) => i.status === 'open').length
          return (
            <div key={w.id} className="flex flex-col rounded-2xl border border-slate-200 bg-white p-5 transition hover:shadow-md">
              <div className="flex items-center gap-2">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl" style={{ background: spec.accentSoft, color: spec.accent }}>
                  <Sparkles size={17} />
                </span>
                <span className="text-[15px] font-semibold text-slate-900">{w.name}</span>
                <span className={`ml-auto rounded-full px-2 py-0.5 text-[11px] font-semibold ${s.status === 'done' ? 'bg-green-50 text-green-700' : 'bg-slate-100 text-slate-500'}`}>
                  {s.status === 'done' ? (open ? `${open} open` : 'Complete') : 'Not started'}
                </span>
              </div>
              <p className="mt-2 line-clamp-2 text-[13px] leading-relaxed text-slate-500">{w.processes[0]?.instructions ?? w.steps[0]?.instructions}</p>
              <div className="mt-3 flex flex-wrap items-center gap-1 text-[11.5px] text-slate-500">
                {w.steps
                  .filter((s2) => s2.type !== 'decision')
                  .map((st, i, arr) => (
                    <span key={st.id} className="flex items-center gap-1">
                      <span className="rounded-md bg-slate-100 px-1.5 py-0.5">{st.name}</span>
                      {i < arr.length - 1 && <span className="text-slate-300">→</span>}
                    </span>
                  ))}
              </div>
              <div className="mt-4 flex-1" />
              {start && (
                <button onClick={() => go({ kind: 'page', pageId: start.id })} className="self-start rounded-lg px-3.5 py-2 text-[13px] font-medium text-white hover:brightness-110" style={{ background: spec.accent }}>
                  {s.status === 'done' ? 'Open' : 'Start'}
                </button>
              )}
            </div>
          )
        })}
      </div>
      <h2 className="mb-3 mt-7 text-[13px] font-semibold uppercase tracking-[.08em] text-slate-400">Recent activity</h2>
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        {[...spec.workflows.filter((w) => state[w.id].runAt).map((w) => [`${w.name} completed`, 'just now', true] as const), ['Workspace created', 'today', false] as const].map(([t, when, ok], i) => (
          <div key={i} className="flex items-center gap-3 border-b border-slate-100 px-4 py-3 text-[13px] last:border-0">
            <span className={`h-2 w-2 rounded-full ${ok ? 'bg-green-500' : 'bg-slate-300'}`} />
            <span className="flex-1 text-slate-700">{t}</span>
            <span className="text-[12px] text-slate-400">{when}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

function ModalView({ modal, setModal, spec, onConnected }: { modal: Modal; setModal: (m: Modal | null) => void; spec: AppSpec; onConnected: (tool: string) => void }) {
  const ctx = useAppCtx()
  const [connecting, setConnecting] = useState(false)
  const [account, setAccount] = useState('')
  const [sending, setSending] = useState(false)

  if (modal.kind === 'run') {
    const wf = modal.wf
    const steps = [
      { name: `Reading ${ctx.state[wf.id].files.length || DOMAIN_META[wf.domain].fileNames.length} file(s)`, detail: 'Extracting text and tables' },
      ...wf.processes.map((p) => ({ name: p.name, detail: p.instructions })),
      ...wf.decisions.map((d) => ({ name: d.block.name, detail: ctx.state[wf.id].decisionPath ?? d.block.instructions })),
    ]
    return (
      <ModalShell w={520}>
        <div className="px-6 pb-2 pt-5">
          <div className="text-[16px] font-semibold">Processing</div>
          <div className="text-[12.5px] text-slate-500">{wf.name}</div>
        </div>
        <ol className="space-y-3 px-6 py-4">
          {steps.map((s, i) => {
            const st = i < modal.step ? 'done' : i === modal.step ? 'active' : 'todo'
            return (
              <li key={i} className="flex gap-3">
                <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${st === 'done' ? 'bg-green-500 text-white' : st === 'active' ? 'text-white' : 'bg-slate-100 text-slate-400'}`} style={st === 'active' ? { background: spec.accent } : undefined}>
                  {st === 'done' ? <Check size={13} strokeWidth={3} /> : st === 'active' ? <Loader2 size={13} className="animate-spin" /> : <span className="text-[11px]">{i + 1}</span>}
                </span>
                <div className="min-w-0">
                  <div className={`text-[13.5px] font-medium ${st === 'todo' ? 'text-slate-400' : 'text-slate-800'}`}>{s.name}</div>
                  <div className="line-clamp-2 text-[12px] text-slate-500">{s.detail}</div>
                </div>
              </li>
            )
          })}
        </ol>
      </ModalShell>
    )
  }

  if (modal.kind === 'connect') {
    return (
      <ModalShell>
        <div className="px-6 pt-5">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
            <KeyRound size={20} />
          </div>
          <div className="mt-3 text-[16px] font-semibold">Connect {modal.tool}</div>
          <p className="mt-1 text-[13px] leading-relaxed text-slate-500">This is the first time this app uses {modal.tool}. Sign in once and it will be remembered for your team.</p>
          <input value={account} onChange={(e) => setAccount(e.target.value)} placeholder="Work email or site address" className="mt-4 w-full rounded-lg border border-slate-200 px-3 py-2 text-[13px] focus:outline-none focus:ring-2" />
        </div>
        <div className="mt-5 flex justify-end gap-2 border-t border-slate-100 bg-slate-50 px-6 py-3">
          <button onClick={() => setModal(null)} className="rounded-lg px-3.5 py-2 text-[13px] text-slate-600 hover:bg-slate-100">
            Cancel
          </button>
          <button
            disabled={connecting}
            onClick={() => {
              setConnecting(true)
              setTimeout(() => {
                onConnected(modal.tool)
                ctx.toast(`${modal.tool} connected`)
                setModal(null)
                modal.then()
              }, 900)
            }}
            className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-[13px] font-medium text-white"
            style={{ background: spec.accent }}
          >
            {connecting && <Loader2 size={14} className="animate-spin" />} Sign in & connect
          </button>
        </div>
      </ModalShell>
    )
  }

  if (modal.kind === 'browse') {
    const meta = DOMAIN_META[modal.wf.domain]
    const files = [...meta.fileNames, 'Archive_2024.zip', 'Board_Minutes_Q3.pdf']
    const tool = modal.connector.fields.tool || modal.connector.name
    return (
      <ModalShell w={540}>
        <div className="flex items-center gap-2 border-b border-slate-100 px-5 py-4">
          <Globe size={17} className="text-amber-600" />
          <div className="flex-1 text-[15px] font-semibold">{tool} · Shared Documents / Finance</div>
          <button onClick={() => setModal(null)} className="rounded p-1 text-slate-400 hover:bg-slate-100">
            <X size={16} />
          </button>
        </div>
        <div className="max-h-72 overflow-y-auto">
          {files.map((f) => {
            const on = modal.picked.includes(f)
            return (
              <button
                key={f}
                onClick={() => setModal({ ...modal, picked: on ? modal.picked.filter((x) => x !== f) : [...modal.picked, f] })}
                className="flex w-full items-center gap-3 border-b border-slate-50 px-5 py-2.5 text-left text-[13px] hover:bg-slate-50"
              >
                <span className={`flex h-4 w-4 items-center justify-center rounded border ${on ? 'border-transparent text-white' : 'border-slate-300'}`} style={on ? { background: spec.accent } : undefined}>
                  {on && <Check size={11} strokeWidth={3} />}
                </span>
                {f}
                <span className="ml-auto text-[11.5px] text-slate-400">Modified Nov 2026</span>
              </button>
            )
          })}
        </div>
        <div className="flex justify-end gap-2 bg-slate-50 px-5 py-3">
          <button
            disabled={!modal.picked.length}
            onClick={() => {
              ctx.addFiles(modal.wf.id, modal.picked)
              ctx.toast(`${modal.picked.length} file(s) added from ${tool}`)
              setModal(null)
            }}
            className="rounded-lg px-3.5 py-2 text-[13px] font-medium text-white disabled:opacity-50"
            style={{ background: spec.accent }}
          >
            Add {modal.picked.length || ''} file(s)
          </button>
        </div>
      </ModalShell>
    )
  }

  // send
  const tool = modal.connector.fields.tool || modal.connector.name
  return (
    <ModalShell w={560}>
      <div className="flex items-center gap-2 border-b border-slate-100 px-5 py-4">
        <Send size={16} className="text-amber-600" />
        <div className="flex-1 text-[15px] font-semibold">Send via {tool}</div>
        <button onClick={() => setModal(null)} className="rounded p-1 text-slate-400 hover:bg-slate-100">
          <X size={16} />
        </button>
      </div>
      <div className="space-y-3 px-5 py-4 text-[13px]">
        <Field label="To" value="audit-team@northwind.com; j.lee@northwind.com" />
        <Field label="Subject" value={`${spec.name}: ${modal.wf.outputs[0]?.name ?? 'Results'}`} />
        <div>
          <div className="mb-1 text-[11.5px] font-medium text-slate-500">Message</div>
          <textarea
            defaultValue={`Hi team,\n\nAttached is the ${modal.wf.outputs[0]?.name ?? 'report'} from ${modal.wf.name}. ${ctx.state[modal.wf.id].items.filter((i) => i.status === 'approved').length} item(s) were approved during review.\n\nThanks,\nAlex`}
            rows={6}
            className="w-full rounded-lg border border-slate-200 p-2.5 focus:outline-none focus:ring-2"
          />
        </div>
        <div className="flex flex-wrap gap-2">
          {modal.wf.outputs.map((o) => (
            <span key={o.id} className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-2.5 py-1 text-[12px] text-slate-600">
              <Paperclip size={12} /> {o.name}.{(o.fields.format || 'pdf').toLowerCase() === 'excel' ? 'csv' : (o.fields.format || 'pdf').toLowerCase()}
            </span>
          ))}
        </div>
      </div>
      <div className="flex justify-end gap-2 bg-slate-50 px-5 py-3">
        <button onClick={() => setModal(null)} className="rounded-lg px-3.5 py-2 text-[13px] text-slate-600 hover:bg-slate-100">
          Cancel
        </button>
        <button
          disabled={sending}
          onClick={() => {
            setSending(true)
            setTimeout(() => {
              ctx.toast(`Sent via ${tool}`)
              const wfId = modal.wf.id
              const cid = modal.connector.id
              setModal(null)
              ctx.markSent(wfId, cid)
            }, 900)
          }}
          className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-[13px] font-medium text-white"
          style={{ background: spec.accent }}
        >
          {sending ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} Send
        </button>
      </div>
    </ModalShell>
  )
}

function ModalShell({ children, w = 480 }: { children: React.ReactNode; w?: number }) {
  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center bg-slate-900/30 p-6 backdrop-blur-[1px]">
      <div className="w-full animate-fade-in overflow-hidden rounded-2xl bg-white shadow-2xl" style={{ maxWidth: w }}>
        {children}
      </div>
    </div>
  )
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center gap-3 border-b border-slate-100 pb-2">
      <span className="w-14 text-[11.5px] font-medium text-slate-500">{label}</span>
      <input defaultValue={value} className="flex-1 text-[13px] text-slate-800 focus:outline-none" />
    </div>
  )
}
