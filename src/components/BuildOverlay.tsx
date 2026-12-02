import { useEffect, useMemo, useState } from 'react'
import { Check, Loader2, Sparkles } from 'lucide-react'
import { describeChange, type AppSpec } from '../build/spec'

interface Props {
  spec: AppSpec
  mode: 'build' | 'update' | 'rebuild'
  onDone: () => void
  /** Claude is designing the app; the overlay waits on its step until this turns false */
  pending?: boolean
  /** Whether a Claude design step is part of this build */
  ai?: boolean
}

export default function BuildOverlay({ spec, mode, onDone, pending, ai }: Props) {
  const baseSteps = useMemo(() => {
    if (mode === 'update') {
      const ch = spec.changes ?? []
      const touched = new Set(ch.map((c) => c.workflowId).filter(Boolean))
      const kept = spec.workflows.filter((w) => !touched.has(w.id))
      const keptPages = spec.workflows.flatMap((w) => w.pages).filter((pg) => !ch.some((c) => c.id === pg.id)).length
      return [
        { title: `Comparing with version ${spec.version - 1}`, lines: [`${ch.length} change${ch.length === 1 ? '' : 's'} found in the flowchart`] },
        { title: 'Updating what changed', lines: ch.slice(0, 6).map(describeChange).concat(ch.length > 6 ? [`…and ${ch.length - 6} more`] : []) },
        { title: 'Keeping everything else', lines: [`${keptPages} page${keptPages === 1 ? '' : 's'} unchanged`, kept.length ? `${kept.length} workflow${kept.length === 1 ? '' : 's'} untouched` : 'Your files, results and review decisions'] },
        { title: 'Preparing the preview', lines: ['Applying changes to the running app'] },
      ]
    }
    const pages = spec.workflows.flatMap((w) => w.pages.map((p) => `${p.name}${p.synthesized ? ' (added automatically)' : ''}`))
    const outputs = spec.workflows.flatMap((w) => w.outputs.map((o) => `${o.name} · ${o.fields.format || 'PDF'}`))
    const links = spec.workflows.flatMap((w) => [...w.pullConnectors, ...w.pushConnectors].map((c) => `${c.fields.tool || c.name}`))
    const decisions = spec.workflows.flatMap((w) => w.decisions.map((d) => d.block.name))
    return [
      {
        title: 'Understanding the application',
        lines: [spec.purpose, spec.audience ? `Built for ${spec.audience}` : `${spec.counts.blocks} blocks · ${spec.counts.connections} connections`],
      },
      { title: 'Creating the workflows', lines: spec.workflows.map((w) => `${w.name} — ${w.steps.length} steps`) },
      { title: 'Creating the pages', lines: pages.length ? pages : ['A results page'] },
      {
        title: 'Connecting the application',
        lines: [...outputs.map((o) => `Output: ${o}`), ...links.map((l) => `Connector: ${l}`), ...decisions.map((d) => `Rule: ${d}`)].slice(0, 6),
      },
      { title: 'Preparing the preview', lines: ['Loading realistic sample data', ...spec.notes.slice(0, 2)] },
    ]
  }, [spec, mode])
  const steps = useMemo(() => {
    if (!ai) return baseSteps.map((x) => ({ ...x, claude: false }))
    const claudeStep = {
      title: mode === 'update' ? 'Redesigning the changed parts with Claude' : 'Designing the app with Claude',
      lines: ['Reading your flowchart and instructions', 'Deciding what each step checks and produces', 'Creating realistic sample results'],
      claude: true,
    }
    const list = baseSteps.map((x) => ({ ...x, claude: false }))
    list.splice(list.length - 1, 0, claudeStep)
    return list
  }, [baseSteps, ai, mode])

  const [active, setActive] = useState(0)
  const [lineCount, setLineCount] = useState(0)

  useEffect(() => {
    if (active >= steps.length) {
      const t = setTimeout(onDone, 450)
      return () => clearTimeout(t)
    }
    const total = Math.max(steps[active].lines.length, 1)
    if (lineCount < total) {
      const t = setTimeout(() => setLineCount((c) => c + 1), steps[active].claude ? 700 : 260)
      return () => clearTimeout(t)
    }
    if (steps[active].claude && pending) return
    const t = setTimeout(() => {
      setActive((a) => a + 1)
      setLineCount(0)
    }, 380)
    return () => clearTimeout(t)
  }, [active, lineCount, steps, onDone, pending])

  const pct = Math.min(100, Math.round(((active + (lineCount / Math.max(steps[active]?.lines.length ?? 1, 1)) * 0.9) / steps.length) * 100))

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-6 backdrop-blur-sm">
      <div className="w-full max-w-[560px] animate-fade-in overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="relative overflow-hidden bg-gradient-to-br from-indigo-600 via-indigo-600 to-violet-600 px-7 pb-6 pt-6 text-white">
          <div className="absolute -right-10 -top-16 h-48 w-48 rounded-full bg-white/10 blur-2xl" />
          <div className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[.12em] text-indigo-100">
            <Sparkles size={14} /> {mode === 'update' ? `Updating to version ${spec.version}` : mode === 'rebuild' ? 'Rebuilding your app from scratch' : 'Building your app'}
          </div>
          <div className="mt-1.5 text-[22px] font-semibold tracking-tight">{spec.name}</div>
          <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-white/20">
            <div className="h-full rounded-full bg-white transition-all duration-300" style={{ width: `${active >= steps.length ? 100 : pct}%` }} />
          </div>
        </div>
        <ol className="space-y-1 px-7 py-5">
          {steps.map((s, i) => {
            const state = i < active ? 'done' : i === active ? 'active' : 'todo'
            return (
              <li key={s.title} className="py-1.5">
                <div className="flex items-center gap-3">
                  <span
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold transition ${state === 'done' ? 'bg-green-500 text-white' : state === 'active' ? 'bg-indigo-100 text-indigo-600' : 'bg-slate-100 text-slate-400'}`}
                  >
                    {state === 'done' ? <Check size={13} strokeWidth={3} /> : state === 'active' ? <Loader2 size={13} className="animate-spin" /> : i + 1}
                  </span>
                  <span className={`text-[14px] font-medium ${state === 'todo' ? 'text-slate-400' : 'text-slate-800'}`}>{s.title}</span>
                </div>
                {state !== 'todo' && (
                  <ul className="ml-9 mt-1 space-y-0.5">
                    {s.lines.slice(0, state === 'active' ? lineCount : s.lines.length).map((l, j) => (
                      <li key={j} className="animate-fade-in truncate text-[12.5px] text-slate-500">
                        {l}
                      </li>
                    ))}
                    {s.claude && state === 'active' && pending && lineCount >= s.lines.length && (
                      <li className="flex items-center gap-1.5 text-[12.5px] font-medium text-indigo-600">
                        <Loader2 size={12} className="animate-spin" /> Waiting for Claude. This usually takes 20 to 60 seconds.
                      </li>
                    )}
                  </ul>
                )}
              </li>
            )
          })}
        </ol>
      </div>
    </div>
  )
}
