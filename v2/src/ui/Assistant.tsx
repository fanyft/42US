import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Check, Loader2, MessageSquare, Minus, Plus, Send, Sparkles, Trash2, Wand2, Workflow, X } from 'lucide-react'
import type { Change, ChatMessage, Project, Run } from '../model'
import { applyChanges, askAssistant, describeChange, seenText } from '../build/assistant'
import { diffLines, uid } from '../lib/util'
import { Markdown } from './Values'

/**
 * The assistant beside the flowchart: list what's wrong, get proposed changes,
 * apply them (and build) or not.
 */

const sentences = (s: string) => s.replace(/\s+/g, ' ').trim().split(/(?<=[.!?;:])\s+/).filter(Boolean)

function ChangeCard({ project, c, names, on, onToggle }: { project: Project; c: Change; names: Map<string, string>; on?: boolean; onToggle?: () => void }) {
  const [open, setOpen] = useState(false)
  const block = c.block ? project.blocks.find((b) => b.id === c.block) : undefined
  const text = describeChange(project, c, names)
  const Icon = c.op === 'add' ? Plus : c.op === 'remove' ? Minus : c.op === 'connect' || c.op === 'disconnect' ? ArrowRight : Wand2
  const hasWords = (c.op === 'edit' && (c.words !== undefined || c.view !== undefined)) || (c.op === 'add' && !!c.words) || c.op === 'app'
  return (
    <li className={`rounded-xl bg-white p-2.5 ring-1 ring-slate-200 ${on === false ? 'opacity-50' : ''}`} data-testid="change">
      <div className="flex items-start gap-2">
        {onToggle && <input type="checkbox" checked={on !== false} onChange={onToggle} className="mt-1 shrink-0" title="Include this change" data-testid="change-toggle" />}
        <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md ${c.op === 'remove' ? 'bg-rose-50 text-rose-600' : c.op === 'add' ? 'bg-emerald-50 text-emerald-600' : 'bg-indigo-50 text-indigo-600'}`}><Icon size={12} /></span>
        <div className="min-w-0 flex-1">
          <div className="text-[12.5px] font-medium text-slate-800">{text}</div>
          {c.why && <div className="text-[11.5px] text-slate-500">{c.why}</div>}
          {hasWords && <button onClick={() => setOpen(!open)} className="mt-1 text-[11.5px] font-medium text-indigo-600 hover:underline">{open ? 'Hide' : 'See'} the words</button>}
          {open && c.op === 'edit' && c.words !== undefined && (
            <div className="mt-1.5 space-y-0.5 rounded-lg bg-slate-50 p-2 text-[11.5px] leading-relaxed">
              {diffLines(sentences(block?.words ?? ''), sentences(c.words)).map((d, i) => <div key={i} className={d.kind === 'add' ? 'text-emerald-700' : d.kind === 'del' ? 'text-rose-600 line-through' : 'text-slate-600'}>{d.kind === 'add' ? '+ ' : d.kind === 'del' ? '− ' : ''}{d.text}</div>)}
            </div>
          )}
          {open && c.op === 'edit' && c.view !== undefined && <div className="mt-1.5 rounded-lg bg-slate-50 p-2 text-[11.5px] text-slate-600"><b>What people see:</b> {c.view || '(nothing in particular)'}</div>}
          {open && c.op === 'add' && <div className="mt-1.5 rounded-lg bg-slate-50 p-2 text-[11.5px] leading-relaxed text-slate-600">{c.words}{c.view && <><br /><b>What people see:</b> {c.view}</>}</div>}
          {open && c.op === 'app' && <div className="mt-1.5 rounded-lg bg-slate-50 p-2 text-[11.5px] text-slate-600">{c.text}</div>}
        </div>
      </div>
    </li>
  )
}

function Message({ project, m, busy, onApply, onDiscard, onFeedback, onAnswer, onShow }: { project: Project; m: ChatMessage; busy: boolean; onApply: (build: boolean, only: number[]) => void; onDiscard: () => void; onFeedback: (text: string) => void; onAnswer: (text: string) => void; onShow?: () => void }) {
  const [off, setOff] = useState<Set<number>>(new Set())
  const [feedback, setFeedback] = useState('')
  const [answers, setAnswers] = useState<string[]>([])
  if (m.role === 'you') return <div className="ml-8">{m.about && <div className="mb-1 text-right text-[11px] text-slate-400">About {m.about}</div>}<div className="whitespace-pre-wrap rounded-2xl rounded-br-md bg-indigo-600 px-3 py-2 text-[13px] leading-relaxed text-white">{m.text}</div></div>
  const names = new Map<string, string>()
  const open = m.status === 'proposed'
  const chosen = (m.changes ?? []).map((_, i) => i).filter((i) => !off.has(i))
  const answered = (m.questions ?? []).map((q, i) => (answers[i]?.trim() ? `${q}\n→ ${answers[i].trim()}` : '')).filter(Boolean)
  return (
    <div className="mr-2 space-y-2" data-testid="reply">
      <div className="rounded-2xl rounded-bl-md bg-slate-100 px-3 py-2 text-[13px] leading-relaxed text-slate-800"><Markdown text={m.text || (m.changes?.length ? 'Here’s what I’d change.' : '…')} /></div>
      {m.questions?.length ? (
        <div className="space-y-2 rounded-xl bg-amber-50 p-2.5 text-[12.5px] text-amber-900 ring-1 ring-amber-200">
          {m.questions.map((q, i) => (
            <div key={i}>
              <div>❓ {q}</div>
              {!busy && <input value={answers[i] ?? ''} onChange={(e) => { const a = [...answers]; a[i] = e.target.value; setAnswers(a) }} onKeyDown={(e) => { if (e.key === 'Enter' && answered.length) { onAnswer(answered.join('\n\n')); setAnswers([]) } }} placeholder="Your answer" className="mt-1 w-full rounded-lg border border-amber-200 bg-white px-2 py-1 text-[12.5px] text-slate-800 outline-none focus:border-amber-400" data-testid="answer" />}
            </div>
          ))}
          {answered.length > 0 && !busy && <button onClick={() => { onAnswer(answered.join('\n\n')); setAnswers([]) }} className="rounded-lg bg-amber-600 px-2.5 py-1 text-[12px] font-semibold text-white hover:bg-amber-700" data-testid="send-answers">Send {answered.length === 1 ? 'answer' : 'answers'}</button>}
        </div>
      ) : null}
      {m.changes?.length ? (
        <div className={`rounded-2xl p-2.5 ring-1 ${m.status === 'applied' ? 'bg-emerald-50/60 ring-emerald-200' : m.status === 'discarded' || m.status === 'revised' ? 'bg-slate-50 opacity-70 ring-slate-200' : 'bg-indigo-50/50 ring-indigo-200'}`}>
          <div className="mb-2 px-0.5 text-[11.5px] font-semibold uppercase tracking-wide text-slate-500">{m.changes.length} change{m.changes.length === 1 ? '' : 's'} {m.status === 'applied' ? '· applied' : m.status === 'discarded' ? '· not applied' : m.status === 'revised' ? '· replaced by a revised proposal' : 'proposed'}</div>
          {m.status === 'applied' && m.outcome ? (
            <>
              <ul className="space-y-1 text-[12px]">{m.outcome.map((o, i) => <li key={i} className={o.startsWith('Couldn’t') ? 'text-rose-700' : o.startsWith('Left out') ? 'text-slate-500' : 'text-emerald-800'}>{o.startsWith('Couldn’t') ? '✗' : o.startsWith('Left out') ? '–' : '✓'} {o}</li>)}</ul>
              {onShow && project.blocks.some((b) => b.changed) && <button onClick={onShow} className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1 text-[12px] font-semibold text-violet-700 ring-1 ring-violet-200 hover:bg-violet-50" data-testid="show-changes"><Workflow size={13} /> Show in the flowchart</button>}
            </>
          ) : (
            <ul className="space-y-1.5">{m.changes.map((c, i) => <ChangeCard key={i} project={project} c={c} names={names} on={!off.has(i)} onToggle={open ? () => { const n = new Set(off); if (n.has(i)) n.delete(i); else n.add(i); setOff(n) } : undefined} />)}</ul>
          )}
          {open && (
            <>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                <button disabled={busy || !chosen.length} onClick={() => onApply(true, chosen)} className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[12.5px] font-semibold text-white hover:bg-indigo-700 disabled:opacity-40" data-testid="apply-build"><Wand2 size={13} /> Apply{off.size ? ` ${chosen.length}` : ''} and build</button>
                <button disabled={busy || !chosen.length} onClick={() => onApply(false, chosen)} className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-[12.5px] font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 disabled:opacity-40" data-testid="apply"><Check size={13} /> Apply{off.size ? ` ${chosen.length}` : ''}</button>
                <button disabled={busy} onClick={onDiscard} className="rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium text-slate-500 hover:bg-white">Not now</button>
              </div>
              <div className="mt-2.5 border-t border-indigo-100 pt-2.5">
                <div className="mb-1 text-[11.5px] font-medium text-slate-600">Not quite right? Tell Claude what to change in this proposal</div>
                <div className="flex items-end gap-1.5">
                  <textarea value={feedback} onChange={(e) => setFeedback(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && feedback.trim() && !busy) { e.preventDefault(); onFeedback(feedback.trim()); setFeedback('') } }} placeholder="e.g. Keep the first change, but make the threshold $1,000, and don’t add a new block" className="min-h-[52px] flex-1 resize-none rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12.5px] outline-none focus:border-indigo-400" data-testid="feedback" />
                  <button disabled={busy || !feedback.trim()} onClick={() => { onFeedback(feedback.trim()); setFeedback('') }} className="rounded-lg bg-white p-2 text-indigo-600 ring-1 ring-indigo-200 hover:bg-indigo-50 disabled:opacity-40" title="Revise the proposal" data-testid="send-feedback"><Send size={14} /></button>
                </div>
              </div>
            </>
          )}
        </div>
      ) : null}
    </div>
  )
}

export interface Looking { run: Run; screen?: string }

export default function Assistant({ project, getProject, setProject, onApplied, onClose, building, looking, onForget, top = 52, onShow }: { project: Project; getProject: () => Project; setProject: (p: Project) => void; onApplied: (p: Project, build: boolean) => void; onClose: () => void; building: boolean; looking?: Looking; onForget?: () => void; top?: number; onShow?: () => void }) {
  const [text, setText] = useState('')
  const [thinking, setThinking] = useState(false)
  const [error, setError] = useState<string>()
  const abort = useRef<AbortController>(undefined)
  const end = useRef<HTMLDivElement>(null)
  const chat = project.chat ?? []
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [chat.length, thinking])
  const missed = project.app?.samples?.check?.results.filter((r) => !r.caught) ?? []

  const send = async (msg: string, revising?: ChatMessage) => {
    if (!msg.trim() || thinking) return
    setError(undefined)
    const about = looking && !revising ? `${looking.run.name}${looking.screen ? ` · ${looking.screen}` : ''}` : undefined
    const mine: ChatMessage = { id: uid('m'), role: 'you', text: msg.trim(), at: Date.now(), ...(about ? { about } : {}) }
    const p0 = getProject()
    const history = p0.chat ?? []
    // Feedback on a proposal replaces it with a revised one; an open proposal left alone stays open
    setProject({ ...p0, chat: [...history.map((x) => (revising && x.id === revising.id ? { ...x, status: 'revised' as const } : x)), mine].slice(-40) })
    setText('')
    setThinking(true)
    abort.current = new AbortController()
    try {
      const seen = looking && !revising ? await seenText(getProject(), looking.run, looking.screen) : undefined
      const r = await askAssistant(getProject(), mine.text, history, abort.current.signal, revising, seen)
      const reply: ChatMessage = { id: uid('m'), role: 'claude', text: r.text, at: Date.now(), ...(r.changes.length ? { changes: r.changes, status: 'proposed' as const } : {}), ...(r.questions.length ? { questions: r.questions } : {}) }
      const p = getProject()
      setProject({ ...p, chat: [...(p.chat ?? []), reply].slice(-40) })
    } catch (e) {
      if (!abort.current.signal.aborted) setError((e as Error).message)
      // Nothing came back: the proposal is still there to apply or give feedback on
      if (revising) { const p = getProject(); setProject({ ...p, chat: (p.chat ?? []).map((x) => (x.id === revising.id ? { ...x, status: 'proposed' as const } : x)) }) }
    }
    setThinking(false)
  }

  const decide = (m: ChatMessage, apply: boolean, build: boolean, only?: number[]) => {
    const p = getProject()
    if (!apply) { setProject({ ...p, chat: (p.chat ?? []).map((x) => (x.id === m.id ? { ...x, status: 'discarded' as const } : x)) }); return }
    const all = m.changes ?? []
    const pick = only ?? all.map((_, i) => i)
    const r = applyChanges(p, all.filter((_, i) => pick.includes(i)))
    const names = new Map<string, string>()
    const left = all.map((c, i) => ({ c, i, d: describeChange(p, c, names) })).filter((x) => !pick.includes(x.i)).map((x) => `Left out: ${x.d}`)
    const outcome = [...r.done, ...r.skipped.map((s) => `Couldn’t: ${s}`), ...left]
    const next: Project = { ...r.project, chat: (r.project.chat ?? []).map((x) => (x.id === m.id ? { ...x, status: 'applied' as const, outcome } : x)) }
    onApplied(next, build && r.done.length > 0)
  }

  const lastApplied = [...chat].reverse().find((m) => m.status === 'applied')?.id
  return (
    <aside className="fixed right-0 z-40 flex w-full flex-col rounded-bl-2xl border-b border-l border-slate-200 bg-white shadow-pop sm:w-[420px]" style={{ top, maxHeight: `calc(100vh - ${top}px)` }} data-testid="assistant-panel">
      <header className="flex items-center gap-2 border-b border-slate-100 px-4 py-3">
        <Sparkles size={16} className="text-indigo-600" />
        <span className="text-[14px] font-semibold text-slate-900">Assistant</span>
        <span className="ml-auto flex items-center gap-1">
          {chat.length > 0 && <button onClick={() => { if (confirm('Clear the conversation?')) setProject({ ...getProject(), chat: [] }) }} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100" title="Clear the conversation"><Trash2 size={14} /></button>}
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100" title="Close"><X size={16} /></button>
        </span>
      </header>
      <div className="min-h-0 shrink space-y-3 overflow-auto p-4">
        {!chat.length && (
          <div className="rounded-2xl bg-slate-50 p-4 text-[12.5px] leading-relaxed text-slate-600">
            <MessageSquare size={18} className="mb-2 text-slate-400" />
            Write what’s wrong or what you want, as many points as you like — about the flowchart, or about what you saw when you tried the app. Claude proposes changes — new blocks, rewritten words, arrows, what screens show — and you decide whether to apply them.
            <div className="mt-3 flex flex-wrap gap-1.5">
              <button onClick={() => void send('Review the flowchart against the procedure and audit practice. What is missing or weak? Propose fixes.')} className="rounded-lg bg-white px-2.5 py-1 text-[12px] font-medium text-slate-700 ring-1 ring-slate-200 hover:ring-indigo-300">Check my flowchart for gaps</button>
            </div>
          </div>
        )}
        {chat.map((m) => <Message key={m.id} project={project} m={m} busy={thinking || building} onApply={(build, only) => decide(m, true, build, only)} onDiscard={() => decide(m, false, false)} onFeedback={(t) => void send(t, m)} onAnswer={(t) => void send(t)} onShow={m.id === lastApplied ? onShow : undefined} />)}
        {thinking && <div className="flex items-center gap-2 text-[12.5px] text-slate-500"><Loader2 size={14} className="animate-spin" /> Thinking about your flowchart… <button onClick={() => abort.current?.abort()} className="text-slate-400 hover:underline">Stop</button></div>}
        {error && <div className="rounded-xl bg-rose-50 px-3 py-2 text-[12.5px] text-rose-800 ring-1 ring-rose-200">{error}</div>}
        <div ref={end} />
      </div>
      <div className="shrink-0 border-t border-slate-100 p-3">
        <div className="mb-1.5 text-[11.5px] font-semibold uppercase tracking-[.06em] text-slate-500">Your feedback</div>
        {looking && (
          <div className="mb-2 flex items-center gap-1.5 rounded-lg bg-sky-50 px-2.5 py-1.5 text-[12px] text-sky-900 ring-1 ring-sky-200" data-testid="looking">
            <span className="min-w-0 flex-1">Claude will see <b>{looking.run.name}</b>{looking.screen ? <> on the <b>{looking.screen}</b> screen</> : null}: what each step produced{looking.run.test ? ' and what the sample check found' : ''}.</span>
            {onForget && <button onClick={onForget} className="shrink-0 rounded p-0.5 text-sky-700 hover:bg-sky-100" title="Don’t include the run"><X size={12} /></button>}
          </div>
        )}
        {missed.length > 0 && !thinking && (
          <button onClick={() => void send(`The sample run missed these planted problems:\n${missed.map((m) => `- ${m.problem}`).join('\n')}\nChange the flowchart so it catches them.`)} className="mb-2 w-full rounded-lg bg-amber-50 px-2.5 py-1.5 text-left text-[12px] font-medium text-amber-900 ring-1 ring-amber-200 hover:bg-amber-100" data-testid="fix-missed">
            Fix what the sample run missed ({missed.length})
          </button>
        )}
        <div className="flex items-end gap-2">
          <textarea value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(text) } }} placeholder={looking ? 'What should change, from what you saw? e.g.\n1. S-05 has a late fee and should be an exception\n2. Show the invoice next to the review table\n(Enter sends; Shift+Enter for a new line)' : 'List the issues or ask anything, e.g.\n1. Also check the invoice date is in the period\n2. Exceptions over $500 need a manager’s review\n(Enter sends; Shift+Enter for a new line)'} className="min-h-[76px] flex-1 resize-none rounded-xl border border-slate-200 px-3 py-2 text-[13px] leading-relaxed outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100" data-testid="assistant-input" />
          <button onClick={() => void send(text)} disabled={!text.trim() || thinking} className="rounded-xl bg-indigo-600 p-2.5 text-white hover:bg-indigo-700 disabled:opacity-40" title="Send (Enter; Shift+Enter for a new line)" data-testid="assistant-send"><Send size={16} /></button>
        </div>
      </div>
    </aside>
  )
}
