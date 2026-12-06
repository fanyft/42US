import type { ProjectTemplate } from '../types'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
  Scale,
  Columns2,
  ClipboardList,
  ClipboardCheck,
  PenLine,
  Paperclip,
  Search,
  Send,
  Sparkles,
  Table2,
  X,
} from 'lucide-react'
import { describeChange, type AppSpec, type PageKind, type SpecBlock, type SpecChange, type SpecPage, type SpecWorkflow } from '../build/spec'
import type { Item } from '../build/sampleData'
import { readJSON, writeJSON } from '../state/projects'
import { actionsFor, countOf, decide, decisionTally, decisionText, metaFor, generateItems as rawItems, overrideOf, routedTo, settle, wordsFor } from '../build/sampleData'
import { buildFromDoc, buildOutput, download, sampleFileName, sampleInputToFile } from '../build/files'
import { gradeAgainstKey, runSteps, type StepTrace } from '../build/steps'
import { StepList } from './StepList'
import type { SkillVersion } from '../lib/skills'
import { skillsBrief, analyzeFiles, generateOutputDoc, generateSampleInputs, type OutputDoc, type SampleKit } from '../build/design'
import { extractText } from '../build/fileText'
import type { AIProvider } from '../ai/types'
import { AppContext, firstResultPage, outputsOnPage, uploadPage, useApp as useAppCtx, type AppCtx, type Route, type WfState } from './state'
import { DashboardPage, GenericPage, OutputsPage, ReviewPage, TablePage, UploadPage } from './pages'
import { ComposedPage } from './sections'
import { EvidenceDock } from './EvidenceViewer'

const kindIcon: Record<PageKind, typeof Home> = {
  upload: CloudUpload,
  review: ListChecks,
  dashboard: LayoutDashboard,
  table: Table2,
  generic: AppWindow,
  composed: AppWindow,
}

/** Icon for a page: for Claude's composed pages, from its main section. */
function pageIcon(p: SpecPage): typeof Home {
  if (p.kind !== 'composed') return kindIcon[p.kind]
  const types = (p.sections ?? []).map((s) => s.type)
  const pick: [string, typeof Home][] = [
    ['upload', CloudUpload],
    ['reconciliation', Scale],
    ['comparison', Columns2],
    ['records', ClipboardList],
    ['findings', ListChecks],
    ['table', Table2],
    ['chart', LayoutDashboard],
    ['stats', LayoutDashboard],
    ['checklist', ClipboardCheck],
    ['signoff', PenLine],
    ['outputs', Download],
  ]
  return pick.find(([t]) => types.includes(t as never))?.[1] ?? AppWindow
}

/** What the generated app knows about the project it was built from */
export interface AppInfo {
  appName: string
  appInstructions: string
  templates?: ProjectTemplate[]
  /** The pinned skill versions a block uses */
  skillsFor?: (blockId: string) => SkillVersion[]
}

type Modal =
  | {
      kind: 'run'
      wf: SpecWorkflow
      live: boolean
      /** 'steps': one request per step; 'quick': the whole workflow in one request */
      mode?: 'steps' | 'quick'
      steps?: StepTrace[]
      phase: 'reading' | 'analyzing' | 'finished'
      startedAt: number
      read?: { name: string; chars: number; note?: string }[]
      outcome?: { source: 'files' | 'sample'; count: number; decisions: string[]; error?: string; note?: string; target: Route }
    }
  | { kind: 'connect'; tool: string; then: () => void }
  | { kind: 'browse'; wf: SpecWorkflow; connector: SpecBlock; picked: string[] }
  | { kind: 'send'; wf: SpecWorkflow; connector: SpecBlock }

/** Sample results for a workflow, with those reported for information already settled. */
const generateItems = (wf: SpecWorkflow): Item[] => settle(wf, rawItems(wf))

const freshWf = (): WfState => ({ files: [], status: 'empty', items: [], generated: {}, sent: {} })

/** Claude's sample files for a workflow (regenerated ones take precedence) and their file names. */
const kitOf = (wf: SpecWorkflow, s?: WfState): SampleKit | undefined => s?.sampleKit ?? wf.sampleKit
const kitNames = (kit?: SampleKit) => (kit ? kit.files.map(sampleFileName) : [])

/** A fresh workflow state, with Claude's sample files already loaded so the app can be run straight away. */
const preloaded = (wf: SpecWorkflow, s: WfState = freshWf()): WfState => {
  const names = kitNames(kitOf(wf, s))
  return names.length && !s.files.length && s.status === 'empty' ? { ...s, files: names, status: 'ready' } : s
}

const initState = (spec: AppSpec): Record<string, WfState> => Object.fromEntries(spec.workflows.map((w) => [w.id, preloaded(w)]))

function decisionPathFor(wf: SpecWorkflow, items: Item[]): string | undefined {
  const d = wf.decisions[0]
  if (!d) return undefined
  const open = items.filter((i) => i.status === 'open').length
  return open > 0 ? `${d.paths[0]?.label ?? 'Yes'} — ${open} item(s) need review` : `${d.paths[1]?.label ?? 'No'} — nothing to review`
}

/**
 * Carries the generated app's working state (files, results, approvals, notes,
 * generated outputs) into a new version of the app. Only what the update touched
 * is refreshed; everything else is kept as it was.
 */
function reconcile(prev: Record<string, WfState>, spec: AppSpec, changes: SpecChange[] | undefined): Record<string, WfState> {
  const next: Record<string, WfState> = {}
  for (const wf of spec.workflows) {
    let st = prev[wf.id] ?? freshWf()
    const mine = (changes ?? []).filter((c) => c.workflowId === wf.id)
    const logicChanged = mine.some((c) => c.kind === 'step' || c.kind === 'input' || c.kind === 'decision')
    if (st.status === 'done' && logicChanged && st.source === 'files') {
      // Never replace results from the user's files with sample data: keep them and ask for a re-run
      st = { ...st, runNote: 'The workflow changed since these results were produced. Run it again to apply the changes.' }
    } else if (st.status === 'done' && logicChanged) {
      // Re-run the changed logic, keeping the reviewer's decisions on findings that still exist
      const byTitle = new Map(st.items.map((i) => [i.title, i]))
      const items = generateItems(wf).map((i) => {
        const old = byTitle.get(i.title)
        return old ? { ...i, status: old.status, decision: old.decision, note: old.note } : i
      })
      st = { ...st, items, generated: {}, decisionPath: decisionPathFor(wf, items) }
    }
    const touchedOutputs = new Set(mine.filter((c) => c.kind === 'output').map((c) => c.id))
    if (touchedOutputs.size) st = { ...st, generated: Object.fromEntries(Object.entries(st.generated).filter(([k]) => !touchedOutputs.has(k))) }
    next[wf.id] = preloaded(wf, st)
  }
  return next
}

interface Saved {
  buildId: string
  version: number
  state: Record<string, WfState>
  route: Route
  seenVersion?: number
}

export default function GeneratedApp({ spec, storageKey, ai, app }: { spec: AppSpec; storageKey?: string; ai?: AIProvider; app?: AppInfo }) {
  // Uploaded File objects (kept in memory only; names are persisted with the state)
  const fileObjs = useRef(new Map<string, Map<string, File>>())
  const [boot] = useState(() => {
    const saved = storageKey ? readJSON<Saved>(storageKey) : null
    if (!saved || saved.buildId !== spec.buildId) return { state: initState(spec), route: { kind: 'home' } as Route, seen: 0 }
    const state = saved.version === spec.version ? reconcile(saved.state, spec, []) : reconcile(saved.state, spec, saved.version === spec.version - 1 ? spec.changes : undefined)
    const pageOk = (r: Route) =>
      r.kind === 'home' || (r.kind === 'page' && spec.workflows.some((w) => w.pages.some((p) => p.id === r.pageId))) || (r.kind === 'outputs' && spec.workflows.some((w) => w.id === r.wfId))
    return { state, route: pageOk(saved.route) ? saved.route : ({ kind: 'home' } as Route), seen: saved.seenVersion ?? 0 }
  })
  const [state, setState] = useState(boot.state)
  const [route, setRoute] = useState<Route>(boot.route)
  const [seenVersion, setSeenVersion] = useState(boot.seen)
  const showChanges = !!spec.changes?.length && seenVersion < spec.version
  const changeMark = useMemo(() => {
    const m = new Map<string, 'New' | 'Updated'>()
    if (!showChanges) return m
    for (const c of spec.changes ?? []) {
      if (c.type === 'removed') continue
      const label = c.type === 'added' ? 'New' : 'Updated'
      if (c.kind === 'page') {
        m.set(c.id, label)
        spec.workflows.forEach((w) => w.pages.forEach((p) => p.fromBlockIds?.includes(c.id) && m.set(p.id, label)))
      }
      if ((c.kind === 'output' || c.kind === 'connector') && c.workflowId && !m.has(`out:${c.workflowId}`)) m.set(`out:${c.workflowId}`, label)
      if (c.kind === 'workflow' && c.type === 'added') m.set(`wf:${c.id}`, 'New')
    }
    return m
  }, [spec.changes, spec.workflows, showChanges])

  // Persist the running app (debounced), and flush immediately when the preview closes
  const latest = useRef<Saved | null>(null)
  latest.current = { buildId: spec.buildId, version: spec.version, state, route, seenVersion }
  useEffect(() => {
    if (!storageKey) return
    const t = setTimeout(() => latest.current && writeJSON(storageKey, latest.current), 300)
    return () => clearTimeout(t)
  }, [storageKey, state, route, seenVersion])
  useEffect(
    () => () => {
      if (storageKey && latest.current) writeJSON(storageKey, latest.current)
    },
    [storageKey],
  )
  const [modal, setModal] = useState<Modal | null>(null)
  const [toasts, setToasts] = useState<{ id: number; msg: string }[]>([])
  const [connected, setConnected] = useState<Record<string, boolean>>({})
  const [generating, setGenerating] = useState<Record<string, boolean>>({})
  const [navOpen, setNavOpen] = useState(false)
  const topNav = spec.theme?.nav === 'top'
  const [evidence, setEvidence] = useState<AppCtx['evidence']>()
  const navigate = useCallback((r: Route) => {
    setRoute(r)
    setNavOpen(false)
    setEvidence(undefined)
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

  const stateRef = useRef(state)
  stateRef.current = state

  /** Where to go after a run: the page the chosen decision path leads to, else the first results page. */
  const routeAfterRun = (wf: SpecWorkflow, chosen: { targetId?: string }[]): Route => {
    for (const c of chosen) {
      if (!c.targetId) continue
      const page = wf.pages.find((p) => p.id === c.targetId || p.block?.id === c.targetId || p.fromBlockIds?.includes(c.targetId!))
      if (page) return { kind: 'page', pageId: page.id }
      if (wf.outputs.some((o) => o.id === c.targetId) || wf.pushConnectors.some((o) => o.id === c.targetId)) {
        const host = wf.pages.find((p) => p.sections?.some((x) => x.type === 'outputs'))
        return host ? { kind: 'page', pageId: host.id } : { kind: 'outputs', wfId: wf.id }
      }
    }
    const next = firstResultPage(wf)
    return next ? { kind: 'page', pageId: next.id } : wf.outputs.length ? { kind: 'outputs', wfId: wf.id } : { kind: 'home' }
  }

  /** Builds (once) the real File for one of Claude's sample inputs. */
  const kitFile = (wf: SpecWorkflow, name: string): File | undefined => {
    const kit = kitOf(wf, stateRef.current[wf.id])
    const input = kit?.files.find((f) => sampleFileName(f) === name)
    if (!input) return undefined
    const m = fileObjs.current.get(wf.id) ?? new Map<string, File>()
    const made = m.get(`kit:${kit!.createdAt}:${name}`) ?? sampleInputToFile(input)
    m.set(`kit:${kit!.createdAt}:${name}`, made)
    fileObjs.current.set(wf.id, m)
    return made
  }

  const [regenerating, setRegenerating] = useState<Record<string, string | undefined>>({})
  const regenerateSamples = useCallback(
    async (wf: SpecWorkflow) => {
      if (!ai?.json) return
      setRegenerating((r) => ({ ...r, [wf.id]: 'Starting…' }))
      try {
        const out = await generateSampleInputs(ai, app ?? { appName: spec.name, appInstructions: '' }, { ...spec, workflows: [wf] }, undefined, undefined, (msg) =>
          setRegenerating((r) => (r[wf.id] ? { ...r, [wf.id]: msg } : r)),
          skillsBrief([wf], app?.skillsFor),
        )
        const kit = out.workflows[0].sampleKit
        if (kit) {
          const old = kitNames(kitOf(wf, stateRef.current[wf.id]))
          patch(wf.id, (s) => ({ ...s, sampleKit: kit, files: [...s.files.filter((f) => !old.includes(f)), ...kitNames(kit)], status: s.status === 'done' ? 'done' : 'ready' }))
          toast(`Claude created ${kit.files.length} sample file${kit.files.length === 1 ? '' : 's'}${kit.missing?.length ? ` (couldn’t write ${kit.missing.join(', ')})` : ''}`)
        }
      } catch (e) {
        toast(`Couldn’t create sample files: ${(e as Error).message}`)
      } finally {
        setRegenerating((r) => ({ ...r, [wf.id]: undefined }))
      }
    },
    [ai, app, spec, patch, toast],
  )

  const runWorkflow = useCallback(
    async (wfId: string) => {
      const wf = spec.workflows.find((w) => w.id === wfId)!
      const names = stateRef.current[wfId]?.files ?? []
      const objs = fileObjs.current.get(wfId) ?? new Map<string, File>()
      const real = names.map((n) => objs.get(n) ?? kitFile(wf, n)).filter((f): f is File => !!f)
      const live = !!ai?.json && real.length > 0
      const startedAt = Date.now()
      patch(wfId, (s) => ({ ...s, status: 'running', generated: {}, docs: {}, grade: undefined, files: s.files.length ? s.files : metaFor(wf).fileNames }))
      setModal({ kind: 'run', wf, live, phase: live ? 'reading' : 'finished', startedAt })

      if (!live) {
        const items = generateItems(wf)
        const why = !names.length || names.every((n) => metaFor(wf).fileNames.includes(n) && !kitNames(kitOf(wf, stateRef.current[wfId])).includes(n))
          ? 'These come from the sample files.'
          : !ai?.json
            ? 'Claude isn’t connected in this view, so your files weren’t read.'
            : 'Your files need to be added again after the page reloads.'
        const decisionPath = decisionPathFor(wf, items)
        patch(wfId, (s) => ({ ...s, items, processed: s.files, figures: undefined, status: 'done', runAt: Date.now(), source: 'sample', summary: undefined, docPreview: undefined, runNote: `${why} Upload your own files and run again to have them analyzed.`, decisionPath, missing: undefined, trace: undefined }))
        setModal({
          kind: 'run', wf, live, phase: 'finished', startedAt,
          outcome: { source: 'sample', count: items.length, decisions: decisionPath ? [`${wf.decisions[0].block.name}: ${decisionPath} (sample rule, not evaluated by Claude)`] : [], note: why, target: routeAfterRun(wf, []) },
        })
        return
      }

      // 1. Really read the files
      const texts = await Promise.all(real.map(async (f) => ({ name: f.name, ...(await extractText(f)) })))
      const read = texts.map((t) => ({ name: t.name, chars: t.text.length, note: t.note }))
      setModal((m) => (m && m.kind === 'run' && m.wf.id === wfId ? { ...m, phase: 'analyzing', read } : m))

      // 2. Claude carries out the workflow: step by step (each block its own request), or all at once ("Quick run")
      const mode = stateRef.current[wfId]?.ui?.runMode === 'quick' ? 'quick' : 'steps'
      const info = app ?? { appName: spec.name, appInstructions: '' }
      const skillsFor = (id: string) => app?.skillsFor?.(id) ?? []
      setModal((m) => (m && m.kind === 'run' && m.wf.id === wfId ? { ...m, mode } : m))
      try {
        const r =
          mode === 'quick'
            ? { ...(await analyzeFiles(ai!, info, wf, texts)), trace: undefined as StepTrace[] | undefined }
            : await runSteps(ai!, info, wf, texts, {
                skillsFor,
                onUpdate: (steps) => setModal((m) => (m && m.kind === 'run' && m.wf.id === wfId ? { ...m, steps } : m)),
              })
        const chosen = wf.decisions.map((d) => {
          const res = r.decisions.find((x) => x.id === d.block.id) ?? (wf.decisions.length === 1 ? r.decisions[0] : undefined)
          const path = res ? d.paths.find((p) => p.label.toLowerCase() === res.path.toLowerCase()) ?? d.paths.find((p) => res.path.toLowerCase().includes(p.label.toLowerCase())) : undefined
          return { d, res, path }
        })
        const decisionTexts = chosen.map((c) => (c.res ? `${c.d.block.name}: ${c.res.path}${c.path?.target ? ` → ${c.path.target}` : ''}${c.res.reason ? ` (${c.res.reason})` : ''}` : `${c.d.block.name}: not evaluated`))
        const firstDoc = texts.find((t) => t.text.trim())
        const items = settle(wf, r.items)
        patch(wfId, (s) => ({
          ...s,
          items,
          processed: names,
          figures: r.figures,
          status: 'done',
          runAt: Date.now(),
          source: 'files',
          summary: r.summary,
          runNote: undefined,
          missing: r.missing,
          trace: r.trace,
          decisionPath: decisionTexts.length ? decisionTexts.join(' · ') : undefined,
          docPreview: firstDoc ? { name: firstDoc.name, text: firstDoc.text.slice(0, 12000) } : undefined,
        }))
        // A run on Claude's sample files is a test: score it against their answer key
        const kit = kitOf(wf, stateRef.current[wfId])
        if (ai?.json && kit?.expected.length && names.length && names.every((n) => kitNames(kit).includes(n))) {
          patch(wfId, (s) => ({ ...s, grade: { status: 'checking' } }))
          gradeAgainstKey(ai, kit.expected, items)
            .then((result) => patch(wfId, (s) => (s.runAt && s.grade?.status === 'checking' ? { ...s, grade: { status: 'done', result } } : s)))
            .catch((e: Error) => patch(wfId, (s) => ({ ...s, grade: { status: 'error', error: e.message } })))
        }
        setModal((m) =>
          m && m.kind === 'run' && m.wf.id === wfId
            ? { ...m, phase: 'finished', outcome: { source: 'files', count: items.length, decisions: decisionTexts, note: r.missing.length ? `Missing: ${r.missing.join(', ')}` : undefined, target: routeAfterRun(wf, chosen.map((c) => ({ targetId: c.path?.targetId }))) } }
            : m,
        )
      } catch (e) {
        const items = generateItems(wf)
        const msg = (e as Error).message
        patch(wfId, (s) => ({ ...s, items, processed: s.files, status: 'done', runAt: Date.now(), source: 'sample', summary: undefined, docPreview: undefined, runNote: `Claude couldn’t analyze your files (${msg}), so sample results are shown.`, decisionPath: decisionPathFor(wf, items), trace: undefined }))
        setModal((m) => (m && m.kind === 'run' && m.wf.id === wfId ? { ...m, phase: 'finished', outcome: { source: 'sample', count: items.length, decisions: [], error: msg, target: routeAfterRun(wf, []) } } : m))
      }
    },
    [spec, ai, app, patch],
  )

  const finishRun = useCallback(
    (target: Route) => {
      setModal(null)
      setRoute(target)
    },
    [],
  )

  const ctx: AppCtx = useMemo(
    () => ({
      spec,
      state,
      route,
      go: navigate,
      generating,
      toast,
      addFiles: (wfId, files) => {
        if (!files.length) return
        const m = fileObjs.current.get(wfId) ?? new Map<string, File>()
        for (const f of files) if (typeof f !== 'string') m.set(f.name, f)
        fileObjs.current.set(wfId, m)
        const names = files.map((f) => (typeof f === 'string' ? f : f.name))
        patch(wfId, (s) => ({ ...s, files: [...new Set([...s.files, ...names])], status: s.status === 'done' ? 'done' : 'ready' }))
      },
      removeFile: (wfId, name) => patch(wfId, (s) => ({ ...s, files: s.files.filter((f) => f !== name), status: s.status === 'done' || s.files.length > 1 ? s.status : 'empty' })),
      newRun: (wfId) =>
        patch(wfId, (s) => {
          const kept = s.status === 'done' && s.runAt ? [{ runAt: s.runAt, files: s.processed ?? s.files, items: s.items, summary: s.summary, figures: s.figures, decisionPath: s.decisionPath, source: s.source }, ...(s.history ?? [])].slice(0, 20) : s.history
          fileObjs.current.delete(wfId)
          return { ...freshWf(), history: kept, ui: s.ui, sampleKit: s.sampleKit }
        }),
      run: (wfId) => void runWorkflow(wfId),
      setUi: (wfId, key, value) => patch(wfId, (s) => ({ ...s, ui: { ...(s.ui ?? {}), [key]: value } })),
      finishRun,
      setItemStatus: (wfId, itemId, status) => patch(wfId, (s) => ({ ...s, items: s.items.map((i) => (i.id === itemId ? { ...i, status, decision: undefined } : i)), generated: {} })),
      decideItem: (wfId, itemId, action) => {
        const wf = spec.workflows.find((w) => w.id === wfId)
        if (wf) patch(wfId, (s) => ({ ...s, items: s.items.map((i) => (i.id === itemId ? decide(wf, i, action) : i)), generated: {} }))
      },
      editItem: (wfId, itemId, p) => patch(wfId, (s) => ({ ...s, items: s.items.map((i) => (i.id === itemId ? { ...i, ...p } : i)), generated: {} })),
      generate: (wf, o) => {
        setGenerating((g) => ({ ...g, [o.id]: true }))
        const st = stateRef.current[wf.id]
        const done = (doc?: OutputDoc, err?: string) => {
          setGenerating((g) => ({ ...g, [o.id]: false }))
          patch(wf.id, (s) => ({ ...s, generated: { ...s.generated, [o.id]: Date.now() }, docs: doc ? { ...(s.docs ?? {}), [o.id]: doc } : s.docs }))
          toast(err ? `${o.name} made from the results list (Claude couldn’t write it: ${err})` : doc ? `${o.name} written by Claude` : `${o.name} is ready`)
        }
        if (ai?.json && st.source === 'files') {
          generateOutputDoc(
            ai,
            app ?? { appName: spec.name, appInstructions: '' },
            wf,
            o,
            st.items,
            st.summary,
            app?.skillsFor?.(o.id) ?? [],
            wf.steps.filter((b) => b.id !== o.id).flatMap((b) => (app?.skillsFor?.(b.id) ?? []).map((skill) => ({ block: b.name, skill }))),
            st.figures ?? {},
          )
            .then((doc) => done(doc))
            .catch((e: Error) => done(undefined, e.message))
        } else setTimeout(() => done(), 900)
      },
      downloadOutput: (wf, o) => {
        const s = state[wf.id]
        const doc = s.docs?.[o.id]
        const { blob, ext } = doc
          ? buildFromDoc(o.fields.format, doc, spec.name)
          : buildOutput(o.fields.format, {
              appName: spec.name,
              outputName: o.name,
              description: o.instructions,
              workflowName: wf.name,
              files: s.files,
              items: routedTo(wf, o.id, s.items).items,
              columns: metaFor(wf).columns,
              decision: (it) => {
                const d = decisionText(wf, it)
                const ov = overrideOf(wf, it)
                return ov ? `${d} (overrides ${ov})` : d
              },
            })
        download(blob, `${o.name.replace(/[^\w-]+/g, '_')}.${ext}`).then((r) => {
          if (r === 'unavailable') toast('Downloads aren’t available in this view')
        })
      },
      markSent: (wfId, cid) => patch(wfId, (s) => ({ ...s, sent: { ...s.sent, [cid]: Date.now() } })),
      send: (wf, c) => withConnection(c.fields.tool || c.name, () => setModal({ kind: 'send', wf, connector: c })),
      browse: (wf, c) => withConnection(c.fields.tool || c.name, () => setModal({ kind: 'browse', wf, connector: c, picked: [] })),
      kitFor: (wf) => kitOf(wf, state[wf.id]),
      addKitFiles: (wf) => {
        const names = kitNames(kitOf(wf, state[wf.id]))
        if (names.length) patch(wf.id, (s) => ({ ...s, files: [...new Set([...s.files, ...names])], status: s.status === 'done' ? 'done' : 'ready' }))
      },
      downloadSample: (wf, name) => {
        const f = kitFile(wf, name)
        if (f) download(f, name).then((r) => r === 'unavailable' && toast('Downloads aren’t available in this view'))
      },
      regenerateSamples: (wf) => void regenerateSamples(wf),
      regenerating,
      canGenerate: !!ai?.json,
      evidence,
      showSource: (wfId, itemId, field) => setEvidence(itemId && field ? { wfId, itemId, field } : undefined),
      fileFor: (wfId, name) => {
        const wf = spec.workflows.find((w) => w.id === wfId)
        const st = stateRef.current[wfId]
        if (!wf || !st) return undefined
        const base = (x: string) => x.toLowerCase().replace(/^.*[\\/]/, '').trim()
        const stem = (x: string) => base(x).replace(/\.[^.]+$/, '')
        const names = [...new Set([...(st.processed ?? []), ...st.files])]
        const hit = names.find((n) => base(n) === base(name)) ?? names.find((n) => stem(n) === stem(name))
        return hit ? fileObjs.current.get(wfId)?.get(hit) ?? kitFile(wf, hit) : undefined
      },
    }),
    [spec, state, route, generating, toast, patch, withConnection, navigate, runWorkflow, finishRun, ai, app, regenerateSamples, regenerating, evidence],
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
        <aside className={`absolute inset-y-0 left-0 z-30 flex w-[248px] shrink-0 flex-col border-r border-slate-200 bg-white transition-transform duration-200 ${topNav ? 'md:hidden' : 'md:static md:w-[232px] md:translate-x-0'} ${navOpen ? 'translate-x-0 shadow-pop' : '-translate-x-full'}`}>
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
                <div className="flex items-center gap-1.5 px-2.5 pb-1 text-[10.5px] font-semibold uppercase tracking-[.1em] text-slate-400">
                  <span className="truncate">{w.name}</span>
                  {changeMark.get(`wf:${w.id}`) && <ChangeTag label="New" />}
                </div>
                {w.pages.map((p) => (
                  <NavItem
                    key={p.id}
                    icon={pageIcon(p)}
                    label={p.name}
                    active={route.kind === 'page' && route.pageId === p.id}
                    onClick={() => navigate({ kind: 'page', pageId: p.id })}
                    accent={spec.accent}
                    soft={spec.accentSoft}
                    badge={state[w.id].status === 'done' ? waitingOn(w, p, state[w.id].items) : undefined}
                    tag={changeMark.get(p.id)}
                  />
                ))}
                {(w.outputs.length > 0 || w.pushConnectors.length > 0) && !outputsOnPage(w) && (
                  <NavItem
                    icon={Download}
                    label="Outputs"
                    active={route.kind === 'outputs' && route.wfId === w.id}
                    onClick={() => navigate({ kind: 'outputs', wfId: w.id })}
                    accent={spec.accent}
                    soft={spec.accentSoft}
                    tag={changeMark.get(`out:${w.id}`)}
                  />
                )}
              </div>
            ))}
          </nav>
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
          {topNav && (
            <nav className="scroll-thin hidden shrink-0 items-center gap-1 overflow-x-auto border-b border-slate-200 bg-white px-6 md:flex">
              <span className="mr-3 flex items-center gap-2 py-2.5">
                <span className="flex h-7 w-7 items-center justify-center rounded-lg text-[11px] font-bold text-white" style={{ background: spec.accent }}>
                  {initials || 'A'}
                </span>
                <span className="whitespace-nowrap text-[13px] font-semibold">{spec.name}</span>
              </span>
              {[{ id: 'home', label: 'Home', r: { kind: 'home' } as Route }, ...spec.workflows.flatMap((w) => [
                ...w.pages.map((p) => ({ id: p.id, label: spec.workflows.length > 1 ? `${p.name}` : p.name, r: { kind: 'page', pageId: p.id } as Route })),
                ...((w.outputs.length || w.pushConnectors.length) && !outputsOnPage(w) ? [{ id: `out:${w.id}`, label: 'Outputs', r: { kind: 'outputs', wfId: w.id } as Route }] : []),
              ])].map((t) => {
                const active = JSON.stringify(t.r) === JSON.stringify(route)
                return (
                  <button
                    key={t.id}
                    onClick={() => navigate(t.r)}
                    className={`-mb-px whitespace-nowrap border-b-2 px-3 py-3 text-[13px] font-medium transition ${active ? '' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
                    style={active ? { borderColor: spec.accent, color: spec.accent } : undefined}
                  >
                    {t.label}
                    {changeMark.get(t.id) && <span className="ml-1.5 inline-block align-middle"><ChangeTag label={changeMark.get(t.id)!} /></span>}
                  </button>
                )
              })}
            </nav>
          )}
          <div className="relative flex min-h-0 flex-1">
          <main className="scroll-thin min-w-0 flex-1 overflow-y-auto px-4 py-5 md:px-8 md:py-7">
            {showChanges && (
              <div className="mb-5 flex animate-fade-in items-start gap-3 rounded-2xl border border-indigo-200 bg-indigo-50/70 px-4 py-3">
                <Sparkles size={17} className="mt-0.5 shrink-0 text-indigo-600" />
                <div className="min-w-0 flex-1">
                  <div className="text-[13.5px] font-semibold text-slate-900">Updated to version {spec.version}</div>
                  <ul className="mt-1 space-y-0.5 text-[12.5px] text-slate-600">
                    {spec.changes!.slice(0, 8).map((c, i) => (
                      <li key={i}>{describeChange(c)}</li>
                    ))}
                    {spec.changes!.length > 8 && <li>…and {spec.changes!.length - 8} more</li>}
                  </ul>
                  <div className="mt-1 text-[12px] text-slate-500">Everything else, including your files and review decisions, was kept.</div>
                </div>
                <button onClick={() => setSeenVersion(spec.version)} className="shrink-0 rounded-lg px-2.5 py-1 text-[12px] font-medium text-indigo-700 hover:bg-indigo-100">
                  Got it
                </button>
              </div>
            )}
            {route.kind === 'home' && <HomePage />}
            {currentWf && currentPage?.kind === 'upload' && <UploadPage page={currentPage} wf={currentWf} />}
            {currentWf && currentPage?.kind === 'review' && <ReviewPage page={currentPage} wf={currentWf} />}
            {currentWf && currentPage?.kind === 'dashboard' && <DashboardPage page={currentPage} wf={currentWf} />}
            {currentWf && currentPage?.kind === 'table' && <TablePage page={currentPage} wf={currentWf} />}
            {currentWf && currentPage?.kind === 'generic' && <GenericPage page={currentPage} wf={currentWf} />}
            {currentWf && currentPage?.kind === 'composed' && <ComposedPage key={currentPage.id} page={currentPage} wf={currentWf} />}
            {currentWf && route.kind === 'outputs' && <OutputsPage wf={currentWf} />}
          </main>
          {currentWf && evidence?.wfId === currentWf.id && !currentPage?.sections?.some((x) => x.type === 'document') && (
            <aside className="absolute inset-0 z-20 animate-fade-in border-l border-slate-200 bg-white shadow-pop md:static md:w-[44%] md:min-w-[380px] md:max-w-[720px] md:shadow-none">
              <EvidenceDock wf={currentWf} />
            </aside>
          )}
          </div>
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

function ChangeTag({ label }: { label: 'New' | 'Updated' }) {
  return (
    <span className={`shrink-0 rounded-full px-1.5 py-px text-[9.5px] font-bold uppercase tracking-wide ${label === 'New' ? 'bg-green-100 text-green-700' : 'bg-indigo-100 text-indigo-700'}`}>{label}</span>
  )
}

/**
 * How many items still wait for a decision on this page. Only pages where people decide
 * items get a count, and only for the categories the page shows.
 */
function waitingOn(wf: SpecWorkflow, p: SpecPage, items: Item[]): number | undefined {
  if (!actionsFor(wf, p).length) return undefined
  let decides = p.kind === 'review' || p.kind === 'table'
  let cats: string[] | null = null
  if (p.kind === 'composed') {
    const lists = (p.sections ?? []).filter((x) => x.type === 'findings' || x.type === 'table' || x.type === 'records' || x.type === 'comparison').map((x) => ('categories' in x ? x.categories : undefined))
    decides = lists.length > 0
    cats = lists.every((c) => c?.length) ? lists.flatMap((c) => c ?? []) : null
  }
  if (!decides) return undefined
  return items.filter((i) => i.status === 'open' && (!cats || cats.includes(i.category))).length
}

function NavItem({ icon: Icon, label, active, onClick, accent, soft, badge, tag }: { icon: typeof Home; label: string; active: boolean; onClick: () => void; accent: string; soft: string; badge?: number; tag?: 'New' | 'Updated' }) {
  return (
    <button
      onClick={onClick}
      className={`mt-0.5 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] transition ${active ? 'font-semibold' : 'text-slate-600 hover:bg-slate-50'}`}
      style={active ? { background: soft, color: accent } : undefined}
    >
      <Icon size={16} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {tag && <ChangeTag label={tag} />}
      {badge !== undefined && badge > 0 && <span className="rounded-full bg-amber-100 px-1.5 text-[10.5px] font-semibold text-amber-700">{badge}</span>}
    </button>
  )
}

function HomePage() {
  const { spec, state, go } = useAppCtx()
  return (
    <div className="mx-auto max-w-5xl">
      <div className="rounded-3xl p-5 text-white md:p-7" style={{ background: `linear-gradient(135deg, ${spec.accent}, ${spec.accent}d9)` }}>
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
    return <RunModal modal={modal} accent={spec.accent} onClose={(t) => ctx.finishRun(t)} />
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
          <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-[12px] text-amber-800">Simulated in this preview: no real {modal.tool} connection is made. A deployed version of the app would sign in here.</p>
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
    const meta = metaFor(modal.wf)
    const files = [...meta.fileNames, 'Archive_2024.zip', 'Board_Minutes_Q3.pdf']
    const tool = modal.connector.fields.tool || modal.connector.name
    return (
      <ModalShell w={540}>
        <div className="flex items-center gap-2 border-b border-slate-100 px-5 py-4">
          <Globe size={17} className="text-amber-600" />
          <div className="flex-1 text-[15px] font-semibold">{tool} · Shared Documents / Finance <span className="ml-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10.5px] font-semibold text-amber-800">demo folder</span></div>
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
        <div className="flex-1 text-[15px] font-semibold">Send via {tool} <span className="ml-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10.5px] font-semibold text-amber-800">simulated: nothing is actually sent</span></div>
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
            defaultValue={`Hi team,\n\nAttached is the ${modal.wf.outputs[0]?.name ?? 'report'} from ${modal.wf.name}. ${(() => { const it = ctx.state[modal.wf.id].items; const w = wordsFor(modal.wf); const r = routedTo(modal.wf, modal.connector.id, it).items; const tally = decisionTally(modal.wf, r); return `${countOf(r.length, w.one, w.many)}${tally ? `: ${tally}` : ''}.` })()}\n\nThanks`}
            rows={6}
            className="w-full rounded-lg border border-slate-200 p-2.5 focus:outline-none focus:ring-2"
          />
        </div>
        <div className="flex flex-wrap gap-2">
          {modal.wf.outputs.map((o) => (
            <span key={o.id} className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-2.5 py-1 text-[12px] text-slate-600">
              <Paperclip size={12} /> {o.name}.{({ excel: 'xlsx', word: 'docx', csv: 'csv', html: 'html' } as Record<string, string>)[(o.fields.format || 'pdf').toLowerCase()] ?? 'pdf'}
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
              ctx.toast(`Simulated: would be sent via ${tool}`)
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

type RunModalState = Extract<Modal, { kind: 'run' }>


function RunModal({ modal, accent, onClose }: { modal: RunModalState; accent: string; onClose: (target: Route) => void }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (modal.phase === 'finished') return
    const t = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(t)
  }, [modal.phase])
  const secs = Math.round((now - modal.startedAt) / 1000)
  const o = modal.outcome
  const Row = ({ state, title, children }: { state: 'done' | 'active' | 'todo' | 'warn'; title: string; children?: React.ReactNode }) => (
    <li className="flex gap-3">
      <span
        className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${state === 'done' ? 'bg-green-500 text-white' : state === 'active' ? 'text-white' : state === 'warn' ? 'bg-amber-100 text-amber-700' : 'bg-slate-100 text-slate-400'}`}
        style={state === 'active' ? { background: accent } : undefined}
      >
        {state === 'done' ? <Check size={13} strokeWidth={3} /> : state === 'active' ? <Loader2 size={13} className="animate-spin" /> : state === 'warn' ? '!' : '·'}
      </span>
      <div className="min-w-0 flex-1">
        <div className={`text-[13.5px] font-medium ${state === 'todo' ? 'text-slate-400' : 'text-slate-800'}`}>{title}</div>
        <div className="text-[12px] leading-relaxed text-slate-500">{children}</div>
      </div>
    </li>
  )
  return (
    <ModalShell w={560}>
      <div className="px-6 pb-1 pt-5">
        <div className="text-[16px] font-semibold">{modal.phase === 'finished' ? 'Run complete' : 'Running'}</div>
        <div className="text-[12.5px] text-slate-500">{modal.wf.name}</div>
      </div>
      <ol className="max-h-[60vh] space-y-3 overflow-y-auto px-6 py-4">
        {modal.live ? (
          <>
            <Row state={modal.phase === 'reading' ? 'active' : 'done'} title={modal.phase === 'reading' ? 'Reading your files…' : `Read ${modal.read?.length ?? 0} file(s)`}>
              {modal.read?.map((f) => (
                <div key={f.name}>
                  {f.name}: {f.chars ? `${f.chars.toLocaleString()} characters of text` : <span className="text-amber-700">{f.note ?? 'no text'}</span>}
                </div>
              ))}
            </Row>
            <Row
              state={modal.phase === 'reading' ? 'todo' : modal.phase === 'analyzing' ? 'active' : o?.error ? 'warn' : 'done'}
              title={
                modal.phase === 'analyzing'
                  ? `Claude is carrying out the workflow${modal.mode === 'quick' ? ' in one go' : ' step by step'}… ${secs}s`
                  : o?.error
                    ? 'Claude couldn’t analyze the files'
                    : modal.phase === 'finished'
                      ? `Claude carried out the workflow${modal.mode === 'quick' ? ' in one go' : ' step by step'} (${secs}s)`
                      : 'Claude carries out the workflow'
              }
            >
              {modal.phase === 'analyzing' && modal.mode === 'quick' && <>Quick run: all your blocks in one request ({modal.wf.processes.map((p) => p.name).join(' → ') || 'process steps'}). This usually takes 20 to 90 seconds.</>}
              {modal.mode !== 'quick' && modal.steps && <StepList steps={modal.steps} accent={accent} now={now} />}
              {o?.error && <>{o.error}. Sample results are shown instead.</>}
              {o && !o.error && <>{o.count} result{o.count === 1 ? '' : 's'} found{o.note ? `. ${o.note}` : ''}.</>}
            </Row>
            {modal.wf.decisions.length > 0 && (
              <Row state={modal.phase === 'finished' ? (o?.decisions.length ? 'done' : 'warn') : 'todo'} title="Decisions">
                {modal.phase === 'finished' && (o?.decisions.length ? o.decisions.map((d) => <div key={d}>{d}</div>) : 'Not evaluated.')}
              </Row>
            )}
          </>
        ) : (
          <Row state="warn" title="Sample run: your files were not read">
            {o?.note} {o?.count} sample result{o?.count === 1 ? '' : 's'} loaded.
            {o?.decisions.map((d) => (
              <div key={d}>{d}</div>
            ))}
          </Row>
        )}
      </ol>
      {modal.phase === 'finished' && o && (
        <div className="flex justify-end border-t border-slate-100 bg-slate-50 px-6 py-3">
          <button onClick={() => onClose(o.target)} className="rounded-lg px-4 py-2 text-[13px] font-semibold text-white hover:brightness-110" style={{ background: accent }}>
            See results
          </button>
        </div>
      )}
    </ModalShell>
  )
}
