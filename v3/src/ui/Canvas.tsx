import { memo, useCallback, useEffect, useMemo, useState } from 'react'
import { Background, BackgroundVariant, Controls, Handle, MarkerType, Position, ReactFlow, useReactFlow, type Edge as FlowEdge, type Node, type NodeChangeset, type NodeProps, type NodeTypes } from '@xyflow/react'
import { AlertTriangle, CheckCircle2, Loader2, Sparkles } from 'lucide-react'
import type { Blueprint, Step } from '../model'
import { kindInfo } from '../kinds'
import { NODE_H, NODE_W, loopBox } from '../layout'

type StepData = { step: Step; n: number }
type BoxData = { title: string }
type FNode = Node<StepData> | Node<BoxData>

const StepNode = memo(function StepNode({ data, selected }: NodeProps<Node<StepData>>) {
  const s = data.step
  const k = kindInfo(s.kind)
  const Icon = k.icon
  return (
    <div className={`relative rounded-2xl border bg-white transition-shadow ${selected ? 'border-indigo-400 shadow-[0_0_0_3px_rgba(99,102,241,.2)]' : s.changed ? 'border-violet-400 shadow-[0_0_0_3px_rgba(139,92,246,.18)]' : 'border-slate-200 shadow-card hover:border-slate-300'}`} style={{ width: NODE_W, minHeight: NODE_H }} data-step={s.title} data-changed={s.changed}>
      {s.changed && <span className="absolute -top-2.5 right-3 z-10 inline-flex items-center gap-1 rounded-full bg-violet-600 px-2 py-0.5 text-[10.5px] font-semibold text-white shadow-sm"><Sparkles size={10} /> {s.changed === 'added' ? 'Added' : 'Changed'}</span>}
      <div className="px-3 pb-2.5 pt-2.5">
        <div className="flex items-center gap-2">
          <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg ${k.color.bg} ${k.color.text} ring-1 ${k.color.ring}`}><Icon size={13} strokeWidth={2.2} /></span>
          <span className={`text-[10.5px] font-semibold uppercase tracking-[.07em] ${k.color.text}`}>{k.name}</span>
          <span className="ml-auto text-[11px] font-medium text-slate-300">{data.n}</span>
        </div>
        <div className="mt-1.5 text-[13.5px] font-semibold leading-snug text-slate-900">{s.title}</div>
        <div className="mt-0.5 line-clamp-2 text-[11.5px] leading-[1.45] text-slate-500">{s.does}</div>
        {s.kind === 'ai' && (
          <div className="mt-2 flex items-center gap-1.5 text-[11px] font-medium">
            {s.writing ? <><Loader2 size={11} className="animate-spin text-violet-500" /><span className="text-violet-700">Writing the prompt…</span></>
              : s.error ? <><AlertTriangle size={11} className="text-amber-500" /><span className="text-amber-700">Prompt not written</span></>
                : s.prompt ? <><CheckCircle2 size={11} className="text-emerald-500" /><span className="text-emerald-700">Prompt ready{s.tests?.length ? ` · tried ${s.tests.length}×` : ''}</span></>
                  : <span className="text-slate-400">No prompt yet</span>}
          </div>
        )}
      </div>
      <Handle type="target" position={Position.Top} id="t" isConnectable={false} />
      <Handle type="source" position={Position.Bottom} id="b" isConnectable={false} />
      <Handle type="source" position={Position.Right} id="r" isConnectable={false} className="!opacity-0" />
      <Handle type="target" position={Position.Right} id="rt" isConnectable={false} className="!opacity-0" />
      <Handle type="source" position={Position.Left} id="l" isConnectable={false} className="!opacity-0" />
      <Handle type="target" position={Position.Left} id="lt" isConnectable={false} className="!opacity-0" />
    </div>
  )
})

const BoxNode = memo(function BoxNode({ data }: NodeProps<Node<BoxData>>) {
  return (
    <div className="pointer-events-none h-full w-full rounded-3xl border-2 border-dashed border-slate-300 bg-slate-100/40">
      <div className="px-4 pt-2 text-[10.5px] font-semibold uppercase tracking-[.07em] text-slate-400">Repeats for each · {data.title}</div>
    </div>
  )
})

const nodeTypes: NodeTypes = { step: StepNode as NodeTypes[string], box: BoxNode as NodeTypes[string] }

interface Props {
  bp: Blueprint
  selected?: string
  onSelect: (id?: string) => void
  onMove: (bp: Blueprint) => void
  /** Bumped to frame some steps */
  focus?: { ids: string[]; n: number }
}

export default function Canvas({ bp, selected, onSelect, onMove, focus }: Props) {
  const rf = useReactFlow()
  const derived = useMemo<FNode[]>(() => {
    const boxes: FNode[] = bp.steps.filter((s) => s.kind === 'loop').flatMap((s) => {
      const b = loopBox(bp, s)
      return b ? [{ id: 'box-' + s.id, type: 'box', position: { x: b.x, y: b.y }, style: { width: b.w, height: b.h }, zIndex: -1, selectable: false, draggable: false, focusable: false, data: { title: s.title } } as FNode] : []
    })
    return [...boxes, ...bp.steps.map((s, i) => ({ id: s.id, type: 'step', position: { x: s.x, y: s.y }, selected: s.id === selected, data: { step: s, n: i + 1 } }) as FNode)]
  }, [bp, selected])
  const [nodes, setNodes] = useState<FNode[]>(derived)
  useEffect(() => setNodes(derived), [derived])

  // Arrows to the next row go straight down; arrows that skip rows go round the right, arrows back up round the left
  const edges = useMemo<FlowEdge[]>(() => {
    const at = new Map(bp.steps.map((s) => [s.id, s]))
    return bp.links.map((l) => {
      const a = at.get(l.from), b = at.get(l.to)
      const dy = a && b ? b.y - a.y : 0
      const dx = a && b ? Math.abs(b.x - a.x) : 0
      const side = dy < NODE_H / 2 ? 'back' : dy > NODE_H * 1.9 && dx < NODE_W ? 'skip' : undefined
      return {
        id: l.id, source: l.from, target: l.to, label: l.label, type: 'smoothstep', selectable: false,
        sourceHandle: side === 'skip' ? 'r' : side === 'back' ? 'l' : 'b',
        targetHandle: side === 'skip' ? 'rt' : side === 'back' ? 'lt' : 't',
        pathOptions: { offset: 34, borderRadius: 10 },
        markerEnd: { type: MarkerType.ArrowClosed, width: 18, height: 18, color: '#94a3b8' },
        labelBgPadding: [6, 3] as [number, number], labelBgBorderRadius: 6,
      }
    })
  }, [bp.links, bp.steps])

  const onNodesChange = useCallback((set: NodeChangeset<FNode>) => {
    for (const c of set.toArray()) if (c.type === 'position' && c.position) setNodes((ns) => ns.map((n) => (n.id === c.id ? { ...n, position: c.position! } : n)))
  }, [])

  const onDragStop = useCallback((_: unknown, node: FNode, dragged: FNode[]) => {
    const pos = new Map((dragged?.length ? dragged : [node]).map((n) => [n.id, n.position]))
    onMove({ ...bp, steps: bp.steps.map((s) => { const p = pos.get(s.id); return p ? { ...s, x: Math.round(p.x), y: Math.round(p.y) } : s }), updatedAt: Date.now() })
  }, [bp, onMove])

  useEffect(() => {
    if (!focus?.n) return
    const t = setTimeout(() => void rf.fitView(focus.ids.length ? { nodes: focus.ids.map((id) => ({ id })), padding: 0.4, duration: 400, maxZoom: 1.1 } : { padding: 0.15, duration: 300, maxZoom: 1, minZoom: 0.6 }), 60)
    return () => clearTimeout(t)
  }, [focus?.n]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <ReactFlow<FNode, FlowEdge>
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      onNodesChange={onNodesChange}
      onNodeDragStop={onDragStop}
      onNodeClick={(_, n) => n.type === 'step' && onSelect(n.id)}
      onPaneClick={() => onSelect(undefined)}
      nodesConnectable={false}
      deleteKeyCode={null}
      fitView
      fitViewOptions={{ padding: 0.15, maxZoom: 1, minZoom: 0.6 }}
      minZoom={0.15}
      maxZoom={1.6}
      proOptions={{ hideAttribution: true }}
    >
      <Background variant={BackgroundVariant.Dots} gap={22} size={1.3} color="#cfd5df" />
      <Controls showInteractive={false} position="bottom-left" />
    </ReactFlow>
  )
}
