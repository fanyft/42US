import { useRef, useState } from 'react'
import { FileText, GraduationCap, GripVertical, Heading, Loader2, Plus, Upload, Workflow as WorkflowIcon } from 'lucide-react'
import { SKILL_DND, useSkills } from './skillsContext'
import { latest } from '../lib/skills'
import type { BlockType } from '../types'
import { BLOCKS, BLOCK_ORDER } from '../lib/blocks'
import type { Workflow } from '../lib/graph'
import { DND_TYPE } from './Canvas'

interface Props {
  workflows: Workflow[]
  activeWorkflowId?: string
  onAdd: (type: BlockType | 'heading') => void
  onFocusWorkflow: (w: Workflow) => void
}

export default function BlockLibrary({ workflows, activeWorkflowId, onAdd, onFocusWorkflow }: Props) {
  const start = (e: React.DragEvent, type: string) => {
    e.dataTransfer.setData(DND_TYPE, type)
    e.dataTransfer.effectAllowed = 'move'
  }
  return (
    <aside className="flex h-full w-[248px] shrink-0 flex-col border-r border-slate-200/80 bg-white">
      <div className="px-4 pb-2 pt-4">
        <h2 className="text-[11px] font-semibold uppercase tracking-[.1em] text-slate-400">Blocks</h2>
        <p className="mt-1 text-[12px] text-slate-500">Drag onto the canvas, or click to add.</p>
      </div>
      <div className="scroll-thin flex-1 overflow-y-auto px-3 pb-4">
        <div className="space-y-1.5">
          {BLOCK_ORDER.map((t) => {
            const d = BLOCKS[t]
            const Icon = d.icon
            return (
              <div
                key={t}
                draggable
                onDragStart={(e) => start(e, t)}
                onClick={() => onAdd(t)}
                className="group flex cursor-grab items-center gap-3 rounded-xl border border-slate-200/80 bg-white px-2.5 py-2.5 shadow-card transition hover:-translate-y-px hover:border-slate-300 hover:shadow-md active:cursor-grabbing"
                title={`Add ${d.label}`}
              >
                <span
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px]"
                  style={{ background: d.tint, color: d.color }}
                >
                  <Icon size={18} strokeWidth={2.1} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-semibold text-slate-800">{d.label}</span>
                  <span className="block truncate text-[11.5px] text-slate-500">{d.short}</span>
                </span>
                <GripVertical size={14} className="text-slate-300 opacity-0 transition group-hover:opacity-100" />
              </div>
            )
          })}
          <div
            draggable
            onDragStart={(e) => start(e, 'heading')}
            onClick={() => onAdd('heading')}
            className="group flex cursor-grab items-center gap-3 rounded-xl border border-dashed border-slate-300 px-2.5 py-2 transition hover:border-slate-400 hover:bg-slate-50"
            title="Add a workflow label"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-slate-100 text-slate-500">
              <Heading size={17} />
            </span>
            <span>
              <span className="block text-[13px] font-semibold text-slate-700">Workflow label</span>
              <span className="block text-[11.5px] text-slate-500">Name a group of blocks</span>
            </span>
          </div>
        </div>

        <SkillsSection />

        <div className="mt-6">
          <h2 className="px-1 text-[11px] font-semibold uppercase tracking-[.1em] text-slate-400">Workflows</h2>
          {workflows.length === 0 ? (
            <p className="mt-2 px-1 text-[12px] text-slate-400">None yet</p>
          ) : (
            <ul className="mt-2 space-y-1">
              {workflows.map((w) => (
                <li key={w.id}>
                  <button
                    onClick={() => onFocusWorkflow(w)}
                    className={`w-full rounded-lg px-2 py-1.5 text-left transition hover:bg-slate-100 ${activeWorkflowId === w.id ? 'bg-indigo-50 hover:bg-indigo-50' : ''}`}
                  >
                    <span className="flex items-center gap-2">
                      <WorkflowIcon size={14} className={activeWorkflowId === w.id ? 'text-indigo-600' : 'text-slate-400'} />
                      <span className={`truncate text-[12.5px] font-medium ${activeWorkflowId === w.id ? 'text-indigo-700' : 'text-slate-700'}`}>{w.name}</span>
                    </span>
                    <span className="mt-1 flex gap-1 pl-[22px]">
                      {w.ordered.map((b) => (
                        <span key={b.id} className="h-1.5 w-4 rounded-full" style={{ background: BLOCKS[b.data.type].color, opacity: 0.75 }} title={b.data.name} />
                      ))}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </aside>
  )
}

/** The personal skill library: drag a skill onto a Process, Decision or Output block. */
function SkillsSection() {
  const api = useSkills()
  const [menu, setMenu] = useState(false)
  const importRef = useRef<HTMLInputElement>(null)
  const docRef = useRef<HTMLInputElement>(null)
  if (!api) return null
  const { library } = api
  return (
    <div className="mt-6">
      <div className="relative flex items-center px-1">
        <h2 className="flex-1 text-[11px] font-semibold uppercase tracking-[.1em] text-slate-400">Skills</h2>
        <button onClick={() => setMenu((m) => !m)} title="Add a skill" aria-label="Add a skill" className="rounded-md p-1 text-slate-500 hover:bg-slate-100">
          <Plus size={15} />
        </button>
        {menu && (
          <>
            <div className="fixed inset-0 z-30" onClick={() => setMenu(false)} />
            <div className="absolute right-0 top-7 z-40 w-[230px] rounded-xl border border-slate-200 bg-white p-1 shadow-pop">
              {(
                [
                  [GraduationCap, 'New skill', 'Write the procedure yourself', () => api.create()],
                  [Upload, 'Import skill', '.zip folder or SKILL.md', () => importRef.current?.click()],
                  [FileText, 'Create from a document', api.canAI ? 'Claude drafts it from a policy or audit program' : 'Attaches it as reference; Claude drafts when connected', () => docRef.current?.click()],
                ] as const
              ).map(([Icon, label, sub, fn]) => (
                <button
                  key={label}
                  onClick={() => {
                    setMenu(false)
                    fn()
                  }}
                  className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-slate-50"
                >
                  <Icon size={15} className="mt-0.5 shrink-0 text-violet-600" />
                  <span>
                    <span className="block text-[12.5px] font-medium text-slate-800">{label}</span>
                    <span className="block text-[11px] leading-snug text-slate-500">{sub}</span>
                  </span>
                </button>
              ))}
            </div>
          </>
        )}
        <input ref={importRef} type="file" accept=".zip,.md,.markdown" className="hidden" onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) api.importFile(f)
        }} />
        <input ref={docRef} type="file" accept=".pdf,.docx,.xlsx,.xls,.csv,.txt,.md" className="hidden" onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) api.fromDocument(f)
        }} />
      </div>
      {api.busy && (
        <div className="mx-1 mt-2 flex items-center gap-2 rounded-lg bg-violet-50 px-2.5 py-2 text-[11.5px] text-violet-800">
          <Loader2 size={13} className="shrink-0 animate-spin" /> {api.busy}
        </div>
      )}
      {library.length === 0 ? (
        <p className="mt-2 px-1 text-[12px] leading-relaxed text-slate-400">Reusable expertise for your steps: a procedure, rules and reference files. Add one, then drag it onto a Process, Decision or Output block.</p>
      ) : (
        <ul className="mt-2 space-y-1">
          {library.map((sk) => {
            const v = latest(sk)
            return (
              <li key={sk.id}>
                <button
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData(SKILL_DND, sk.id)
                    e.dataTransfer.effectAllowed = 'copy'
                  }}
                  onClick={() => api.open(sk.id)}
                  title={`${v.description || v.title}\n\nDrag onto a Process, Decision or Output block to use it.`}
                  className="group flex w-full cursor-grab items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-violet-50 active:cursor-grabbing"
                >
                  <GraduationCap size={14} className="shrink-0 text-violet-500" />
                  <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-slate-700">{v.title}</span>
                  <span className="shrink-0 text-[10.5px] text-slate-400">v{v.version}</span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
