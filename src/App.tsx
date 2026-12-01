import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { addEdge, useReactFlow, type Connection, type EdgeChangeset, type NodeChangeset } from '@xyflow/react'
import { SlidersHorizontal, Sparkles } from 'lucide-react'
import type { AppEdge, AppNode, BlockNode, BlockType, HeadingNode, Project } from './types'
import { isBlock } from './types'
import { useProject } from './state/useProject'
import { getWorkflows, workflowOf, type Workflow } from './lib/graph'
import { applyActions, stripMarks } from './lib/applyActions'
import { blankProject, makeBlockData, sampleProject, NODE_W } from './lib/sample'
import { uid } from './lib/id'
import { createProvider, getStoredKey, AI_KEY_STORAGE } from './ai'
import { HostedClaudeProvider } from './ai/hosted'
import { suggestionsFor } from './ai/mock'
import type { ChatMessage, Proposal, Scope } from './ai/types'
import { compileApp, fingerprint, type AppSpec } from './build/spec'
import TopBar from './components/TopBar'
import BlockLibrary from './components/BlockLibrary'
import Canvas from './components/Canvas'
import PropertiesPanel from './components/PropertiesPanel'
import AssistantPanel from './components/AssistantPanel'
import AppInstructionsDialog from './components/AppInstructionsDialog'
import SettingsDialog from './components/SettingsDialog'
import BuildOverlay from './components/BuildOverlay'
import PreviewShell from './preview/PreviewShell'
import { CanvasActionsContext, type CanvasActions } from './components/canvasActions'

const CHAT_KEY = 'flowbuild.chat.v1'

function loadChat(): ChatMessage[] {
  try {
    return JSON.parse(localStorage.getItem(CHAT_KEY) ?? '[]')
  } catch {
    return []
  }
}

export default function App() {
  const store = useProject()
  const { project } = store
  const rf = useReactFlow<AppNode, AppEdge>()
  const canvasWrap = useRef<HTMLDivElement>(null)

  const [view, setView] = useState<'builder' | 'preview'>('builder')
  const [tab, setTab] = useState<'properties' | 'assistant'>('properties')
  const [scope, setScope] = useState<Scope>('app')
  const [messages, setMessages] = useState<ChatMessage[]>(loadChat)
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
  const [preview, setPreview] = useState<{ msgId: string; project: Project } | null>(null)
  const [built, setBuilt] = useState<AppSpec | null>(null)
  const [building, setBuilding] = useState<{ spec: AppSpec; rebuild: boolean } | null>(null)
  const [instrOpen, setInstrOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [focusKey, setFocusKey] = useState(0)

  useEffect(() => {
    try {
      localStorage.setItem(CHAT_KEY, JSON.stringify(messages.slice(-60)))
    } catch {
      /* ignore */
    }
  }, [messages])

  /* ------------------------- derived state ------------------------- */
  const selectedNode = project.nodes.find((n) => n.selected) as BlockNode | HeadingNode | undefined
  const selectedBlock = selectedNode && isBlock(selectedNode) ? selectedNode : undefined
  const selectedEdge = selectedNode ? undefined : project.edges.find((e) => e.selected)
  const workflows = useMemo(() => getWorkflows(project), [project])
  const activeWorkflow = useMemo(() => workflowOf(selectedNode?.id, project), [selectedNode?.id, project])
  const effectiveScope: Scope = scope === 'block' && !selectedBlock ? (activeWorkflow ? 'workflow' : 'app') : scope === 'workflow' && !activeWorkflow ? 'app' : scope
  const stale = !!built && built.fingerprint !== fingerprint(project)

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
        setTimeout(() => rf.fitView({ nodes: ids.map((id) => ({ id })), padding: '48px', duration: 500, maxZoom: 0.95 }), 80)
      }
    },
    [project, store, rf],
  )

  const send = async (text: string) => {
    if (preview) setPreview(null)
    const scopeLabel = scopeTitle()
    const user: ChatMessage = { id: uid('m'), role: 'user', text, scopeLabel }
    const history = messages
    setMessages((m) => [...m, user])
    setBusy(true)
    try {
      const res = await provider.chat({ message: text, scope: effectiveScope, project: stripMarks(project), selectedId: selectedBlock?.id ?? selectedNode?.id, history })
      setMessages((m) => [
        ...m,
        { id: uid('m'), role: 'assistant', text: res.text, proposal: res.proposal, status: res.proposal ? 'pending' : undefined, suggestions: res.suggestions },
      ])
    } catch (e) {
      setMessages((m) => [...m, { id: uid('m'), role: 'assistant', text: `I couldn’t reach the AI service: ${(e as Error).message}`, error: true }])
    } finally {
      setBusy(false)
    }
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
  }
  const onCancel = (id: string) => {
    if (preview?.msgId === id) setPreview(null)
    setStatus(id, 'cancelled')
  }
  const onPreview = (id: string) => {
    if (preview?.msgId === id) return setPreview(null)
    const msg = messages.find((m) => m.id === id)
    if (!msg?.proposal) return
    const res = applyActions(stripMarks(project), msg.proposal.actions, true)
    setPreview({ msgId: id, project: res.project })
    const changed = [...res.newIds, ...res.touchedIds, ...res.deletedIds]
    const ids = changed.length ? focusIds(res.project, changed) : res.project.nodes.map((n) => n.id)
    setTimeout(() => rf.fitView({ nodes: ids.map((nid) => ({ id: nid })), padding: '48px', duration: 450, maxZoom: 0.95 }), 80)
  }

  function scopeTitle() {
    if (effectiveScope === 'block' && selectedBlock) return `Selected block`
    if (effectiveScope === 'workflow' && activeWorkflow) return `Selected workflow`
    return 'Entire application'
  }
  const scopeDetail = effectiveScope === 'block' && selectedBlock ? selectedBlock.data.name : effectiveScope === 'workflow' && activeWorkflow ? activeWorkflow.name : project.appName

  /* ------------------------- build ------------------------- */
  const build = () => {
    if (preview) setPreview(null)
    if (!project.nodes.some(isBlock)) {
      setTab('assistant')
      setMessages((m) => [
        ...m,
        { id: uid('m'), role: 'assistant', text: 'There’s nothing to build yet. Drag a few blocks onto the canvas, or describe your application and I’ll draft the flowchart.', suggestions: ['Turn my description into a complete flowchart'] },
      ])
      return
    }
    const spec = compileApp(stripMarks(project), messages)
    setBuilding({ spec, rebuild: !!built })
  }
  const onBuilt = useCallback(() => {
    setBuilding((b) => {
      if (b) setBuilt(b.spec)
      return null
    })
    setView('preview')
  }, [])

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
          onBuild={build}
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
        />
        <div className="flex min-h-0 flex-1">
          <BlockLibrary workflows={workflows} activeWorkflowId={activeWorkflow?.id} onAdd={(t) => addNode(t)} onFocusWorkflow={focusWorkflow} />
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
                onNodeDragStart={store.checkpoint}
                onPaneClick={() => {}}
                onLoadSample={() => {
                  store.replace(sampleProject())
                  setTimeout(() => rf.fitView({ padding: '48px', duration: 400, maxZoom: 1 }), 60)
                }}
                onAskAI={() => {
                  setTab('assistant')
                  setFocusKey((k) => k + 1)
                }}
                onApplyPreview={() => preview && onApply(preview.msgId)}
                onCancelPreview={() => setPreview(null)}
              />
            </CanvasActionsContext.Provider>
          </div>
          <aside className="flex w-[384px] shrink-0 flex-col border-l border-slate-200/80 bg-white">
            <div className="flex gap-1 border-b border-slate-100 px-3 pt-2.5">
              <TabBtn active={tab === 'properties'} onClick={() => setTab('properties')} icon={<SlidersHorizontal size={14} />}>
                Properties
              </TabBtn>
              <TabBtn active={tab === 'assistant'} onClick={() => setTab('assistant')} icon={<Sparkles size={14} />}>
                AI Assistant
                {messages.some((m) => m.status === 'pending') && <span className="ml-1 h-1.5 w-1.5 rounded-full bg-indigo-500" />}
              </TabBtn>
            </div>
            <div className="min-h-0 flex-1">
              {tab === 'properties' ? (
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
                  onSend={send}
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
      </div>

      {view === 'preview' && built && <PreviewShell spec={built} stale={stale} onBack={() => setView('builder')} onRebuild={build} />}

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
      {building && <BuildOverlay spec={building.spec} rebuild={building.rebuild} onDone={onBuilt} />}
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
