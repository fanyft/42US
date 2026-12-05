import { Check, Loader2 } from 'lucide-react'
import type { StepTrace } from '../build/steps'

const fmt = (n?: number) => (n === undefined ? '' : n.toLocaleString('en-US', { maximumFractionDigits: 4 }))

/** Each step of a step-by-step run: live while it runs, then what it found. */
export function StepList({ steps, accent, now }: { steps: StepTrace[]; accent: string; now?: number }) {
  return (
    <ol className="mt-1.5 space-y-2">
      {steps.map((t) => (
        <li key={t.blockId} className="rounded-xl border border-slate-200 bg-white px-3 py-2">
          <div className="flex items-center gap-2">
            <span
              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] ${t.status === 'done' ? 'bg-green-500 text-white' : t.status === 'running' ? 'text-white' : t.status === 'error' ? 'bg-amber-100 text-amber-700' : 'bg-slate-100 text-slate-400'}`}
              style={t.status === 'running' ? { background: accent } : undefined}
            >
              {t.status === 'done' ? <Check size={11} strokeWidth={3} /> : t.status === 'running' ? <Loader2 size={11} className="animate-spin" /> : t.status === 'error' ? '!' : t.status === 'skipped' ? '–' : '·'}
            </span>
            <span className={`min-w-0 flex-1 truncate text-[12.5px] font-medium ${t.status === 'skipped' || t.status === 'waiting' ? 'text-slate-400' : 'text-slate-800'}`}>
              {t.type === 'decision' ? 'Decision: ' : ''}
              {t.name}
            </span>
            <span className="shrink-0 text-[11px] text-slate-400">
              {t.status === 'running' && t.startedAt && now ? `${Math.max(0, Math.round((now - t.startedAt) / 1000))}s` : t.ms !== undefined ? `${Math.round(t.ms / 1000)}s` : ''}
            </span>
          </div>
          {t.skills.length > 0 && (
            <div className="mt-1 flex flex-wrap gap-1 pl-7">
              {t.skills.map((k) => (
                <span key={k.name} className="rounded-md bg-violet-50 px-1.5 py-0.5 text-[10.5px] font-medium text-violet-700">
                  Skill: {k.name} v{k.version}
                </span>
              ))}
            </div>
          )}
          {(t.summary || t.path || t.error || t.skippedBecause) && (
            <div className="mt-1 pl-7 text-[11.5px] leading-relaxed text-slate-500">
              {t.status === 'skipped' && <>Didn’t run: {t.skippedBecause}.</>}
              {t.error && <span className="text-amber-700">Couldn’t run: {t.error.replace(/\.$/, '')}.</span>}
              {t.path && (
                <>
                  <b className="font-medium text-slate-700">{t.path}</b>
                  {t.reason ? ` — ${t.reason}` : ''}
                  {t.byRule && <span className="ml-1 rounded bg-slate-100 px-1 py-px text-[10.5px] font-medium text-slate-600">judged by its rule, no Claude request</span>}
                </>
              )}
              {!t.path && t.summary && (
                <>
                  {t.summary}
                  {t.items !== undefined && t.items > 0 ? ` (${t.items} result${t.items === 1 ? '' : 's'})` : ''}
                </>
              )}
              {t.replaces && t.replaces.length > 0 && <> Revised the earlier results.</>}
            </div>
          )}
          {t.calcs && t.calcs.length > 0 && (
            <div className="mt-1 pl-7 text-[11px] text-slate-500">
              {t.calcs.filter((c) => c.mismatch || c.error).length === 0 ? (
                <>
                  {t.calcs.length} calculation{t.calcs.length === 1 ? '' : 's'} checked exactly by the app.
                </>
              ) : (
                t.calcs
                  .filter((c) => c.mismatch || c.error)
                  .map((c) => (
                    <div key={c.label} className="text-amber-700">
                      {c.label}: {c.error ? `formula couldn’t be worked out (${c.error})` : `Claude said ${c.claimed}, the exact result is ${fmt(c.result)}; the app used ${fmt(c.result)}`}
                    </div>
                  ))
              )}
            </div>
          )}
        </li>
      ))}
    </ol>
  )
}

/** Shows what a run is really doing: reading files, waiting for Claude, and what came back. */
