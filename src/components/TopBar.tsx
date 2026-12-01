import { useEffect, useRef, useState } from 'react'
import logoUrl from '../../public/favicon.svg?inline'
import { Check, ChevronDown, Cloud, FileText, Hammer, KeyRound, LayoutTemplate, MonitorPlay, Redo2, Trash2, Undo2 } from 'lucide-react'

interface Props {
  appName: string
  onRename: (n: string) => void
  onOpenInstructions: () => void
  instructionsFilled: boolean
  onUndo: () => void
  onRedo: () => void
  canUndo: boolean
  canRedo: boolean
  savedAt: number | null
  onBuild: () => void
  hasBuild: boolean
  buildStale: boolean
  onViewApp: () => void
  onLoadSample: () => void
  onClear: () => void
  onSettings: () => void
  live: boolean
}

export default function TopBar(p: Props) {
  const [menu, setMenu] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenu(false)
    }
    window.addEventListener('mousedown', h)
    return () => window.removeEventListener('mousedown', h)
  }, [])

  return (
    <header className="z-20 flex h-14 shrink-0 items-center gap-3 border-b border-slate-200/80 bg-white px-4">
      <div className="flex items-center gap-2">
        <img src={logoUrl} alt="" className="h-7 w-7" />
        <span className="text-[15px] font-semibold tracking-tight text-slate-900">Flowbuild</span>
      </div>
      <span className="h-6 w-px bg-slate-200" />
      <input
        value={p.appName}
        onChange={(e) => p.onRename(e.target.value)}
        className="w-[260px] rounded-lg border border-transparent px-2 py-1 text-[14px] font-medium text-slate-800 transition hover:border-slate-200 focus:border-indigo-300 focus:outline-none focus:ring-4 focus:ring-indigo-100"
        aria-label="Application name"
      />
      <button
        onClick={p.onOpenInstructions}
        className="flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-[13px] font-medium text-slate-700 transition hover:border-indigo-200 hover:bg-indigo-50/60 hover:text-indigo-700"
      >
        <FileText size={15} />
        App instructions
        {p.instructionsFilled && <span className="h-1.5 w-1.5 rounded-full bg-green-500" />}
      </button>

      <div className="ml-2 flex items-center gap-0.5">
        <IconBtn title="Undo (Ctrl+Z)" onClick={p.onUndo} disabled={!p.canUndo}>
          <Undo2 size={16} />
        </IconBtn>
        <IconBtn title="Redo (Ctrl+Shift+Z)" onClick={p.onRedo} disabled={!p.canRedo}>
          <Redo2 size={16} />
        </IconBtn>
      </div>
      <span className="flex items-center gap-1 text-[12px] text-slate-400">
        {p.savedAt ? <Check size={13} /> : <Cloud size={13} />} {p.savedAt ? 'Saved locally' : 'Not saved yet'}
      </span>

      <div className="ml-auto flex items-center gap-2">
        <div className="relative" ref={menuRef}>
          <button onClick={() => setMenu((m) => !m)} className="flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-[13px] font-medium text-slate-600 hover:bg-slate-100">
            Canvas <ChevronDown size={14} />
          </button>
          {menu && (
            <div className="absolute right-0 top-10 w-56 animate-fade-in rounded-2xl border border-slate-200 bg-white p-1.5 shadow-pop">
              <MenuItem
                icon={<LayoutTemplate size={15} />}
                onClick={() => {
                  setMenu(false)
                  p.onLoadSample()
                }}
              >
                Load sample app
              </MenuItem>
              <MenuItem
                icon={<Trash2 size={15} />}
                onClick={() => {
                  setMenu(false)
                  p.onClear()
                }}
              >
                Clear canvas
              </MenuItem>
              {!import.meta.env.VITE_HOSTED && <div className="my-1 h-px bg-slate-100" />}
              {!import.meta.env.VITE_HOSTED && <MenuItem
                icon={<KeyRound size={15} />}
                onClick={() => {
                  setMenu(false)
                  p.onSettings()
                }}
              >
                AI connection {p.live ? '· Claude' : '· Demo'}
              </MenuItem>}
            </div>
          )}
        </div>
        {p.hasBuild && (
          <button onClick={p.onViewApp} className="flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-[13px] font-medium text-slate-700 hover:bg-slate-50">
            <MonitorPlay size={15} /> View app
            {p.buildStale && <span className="rounded-full bg-amber-100 px-1.5 text-[10.5px] font-semibold text-amber-700">changed</span>}
          </button>
        )}
        <button
          onClick={p.onBuild}
          className="flex items-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 px-4 py-2 text-[13.5px] font-semibold text-white shadow-[0_6px_16px_-6px_rgba(79,70,229,.7)] transition hover:brightness-110 active:scale-[.98]"
        >
          <Hammer size={16} /> {p.hasBuild ? 'Rebuild App' : 'Build App'}
        </button>
      </div>
    </header>
  )
}

function IconBtn({ children, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button {...rest} className="rounded-lg p-2 text-slate-600 transition hover:bg-slate-100 disabled:cursor-default disabled:opacity-30 disabled:hover:bg-transparent">
      {children}
    </button>
  )
}

function MenuItem({ icon, children, onClick }: { icon: React.ReactNode; children: React.ReactNode; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] text-slate-700 hover:bg-slate-100">
      <span className="text-slate-500">{icon}</span>
      {children}
    </button>
  )
}
