import { useCallback, useMemo, type DragEvent } from 'react'
import {
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  MiniMap,
  Panel,
  ReactFlow,
  useReactFlow,
  type Connection,
  type NodeChangeset,
  type EdgeChangeset,
  type NodeTypes,
} from '@xyflow/react'
import { Eye, LayoutTemplate, MousePointerClick, Sparkles } from 'lucide-react'
import type { AppEdge, AppNode, BlockType } from '../types'
import BlockNodeView from './nodes/BlockNodeView'
import HeadingNodeView from './nodes/HeadingNodeView'
import { BLOCKS } from '../lib/blocks'
import { NODE_W } from '../lib/sample'
import { SKILL_DND } from './skillsContext'

const nodeTypes: NodeTypes = {
  block: BlockNodeView as NodeTypes[string],
  heading: HeadingNodeView as NodeTypes[string],
}

export const DND_TYPE = 'application/flowbuild-block'

interface Props {
  nodes: AppNode[]
  edges: AppEdge[]
  previewing: boolean
  onNodesChange: (c: NodeChangeset<AppNode>) => void
  onEdgesChange: (c: EdgeChangeset<AppEdge>) => void
  onConnect: (c: Connection) => void
  onDropBlock: (type: BlockType | 'heading', pos: { x: number; y: number }) => void
  /** A skill from the library was dropped on a block (blockId undefined: dropped on empty canvas) */
  onDropSkill?: (skillId: string, blockId: string | undefined) => void
  onNodeDragStart: () => void
  onPaneClick: () => void
  onNodeClick?: (id: string) => void
  onLoadSample: () => void
  onAskAI: () => void
  onApplyPreview: () => void
  onCancelPreview: () => void
}

const edgeColor = { add: '#22c55e', delete: '#ef4444', update: '#6366f1' }

export default function Canvas(p: Props) {
  const rf = useReactFlow()

  const displayEdges = useMemo(
    () =>
      p.edges.map((e) => {
        const m = e.data?.aiMark
        const color = m ? edgeColor[m] : undefined
        return {
          ...e,
          type: e.type ?? 'smoothstep',
          markerEnd: { type: MarkerType.ArrowClosed, width: 18, height: 18, color: color ?? '#94a3b8' },
          animated: m === 'add',
          style: color ? { stroke: color, strokeWidth: 2.25, strokeDasharray: m === 'delete' ? '6 4' : undefined } : undefined,
          labelBgPadding: [6, 3] as [number, number],
          labelBgBorderRadius: 6,
          labelStyle: { fontSize: 11, fontWeight: 600 },
        }
      }),
    [p.edges],
  )

  const onDragOver = useCallback((e: DragEvent) => {
    e.preventDefault()
    e.dataTransfer.dropEffect = e.dataTransfer.types.includes(SKILL_DND) ? 'copy' : 'move'
  }, [])

  const onDrop = useCallback(
    (e: DragEvent) => {
      e.preventDefault()
      const skillId = e.dataTransfer.getData(SKILL_DND)
      if (skillId) {
        // the block under the pointer, if any
        const el = document.elementsFromPoint(e.clientX, e.clientY).find((x) => x.classList.contains('react-flow__node')) as HTMLElement | undefined
        p.onDropSkill?.(skillId, el?.dataset.id)
        return
      }
      const type = e.dataTransfer.getData(DND_TYPE) as BlockType | 'heading'
      if (!type) return
      const pos = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY })
      p.onDropBlock(type, { x: pos.x - (type === 'heading' ? 20 : NODE_W / 2), y: pos.y - 30 })
    },
    [rf, p],
  )

  const empty = p.nodes.length === 0

  return (
    <div className="relative h-full w-full" onDragOver={onDragOver} onDrop={onDrop}>
      <ReactFlow<AppNode, AppEdge>
        nodes={p.nodes}
        edges={displayEdges}
        nodeTypes={nodeTypes}
        onNodesChange={p.onNodesChange}
        onEdgesChange={p.onEdgesChange}
        onConnect={p.onConnect}
        onNodeDragStart={p.onNodeDragStart}
        onPaneClick={p.onPaneClick}
        onNodeClick={(_, n) => p.onNodeClick?.(n.id)}
        nodesDraggable={!p.previewing}
        nodesConnectable={!p.previewing}
        elementsSelectable={!p.previewing}
        deleteKeyCode={p.previewing ? null : ['Backspace', 'Delete']}
        multiSelectionKeyCode={['Meta', 'Control', 'Shift']}
        fitView
        fitViewOptions={{ padding: '48px', maxZoom: 1 }}
        minZoom={0.2}
        maxZoom={1.8}
        snapToGrid
        snapGrid={[10, 10]}
        connectionRadius={36}
        proOptions={{ hideAttribution: true }}
      >
        <Background variant={BackgroundVariant.Dots} gap={22} size={1.4} color="#cfd5df" />
        <Controls showInteractive={false} position="bottom-left" />
        <MiniMap
          className="!hidden md:!block"
          pannable
          zoomable
          position="bottom-right"
          nodeBorderRadius={8}
          maskColor="rgba(241,243,248,.7)"
          nodeColor={(n) => (n.type === 'block' ? BLOCKS[(n.data as { type: BlockType }).type].color : 'transparent')}
          style={{ width: 168, height: 108 }}
        />
        {p.previewing && (
          <Panel position="top-center">
            <div className="flex max-w-[calc(100vw-32px)] animate-fade-in flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border border-indigo-200 bg-white/95 py-2 pl-4 pr-2 shadow-pop backdrop-blur">
              <Eye size={16} className="text-indigo-500" />
              <span className="text-[13px] font-medium text-slate-700">Previewing AI changes</span>
              <span className="hidden items-center gap-2 text-[11px] text-slate-500 sm:flex">
                <Dot c="#22c55e" /> new <Dot c="#6366f1" /> changed <Dot c="#ef4444" /> removed
              </span>
              <button onClick={p.onCancelPreview} className="rounded-lg px-3 py-1.5 text-[12.5px] font-medium text-slate-600 hover:bg-slate-100">
                Cancel
              </button>
              <button onClick={p.onApplyPreview} className="rounded-lg bg-indigo-600 px-3 py-1.5 text-[12.5px] font-semibold text-white shadow-sm hover:bg-indigo-700">
                Apply changes
              </button>
            </div>
          </Panel>
        )}
      </ReactFlow>

      {empty && !p.previewing && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="pointer-events-auto w-[min(420px,calc(100%-32px))] animate-fade-in rounded-3xl border border-slate-200 bg-white/90 p-7 text-center shadow-pop backdrop-blur">
            <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600">
              <MousePointerClick size={20} />
            </div>
            <h3 className="text-[16px] font-semibold text-slate-900">Start your flowchart</h3>
            <p className="mt-1.5 text-[13px] leading-relaxed text-slate-500">
              Drag blocks from the left onto the canvas and connect them — or just describe your application and let AI draft it.
            </p>
            <div className="mt-5 flex justify-center gap-2">
              <button onClick={p.onAskAI} className="flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-[13px] font-semibold text-white shadow-sm hover:bg-indigo-700">
                <Sparkles size={15} /> Describe it to AI
              </button>
              <button onClick={p.onLoadSample} className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-[13px] font-medium text-slate-700 hover:bg-slate-50">
                <LayoutTemplate size={15} /> Load sample
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

const Dot = ({ c }: { c: string }) => <span className="inline-block h-2 w-2 rounded-full" style={{ background: c }} />
