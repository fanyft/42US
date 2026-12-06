import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { addEdge, useReactFlow, type Connection, type EdgeChangeset, type NodeChangeset } from '@xyflow/react'
import { Blocks, BookOpen, ChevronDown, Network, SlidersHorizontal, Sparkles } from 'lucide-react'
import { useIsMobile } from './lib/useIsMobile'
import type { AppEdge, AppNode, BlockNode, BlockType, HeadingNode, Project } from './types'
import { isBlock } from './types'
import { useProject } from './state/useProject'
import { appStateKey, buildKey, chatKey, readJSON, removeKey, writeJSON } from './state/projects'
import { getWorkflows, workflowOf, type Workflow } from './lib/graph'
import { adoptSpecs, applyActions, stripMarks } from './lib/applyActions'
import { skillsOf } from './lib/skills'
import { blankProject, makeBlockData, sampleProject, NODE_W } from './lib/sample'
import { uid } from './lib/id'
import { createProvider, getStoredKey, AI_KEY_STORAGE } from './ai'
import { HostedClaudeProvider } from './ai/hosted'
import { suggestionsFor } from './ai/mock'
import type { ChatMessage, Proposal, Scope } from './ai/types'
import { compileApp, fingerprint, updateApp, type AppSpec } from './build/spec'
import { DESIGN_VERSION, analyzeFlow, applyAnswers, checkDesigns, designApp, draftSpecs, generateSampleInputs, skillsBrief, specsFromDesign, type FlowAnalysis, type SpecDraft } from './build/design'
import { extractText } from './build/fileText'
import TopBar from './components/TopBar'
import BlockLibrary from './components/BlockLibrary'
import Canvas from './components/Canvas'
import PropertiesPanel from './components/PropertiesPanel'
import AssistantPanel from './components/AssistantPanel'
import AppInstructionsDialog from './components/AppInstructionsDialog'
import SettingsDialog from './components/SettingsDialog'
import BuildOverlay from './components/BuildOverlay'
import PreviewShell from './preview/PreviewShell'
import { Modal } from './components/ui'
import { CanvasActionsContext, type CanvasActions } from './components/canvasActions'
import { SkillsContext } from './components/skillsContext'
import { useSkillsHost } from './components/useSkillsHost'
import BriefPanel from './components/BriefPanel'
import { useKnowledge } from './state/useKnowledge'
import { addDecisions, aiContext, allBriefStatus, correctionsText, describeActions, matchBrief, mergeBriefs, withDecisions, type DecisionEntry } from './lib/knowledge'

interface AppProps {
  projectId: string
  /** The project switcher, rendered in the top bar */
  projectsMenu: React.ReactNode
  onSaved: (p: Project) => void
  /** Open the AI assistant ready for a description (new "Describe it to AI" project) */
  startWithAI?: boolean
}

/** A workflow Claude designed with an older version of Flowbuild's design pass */
const designOutdated = (w: AppSpec['workflows'][number]) => !!w.design && (w.design.version ?? 1) < DESIGN_VERSION

export default function App({ projectId, projectsMenu, onSaved, startWithAI }: AppProps) {
  const store = useProject(projectId, onSaved)
  const { project } = store
  const { k: knowledge, ref: knowRef, update: updateKnow } = useKnowledge(projectId)
  /** The project as builds and runs see it: answers and rules from the decision log are part of the instructions */
  const effective = useMemo(() => withDecisions(project, knowledge.decisions), [project, knowledge.decisions])
  const logDecisions = useCallback((entries: Omit<DecisionEntry, 'id' | 'at'>[]) => updateKnow((k) => addDecisions(k, entries)), [updateKnow])
  const rf = useReactFlow<AppNode, AppEdge>()
  const canvasWrap = useRef<HTMLDivElement>(null)

  const [view, setView] = useState<'builder' | 'preview'>('builder')
  const [tab, setTab] = useState<'properties' | 'assistant' | 'brief'>('properties')
  const [scope, setScope] = useState<Scope>('app')
  const [messages, setMessages] = useState<ChatMessage[]>(() => readJSON<ChatMessage[]>(chatKey(projectId)) ?? [])
  const [busy, setBusy] = useState(false)
  const [apiKey, setApiKey] = useState(getStoredKey)
  // Hosted on claude.ai: ask Claude through the page's `sample` capability (viewer's own account)
  const [hostedSample, setHostedSample] = useState<ConstructorParameters<typeof HostedClaudeProvider>[0] | null>(null)
  useEffect(() => {
    const host = (window as unknown as { claude?: { use?: (n: string) => Promise<unknown> } }).claude
    if (!import.meta.env.VITE_HOSTED || !host?.use) return
    host
      .use('sample')
      .then((s) => s && setHostedSample(() => s as ConstructorParameters<typeof HostedClaudeProvider>[0]))
      .catch(() => {})
  }, [])
  const provider = useMemo(() => (hostedSample ? new HostedClaudeProvider(hostedSample) : createProvider(apiKey)), [apiKey, hostedSample])
  /** Whether Claude is really in use, and if not, why (shown in the top bar and the build screen) */
  const aiStatus: { live: boolean; reason?: string } =
    provider.name === 'Claude' && provider.json
      ? { live: true }
      : provider instanceof HostedClaudeProvider && provider.offReason
        ? { live: false, reason: `Claude is off for this session: ${provider.offReason}. Reload the page to be asked again.` }
        : import.meta.env.VITE_HOSTED
          ? { live: false, reason: 'Claude isn’t available in this view. Open the page in claude.ai (not a downloaded copy) and allow Claude when asked.' }
          : { live: false, reason: 'Demo AI: add a Claude API key under Canvas → AI connection.' }
  const [preview, setPreview] = useState<{ msgId: string; project: Project } | null>(null)
  const [built, setBuilt] = useState<AppSpec | null>(() => {
    const b = readJSON<AppSpec>(buildKey(projectId))
    // Builds saved before incremental updates existed
    return b ? { ...b, buildId: b.buildId ?? `b${b.builtAt}`, version: b.version ?? 1 } : null
  })
  const [building, setBuilding] = useState<{
    spec: AppSpec
    mode: 'build' | 'update' | 'rebuild'
    pending?: boolean
    ai?: boolean
    startedAt?: number
    error?: string
    designing?: string[]
    noAiReason?: string
    stage?: 'analyzing' | 'questions' | 'applying' | 'drafting' | 'designing' | 'reviewing' | 'sampling' | 'done'
    stageStartedAt?: number
    /** How Claude changed the flowchart from the answers to its questions */
    answerChanges?: string[]
    /** Why the answers couldn't be put on the flowchart, if they couldn't */
    answerError?: string
    /** Which round of questions is showing (1 = Claude's first questions, 2+ = follow-ups) */
    round?: number
    /** What the sample-data pass is doing right now */
    sampleProgress?: string
    times?: { analyze?: number; draft?: number; design?: number; review?: number; sample?: number }
    analysis?: FlowAnalysis
    /** Problems found checking the blocks' details against each other */
    checks?: string[]
    /** Details Claude wrote on blocks that didn't define them */
    proposed?: SpecDraft['proposed']
    draftError?: string
    /** Redesigning an app made by an older Flowbuild, keeping its sample files and results */
    upgrade?: boolean
  } | null>(null)
  const continueBuild = useRef<(() => void) | null>(null)
  const [upToDate, setUpToDate] = useState(false)
  const buildSeq = useRef(0)
  const [instrOpen, setInstrOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [focusKey, setFocusKey] = useState(0)
  const isMobile = useIsMobile()
  const [sheet, setSheet] = useState<'none' | 'blocks' | 'panel'>('none')

  useEffect(() => {
    writeJSON(chatKey(projectId), messages.slice(-60))
  }, [messages, projectId])

  useEffect(() => {
    if (!startWithAI) return
    setTab('assistant')
    setSheet('panel')
    setFocusKey((k) => k + 1)
  }, [startWithAI])

  /* ------------------------- derived state ------------------------- */
  const selectedNode = project.nodes.find((n) => n.selected) as BlockNode | HeadingNode | undefined
  const selectedBlock = selectedNode && isBlock(selectedNode) ? selectedNode : undefined
  const selectedEdge = selectedNode ? undefined : project.edges.find((e) => e.selected)
  const workflows = useMemo(() => getWorkflows(project), [project])
  const activeWorkflow = useMemo(() => workflowOf(selectedNode?.id, project), [selectedNode?.id, project])
  const effectiveScope: Scope = scope === 'block' && !selectedBlock ? (activeWorkflow ? 'workflow' : 'app') : scope === 'workflow' && !activeWorkflow ? 'app' : scope
  const stale = !!built && built.fingerprint !== fingerprint(effective)
  /** Built by an older Flowbuild: Claude can redesign it in place to get newer features */
  const outdated = !!built && provider.name === 'Claude' && built.workflows.some(designOutdated)

  // Follow selection: block selected → block scope + properties tab
  const lastSel = useRef<string | undefined>(undefined)
  const askingAI = useRef(false)
  useEffect(() => {
    const id = selectedNode?.id
    if (id === lastSel.current) return
    lastSel.current = id
    if (askingAI.current) return
    if (selectedBlock) setScope('block')
    else if (selectedNode) setScope('workflow')
    else setScope('app')
    if (id) setTab('properties')
  }, [selectedNode, selectedBlock])

  /* ------------------------- canvas handlers ------------------------- */
  const onNodesChange = useCallback(
    (changes: NodeChangeset<AppNode>) => {
      if (preview) {
        setPreview((pv) => (pv ? { ...pv, project: { ...pv.project, nodes: changes.applyTo(pv.project.nodes) } } : pv))
        return
      }
      const structural = changes.toArray().some((c) => c.type === 'remove')
      if (structural) store.update((p) => ({ ...p, nodes: changes.applyTo(p.nodes) }), 'delete')
      else store.updateSilent((p) => ({ ...p, nodes: changes.applyTo(p.nodes) }))
    },
    [store, preview],
  )

  const onEdgesChange = useCallback(
    (changes: EdgeChangeset<AppEdge>) => {
      if (preview) {
        setPreview((pv) => (pv ? { ...pv, project: { ...pv.project, edges: changes.applyTo(pv.project.edges) } } : pv))
        return
      }
      const structural = changes.toArray().some((c) => c.type === 'remove')
      if (structural) store.update((p) => ({ ...p, edges: changes.applyTo(p.edges) }), 'delete')
      else store.updateSilent((p) => ({ ...p, edges: changes.applyTo(p.edges) }))
    },
    [store, preview],
  )

  const onConnect = useCallback(
    (c: Connection) => {
      if (c.source === c.target) return
      store.update((p) => {
        const src = p.nodes.find((n) => n.id === c.source)
        let label: string | undefined
        if (src && isBlock(src) && src.data.type === 'decision') {
          const count = p.edges.filter((e) => e.source === src.id).length
          label = count === 0 ? 'Yes' : count === 1 ? 'No' : undefined
        }
        return { ...p, edges: addEdge({ ...c, id: uid('e'), type: 'smoothstep', label } as AppEdge, p.edges) }
      })
    },
    [store],
  )

  const selectOnly = (nodes: AppNode[], ids: string[]) => nodes.map((n) => ({ ...n, selected: ids.includes(n.id) }))

  const addNode = useCallback(
    (type: BlockType | 'heading', pos?: { x: number; y: number }) => {
      let position = pos
      if (!position) {
        const r = canvasWrap.current?.getBoundingClientRect()
        const center = r ? rf.screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 }) : { x: 0, y: 0 }
        position = { x: center.x - NODE_W / 2 + (Math.random() * 60 - 30), y: center.y - 60 + (Math.random() * 60 - 30) }
      }
      const id = uid(type === 'heading' ? 'h' : 'n')
      const node: AppNode =
        type === 'heading'
          ? { id, type: 'heading', position, data: { text: 'New workflow' }, selected: true }
          : { id, type: 'block', position, data: makeBlockData(type), selected: true }
      store.update((p) => ({ ...p, nodes: [...selectOnly(p.nodes, []), node], edges: p.edges.map((e) => ({ ...e, selected: false })) }))
    },
    [rf, store],
  )

  const duplicate = useCallback(
    (id: string) => {
      const src = project.nodes.find((n) => n.id === id)
      if (!src) return
      const nid = uid('n')
      const copy = {
        ...src,
        id: nid,
        selected: true,
        position: { x: src.position.x + 40, y: src.position.y + 170 },
        data: isBlock(src) ? { ...src.data, fields: { ...src.data.fields }, name: `${src.data.name} (copy)` } : { ...src.data },
      } as AppNode
      store.update((p) => ({ ...p, nodes: [...selectOnly(p.nodes, []), copy] }))
    },
    [project.nodes, store],
  )

  const remove = useCallback(
    (id: string) => store.update((p) => ({ ...p, nodes: p.nodes.filter((n) => n.id !== id), edges: p.edges.filter((e) => e.source !== id && e.target !== id) })),
    [store],
  )

  const selectNode = useCallback(
    (id: string) => store.updateSilent((p) => ({ ...p, nodes: selectOnly(p.nodes, [id]), edges: p.edges.map((e) => ({ ...e, selected: false })) })),
    [store],
  )

  const askAI = useCallback(
    (id: string) => {
      askingAI.current = true
      setTimeout(() => (askingAI.current = false), 250)
      selectNode(id)
      setTab('assistant')
      setScope('block')
      setSheet('panel')
      setFocusKey((k) => k + 1)
    },
    [selectNode],
  )

  const renameHeading = useCallback(
    (id: string, text: string) =>
      store.update((p) => ({ ...p, nodes: p.nodes.map((n) => (n.id === id && n.type === 'heading' ? { ...n, data: { ...n.data, text } } : n)) }), `heading:${id}`),
    [store],
  )

  const canvasActions: CanvasActions = useMemo(
    () => ({ duplicate, remove, askAI, renameHeading, previewing: !!preview }),
    [duplicate, remove, askAI, renameHeading, preview],
  )

  const focusWorkflow = (w: Workflow) => {
    const id = w.ordered[0]?.id
    if (id) selectNode(id)
    rf.fitView({ nodes: w.nodeIds.map((nid) => ({ id: nid })), padding: '48px', duration: 400, maxZoom: 1 })
  }

  /* ------------------------- AI ------------------------- */
  const applyProposal = useCallback(
    (proposal: Proposal) => {
      const res = applyActions(stripMarks(project), proposal.actions)
      const focus = res.newIds.length ? res.newIds : res.touchedIds
      const newBlockIds = res.newIds.filter((id) => res.project.nodes.find((n) => n.id === id && n.type === 'block'))
      store.update(() => ({
        ...res.project,
        nodes: newBlockIds.length === 1 ? selectOnly(res.project.nodes, newBlockIds) : res.project.nodes.map((n) => ({ ...n, selected: n.selected && !res.deletedIds.includes(n.id) })),
      }))
      if (focus.length) {
        const ids = focusIds(res.project, focus)
        setTimeout(() => rf.fitView({ nodes: ids.map((id) => ({ id })), padding: '48px', duration: 500, maxZoom: 0.95, minZoom: isMobile ? 0.5 : undefined }), 80)
      }
    },
    [project, store, rf, isMobile],
  )

  /** What the user said to the assistant recently (part of the brief for builds) */
  const userNotes = () =>
    messages
      .filter((m) => m.role === 'user')
      .slice(-12)
      .map((m) => m.text.slice(0, 2000))

  /** The saved brief, decision log and (for a block) its surroundings, for an AI request */
  const contextFor = (p: Project, scope: Scope, selectedId?: string) => aiContext(p, knowRef.current, { scope, selectedId, skillsFor }) || undefined

  /* ----------------------- Claude's brief ----------------------- */
  const [briefBusy, setBriefBusy] = useState<string[] | null>(null)
  const [briefError, setBriefError] = useState<string | null>(null)
  const briefStatuses = useMemo(() => allBriefStatus(project, knowledge.briefs), [project, knowledge.briefs])
  const canBrief = provider.name === 'Claude' && !!provider.json
  /** Claude re-reads the given workflows (one request) and its brief of them is replaced. */
  const refreshBrief = async (workflowIds?: string[]) => {
    if (!canBrief || briefBusy) return
    const clean = withDecisions(stripMarks(project), knowRef.current.decisions)
    const only = workflowIds ? new Set(workflowIds) : undefined
    setBriefBusy(workflowIds && workflowIds.length < briefStatuses.length ? workflowIds : ['all'])
    setBriefError(null)
    try {
      const cspec = compileApp(clean, messages)
      const analysis = await analyzeFlow(provider, clean, cspec, userNotes(), only, correctionsText(clean, knowRef.current.briefs, only) || undefined, skillsBrief(cspec.workflows.filter((w) => !only || only.has(w.id)), skillsFor))
      updateKnow((k) => ({ ...k, briefs: mergeBriefs(clean, k.briefs, analysis.workflows) }))
    } catch (e) {
      setBriefError(`Claude couldn’t update the brief: ${(e as Error).message}`)
    } finally {
      setBriefBusy(null)
    }
  }
  const correctBrief = (workflowId: string, text: string) => {
    const w = workflows.find((x) => x.id === workflowId)
    if (!w) return
    updateKnow((k) => {
      const b = matchBrief(k.briefs, w)
      return b ? { ...k, briefs: k.briefs.map((x) => (x === b ? { ...x, corrections: text.trim() || undefined } : x)) } : k
    })
  }

  const send = async (rawText: string, files: File[] = []) => {
    if (preview) setPreview(null)
    const scopeLabel = scopeTitle()
    setBusy(true)
    // Read attached templates (Excel, Word, PDF, text) and keep them with the project
    const attachments = await Promise.all(files.map(async (f) => ({ name: f.name, ...(await extractText(f)) })))
    const text =
      rawText ||
      (attachments.length ? `Read the attached template${attachments.length > 1 ? 's' : ''} (${attachments.map((a) => a.name).join(', ')}) and define the flowchart steps from ${attachments.length > 1 ? 'them' : 'it'}.` : '')
    let projectForAI = stripMarks(project)
    const readable = attachments.filter((a) => a.text.trim())
    if (readable.length) {
      const names = new Set(readable.map((a) => a.name))
      const templates = [...(project.templates ?? []).filter((t) => !names.has(t.name)), ...readable.map((a) => ({ id: uid('t'), name: a.name, text: a.text, addedAt: Date.now() }))]
      store.update((p) => ({ ...p, templates }))
      projectForAI = { ...projectForAI, templates }
    }
    const user: ChatMessage = { id: uid('m'), role: 'user', text, scopeLabel, attachments: attachments.length ? attachments.map((a) => ({ name: a.name, chars: a.text.length, note: a.note })) : undefined }
    const history = messages
    setMessages((m) => [...m, user])
    try {
      const res = await provider.chat({
        message: text,
        scope: effectiveScope,
        project: projectForAI,
        selectedId: selectedBlock?.id ?? selectedNode?.id,
        history,
        attachments: readable.map((a) => ({ name: a.name, text: a.text })),
        context: contextFor(projectForAI, effectiveScope, selectedBlock?.id ?? selectedNode?.id),
      })
      const asking = !!res.questions?.length && !res.proposal
      setMessages((m) => [
        ...m,
        {
          id: uid('m'),
          role: 'assistant',
          text: res.text,
          proposal: asking ? undefined : res.proposal,
          status: !asking && res.proposal ? 'pending' : undefined,
          suggestions: asking ? undefined : res.suggestions,
          questions: res.questions,
        },
      ])
    } catch (e) {
      setMessages((m) => [...m, { id: uid('m'), role: 'assistant', text: `I couldn’t reach the AI service: ${(e as Error).message}`, error: true }])
    } finally {
      setBusy(false)
    }
  }

  /** Answers to the assistant's questions go back as a message; it then proposes the change. */
  const answerChat = (messageId: string, answers: { question: string; answer: string }[]) => {
    if (!answers.length) return
    setMessages((m) => m.map((x) => (x.id === messageId ? { ...x, answered: true } : x)))
    logDecisions(answers.map((a) => ({ kind: 'answer' as const, text: `${a.question} → ${a.answer}`, source: 'assistant' as const })))
    void send(`My answers:\n${answers.map((a) => `- ${a.question} → ${a.answer}`).join('\n')}`)
  }

  const setStatus = (id: string, status: ChatMessage['status']) => setMessages((m) => m.map((x) => (x.id === id ? { ...x, status } : x)))

  const onApply = (id: string) => {
    const msg = messages.find((m) => m.id === id)
    if (!msg?.proposal) return
    setPreview(null)
    askingAI.current = true
    setTimeout(() => (askingAI.current = false), 250)
    applyProposal(msg.proposal)
    setStatus(id, 'applied')
    logDecisions([{ kind: 'accepted', text: msg.proposal.summary, detail: describeActions(project, msg.proposal.actions), source: 'assistant' }])
    if (isMobile) setSheet('none')
  }
  const onCancel = (id: string) => {
    if (preview?.msgId === id) setPreview(null)
    setStatus(id, 'cancelled')
    const msg = messages.find((m) => m.id === id)
    if (msg?.proposal) logDecisions([{ kind: 'rejected', text: msg.proposal.summary, detail: describeActions(project, msg.proposal.actions), source: 'assistant' }])
  }
  const onPreview = (id: string) => {
    if (preview?.msgId === id) return setPreview(null)
    const msg = messages.find((m) => m.id === id)
    if (!msg?.proposal) return
    const res = applyActions(stripMarks(project), msg.proposal.actions, true)
    setPreview({ msgId: id, project: res.project })
    if (isMobile) setSheet('none')
    const changed = [...res.newIds, ...res.touchedIds, ...res.deletedIds]
    const ids = changed.length ? focusIds(res.project, changed) : res.project.nodes.map((n) => n.id)
    setTimeout(() => rf.fitView({ nodes: ids.map((nid) => ({ id: nid })), padding: '48px', duration: 450, maxZoom: 0.95, minZoom: isMobile ? 0.5 : undefined }), 80)
  }

  function scopeTitle() {
    if (effectiveScope === 'block' && selectedBlock) return `Selected block`
    if (effectiveScope === 'workflow' && activeWorkflow) return `Selected workflow`
    return 'Entire application'
  }
  const scopeDetail = effectiveScope === 'block' && selectedBlock ? selectedBlock.data.name : effectiveScope === 'workflow' && activeWorkflow ? activeWorkflow.name : project.appName

  /** The exact skill versions a block uses (pinned on the block, snapshotted in the project) */
  const skillsFor = useCallback(
    (blockId: string) => {
      const n = project.nodes.find((x) => x.id === blockId)
      return n && isBlock(n) ? skillsOf(project, n.data) : []
    },
    [project],
  )
  const skills = useSkillsHost({ project: effective, projectId, update: store.update, provider, built, skillsFor })

  /* ------------------------- build ------------------------- */
  /**
   * `resume` continues a build after the user answered Claude's questions: the flowchart
   * already carries the answers and the analysis is reused, so Claude doesn't study it again.
   */
  const build = (
    mode: 'update' | 'rebuild' | 'redesign' | 'upgrade' = 'update',
    instructionsOverride?: string,
    resume?: { project: Project; analysis: FlowAnalysis; startedAt: number; analyzeSecs?: number; changes: string[]; error?: string; designing?: string[]; upgrade?: boolean },
  ) => {
    const upgrading = mode === 'upgrade' || !!resume?.upgrade
    if (preview) setPreview(null)
    if (!(resume?.project ?? project).nodes.some(isBlock)) {
      setTab('assistant')
      setMessages((m) => [
        ...m,
        { id: uid('m'), role: 'assistant', text: 'There’s nothing to build yet. Drag a few blocks onto the canvas, or describe your application and I’ll draft the flowchart.', suggestions: ['Turn my description into a complete flowchart'] },
      ])
      return
    }
    const base = resume?.project ?? project
    const clean = withDecisions(instructionsOverride !== undefined ? { ...stripMarks(base), appInstructions: instructionsOverride } : stripMarks(base), knowRef.current.decisions)
    const ai = provider.name === 'Claude' && provider.json ? provider : undefined
    let spec: AppSpec
    let buildMode: 'build' | 'update' | 'rebuild'
    let redesign: Set<string> | undefined
    if (built && (mode === 'update' || mode === 'redesign' || mode === 'upgrade')) {
      spec = updateApp(built, clean, messages, mode === 'redesign')
      if (!spec.changes?.length && !resume && !upgrading) {
        // Nothing the app depends on changed (e.g. blocks were only moved): say so instead of silently skipping Claude
        const same = { ...built, fingerprint: spec.fingerprint }
        setBuilt(same)
        writeJSON(buildKey(projectId), same)
        setUpToDate(true)
        return
      }
      buildMode = 'update'
      // Only workflows the update touched (or that were never designed) go back to Claude
      redesign = new Set(spec.workflows.filter((w) => !w.design).map((w) => w.id))
      // After answering questions, the workflows Claude was building still get built, even if the answers changed nothing else
      for (const id of resume?.designing ?? []) {
        const w = spec.workflows.find((x) => x.id === id || x.steps.some((st) => st.id === id))
        if (w) redesign.add(w.id)
      }
      // An upgrade redesigns every workflow an older Flowbuild designed
      if (upgrading) for (const w of spec.workflows) if (designOutdated(w)) redesign.add(w.id)
    } else {
      if (mode === 'rebuild') removeKey(appStateKey(projectId))
      spec = compileApp(clean, messages)
      buildMode = built ? 'rebuild' : 'build'
    }
    const seq = ++buildSeq.current
    const needsAI = !!ai && (!redesign || redesign.size > 0)
    if (!ai) spec = { ...spec, notes: ['Built without AI: the app uses built-in templates and sample data. Open this page in claude.ai to have Claude design and run it.', ...spec.notes] }
    const designing = redesign ? [...redesign] : spec.workflows.map((w) => w.id)
    const startedAt = resume?.startedAt ?? Date.now()
    // The analysis was made before the answers changed the flowchart: point it at the workflows as they are now
    const resumed = resume && needsAI ? remapAnalysis(resume.analysis, spec) : undefined
    setBuilding({
      spec, mode: buildMode, pending: needsAI, ai: needsAI, startedAt, designing, noAiReason: ai ? undefined : aiStatus.reason,
      stage: !needsAI ? 'done' : resumed ? 'designing' : 'analyzing', stageStartedAt: Date.now(), times: resume ? { analyze: resume.analyzeSecs } : {},
      analysis: resumed, answerChanges: resume?.changes, answerError: resume?.error, upgrade: upgrading || undefined,
    })
    continueBuild.current = null
    if (!needsAI) return
    // What the user said to the assistant is part of the brief
    const chatNotes = userNotes()
    // The skills on the blocks being built, in full: every pass reads the user's rulebooks
    const skillText = skillsBrief(spec.workflows.filter((w) => !redesign || redesign.has(w.id)), skillsFor)
    const patch = (p: Partial<NonNullable<typeof building>>) => seq === buildSeq.current && setBuilding((b) => (b ? { ...b, ...p, times: { ...b.times, ...p.times } } : b))
    const secsSince = (t: number) => Math.round((Date.now() - t) / 1000)
    const times: { analyze?: number; draft?: number; design?: number; review?: number; sample?: number } = { analyze: resume?.analyzeSecs }

    // The spec for a version of the flowchart, the same way as above
    const specFor = (p: Project) => (built && (mode === 'update' || mode === 'redesign' || mode === 'upgrade') ? updateApp(built, p, messages, mode === 'redesign') : compileApp(p, messages))

    // Pass 2: the details the app is built from go on the flowchart; 3: content; 4: checks; 5: sample data
    const designAndReview = async (analysis?: FlowAnalysis) => {
      const t0 = Date.now()
      patch({ stage: 'drafting', stageStartedAt: t0, pending: true, analysis })
      let proj = clean
      let cur = spec
      let ids = redesign
      let proposed: SpecDraft['proposed'] = []
      let draftError: string | undefined
      try {
        // An app made before blocks carried specs keeps what Claude designed then, written onto its blocks
        const legacy = upgrading ? spec.workflows.filter((w) => !ids || ids.has(w.id)).flatMap(specsFromDesign) : []
        if (legacy.length) {
          proj = applyActions(proj, legacy).project
          cur = specFor(proj)
        }
        const d = await draftSpecs(ai!, proj, cur, chatNotes, ids, analysis, skillText)
        proposed = d.proposed
        if (d.actions.length) proj = applyActions(proj, d.actions).project
        if (legacy.length || d.actions.length) {
          cur = specFor(proj)
          if (ids) ids = new Set([...ids, ...cur.workflows.filter((w) => !w.design || w.steps.some((b) => proposed.some((x) => x.blockId === b.id))).map((w) => w.id)])
          const drafted = proj
          store.update((p) => adoptSpecs(p, drafted))
        }
      } catch (e) {
        draftError = (e as Error).message
      }
      if (seq !== buildSeq.current) return
      times.draft = secsSince(t0)
      const t1 = Date.now()
      patch({ spec: cur, designing: ids ? [...ids] : undefined, stage: 'designing', stageStartedAt: t1, proposed, draftError, times: { draft: times.draft } })
      let designed: AppSpec
      try {
        designed = await designApp(ai!, proj, cur, chatNotes, ids, analysis, skillText)
      } catch (e) {
        const msg = (e as Error).message
        patch({ spec: { ...cur, notes: [`Claude couldn’t write the app’s content (${msg}); built-in templates were used.`, ...cur.notes] }, pending: false, stage: 'done', error: msg })
        return
      }
      if (seq !== buildSeq.current) return
      times.design = secsSince(t1)
      // Pass 4: the details are exact, so checking them needs no AI
      const checks = checkDesigns(designed, ids)
      times.review = 0
      const t3 = Date.now()
      patch({ spec: designed, stage: 'sampling', stageStartedAt: t3, checks, times: { design: times.design, review: 0 } })
      let withSamples = designed
      // An upgrade keeps the sample files a workflow already has (and so its answer key and results)
      const sampleIds = upgrading ? new Set(designed.workflows.filter((w) => (!ids || ids.has(w.id)) && !w.sampleKit).map((w) => w.id)) : ids
      if (!sampleIds || sampleIds.size)
        try {
          withSamples = await generateSampleInputs(ai!, proj, designed, analysis, sampleIds, (msg) => seq === buildSeq.current && patch({ sampleProgress: msg }), skillText)
          times.sample = secsSince(t3)
        } catch {
          /* the app still works with the built-in sample files */
        }
      if (seq !== buildSeq.current) return
      const total = secsSince(startedAt)
      const parts = [times.analyze !== undefined && `study ${times.analyze}s`, `details ${times.draft}s`, `content ${times.design}s`, times.sample !== undefined && `sample data ${times.sample}s`].filter(Boolean).join(', ')
      const kits = withSamples.workflows.filter((w) => w.sampleKit && (!ids || ids.has(w.id)))
      const notes = [
        `Built by Claude in ${total}s (${parts}) from your flowchart and the details on its blocks.`,
        ...(upgrading ? ['Upgraded to the current design: what Claude designed before is now on your blocks; sample files, results and review decisions were kept.'] : []),
        ...(proposed.length ? [`Claude proposed details for ${proposed.map((x) => `“${x.name}”`).join(', ')}: check them on the flowchart.`] : []),
        ...(checks.length ? [`To fix on the flowchart: ${checks.join(' ')}`] : []),
        ...withSamples.workflows.filter((w) => (!ids || ids.has(w.id)) && w.design?.limits?.length).map((w) => `Not exactly as the flowchart asks (${w.name}): ${w.design!.limits!.join('; ')}`),
        ...(kits.length ? [`Claude created ${kits.reduce((n, w) => n + w.sampleKit!.files.length, 0)} sample input file(s) with ${kits.reduce((n, w) => n + w.sampleKit!.expected.length, 0)} planted issue(s) to find.`] : []),
      ]
      patch({ spec: { ...withSamples, notes: [...notes, ...withSamples.notes] }, stage: 'done', pending: false, times: { sample: times.sample } })
    }

    if (resumed) {
      void designAndReview(resumed)
      return
    }
    // Pass 1: study the flowchart and raise questions before designing anything
    analyzeFlow(ai!, clean, spec, chatNotes, redesign, correctionsText(clean, knowRef.current.briefs, redesign) || undefined, skillText)
      .then((analysis) => {
        if (seq !== buildSeq.current) return
        // Keep Claude's understanding: every later AI request reads it
        updateKnow((k) => ({ ...k, briefs: mergeBriefs(clean, k.briefs, analysis.workflows) }))
        times.analyze = secsSince(startedAt)
        if (analysis.questions.length) {
          continueBuild.current = () => void designAndReview(analysis)
          patch({ stage: 'questions', analysis, pending: false, times: { analyze: times.analyze } })
          return
        }
        patch({ times: { analyze: times.analyze } })
        void designAndReview(analysis)
      })
      .catch(() => {
        if (seq !== buildSeq.current) return
        void designAndReview(undefined)
      })
  }
  /**
   * Answers to Claude's pre-build questions: Claude puts them on the flowchart (the blocks
   * they affect), the answers are also kept in the app instructions so they're never asked
   * again, and the build carries on from the design pass with the analysis it already has.
   */
  const answerQuestions = async (answers: { question: string; answer: string }[]) => {
    const b = building
    if (!answers.length || !b?.analysis) return
    const seq = buildSeq.current
    // The answers go in the decision log: builds, runs and every AI request follow them, and they're never asked again
    logDecisions(answers.map((a) => ({ kind: 'answer' as const, text: `${a.question} → ${a.answer}`, source: 'build' as const })))
    let next: Project = stripMarks(project)
    let analysis = b.analysis
    const round = b.round ?? 1
    let changes: string[] = [...(b.answerChanges ?? [])]
    let error: string | undefined
    let followUps: FlowAnalysis['questions'] = []
    setBuilding((x) => (x ? { ...x, stage: 'applying', stageStartedAt: Date.now(), pending: true } : x))
    const ai = provider.json ? provider : undefined
    if (ai) {
      try {
        const r = await applyAnswers(ai, withDecisions(next, knowRef.current.decisions), b.analysis, answers, round, 3, skillsBrief(compileApp(next, messages).workflows, skillsFor))
        const res = applyActions(next, r.actions)
        next = res.project
        analysis = r.analysis
        updateKnow((k) => ({ ...k, briefs: mergeBriefs(next, k.briefs, r.analysis.workflows) }))
        changes = [...changes, ...(r.changes.length ? r.changes : r.actions.length ? [`${r.actions.length} change${r.actions.length === 1 ? '' : 's'} to the flowchart`] : [])]
        followUps = r.questions
      } catch (e) {
        error = (e as Error).message
      }
    }
    if (seq !== buildSeq.current) return
    store.update(() => next)
    const resume = { project: next, analysis, startedAt: b.startedAt ?? Date.now(), analyzeSecs: b.times?.analyze, changes, error, designing: b.designing, upgrade: b.upgrade }
    const mode = b.mode === 'rebuild' ? 'rebuild' : 'update'
    if (followUps.length) {
      // The answers opened something new: ask about it (the flowchart already has this round's answers)
      continueBuild.current = () => build(mode, undefined, resume)
      setBuilding((x) => (x ? { ...x, stage: 'questions', pending: false, analysis: { ...analysis, questions: followUps }, answerChanges: changes, answerError: error, round: round + 1 } : x))
      return
    }
    build(mode, undefined, resume)
  }

  const onBuilt = useCallback(() => {
    setBuilding((b) => {
      if (b) {
        setBuilt(b.spec)
        writeJSON(buildKey(projectId), b.spec)
      }
      return null
    })
    setView('preview')
  }, [])

  // On a phone, open on the start of the first workflow at a readable zoom instead of fitting everything
  const mobileFitDone = useRef(false)
  useEffect(() => {
    if (!isMobile || mobileFitDone.current) return
    mobileFitDone.current = true
    const first = workflows[0]?.ordered.slice(0, 2).map((b) => ({ id: b.id }))
    if (first?.length) setTimeout(() => rf.fitView({ nodes: first, padding: '24px', maxZoom: 0.9 }), 120)
  }, [isMobile, workflows, rf])

  /* ------------------------- keyboard ------------------------- */
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.closest('input, textarea, [contenteditable=true]')) return
      const mod = e.metaKey || e.ctrlKey
      if (!mod || view !== 'builder') return
      const k = e.key.toLowerCase()
      if (k === 'z' && !e.shiftKey) {
        e.preventDefault()
        store.undo()
      } else if ((k === 'z' && e.shiftKey) || k === 'y') {
        e.preventDefault()
        store.redo()
      } else if (k === 'd' && selectedNode) {
        e.preventDefault()
        duplicate(selectedNode.id)
      }
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [store, view, selectedNode, duplicate])

  const shownProject = preview?.project ?? project

  return (
    <div className="flex h-full flex-col">
      <div className={`flex h-full flex-col ${view === 'builder' ? '' : 'hidden'}`}>
        <TopBar
          appName={project.appName}
          onRename={(n) => store.update((p) => ({ ...p, appName: n }), 'appName')}
          onOpenInstructions={() => setInstrOpen(true)}
          instructionsFilled={!!project.appInstructions.trim()}
          onUndo={store.undo}
          onRedo={store.redo}
          canUndo={store.canUndo}
          canRedo={store.canRedo}
          savedAt={store.savedAt}
          onBuild={() => build('update')}
          onRebuildFull={() => build('rebuild')}
          hasBuild={!!built}
          buildStale={stale}
          onViewApp={() => setView('preview')}
          onLoadSample={() => {
            setPreview(null)
            store.replace(sampleProject())
            setTimeout(() => rf.fitView({ padding: '48px', duration: 400, maxZoom: 1 }), 60)
          }}
          onClear={() => {
            setPreview(null)
            store.replace({ ...blankProject(), appName: project.appName === 'Financial Statement Review Tool' ? 'Untitled App' : project.appName })
          }}
          onSettings={() => setSettingsOpen(true)}
          live={provider.live}
          aiStatus={aiStatus}
          compact={isMobile}
          projectsMenu={projectsMenu}
        />
        <SkillsContext.Provider value={skills.api}>
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          {isMobile && sheet !== 'none' && <div className="absolute inset-0 z-20 bg-slate-900/25" onClick={() => setSheet('none')} />}
          <div className={isMobile ? `absolute inset-y-0 left-0 z-30 flex shadow-pop transition-transform duration-200 ${sheet === 'blocks' ? 'translate-x-0' : '-translate-x-full'}` : 'flex'}>
            <BlockLibrary
              workflows={workflows}
              activeWorkflowId={activeWorkflow?.id}
              onAdd={(t) => {
                addNode(t)
                if (isMobile) {
                  setTab('properties')
                  setSheet('panel')
                }
              }}
              onFocusWorkflow={(w) => {
                focusWorkflow(w)
                setSheet('none')
              }}
            />
          </div>
          <div ref={canvasWrap} className="relative min-w-0 flex-1">
            <CanvasActionsContext.Provider value={canvasActions}>
              <Canvas
                nodes={shownProject.nodes}
                edges={shownProject.edges}
                previewing={!!preview}
                onNodesChange={onNodesChange}
                onEdgesChange={onEdgesChange}
                onConnect={onConnect}
                onDropBlock={(t, pos) => addNode(t, pos)}
                onDropSkill={(skillId, blockId) => (blockId ? skills.attach(blockId, skillId) : skills.say('Drop the skill onto a Process, Decision or Output block.'))}
                onNodeDragStart={store.checkpoint}
                onPaneClick={() => {}}
                onNodeClick={(id) => {
                  if (!isMobile || preview) return
                  if (project.nodes.find((n) => n.id === id)?.type === 'block') {
                    setTab('properties')
                    setSheet('panel')
                  }
                }}
                onLoadSample={() => {
                  store.replace(sampleProject())
                  setTimeout(() => rf.fitView({ padding: '48px', duration: 400, maxZoom: 1 }), 60)
                }}
                onAskAI={() => {
                  setTab('assistant')
                  setSheet('panel')
                  setFocusKey((k) => k + 1)
                }}
                onApplyPreview={() => preview && onApply(preview.msgId)}
                onCancelPreview={() => setPreview(null)}
              />
            </CanvasActionsContext.Provider>
          </div>
          <aside
            className={
              isMobile
                ? `absolute inset-x-0 bottom-0 z-30 flex h-[82%] flex-col rounded-t-3xl bg-white shadow-[0_-12px_40px_-12px_rgba(15,23,42,.35)] transition-transform duration-200 ${sheet === 'panel' ? 'translate-y-0' : 'translate-y-full'}`
                : 'flex w-[384px] shrink-0 flex-col border-l border-slate-200/80 bg-white'
            }
          >
            {isMobile && (
              <button onClick={() => setSheet('none')} className="mx-auto mt-2 flex h-5 w-16 items-start justify-center" aria-label="Close panel">
                <span className="h-1.5 w-10 rounded-full bg-slate-300" />
              </button>
            )}
            <div className="flex gap-1 border-b border-slate-100 px-3 pt-2.5">
              <TabBtn active={tab === 'properties'} onClick={() => setTab('properties')} icon={<SlidersHorizontal size={14} />}>
                Properties
              </TabBtn>
              <TabBtn active={tab === 'assistant'} onClick={() => setTab('assistant')} icon={<Sparkles size={14} />}>
                AI Assistant
                {messages.some((m) => m.status === 'pending') && <span className="ml-1 h-1.5 w-1.5 rounded-full bg-indigo-500" />}
              </TabBtn>
              <TabBtn active={tab === 'brief'} onClick={() => setTab('brief')} icon={<BookOpen size={14} />}>
                Brief
                {briefStatuses.some((x) => x.state === 'stale') && <span className="ml-1 h-1.5 w-1.5 rounded-full bg-amber-500" title="The flowchart changed since Claude’s brief was written" />}
              </TabBtn>
              {isMobile && (
                <button onClick={() => setSheet('none')} className="ml-auto mb-1.5 rounded-lg p-1.5 text-slate-500 hover:bg-slate-100" aria-label="Show canvas">
                  <ChevronDown size={18} />
                </button>
              )}
            </div>
            <div className="min-h-0 flex-1">
              {tab === 'brief' ? (
                <div className="scroll-thin h-full overflow-y-auto">
                  <BriefPanel
                    statuses={briefStatuses}
                    knowledge={knowledge}
                    canAI={canBrief}
                    refreshing={briefBusy}
                    error={briefError}
                    onRefresh={(ids) => void refreshBrief(ids)}
                    onCorrect={correctBrief}
                    onRemoveDecision={(id) => updateKnow((k) => ({ ...k, decisions: k.decisions.filter((d) => d.id !== id) }))}
                    onAddRule={(text) => logDecisions([{ kind: 'rule', text, source: 'user' }])}
                    onFocusWorkflow={(id) => {
                      const w = workflows.find((x) => x.id === id)
                      if (w) focusWorkflow(w)
                      if (isMobile) setSheet('none')
                    }}
                  />
                </div>
              ) : tab === 'properties' ? (
                <div className="scroll-thin h-full overflow-y-auto">
                  <PropertiesPanel
                    project={project}
                    selectedNode={selectedNode}
                    selectedEdge={selectedEdge}
                    workflows={workflows}
                    provider={provider}
                    onUpdateBlock={(id, patch, field) =>
                      store.update((p) => ({ ...p, nodes: p.nodes.map((n) => (n.id === id && isBlock(n) ? { ...n, data: { ...n.data, ...patch } } : n)) }), `edit:${id}:${field}`)
                    }
                    onUpdateHeading={renameHeading}
                    onUpdateEdge={(id, label) => store.update((p) => ({ ...p, edges: p.edges.map((e) => (e.id === id ? { ...e, label: label || undefined } : e)) }), `edge:${id}`)}
                    onDeleteEdge={(id) => store.update((p) => ({ ...p, edges: p.edges.filter((e) => e.id !== id) }))}
                    onDuplicate={duplicate}
                    onDelete={remove}
                    onApplyProposal={applyProposal}
                    onSelect={selectNode}
                    onOpenInstructions={() => setInstrOpen(true)}
                    improveContext={(id) => contextFor(project, 'block', id)}
                    onLogSuggestion={(kind, p) => logDecisions([{ kind, text: p.summary, detail: describeActions(project, p.actions), source: 'improve' }])}
                  />
                </div>
              ) : (
                <AssistantPanel
                  project={project}
                  messages={messages}
                  scope={effectiveScope}
                  onScope={setScope}
                  scopeTitle={scopeTitle()}
                  scopeDetail={scopeDetail}
                  blockAvailable={!!selectedBlock}
                  workflowAvailable={!!activeWorkflow}
                  busy={busy}
                  providerName={provider.name}
                  live={provider.name === 'Claude'}
                  suggestions={suggestionsFor(effectiveScope, effectiveScope === 'block' ? selectedBlock : undefined)}
                  previewingId={preview?.msgId}
                  onSend={(t, f) => void send(t, f)}
                  onAnswer={answerChat}
                  templates={project.templates ?? []}
                  onApply={onApply}
                  onCancel={onCancel}
                  onPreview={onPreview}
                  onClear={() => {
                    setPreview(null)
                    setMessages([])
                  }}
                  focusKey={focusKey}
                />
              )}
            </div>
          </aside>
        </div>
        </SkillsContext.Provider>
        {isMobile && (
          <nav className="flex shrink-0 border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom,0px)]">
            {(
              [
                ['blocks', 'Blocks', Blocks],
                ['canvas', 'Canvas', Network],
                ['properties', 'Properties', SlidersHorizontal],
                ['assistant', 'AI', Sparkles],
                ['brief', 'Brief', BookOpen],
              ] as const
            ).map(([key, label, Icon]) => {
              const active =
                key === 'blocks' ? sheet === 'blocks' : key === 'canvas' ? sheet === 'none' : sheet === 'panel' && tab === key
              return (
                <button
                  key={key}
                  onClick={() => {
                    if (key === 'blocks') setSheet(sheet === 'blocks' ? 'none' : 'blocks')
                    else if (key === 'canvas') setSheet('none')
                    else {
                      setTab(key)
                      setSheet('panel')
                    }
                  }}
                  className={`flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] font-medium ${active ? 'text-indigo-600' : 'text-slate-500'}`}
                >
                  <Icon size={19} />
                  {label}
                </button>
              )
            })}
          </nav>
        )}
      </div>

      {view === 'preview' && built && <PreviewShell spec={built} stale={stale} outdated={outdated} onUpgrade={() => build('upgrade')} onBack={() => setView('builder')} onUpdate={() => build('update')} onRebuildFull={() => build('rebuild')} storageKey={appStateKey(projectId)} ai={provider.name === 'Claude' ? provider : undefined} app={{ appName: project.appName, appInstructions: effective.appInstructions, templates: project.templates, skillsFor }} />}

      {skills.dialogs}
      <AppInstructionsDialog open={instrOpen} value={project.appInstructions} onClose={() => setInstrOpen(false)} onSave={(v) => store.update((p) => ({ ...p, appInstructions: v }))} />
      <SettingsDialog
        open={settingsOpen}
        apiKey={apiKey}
        onClose={() => setSettingsOpen(false)}
        onSave={(k) => {
          setApiKey(k)
          try {
            if (k) localStorage.setItem(AI_KEY_STORAGE, k)
            else localStorage.removeItem(AI_KEY_STORAGE)
          } catch {
            /* ignore */
          }
        }}
      />
      <Modal open={upToDate} onClose={() => setUpToDate(false)} width={480}>
        <div className="px-6 pb-2 pt-5">
          <h2 className="text-[17px] font-semibold text-slate-900">Nothing has changed since version {built?.version}</h2>
          <p className="mt-1.5 text-[13px] leading-relaxed text-slate-500">
            Your flowchart and instructions are the same as when this version was built, so Claude wasn’t asked again and the app is up to date.
            {aiStatus.live ? ' To have Claude rethink the whole design anyway, redesign it. Your files, results and decisions are kept.' : ` ${aiStatus.reason}`}
          </p>
        </div>
        <div className="mt-3 flex justify-end gap-2 border-t border-slate-100 bg-slate-50/60 px-6 py-3">
          {aiStatus.live && (
            <button
              onClick={() => {
                setUpToDate(false)
                build('redesign')
              }}
              className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-[13px] font-medium text-slate-700 hover:bg-slate-50"
            >
              Redesign with Claude
            </button>
          )}
          <button
            onClick={() => {
              setUpToDate(false)
              setView('preview')
            }}
            className="rounded-xl bg-indigo-600 px-4 py-2 text-[13px] font-semibold text-white shadow-sm hover:bg-indigo-700"
          >
            Open the app
          </button>
        </div>
      </Modal>
      {building && <BuildOverlay key={building.startedAt} spec={building.spec} mode={building.mode} onDone={onBuilt} pending={building.pending} ai={building.ai} startedAt={building.startedAt} error={building.error} designing={building.designing} onAnswer={answerQuestions} noAiReason={building.noAiReason} stage={building.stage} stageStartedAt={building.stageStartedAt} times={building.times} analysis={building.analysis} checks={building.checks} proposed={building.proposed} draftError={building.draftError} sampleProgress={building.sampleProgress} answerChanges={building.answerChanges} answerError={building.answerError} round={building.round} onSkip={() => continueBuild.current?.()} />}
    </div>
  )
}

/** Node ids of every workflow touched by a change (plus the changed ids themselves). */
function focusIds(p: Project, changed: string[]): string[] {
  const set = new Set(changed)
  getWorkflows(p)
    .filter((w) => w.nodeIds.some((id) => set.has(id)) || (w.heading && set.has(w.heading.id)))
    .forEach((w) => {
      w.nodeIds.forEach((id) => set.add(id))
      if (w.heading) set.add(w.heading.id)
    })
  return [...set].filter((id) => p.nodes.some((n) => n.id === id))
}

function TabBtn({ active, onClick, icon, children }: { active: boolean; onClick: () => void; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`-mb-px flex items-center gap-1.5 border-b-2 px-3 pb-2.5 pt-1 text-[13px] font-medium transition ${active ? 'border-indigo-600 text-slate-900' : 'border-transparent text-slate-500 hover:text-slate-700'}`}
    >
      {icon}
      {children}
    </button>
  )
}

/** Points an analysis made before the flowchart changed at the workflows as they are now (their ids can change when blocks are added). */
function remapAnalysis(analysis: FlowAnalysis, spec: AppSpec): FlowAnalysis {
  const workflows = analysis.workflows.map((a, i) => {
    if (spec.workflows.some((w) => w.id === a.id)) return a
    // a workflow's id is one of its block ids, so find the workflow that now contains that block
    const home = spec.workflows.find((w) => w.steps.some((x) => x.id === a.id)) ?? (analysis.workflows.length === spec.workflows.length ? spec.workflows[i] : undefined)
    return home ? { ...a, id: home.id } : a
  })
  return { ...analysis, workflows, questions: [] }
}
