import { memo } from 'react'
import { Handle, NodeToolbar, Position, type NodeProps } from '@xyflow/react'
import { Copy, GraduationCap, Sparkles, Trash2 } from 'lucide-react'
import { useCanvasActions } from '../canvasActions'
import type { BlockNode } from '../../types'
import { BLOCKS, blockBadge } from '../../lib/blocks'
import { OP_WORDS, SECTION_NAMES } from '../../lib/blockSpec'
import { NODE_W } from '../../lib/sample'

const markStyles = {
  add: { ring: '0 0 0 2px #22c55e, 0 0 0 6px rgba(34,197,94,.18)', label: 'New', bg: '#22c55e' },
  update: { ring: '0 0 0 2px #6366f1, 0 0 0 6px rgba(99,102,241,.18)', label: 'Changed', bg: '#6366f1' },
  delete: { ring: '0 0 0 2px #ef4444, 0 0 0 6px rgba(239,68,68,.15)', label: 'Removed', bg: '#ef4444' },
}

function BlockNodeView({ id, data, selected }: NodeProps<BlockNode>) {
  const actions = useCanvasActions()
  const def = BLOCKS[data.type]
  const Icon = def.icon
  const badge = blockBadge(data.type, data.fields)
  const mark = data.aiMark ? markStyles[data.aiMark] : undefined
  const isDecision = data.type === 'decision'
  return (
    <div
      className="group relative rounded-2xl bg-white transition-[box-shadow,transform] duration-150"
      style={{
        width: NODE_W,
        boxShadow: mark
          ? mark.ring
          : selected
            ? `0 0 0 2px ${def.color}, 0 10px 28px -10px ${def.color}66`
            : '0 1px 2px rgba(16,24,40,.05), 0 2px 6px rgba(16,24,40,.06)',
        opacity: data.aiMark === 'delete' ? 0.55 : 1,
        border: selected || mark ? '1px solid transparent' : '1px solid #e6e8ee',
      }}
    >
      {mark && (
        <span
          className="absolute -top-2.5 right-3 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white shadow"
          style={{ background: mark.bg }}
        >
          {mark.label}
        </span>
      )}
      <div className="h-1 rounded-t-2xl" style={{ background: def.color }} />
      <div className="px-3.5 pb-3 pt-2.5">
        <div className="flex items-center gap-2">
          <span
            className="flex h-7 w-7 shrink-0 items-center justify-center"
            style={{
              background: def.tint,
              color: def.color,
              borderRadius: isDecision ? 6 : 8,
              transform: isDecision ? 'rotate(45deg) scale(.86)' : undefined,
            }}
          >
            <Icon size={15} strokeWidth={2.2} style={{ transform: isDecision ? 'rotate(-45deg)' : undefined }} />
          </span>
          <span className="text-[10.5px] font-semibold uppercase tracking-[.08em]" style={{ color: def.color }}>
            {def.label}
          </span>
          {badge && (
            <span className="ml-auto max-w-[90px] truncate rounded-md bg-slate-100 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-600">
              {badge}
            </span>
          )}
        </div>
        <div className="mt-2 text-[13.5px] font-semibold leading-snug text-slate-900">{data.name || 'Untitled'}</div>
        <div className="mt-1 line-clamp-3 text-[12px] leading-[1.45] text-slate-500">
          {data.instructions || <span className="italic text-slate-400">Describe this step in plain language…</span>}
        </div>
        {(data.skills?.length ?? 0) > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {data.skills!.map((k) => (
              <span key={k.skillId} title={`Uses the skill “${k.name}”, version ${k.version}`} className="inline-flex max-w-full items-center gap-1 truncate rounded-md bg-violet-50 px-1.5 py-0.5 text-[10.5px] font-medium text-violet-700">
                <GraduationCap size={11} className="shrink-0" /> <span className="truncate">{k.name}</span> <span className="text-violet-400">v{k.version}</span>
              </span>
            ))}
          </div>
        )}
        <SpecLine data={data} />
      </div>
      <NodeToolbar isVisible={selected && !actions.previewing} position={Position.Top} offset={10}>
        <div className="flex items-center gap-0.5 rounded-xl border border-slate-200 bg-white p-1 shadow-pop">
          <ToolbarButton label="Ask AI" onClick={() => actions.askAI(id)}>
            <Sparkles size={14} className="text-indigo-500" /> <span className="text-[12px] font-medium">Ask AI</span>
          </ToolbarButton>
          <span className="mx-0.5 h-4 w-px bg-slate-200" />
          <ToolbarButton label="Duplicate (Ctrl+D)" onClick={() => actions.duplicate(id)}>
            <Copy size={14} />
          </ToolbarButton>
          <ToolbarButton label="Delete" danger onClick={() => actions.remove(id)}>
            <Trash2 size={14} />
          </ToolbarButton>
        </div>
      </NodeToolbar>
      <Handle type="target" position={Position.Left} id="l" />
      <Handle type="target" position={Position.Top} id="t" />
      <Handle type="source" position={Position.Right} id="r" />
      <Handle type="source" position={Position.Bottom} id="b" />
    </div>
  )
}

function ToolbarButton({ children, label, onClick, danger }: { children: React.ReactNode; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button
      title={label}
      onClick={onClick}
      className={`flex h-7 items-center gap-1 rounded-lg px-2 text-slate-600 transition hover:bg-slate-100 ${danger ? 'hover:bg-red-50 hover:text-red-600' : ''}`}
    >
      {children}
    </button>
  )
}

export default memo(BlockNodeView)

/** One line on the block saying what it defines for the app, marked while it's still Claude's proposal. */
function SpecLine({ data }: { data: BlockNode['data'] }) {
  const sp = data.spec
  if (!sp) return null
  const text =
    data.type === 'process' && sp.produces
      ? `${sp.produces.nounPlural || `${sp.produces.noun}s`} · ${sp.produces.categories.length} kind${sp.produces.categories.length === 1 ? '' : 's'}${sp.produces.fields.length ? ` · ${sp.produces.fields.length} field${sp.produces.fields.length === 1 ? '' : 's'}` : ''}`
      : data.type === 'decision' && sp.rule
        ? sp.rule.mode === 'judge'
          ? 'Claude judges'
          : `${OP_WORDS[sp.rule.op]} ${sp.rule.value} in ${sp.rule.categories.join(', ') || '—'} → ${sp.rule.then}`
        : data.type === 'ui' && sp.page
          ? `${sp.page.layout.map((x) => SECTION_NAMES[x.type]).join(', ') || 'Empty'}${sp.page.actions.length ? ` · ${sp.page.actions.map((a) => a.label).join(' / ')}` : ' · read-only'}`
          : sp.arrives
            ? sp.arrives === 'regularly' ? 'Comes in regularly' : 'Comes in once'
            : ''
  if (!text) return null
  const proposed = !!sp.proposed?.length
  return (
    <div
      title={proposed ? 'Proposed by Claude: open the block to check it' : 'Defined on this block'}
      className={`mt-2 flex items-center gap-1 truncate rounded-md px-1.5 py-0.5 text-[10.5px] font-medium ${proposed ? 'border border-dashed border-violet-300 bg-violet-50 text-violet-700' : 'bg-slate-50 text-slate-600'}`}
    >
      {proposed && <span className="shrink-0 font-semibold uppercase tracking-wide">Proposed ·</span>}
      <span className="truncate">{text}</span>
    </div>
  )
}
