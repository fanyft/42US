import { useState } from 'react'
import { ArrowLeft, Check, Info, Lock, Monitor, RefreshCw, RotateCcw, Sparkles, Tablet, Workflow } from 'lucide-react'
import type { AppSpec } from '../build/spec'
import GeneratedApp, { type AppInfo } from './GeneratedApp'
import { useIsMobile } from '../lib/useIsMobile'
import type { AIProvider } from '../ai/types'

interface Props {
  spec: AppSpec
  stale: boolean
  /** Designed by an older Flowbuild: can be upgraded in place */
  outdated?: boolean
  onUpgrade?: () => void
  onBack: () => void
  onUpdate: () => void
  onRebuildFull: () => void
  storageKey?: string
  ai?: AIProvider
  app?: AppInfo
}

export default function PreviewShell({ spec, stale, outdated, onUpgrade, onBack, onUpdate, onRebuildFull, storageKey, ai, app }: Props) {
  const [device, setDevice] = useState<'desktop' | 'tablet'>('desktop')
  const [later, setLater] = useState(false)
  const [info, setInfo] = useState(false)
  const mobile = useIsMobile()
  const slug = spec.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return (
    <div className="flex h-full flex-col bg-[#eceef3]">
      <header className="z-20 flex h-14 shrink-0 items-center gap-2 border-b border-slate-200/80 bg-white px-3 md:gap-3 md:px-4">
        <button onClick={onBack} title="Back to flowchart" className="flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 px-2.5 py-1.5 text-[13px] font-medium text-slate-700 hover:bg-slate-50">
          <ArrowLeft size={15} /> {mobile ? 'Flowchart' : 'Back to flowchart'}
        </button>
        <span className="hidden h-6 w-px bg-slate-200 md:block" />
        <div className="min-w-0 flex-1 md:flex-none">
          <div className="truncate text-[14px] font-semibold text-slate-900">{spec.name}</div>
          <div className="hidden text-[11.5px] text-slate-500 md:block">
            Version {spec.version} · built {new Date(spec.builtAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · {spec.counts.workflows} workflow{spec.counts.workflows === 1 ? '' : 's'} · {spec.counts.pages} pages
          </div>
        </div>
        {stale && !mobile && (
          <span className="flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 text-[12px] font-medium text-amber-700">
            <Workflow size={13} /> Flowchart changed since this build
          </span>
        )}
        <div className="flex items-center gap-2 md:ml-auto">
          <div className="relative hidden md:block">
            <button onClick={() => setInfo((v) => !v)} className="flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[13px] font-medium text-slate-600 hover:bg-slate-100">
              <Info size={15} /> Build notes
            </button>
            {info && (
              <div className="scroll-thin absolute right-0 top-10 z-30 max-h-[70vh] w-[380px] animate-fade-in overflow-y-auto rounded-2xl border border-slate-200 bg-white p-4 shadow-pop">
                <div className="text-[13px] font-semibold text-slate-800">{spec.aiBuilt ? 'What Claude built' : 'What was built (templates, no AI)'}</div>
                <ul className="mt-2 space-y-1.5 text-[12.5px] text-slate-600">
                  {spec.workflows.map((w) => (
                    <li key={w.id}>
                      <b className="font-semibold">{w.name}</b>: {w.pages.map((p) => p.name).join(', ')}
                      {w.outputs.length ? ` → ${w.outputs.map((o) => o.name).join(', ')}` : ''}
                      {w.design && w.design.understanding.length > 0 && (
                        <ul className="mt-1 space-y-0.5 text-[12px] text-slate-500">
                          {w.design.understanding.map((u, i) => (
                            <li key={i}>• {u}</li>
                          ))}
                        </ul>
                      )}
                      {w.design && w.design.questions.length > 0 && (
                        <div className="mt-1 text-[12px] text-amber-700">Unclear: {w.design.questions.map((q) => q.question).join(' ')}</div>
                      )}
                    </li>
                  ))}
                </ul>
                {spec.notes.length > 0 && (
                  <>
                    <div className="mt-3 text-[12px] font-semibold text-slate-500">Notes</div>
                    <ul className="mt-1 list-disc space-y-1 pl-4 text-[12px] text-slate-500">
                      {spec.notes.map((n) => (
                        <li key={n}>{n}</li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            )}
          </div>
          <div className="hidden rounded-xl bg-slate-100 p-1 md:flex">
            {(['desktop', 'tablet'] as const).map((d) => (
              <button key={d} onClick={() => setDevice(d)} className={`rounded-lg px-2 py-1 ${device === d ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500'}`} title={d}>
                {d === 'desktop' ? <Monitor size={15} /> : <Tablet size={15} />}
              </button>
            ))}
          </div>
          <button
            onClick={onRebuildFull}
            title="Rebuild from scratch: regenerates everything and clears the preview's files and results"
            className="hidden items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[13px] font-medium text-slate-600 hover:bg-slate-100 md:flex"
          >
            <RotateCcw size={14} /> Rebuild from scratch
          </button>
          {stale ? (
            <button
              onClick={onUpdate}
              className="flex shrink-0 items-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 px-3 py-2 text-[13.5px] font-semibold text-white shadow-[0_6px_16px_-6px_rgba(79,70,229,.7)] hover:brightness-110 md:px-4"
            >
              <RefreshCw size={16} /> {mobile ? 'Update' : 'Update App'}
            </button>
          ) : (
            <span className="flex shrink-0 items-center gap-1.5 rounded-xl bg-green-50 px-3 py-2 text-[13px] font-semibold text-green-700">
              <Check size={15} /> Up to date
            </span>
          )}
        </div>
      </header>
      {outdated && onUpgrade && !later && (
        <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-indigo-100 bg-indigo-50 px-4 py-2 text-[12.5px] text-indigo-950">
          <Sparkles size={15} className="shrink-0 text-indigo-600" />
          <span className="min-w-0 flex-1">
            <b className="font-semibold">This app was designed by an earlier Flowbuild.</b> Upgrade it to follow your flowchart more closely: tables grouped the way your blocks ask, your decision words, simple decisions judged without a Claude request, and a list of anything the app can’t do exactly. Sample files, results and review decisions are kept.
          </span>
          <button onClick={() => setLater(true)} className="shrink-0 rounded-lg px-2 py-1 text-indigo-700 hover:bg-indigo-100">
            Not now
          </button>
          <button onClick={onUpgrade} className="shrink-0 rounded-lg bg-indigo-600 px-3 py-1.5 font-semibold text-white hover:bg-indigo-700">
            Upgrade design
          </button>
        </div>
      )}
      <div className="flex min-h-0 flex-1 justify-center md:p-5">
        <div
          className="flex min-h-0 w-full flex-col overflow-hidden bg-white transition-[max-width] duration-300 md:rounded-2xl md:border md:border-slate-300/70 md:shadow-[0_20px_50px_-20px_rgba(15,23,42,.35)]"
          style={{ maxWidth: device === 'desktop' ? 1440 : 900 }}
        >
          <div className="hidden h-9 shrink-0 items-center gap-3 border-b border-slate-200 bg-slate-50 px-3 md:flex">
            <span className="flex gap-1.5">
              <i className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" />
              <i className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" />
              <i className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
            </span>
            <div className="mx-auto flex w-[340px] items-center justify-center gap-1.5 rounded-md bg-white px-3 py-1 text-[11.5px] text-slate-500 ring-1 ring-slate-200">
              <Lock size={10} /> {slug || 'app'}.flowbuild.app
            </div>
            <span className="w-12" />
          </div>
          <div className="min-h-0 flex-1">
            <GeneratedApp key={spec.buildId} spec={spec} storageKey={storageKey} ai={ai} app={app} />
          </div>
        </div>
      </div>
    </div>
  )
}
