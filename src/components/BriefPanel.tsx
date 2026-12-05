import { useEffect, useState } from 'react'
import { AlertTriangle, BookOpen, Check, CheckCircle2, Gavel, Loader2, MessageSquareReply, Plus, RefreshCw, ThumbsDown, X } from 'lucide-react'
import { AutoTextarea } from './ui'
import type { BriefStatus, DecisionEntry, DecisionKind, Knowledge } from '../lib/knowledge'

interface Props {
  statuses: BriefStatus[]
  knowledge: Knowledge
  canAI: boolean
  /** Workflow ids being refreshed ('all' for every one) */
  refreshing: string[] | null
  error?: string | null
  onRefresh: (workflowIds?: string[]) => void
  onCorrect: (workflowId: string, text: string) => void
  onRemoveDecision: (id: string) => void
  onAddRule: (text: string) => void
  onFocusWorkflow: (workflowId: string) => void
}

const KIND: Record<DecisionKind, { label: string; cls: string; Icon: typeof Check }> = {
  answer: { label: 'Answer', cls: 'bg-indigo-50 text-indigo-700', Icon: MessageSquareReply },
  rule: { label: 'Rule', cls: 'bg-violet-50 text-violet-700', Icon: Gavel },
  accepted: { label: 'Accepted', cls: 'bg-green-50 text-green-700', Icon: Check },
  rejected: { label: 'Turned down', cls: 'bg-slate-100 text-slate-600', Icon: ThumbsDown },
}

/** "What Claude understands": the saved brief of each workflow and the decision log. Every AI feature reads both. */
export default function BriefPanel(p: Props) {
  const busyAll = p.refreshing?.includes('all')
  const staleOrMissing = p.statuses.filter((s) => s.state !== 'current')
  return (
    <div className="animate-fade-in space-y-5 p-4">
      <div>
        <div className="flex items-center gap-2">
          <BookOpen size={16} className="text-indigo-600" />
          <h2 className="flex-1 text-[14px] font-semibold text-slate-900">What Claude understands</h2>
          {p.canAI && p.statuses.length > 0 && staleOrMissing.length > 0 && (
            <button
              disabled={!!p.refreshing}
              onClick={() => p.onRefresh(staleOrMissing.map((s) => s.workflow.id))}
              className="flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11.5px] font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
            >
              {busyAll ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} Update {staleOrMissing.length === p.statuses.length ? 'all' : `${staleOrMissing.length} out of date`}
            </button>
          )}
        </div>
        <p className="mt-1 text-[12px] leading-relaxed text-slate-500">
          Claude’s brief of each workflow and the decisions you’ve made. “Improve with AI”, the assistant and every build read this, so the AI sees the whole picture. Correct anything that’s wrong.
        </p>
      </div>
      {p.error && (
        <p className="flex gap-2 rounded-xl bg-amber-50 px-3 py-2 text-[12px] text-amber-900">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" /> {p.error}
        </p>
      )}

      {p.statuses.length === 0 && <p className="rounded-xl bg-slate-50 px-3 py-3 text-[12.5px] text-slate-500">Add blocks to the canvas first. Claude writes a brief for each workflow when you build the app.</p>}
      {p.statuses.map((s) => (
        <WorkflowCard key={s.workflow.id} s={s} {...p} busy={!!p.refreshing && (p.refreshing.includes(s.workflow.id) || !!busyAll)} />
      ))}

      <DecisionLog decisions={p.knowledge.decisions} onRemove={p.onRemoveDecision} onAdd={p.onAddRule} />
    </div>
  )
}

function WorkflowCard({ s, canAI, busy, refreshing, onRefresh, onCorrect, onFocusWorkflow }: Props & { s: BriefStatus; busy: boolean }) {
  const b = s.brief
  const [corr, setCorr] = useState(b?.corrections ?? '')
  useEffect(() => setCorr(b?.corrections ?? ''), [b?.corrections])
  const changes = [
    s.changed.length && `${s.changed.join(', ')} changed`,
    s.added.length && `${s.added.join(', ')} added`,
    s.removed.length && `${s.removed.join(', ')} removed`,
    s.linksChanged && 'connections changed',
  ].filter(Boolean) as string[]
  return (
    <section className="rounded-2xl border border-slate-200 bg-white">
      <div className="flex items-center gap-2 border-b border-slate-100 px-3.5 py-2.5">
        <button onClick={() => onFocusWorkflow(s.workflow.id)} className="min-w-0 flex-1 truncate text-left text-[13px] font-semibold text-slate-800 hover:underline">
          {s.workflow.name}
        </button>
        {s.state === 'current' && (
          <span className="flex shrink-0 items-center gap-1 text-[11px] font-medium text-green-700">
            <CheckCircle2 size={12} /> Up to date
          </span>
        )}
        {s.state === 'stale' && <span className="shrink-0 rounded-md bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800">Flowchart changed since</span>}
        {s.state === 'missing' && <span className="shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">Not written yet</span>}
      </div>
      <div className="space-y-2.5 px-3.5 py-3 text-[12.5px] leading-relaxed text-slate-700">
        {s.state === 'stale' && (
          <p className="text-[12px] text-amber-800">
            {changes.join('; ')}. The AI is told about these edits and trusts the flowchart for them{canAI ? '; update the brief to have Claude re-read the workflow' : ''}.
          </p>
        )}
        {!b ? (
          <p className="text-slate-500">{canAI ? 'Claude writes this when you build the app, or now:' : 'Claude writes this when you build the app with Claude connected.'}</p>
        ) : (
          <>
            <p>
              <b className="font-semibold text-slate-900">Goal:</b> {b.goal || '(not stated)'}
            </p>
            {b.inputs.length > 0 && <List title="Comes in" items={b.inputs} />}
            {b.steps.length > 0 && <List title="Steps" items={b.steps.map((x) => `**${x.block}**: ${x.does}${x.produces ? ` → ${x.produces}` : ''}`)} />}
            {b.decisions.length > 0 && <List title="Decisions" items={b.decisions.map((x) => `**${x.block}**: ${x.condition}${x.paths.length ? ` (${x.paths.join('; ')})` : ''}`)} />}
            {b.outputs.length > 0 && <List title="Outputs" items={b.outputs.map((x) => `**${x.block}**: ${x.contents}`)} />}
            {b.gaps.length > 0 && <List title="Gaps Claude sees" items={b.gaps} tone="amber" />}
            {b.assumptions.length > 0 && <List title="Assumptions" items={b.assumptions} />}
            <div>
              <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Your corrections</div>
              <AutoTextarea
                minRows={1}
                value={corr}
                onChange={(e) => setCorr(e.target.value)}
                onBlur={() => corr !== (b.corrections ?? '') && onCorrect(s.workflow.id, corr)}
                placeholder="e.g. The GL detail is a CSV export, not Excel. Materiality is set per client."
              />
              {corr !== (b.corrections ?? '') && (
                <button onClick={() => onCorrect(s.workflow.id, corr)} className="mt-1 text-[11.5px] font-medium text-indigo-700 hover:underline">
                  Save correction
                </button>
              )}
            </div>
            <div className="text-[11px] text-slate-400">Written {new Date(b.writtenAt).toLocaleString()}</div>
          </>
        )}
        {canAI && s.state !== 'current' && (
          <button
            disabled={!!refreshing}
            onClick={() => onRefresh([s.workflow.id])}
            className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
          >
            {busy ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
            {busy ? 'Claude is reading the workflow…' : b ? 'Update the brief' : 'Write the brief'}
          </button>
        )}
      </div>
    </section>
  )
}

function List({ title, items, tone }: { title: string; items: string[]; tone?: 'amber' }) {
  const md = (t: string) => t.split(/\*\*(.+?)\*\*/g).map((x, i) => (i % 2 ? <b key={i} className="font-medium text-slate-900">{x}</b> : x))
  return (
    <div>
      <div className={`mb-0.5 text-[11px] font-semibold uppercase tracking-wide ${tone === 'amber' ? 'text-amber-700' : 'text-slate-400'}`}>{title}</div>
      <ul className="space-y-0.5">
        {items.map((t, i) => (
          <li key={i} className={`flex gap-1.5 ${tone === 'amber' ? 'text-amber-900' : ''}`}>
            <span className="text-slate-300">•</span>
            <span>{md(t)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function DecisionLog({ decisions, onRemove, onAdd }: { decisions: DecisionEntry[]; onRemove: (id: string) => void; onAdd: (t: string) => void }) {
  const [rule, setRule] = useState('')
  const [all, setAll] = useState(false)
  const shown = all ? [...decisions].reverse() : [...decisions].reverse().slice(0, 12)
  const add = () => {
    if (!rule.trim()) return
    onAdd(rule.trim())
    setRule('')
  }
  return (
    <section>
      <div className="mb-1 flex items-center gap-2">
        <Gavel size={15} className="text-indigo-600" />
        <h2 className="flex-1 text-[14px] font-semibold text-slate-900">Decision log</h2>
        <span className="text-[11px] text-slate-400">{decisions.length} entr{decisions.length === 1 ? 'y' : 'ies'}</span>
      </div>
      <p className="mb-2 text-[12px] leading-relaxed text-slate-500">
        Answers and rules are settled: Claude follows them and won’t ask again. Changes you turned down won’t be suggested again unless you ask. Remove an entry to reopen it.
      </p>
      <div className="mb-2 flex gap-1.5">
        <input
          value={rule}
          onChange={(e) => setRule(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && add()}
          placeholder="Add a rule, e.g. Materiality is $1,000 for every client"
          className="min-w-0 flex-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[12.5px] focus:border-indigo-400 focus:outline-none"
        />
        <button onClick={add} disabled={!rule.trim()} aria-label="Add rule" className="flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 text-[12px] font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">
          <Plus size={13} /> Add
        </button>
      </div>
      {decisions.length === 0 ? (
        <p className="rounded-xl bg-slate-50 px-3 py-2.5 text-[12px] text-slate-500">Nothing yet. Your answers to Claude’s questions and the suggestions you accept or turn down are recorded here.</p>
      ) : (
        <ul className="space-y-1.5">
          {shown.map((d) => {
            const k = KIND[d.kind]
            return (
              <li key={d.id} className="group flex items-start gap-2 rounded-xl border border-slate-100 bg-white px-2.5 py-2">
                <span className={`mt-px flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold ${k.cls}`}>
                  <k.Icon size={11} /> {k.label}
                </span>
                <div className="min-w-0 flex-1 text-[12px] leading-snug text-slate-700">
                  {d.text}
                  {d.detail && <div className="mt-0.5 text-[11px] text-slate-400">{d.detail}</div>}
                </div>
                <button onClick={() => onRemove(d.id)} title="Remove from the log" aria-label="Remove from the log" className="shrink-0 rounded p-0.5 text-slate-300 hover:text-red-600 group-hover:text-slate-400">
                  <X size={13} />
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {decisions.length > 12 && (
        <button onClick={() => setAll((x) => !x)} className="mt-1.5 text-[11.5px] font-medium text-indigo-700 hover:underline">
          {all ? 'Show recent' : `Show all ${decisions.length}`}
        </button>
      )}
    </section>
  )
}
