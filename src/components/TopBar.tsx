import { useEffect, useRef, useState } from 'react'
import logoUrl from '../../public/favicon.svg?inline'
import { Check, ChevronDown, MoreHorizontal, RefreshCw, RotateCcw, Cloud, FileText, Hammer, KeyRound, LayoutTemplate, MonitorPlay, Redo2, Trash2, Undo2 } from 'lucide-react'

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
  onRebuildFull: () => void
  hasBuild: boolean
  buildStale: boolean
  onViewApp: () => void
  onLoadSample: () => void
  onClear: () => void
  onSettings: () => void
  live: boolean
  aiStatus?: { live: boolean; reason?: string }
  compact?: boolean
  projectsMenu?: React.ReactNode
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
    <header className={`relative z-20 flex h-14 shrink-0 items-center border-b border-slate-200/80 bg-white ${p.compact ? 'gap-2 px-3' : 'gap-3 px-4'}`}>
      <div className="flex items-center gap-2">
        <img src={logoUrl} alt="" className="h-7 w-7" />
        {!p.compact && <span className="text-[15px] font-semibold tracking-tight text-slate-900">Flowbuild</span>}
      </div>
      {!p.compact && <span className="h-6 w-px bg-slate-200" />}
      {p.projectsMenu}
      <input
        value={p.appName}
        onChange={(e) => p.onRename(e.target.value)}
        className={`${p.compact ? 'w-0 flex-1 text-[13.5px]' : 'w-[260px]'} rounded-lg border border-transparent px-2 py-1 text-[14px] font-medium text-slate-800 transition hover:border-slate-200 focus:border-indigo-300 focus:outline-none focus:ring-4 focus:ring-indigo-100`}
        aria-label="Application name"
      />
      <button
        onClick={p.onOpenInstructions}
        title="App instructions"
        className="flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 px-2.5 py-1.5 text-[13px] font-medium text-slate-700 transition hover:border-indigo-200 hover:bg-indigo-50/60 hover:text-indigo-700"
      >
        <FileText size={15} />
        {!p.compact && 'App instructions'}
        {p.instructionsFilled && <span className="h-1.5 w-1.5 rounded-full bg-green-500" />}
      </button>

      {!p.compact && <div className="ml-2 flex items-center gap-0.5">
        <IconBtn title="Undo (Ctrl+Z)" onClick={p.onUndo} disabled={!p.canUndo}>
          <Undo2 size={16} />
        </IconBtn>
        <IconBtn title="Redo (Ctrl+Shift+Z)" onClick={p.onRedo} disabled={!p.canRedo}>
          <Redo2 size={16} />
        </IconBtn>
      </div>}
      {p.aiStatus && (
        <span
          title={p.aiStatus.live ? 'Claude designs and runs the app' : p.aiStatus.reason}
          className={`flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11.5px] font-medium ${p.aiStatus.live ? 'bg-green-50 text-green-700' : 'bg-slate-100 text-slate-500'}`}
        >
          <span className={`h-1.5 w-1.5 rounded-full ${p.aiStatus.live ? 'bg-green-500' : 'bg-slate-400'}`} />
          {!p.compact && (p.aiStatus.live ? 'Claude' : 'No AI')}
        </span>
      )}
      {!p.compact && <span className="flex items-center gap-1 text-[12px] text-slate-400">
        {p.savedAt ? <Check size={13} /> : <Cloud size={13} />} {p.savedAt ? 'Saved locally' : 'Not saved yet'}
      </span>}

      <div className={`flex items-center ${p.compact ? 'gap-1.5' : 'ml-auto gap-2'}`}>
        <div className="relative" ref={menuRef}>
          <button onClick={() => setMenu((m) => !m)} className="flex items-center gap-1 rounded-xl px-2 py-1.5 text-[13px] font-medium text-slate-600 hover:bg-slate-100" aria-label="Canvas menu">
            {p.compact ? <MoreHorizontal size={18} /> : <>Canvas <ChevronDown size={14} /></>}
          </button>
          {menu && (
            <div className="absolute right-0 top-10 z-50 w-56 animate-fade-in rounded-2xl border border-slate-200 bg-white p-1.5 shadow-pop">
              {p.compact && (
                <>
                  <MenuItem icon={<Undo2 size={15} />} onClick={() => { setMenu(false); p.onUndo() }}>
                    Undo
                  </MenuItem>
                  <MenuItem icon={<Redo2 size={15} />} onClick={() => { setMenu(false); p.onRedo() }}>
                    Redo
                  </MenuItem>
                  <div className="my-1 h-px bg-slate-100" />
                </>
              )}
              {p.hasBuild && (
                <>
                  <MenuItem
                    icon={<RotateCcw size={15} />}
                    onClick={() => {
                      setMenu(false)
                      p.onRebuildFull()
                    }}
                  >
                    Rebuild app from scratch
                  </MenuItem>
                  <div className="my-1 h-px bg-slate-100" />
                </>
              )}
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
          <button onClick={p.onViewApp} title="View app" className="flex items-center gap-1.5 rounded-xl border border-slate-200 px-2.5 py-1.5 text-[13px] font-medium text-slate-700 hover:bg-slate-50">
            <MonitorPlay size={15} /> {!p.compact && 'View app'}
            {!p.compact && p.buildStale && <span className="rounded-full bg-amber-100 px-1.5 text-[10.5px] font-semibold text-amber-700">changed</span>}
          </button>
        )}
        <button
          onClick={p.onBuild}
          className={`flex shrink-0 items-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 py-2 ${p.compact ? 'px-3' : 'px-4'} text-[13.5px] font-semibold text-white shadow-[0_6px_16px_-6px_rgba(79,70,229,.7)] transition hover:brightness-110 active:scale-[.98]`}
        >
          {p.hasBuild ? <RefreshCw size={16} /> : <Hammer size={16} />} {p.compact ? (p.hasBuild ? 'Update' : 'Build') : p.hasBuild ? 'Update App' : 'Build App'}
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
