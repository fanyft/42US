import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Check, Loader2, MessageSquare, Minus, Plus, Send, Sparkles, Trash2, Wand2, X } from 'lucide-react'
import type { Change, ChatMessage, Project } from '../model'
import { applyChanges, askAssistant, describeChange } from '../build/assistant'
import { diffLines, uid } from '../lib/util'
import { Markdown } from './Values'

/**
 * The assistant beside the flowchart: list what's wrong, get proposed changes,
 * apply them (and build) or not.
 */

const sentences = (s: string) => s.replace(/\s+/g, ' ').trim().split(/(?<=[.!?;:])\s+/).filter(Boolean)

function ChangeCard({ project, c, names }: { project: Project; c: Change; names: Map<string, string> }) {
  const [open, setOpen] = useState(false)
  const block = c.block ? project.blocks.find((b) => b.id === c.block) : undefined
  const text = describeChange(project, c, names)
  const Icon = c.op === 'add' ? Plus : c.op === 'remove' ? Minus : c.op === 'connect' || c.op === 'disconnect' ? ArrowRight : Wand2
  const hasWords = (c.op === 'edit' && (c.words !== undefined || c.view !== undefined)) || (c.op === 'add' && !!c.words) || c.op === 'app'
  return (
    <li className="rounded-xl bg-white p-2.5 ring-1 ring-slate-200" data-testid="change">
      <div className="flex items-start gap-2">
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

function Message({ project, m, busy, onApply, onDiscard }: { project: Project; m: ChatMessage; busy: boolean; onApply: (build: boolean) => void; onDiscard: () => void }) {
  if (m.role === 'you') return <div className="ml-8 whitespace-pre-wrap rounded-2xl rounded-br-md bg-indigo-600 px-3 py-2 text-[13px] leading-relaxed text-white">{m.text}</div>
  const names = new Map<string, string>()
  return (
    <div className="mr-2 space-y-2" data-testid="reply">
      <div className="rounded-2xl rounded-bl-md bg-slate-100 px-3 py-2 text-[13px] leading-relaxed text-slate-800"><Markdown text={m.text || (m.changes?.length ? 'Here’s what I’d change.' : '…')} /></div>
      {m.questions?.length ? <ul className="space-y-1 rounded-xl bg-amber-50 p-2.5 text-[12.5px] text-amber-900 ring-1 ring-amber-200">{m.questions.map((q, i) => <li key={i}>❓ {q}</li>)}</ul> : null}
      {m.changes?.length ? (
        <div className={`rounded-2xl p-2.5 ring-1 ${m.status === 'applied' ? 'bg-emerald-50/60 ring-emerald-200' : m.status === 'discarded' ? 'bg-slate-50 opacity-70 ring-slate-200' : 'bg-indigo-50/50 ring-indigo-200'}`}>
          <div className="mb-2 px-0.5 text-[11.5px] font-semibold uppercase tracking-wide text-slate-500">{m.changes.length} change{m.changes.length === 1 ? '' : 's'} {m.status === 'applied' ? '· applied' : m.status === 'discarded' ? '· not applied' : 'proposed'}</div>
          {m.status === 'applied' && m.outcome ? (
            <ul className="space-y-1 text-[12px]">{m.outcome.map((o, i) => <li key={i} className={o.startsWith('Couldn’t') ? 'text-rose-700' : 'text-emerald-800'}>{o.startsWith('Couldn’t') ? '✗' : '✓'} {o}</li>)}</ul>
          ) : (
            <ul className="space-y-1.5">{m.changes.map((c, i) => <ChangeCard key={i} project={project} c={c} names={names} />)}</ul>
          )}
          {m.status === 'proposed' && (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              <button disabled={busy} onClick={() => onApply(true)} className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[12.5px] font-semibold text-white hover:bg-indigo-700 disabled:opacity-40" data-testid="apply-build"><Wand2 size={13} /> Apply and build</button>
              <button disabled={busy} onClick={() => onApply(false)} className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-[12.5px] font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 disabled:opacity-40" data-testid="apply"><Check size={13} /> Apply</button>
              <button disabled={busy} onClick={onDiscard} className="rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium text-slate-500 hover:bg-white">Not now</button>
            </div>
          )}
        </div>
      ) : null}
    </div>
  )
}

export default function Assistant({ project, getProject, setProject, onApplied, onClose, building }: { project: Project; getProject: () => Project; setProject: (p: Project) => void; onApplied: (p: Project, build: boolean) => void; onClose: () => void; building: boolean }) {
  const [text, setText] = useState('')
  const [thinking, setThinking] = useState(false)
  const [error, setError] = useState<string>()
  const abort = useRef<AbortController>(undefined)
  const end = useRef<HTMLDivElement>(null)
  const chat = project.chat ?? []
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [chat.length, thinking])
  const missed = project.app?.samples?.check?.results.filter((r) => !r.caught) ?? []

  const send = async (msg: string) => {
    if (!msg.trim() || thinking) return
    setError(undefined)
    const mine: ChatMessage = { id: uid('m'), role: 'you', text: msg.trim(), at: Date.now() }
    const p0 = getProject()
    const history = p0.chat ?? []
    setProject({ ...p0, chat: [...history, mine].slice(-40) })
    setText('')
    setThinking(true)
    abort.current = new AbortController()
    try {
      const r = await askAssistant(getProject(), mine.text, history, abort.current.signal)
      const reply: ChatMessage = { id: uid('m'), role: 'claude', text: r.text, at: Date.now(), ...(r.changes.length ? { changes: r.changes, status: 'proposed' as const } : {}), ...(r.questions.length ? { questions: r.questions } : {}) }
      const p = getProject()
      setProject({ ...p, chat: [...(p.chat ?? []), reply].slice(-40) })
    } catch (e) {
      if (!abort.current.signal.aborted) setError((e as Error).message)
    }
    setThinking(false)
  }

  const decide = (m: ChatMessage, apply: boolean, build: boolean) => {
    const p = getProject()
    if (!apply) { setProject({ ...p, chat: (p.chat ?? []).map((x) => (x.id === m.id ? { ...x, status: 'discarded' as const } : x)) }); return }
    const r = applyChanges(p, m.changes ?? [])
    const outcome = [...r.done, ...r.skipped.map((s) => `Couldn’t: ${s}`)]
    const next: Project = { ...r.project, chat: (r.project.chat ?? []).map((x) => (x.id === m.id ? { ...x, status: 'applied' as const, outcome } : x)) }
    onApplied(next, build && r.done.length > 0)
  }

  return (
    <aside className="fixed bottom-0 right-0 top-[52px] z-40 flex w-full flex-col border-l border-slate-200 bg-white shadow-pop sm:w-[420px]" data-testid="assistant-panel">
      <header className="flex items-center gap-2 border-b border-slate-100 px-4 py-3">
        <Sparkles size={16} className="text-indigo-600" />
        <span className="text-[14px] font-semibold text-slate-900">Assistant</span>
        <span className="ml-auto flex items-center gap-1">
          {chat.length > 0 && <button onClick={() => { if (confirm('Clear the conversation?')) setProject({ ...getProject(), chat: [] }) }} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100" title="Clear the conversation"><Trash2 size={14} /></button>}
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100" title="Close"><X size={16} /></button>
        </span>
      </header>
      <div className="min-h-0 flex-1 space-y-3 overflow-auto p-4">
        {!chat.length && (
          <div className="rounded-2xl bg-slate-50 p-4 text-[12.5px] leading-relaxed text-slate-600">
            <MessageSquare size={18} className="mb-2 text-slate-400" />
            List what’s wrong or what you want, as many issues as you like. Claude proposes changes to the flowchart — new blocks, rewritten words, arrows, what screens show — and you decide whether to apply them.
            <div className="mt-3 flex flex-wrap gap-1.5">
              <button onClick={() => void send('Review the flowchart against the procedure and audit practice. What is missing or weak? Propose fixes.')} className="rounded-lg bg-white px-2.5 py-1 text-[12px] font-medium text-slate-700 ring-1 ring-slate-200 hover:ring-indigo-300">Check my flowchart for gaps</button>
            </div>
          </div>
        )}
        {chat.map((m) => <Message key={m.id} project={project} m={m} busy={thinking || building} onApply={(build) => decide(m, true, build)} onDiscard={() => decide(m, false, false)} />)}
        {thinking && <div className="flex items-center gap-2 text-[12.5px] text-slate-500"><Loader2 size={14} className="animate-spin" /> Thinking about your flowchart… <button onClick={() => abort.current?.abort()} className="text-slate-400 hover:underline">Stop</button></div>}
        {error && <div className="rounded-xl bg-rose-50 px-3 py-2 text-[12.5px] text-rose-800 ring-1 ring-rose-200">{error}</div>}
        <div ref={end} />
      </div>
      <div className="border-t border-slate-100 p-3">
        {missed.length > 0 && !thinking && (
          <button onClick={() => void send(`The sample run missed these planted problems:\n${missed.map((m) => `- ${m.problem}`).join('\n')}\nChange the flowchart so it catches them.`)} className="mb-2 w-full rounded-lg bg-amber-50 px-2.5 py-1.5 text-left text-[12px] font-medium text-amber-900 ring-1 ring-amber-200 hover:bg-amber-100" data-testid="fix-missed">
            Fix what the sample run missed ({missed.length})
          </button>
        )}
        <div className="flex items-end gap-2">
          <textarea value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void send(text) }} placeholder={'List the issues, e.g.\n1. Also check the invoice date is in the period\n2. Exceptions over $500 need a manager’s review'} className="min-h-[76px] flex-1 resize-none rounded-xl border border-slate-200 px-3 py-2 text-[13px] leading-relaxed outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100" data-testid="assistant-input" />
          <button onClick={() => void send(text)} disabled={!text.trim() || thinking} className="rounded-xl bg-indigo-600 p-2.5 text-white hover:bg-indigo-700 disabled:opacity-40" title="Send (Ctrl+Enter)" data-testid="assistant-send"><Send size={16} /></button>
        </div>
      </div>
    </aside>
  )
}
