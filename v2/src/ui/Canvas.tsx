import { memo, useCallback, useEffect, useMemo, useState, type DragEvent } from 'react'
import {
  Background, BackgroundVariant, Controls, Handle, MarkerType, NodeResizer, Position, ReactFlow, useReactFlow,
  type Connection, type Edge as FlowEdge, type Node, type NodeChangeset, type NodeProps, type NodeTypes, type EdgeChangeset,
} from '@xyflow/react'
import { AlertTriangle, CheckCircle2, CircleDashed, MousePointerClick, RefreshCw, Sparkles } from 'lucide-react'
import type { Block, BlockKind, Project } from '../model'
import { kindInfo } from '../blocks'
import { blockState } from '../build/compile'
import { byId } from '../engine/graph'

export const DND = 'application/flowbuild-kind'
export const NODE_W = 240
const BOX_W = 560, BOX_H = 320

type BlockData = { block: Block; state: ReturnType<typeof blockState>; building?: boolean; issues: number }
type FNode = Node<BlockData>

export const absPos = (b: Block, map: Map<string, Block>): { x: number; y: number } => {
  const p = b.parent ? map.get(b.parent) : undefined
  if (!p) return { x: b.x, y: b.y }
  const pp = absPos(p, map)
  return { x: pp.x + b.x, y: pp.y + b.y }
}

const depth = (b: Block, map: Map<string, Block>): number => (b.parent && map.get(b.parent) ? 1 + depth(map.get(b.parent)!, map) : 0)

function StateDot({ d }: { d: BlockData }) {
  if (d.building) return <RefreshCw size={13} className="animate-spin text-indigo-500" />
  if (d.state === 'built' && d.issues) return <span title="Claude says some of this can't be done: open the block"><AlertTriangle size={13} className="text-amber-500" /></span>
  if (d.state === 'built') return <span title="Built"><CheckCircle2 size={13} className="text-emerald-500" /></span>
  if (d.state === 'stale') return <span title="Changed since it was built"><CircleDashed size={13} className="text-amber-500" /></span>
  return <span title="Not built yet"><CircleDashed size={13} className="text-slate-300" /></span>
}

/** What the assistant last changed, until the person has looked */
function Mark({ added }: { added?: boolean }) {
  return <span className="absolute -top-2.5 right-3 z-10 inline-flex items-center gap-1 rounded-full bg-violet-600 px-2 py-0.5 text-[10.5px] font-semibold text-white shadow-sm"><Sparkles size={10} /> {added ? 'Added by the assistant' : 'Changed by the assistant'}</span>
}

const BlockNode = memo(function BlockNode({ data, selected }: NodeProps<FNode>) {
  const b = data.block
  const k = kindInfo(b.kind)
  const Icon = k.icon
  return (
    <div className={`relative rounded-2xl border bg-white transition-shadow ${selected ? 'border-indigo-400 shadow-[0_0_0_3px_rgba(99,102,241,.2)]' : b.changed ? 'border-violet-400 shadow-[0_0_0_3px_rgba(139,92,246,.18)]' : 'border-slate-200 shadow-card'}`} style={{ width: NODE_W }} data-changed={b.changed ? (b.changed.added ? 'added' : 'changed') : undefined}>
      {b.changed && <Mark added={b.changed.added} />}
      <div className="px-3 pb-2.5 pt-2.5">
        <div className="flex items-center gap-2">
          <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg ${k.color.bg} ${k.color.text} ring-1 ${k.color.ring}`}><Icon size={13} strokeWidth={2.2} /></span>
          <span className={`text-[10.5px] font-semibold uppercase tracking-[.07em] ${k.color.text}`}>{k.name}</span>
          <span className="ml-auto"><StateDot d={data} /></span>
        </div>
        <div className="mt-1.5 text-[13px] font-semibold leading-snug text-slate-900">{b.title || 'Untitled'}</div>
        <div className="mt-0.5 line-clamp-3 text-[11.5px] leading-[1.45] text-slate-500">{b.words || <span className="italic text-slate-400">Describe what happens here…</span>}</div>
      </div>
      <Handle type="target" position={Position.Top} id="t" />
      <Handle type="target" position={Position.Left} id="l" />
      <Handle type="source" position={Position.Bottom} id="b" />
      <Handle type="source" position={Position.Right} id="r" />
    </div>
  )
})

const BoxNode = memo(function BoxNode({ data, selected }: NodeProps<FNode>) {
  const b = data.block
  const k = kindInfo('foreach')
  const Icon = k.icon
  return (
    <div className={`relative h-full w-full rounded-3xl border-2 border-dashed ${selected ? 'border-indigo-400 bg-indigo-50/30' : b.changed ? 'border-violet-400 bg-violet-50/30' : 'border-slate-300 bg-slate-50/40'}`} data-changed={b.changed ? (b.changed.added ? 'added' : 'changed') : undefined}>
      {b.changed && <Mark added={b.changed.added} />}
      <NodeResizer isVisible={selected} minWidth={300} minHeight={180} lineClassName="!border-indigo-300" handleClassName="!h-2.5 !w-2.5 !rounded-sm !border-indigo-400 !bg-white" />
      <div className="flex items-center gap-2 px-4 pt-3">
        <span className={`flex h-6 w-6 items-center justify-center rounded-lg bg-white ${k.color.text} ring-1 ${k.color.ring}`}><Icon size={13} /></span>
        <span className="text-[10.5px] font-semibold uppercase tracking-[.07em] text-slate-500">For each</span>
        <span className="truncate text-[13px] font-semibold text-slate-800">{b.title || 'item'}</span>
        <span className="ml-1"><StateDot d={data} /></span>
      </div>
      {b.words && <div className="truncate px-4 text-[11.5px] text-slate-500">{b.words}</div>}
      <Handle type="target" position={Position.Top} id="t" />
      <Handle type="target" position={Position.Left} id="l" />
      <Handle type="source" position={Position.Bottom} id="b" />
      <Handle type="source" position={Position.Right} id="r" />
    </div>
  )
})

const nodeTypes: NodeTypes = { block: BlockNode as NodeTypes[string], box: BoxNode as NodeTypes[string] }

interface Props {
  project: Project
  selected?: string
  selectedEdge?: string
  building?: string
  onChange: (p: Project) => void
  onSelect: (id?: string) => void
  onSelectEdge: (id?: string) => void
  onAdd: (kind: BlockKind, pos: { x: number; y: number }) => void
  empty: React.ReactNode
}

export default function Canvas({ project, selected, selectedEdge, building, onChange, onSelect, onSelectEdge, onAdd, empty }: Props) {
  const rf = useReactFlow()
  const map = useMemo(() => byId(project), [project])

  const derived = useMemo<FNode[]>(() => {
    const blocks = [...project.blocks].sort((a, b) => depth(a, map) - depth(b, map) || (a.kind === 'foreach' ? -1 : 0) - (b.kind === 'foreach' ? -1 : 0))
    return blocks.map((b) => ({
      id: b.id,
      type: b.kind === 'foreach' ? 'box' : 'block',
      position: { x: b.x, y: b.y },
      ...(b.parent && map.get(b.parent) ? { parentId: b.parent } : {}),
      ...(b.kind === 'foreach' ? { style: { width: b.w ?? BOX_W, height: b.h ?? BOX_H }, zIndex: -1 } : {}),
      selected: b.id === selected,
      data: { block: b, state: blockState(project, b), building: building === b.id, issues: b.understanding?.cannot.length ?? 0 },
    }))
  }, [project, map, selected, building])

  // Local copy while dragging, so the flowchart follows the pointer smoothly
  const [nodes, setNodes] = useState<FNode[]>(derived)
  useEffect(() => setNodes(derived), [derived])

  const edges = useMemo<FlowEdge[]>(() => project.edges.map((e) => ({
    id: e.id, source: e.from, target: e.to, label: e.label, type: 'smoothstep', selected: e.id === selectedEdge,
    markerEnd: { type: MarkerType.ArrowClosed, width: 18, height: 18, color: e.id === selectedEdge ? '#4f46e5' : e.changed ? '#8b5cf6' : '#94a3b8' },
    ...(e.changed && e.id !== selectedEdge ? { style: { stroke: '#8b5cf6', strokeWidth: 2 }, animated: true } : {}),
    labelBgPadding: [6, 3] as [number, number], labelBgBorderRadius: 6, zIndex: 5,
  })), [project.edges, selectedEdge])

  const onNodesChange = useCallback((set: NodeChangeset<FNode>) => {
    const changes = set.toArray()
    let next = project
    let dirty = false
    for (const c of changes) {
      if (c.type === 'position' && c.position) {
        // Saved when the drag ends
        setNodes((ns) => ns.map((n) => (n.id === c.id ? { ...n, position: c.position! } : n)))
      } else if (c.type === 'dimensions' && c.dimensions && c.resizing !== undefined) {
        const d = c.dimensions
        setNodes((ns) => ns.map((n) => (n.id === c.id ? { ...n, style: { ...n.style, width: d.width, height: d.height } } : n)))
        if (!c.resizing) { next = { ...next, blocks: next.blocks.map((b) => (b.id === c.id ? { ...b, w: Math.round(d.width), h: Math.round(d.height) } : b)) }; dirty = true }
      } else if (c.type === 'remove') {
        const gone = new Set([c.id])
        // A box takes what's inside it along
        let grew = true
        while (grew) { grew = false; for (const b of next.blocks) if (b.parent && gone.has(b.parent) && !gone.has(b.id)) { gone.add(b.id); grew = true } }
        next = { ...next, blocks: next.blocks.filter((b) => !gone.has(b.id)), edges: next.edges.filter((e) => !gone.has(e.from) && !gone.has(e.to)) }
        dirty = true
      }
    }
    if (dirty) onChange({ ...next, updatedAt: Date.now() })
  }, [project, onChange])

  const onEdgesChange = useCallback((set: EdgeChangeset<FlowEdge>) => {
    const changes = set.toArray()
    const gone = new Set(changes.filter((c) => c.type === 'remove').map((c) => c.id))
    if (gone.size) onChange({ ...project, edges: project.edges.filter((e) => !gone.has(e.id)), updatedAt: Date.now() })
  }, [project, onChange])

  const onConnect = useCallback((c: Connection) => {
    if (!c.source || !c.target || c.source === c.target) return
    if (project.edges.some((e) => e.from === c.source && e.to === c.target)) return
    onChange({ ...project, edges: [...project.edges, { id: `e${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, from: c.source, to: c.target }], updatedAt: Date.now() })
  }, [project, onChange])

  /** Dropping a block into a box puts it inside; dragging it out takes it out */
  const onNodeDragStop = useCallback((_: unknown, node: FNode, dragged: FNode[]) => {
    const b = map.get(node.id)
    if (!b) return
    const pos = new Map((dragged?.length ? dragged : [node]).map((n) => [n.id, n.position]))
    const live = new Map(project.blocks.map((x) => { const p = pos.get(x.id); return [x.id, p ? { ...x, x: Math.round(p.x), y: Math.round(p.y) } : x] }))
    const me = live.get(b.id)!
    const abs = absPos(me, live)
    const w = b.kind === 'foreach' ? (b.w ?? BOX_W) : NODE_W
    const cx = abs.x + w / 2, cy = abs.y + 40
    const inside = (id: string): boolean => { let p = live.get(id)?.parent; while (p) { if (p === b.id) return true; p = live.get(p)?.parent } return false }
    const boxes = project.blocks.filter((x) => x.kind === 'foreach' && x.id !== b.id && !inside(x.id))
      .map((x) => ({ x, a: absPos(live.get(x.id)!, live) }))
      .filter(({ x, a }) => cx > a.x && cx < a.x + (x.w ?? BOX_W) && cy > a.y && cy < a.y + (x.h ?? BOX_H))
      .sort((p, q) => depth(q.x, live) - depth(p.x, live))
    const target = boxes[0]
    let moved: Block = me
    if (target && target.x.id !== b.parent) moved = { ...me, parent: target.x.id, x: Math.round(abs.x - target.a.x), y: Math.round(abs.y - target.a.y) }
    else if (!target && b.parent) moved = { ...me, parent: undefined, x: Math.round(abs.x), y: Math.round(abs.y) }
    onChange({ ...project, blocks: project.blocks.map((x) => (x.id === b.id ? moved : live.get(x.id)!)), updatedAt: Date.now() })
  }, [map, project, onChange])

  const onDragOver = useCallback((e: DragEvent) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move' }, [])
  const onDrop = useCallback((e: DragEvent) => {
    e.preventDefault()
    const kind = e.dataTransfer.getData(DND) as BlockKind
    if (!kind) return
    const pos = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY })
    onAdd(kind, { x: pos.x - (kind === 'foreach' ? BOX_W / 2 : NODE_W / 2), y: pos.y - 30 })
  }, [rf, onAdd])

  return (
    <div className="relative h-full w-full" onDragOver={onDragOver} onDrop={onDrop}>
      <ReactFlow<FNode, FlowEdge>
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onNodeDragStop={onNodeDragStop}
        onNodeClick={(_, n) => { onSelect(n.id); onSelectEdge(undefined) }}
        onEdgeClick={(_, e) => { onSelectEdge(e.id); onSelect(undefined) }}
        onPaneClick={() => { onSelect(undefined); onSelectEdge(undefined) }}
        deleteKeyCode={['Backspace', 'Delete']}
        fitView
        fitViewOptions={{ padding: 0.2, maxZoom: 1 }}
        minZoom={0.2}
        maxZoom={1.6}
        snapToGrid
        snapGrid={[10, 10]}
        connectionRadius={36}
        proOptions={{ hideAttribution: true }}
      >
        <Background variant={BackgroundVariant.Dots} gap={22} size={1.3} color="#cfd5df" />
        <Controls showInteractive={false} position="bottom-left" />
      </ReactFlow>
      {project.blocks.length === 0 && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4">
          <div className="pointer-events-auto w-[min(460px,100%)] rounded-3xl border border-slate-200 bg-white/95 p-7 text-center shadow-pop">
            <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600"><MousePointerClick size={20} /></div>
            {empty}
          </div>
        </div>
      )}
    </div>
  )
}
