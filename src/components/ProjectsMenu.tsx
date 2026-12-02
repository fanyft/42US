import { useEffect, useRef, useState } from 'react'
import { Check, Copy, FolderOpen, LayoutTemplate, Plus, Sparkles, SquareDashed, Trash2, X } from 'lucide-react'
import type { NewProjectKind, ProjectMeta } from '../state/projects'
import { Modal } from './ui'

interface Props {
  projects: ProjectMeta[]
  activeId: string
  compact?: boolean
  onOpen: (id: string) => void
  onCreate: (kind: NewProjectKind, name: string) => void
  onDuplicate: (id: string) => void
  onDelete: (id: string) => void
}

function ago(t: number) {
  const s = Math.round((Date.now() - t) / 1000)
  if (s < 60) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} h ago`
  const d = Math.round(h / 24)
  return d === 1 ? 'yesterday' : d < 30 ? `${d} days ago` : new Date(t).toLocaleDateString()
}

export default function ProjectsMenu(p: Props) {
  const [open, setOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false)
        setConfirmDelete(null)
      }
    }
    window.addEventListener('mousedown', h)
    return () => window.removeEventListener('mousedown', h)
  }, [open])

  const sorted = [...p.projects].sort((a, b) => b.updatedAt - a.updatedAt)

  return (
    <div className="relative shrink-0" ref={ref}>
      <button
        onClick={() => setOpen((o) => !o)}
        title="Projects"
        className={`flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[13px] font-medium transition ${open ? 'border-indigo-200 bg-indigo-50 text-indigo-700' : 'border-slate-200 text-slate-700 hover:bg-slate-50'}`}
      >
        <FolderOpen size={15} />
        {!p.compact && 'Projects'}
        {!p.compact && <span className="rounded-full bg-slate-100 px-1.5 text-[11px] font-semibold text-slate-500">{p.projects.length}</span>}
      </button>

      {open && (
        <div className="absolute left-0 top-11 z-50 w-[min(340px,calc(100vw-24px))] animate-fade-in overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-pop">
          <div className="flex items-center justify-between px-4 pb-2 pt-3">
            <span className="text-[13px] font-semibold text-slate-800">Your projects</span>
            <span className="text-[11.5px] text-slate-400">Saved in this browser</span>
          </div>
          <ul className="scroll-thin max-h-[min(360px,55vh)] overflow-y-auto px-1.5">
            {sorted.map((m) => {
              const active = m.id === p.activeId
              return (
                <li key={m.id} className={`group flex items-center gap-2 rounded-xl px-2.5 py-2 ${active ? 'bg-indigo-50' : 'hover:bg-slate-50'}`}>
                  {confirmDelete === m.id ? (
                    <>
                      <span className="min-w-0 flex-1 truncate text-[12.5px] text-slate-700">
                        Delete <b className="font-semibold">{m.name}</b>?
                      </span>
                      <button
                        onClick={() => {
                          setConfirmDelete(null)
                          p.onDelete(m.id)
                        }}
                        className="rounded-lg bg-red-600 px-2.5 py-1 text-[12px] font-semibold text-white hover:bg-red-700"
                      >
                        Delete
                      </button>
                      <button onClick={() => setConfirmDelete(null)} className="rounded-lg px-2 py-1 text-[12px] text-slate-600 hover:bg-slate-100">
                        Cancel
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        onClick={() => {
                          setOpen(false)
                          if (!active) p.onOpen(m.id)
                        }}
                        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                      >
                        <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[12px] font-bold ${active ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-500'}`}>
                          {(m.name.trim()[0] ?? 'U').toUpperCase()}
                        </span>
                        <span className="min-w-0">
                          <span className={`block truncate text-[13px] font-medium ${active ? 'text-indigo-700' : 'text-slate-800'}`}>{m.name}</span>
                          <span className="block text-[11.5px] text-slate-400">Edited {ago(m.updatedAt)}</span>
                        </span>
                      </button>
                      {active && <Check size={15} className="shrink-0 text-indigo-600" />}
                      <button title="Duplicate" onClick={() => { setOpen(false); p.onDuplicate(m.id) }} className="rounded-lg p-1.5 text-slate-400 hover:bg-white hover:text-slate-700">
                        <Copy size={14} />
                      </button>
                      <button title="Delete" onClick={() => setConfirmDelete(m.id)} className="rounded-lg p-1.5 text-slate-400 hover:bg-white hover:text-red-600">
                        <Trash2 size={14} />
                      </button>
                    </>
                  )}
                </li>
              )
            })}
          </ul>
          <div className="border-t border-slate-100 p-1.5">
            <button
              onClick={() => {
                setOpen(false)
                setCreating(true)
              }}
              className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-[13px] font-semibold text-indigo-700 hover:bg-indigo-50"
            >
              <Plus size={16} /> New project
            </button>
          </div>
        </div>
      )}

      <NewProjectDialog open={creating} onClose={() => setCreating(false)} onCreate={(k, n) => { setCreating(false); p.onCreate(k, n) }} />
    </div>
  )
}

function NewProjectDialog({ open, onClose, onCreate }: { open: boolean; onClose: () => void; onCreate: (kind: NewProjectKind, name: string) => void }) {
  const [name, setName] = useState('')
  const [kind, setKind] = useState<NewProjectKind>('describe')
  const options: { k: NewProjectKind; title: string; text: string; icon: typeof Plus }[] = [
    { k: 'describe', title: 'Describe it to AI', text: 'Start empty and tell the assistant what the app should do.', icon: Sparkles },
    { k: 'blank', title: 'Blank canvas', text: 'Build the flowchart yourself, block by block.', icon: SquareDashed },
    { k: 'sample', title: 'From the sample', text: 'Start from the financial statement review example.', icon: LayoutTemplate },
  ]
  const submit = () => {
    onCreate(kind, name)
    setName('')
    setKind('describe')
  }
  return (
    <Modal open={open} onClose={onClose} width={520}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <div className="flex items-start gap-3 px-6 pb-3 pt-5">
          <div className="flex-1">
            <h2 className="text-[17px] font-semibold text-slate-900">New project</h2>
            <p className="text-[13px] text-slate-500">Each project has its own flowchart, instructions, AI chat and build.</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100" aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <div className="space-y-4 px-6 pb-5">
          <div>
            <label htmlFor="new-project-name" className="mb-1.5 block text-[12px] font-semibold text-slate-700">
              Name
            </label>
            <input
              id="new-project-name"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={kind === 'sample' ? 'Financial Statement Review Tool' : 'e.g. Invoice Processing'}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-[14px] focus:border-indigo-400 focus:outline-none focus:ring-4 focus:ring-indigo-100"
            />
          </div>
          <div className="space-y-2">
            {options.map((o) => {
              const Icon = o.icon
              const on = kind === o.k
              return (
                <button
                  type="button"
                  key={o.k}
                  onClick={() => setKind(o.k)}
                  className={`flex w-full items-center gap-3 rounded-2xl border p-3 text-left transition ${on ? 'border-indigo-300 bg-indigo-50/60 ring-4 ring-indigo-100' : 'border-slate-200 hover:bg-slate-50'}`}
                >
                  <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${on ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-500'}`}>
                    <Icon size={17} />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[13.5px] font-semibold text-slate-800">{o.title}</span>
                    <span className="block text-[12px] text-slate-500">{o.text}</span>
                  </span>
                </button>
              )
            })}
          </div>
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-100 bg-slate-50/60 px-6 py-3">
          <button type="button" onClick={onClose} className="rounded-xl px-4 py-2 text-[13px] font-medium text-slate-600 hover:bg-slate-100">
            Cancel
          </button>
          <button type="submit" className="rounded-xl bg-indigo-600 px-4 py-2 text-[13px] font-semibold text-white shadow-sm hover:bg-indigo-700">
            Create project
          </button>
        </div>
      </form>
    </Modal>
  )
}
