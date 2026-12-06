import { useEffect, useRef, useState } from 'react'
import { ArrowUp, Paperclip, Box, Check, Eye, EyeOff, GitBranch, Globe, Link2, Loader2, Minus, Plus, RotateCcw, Sparkles, Unlink, Wand2, X, PenLine, LayoutGrid } from 'lucide-react'
import type { ChatMessage, Scope } from '../ai/types'
import type { Project } from '../types'
import { describeActions, type ChangeTone } from '../lib/describe'
import { RichText } from './ui'
import QuestionForm from './QuestionForm'

interface Props {
  project: Project
  messages: ChatMessage[]
  scope: Scope
  onScope: (s: Scope) => void
  scopeTitle: string
  scopeDetail: string
  blockAvailable: boolean
  workflowAvailable: boolean
  busy: boolean
  providerName: string
  live: boolean
  suggestions: string[]
  previewingId?: string
  onSend: (text: string, files: File[]) => void
  onAnswer: (messageId: string, answers: { question: string; answer: string }[]) => void
  templates: { name: string }[]
  onApply: (id: string) => void
  onCancel: (id: string) => void
  onPreview: (id: string) => void
  onClear: () => void
  focusKey: number
}

const toneStyle: Record<ChangeTone, { icon: typeof Plus; cls: string }> = {
  add: { icon: Plus, cls: 'bg-green-50 text-green-700' },
  update: { icon: PenLine, cls: 'bg-indigo-50 text-indigo-700' },
  remove: { icon: Minus, cls: 'bg-red-50 text-red-600' },
  link: { icon: Link2, cls: 'bg-slate-100 text-slate-600' },
  unlink: { icon: Unlink, cls: 'bg-slate-100 text-slate-500' },
  layout: { icon: LayoutGrid, cls: 'bg-slate-100 text-slate-600' },
  app: { icon: Globe, cls: 'bg-amber-50 text-amber-700' },
}

/** Suggestions without repeats (ignoring case and punctuation), leaving out any in `skip`. */
function uniqueChips(list: string[], skip: string[] = []): string[] {
  const norm = (x: string) => x.toLowerCase().replace(/[^\w\s]/g, '').replace(/\s+/g, ' ').trim()
  const seen = new Set(skip.map(norm))
  return list.filter((x) => {
    const k = norm(x)
    if (!k || seen.has(k)) return false
    seen.add(k)
    return true
  })
}

export default function AssistantPanel(p: Props) {
  const [text, setText] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const fileInput = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' })
  }, [p.messages.length, p.busy])

  useEffect(() => {
    if (p.focusKey) inputRef.current?.focus()
  }, [p.focusKey])

  // chips the latest reply already offers aren't repeated in the bar below
  const shownChips = [...p.messages].reverse().find((m) => m.role === 'assistant')?.suggestions ?? []
  const send = (t = text) => {
    if ((!t.trim() && !files.length) || p.busy) return
    p.onSend(t.trim(), files)
    setText('')
    setFiles([])
  }

  const ScopeBtn = ({ s, label, icon: Icon, disabled }: { s: Scope; label: string; icon: typeof Box; disabled?: boolean }) => (
    <button
      disabled={disabled}
      onClick={() => p.onScope(s)}
      title={disabled ? 'Select a block on the canvas first' : undefined}
      className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-[12px] font-medium transition ${p.scope === s ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'} disabled:cursor-not-allowed disabled:opacity-40`}
    >
      <Icon size={13} /> {label}
    </button>
  )

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-b border-slate-100 px-4 pb-3 pt-3">
        <div className="flex rounded-xl bg-slate-100 p-1">
          <ScopeBtn s="block" label="Block" icon={Box} disabled={!p.blockAvailable} />
          <ScopeBtn s="workflow" label="Workflow" icon={GitBranch} disabled={!p.workflowAvailable} />
          <ScopeBtn s="app" label="Entire app" icon={Globe} />
        </div>
        <div className="mt-2.5 rounded-xl border border-indigo-100 bg-gradient-to-br from-indigo-50/80 to-violet-50/60 px-3 py-2">
          <div className="text-[10.5px] font-semibold uppercase tracking-[.08em] text-indigo-500">AI is assisting with</div>
          <div className="mt-0.5 truncate text-[13px] font-semibold text-slate-800">
            <span className="font-medium text-slate-500">{p.scopeTitle}: </span>
            {p.scopeDetail}
          </div>
        </div>
      </div>

      <div ref={listRef} className="scroll-thin min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4">
        {p.messages.length === 0 && (
          <div className="animate-fade-in rounded-2xl border border-dashed border-slate-200 p-4 text-center">
            <div className="mx-auto mb-2 flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
              <Sparkles size={17} />
            </div>
            <div className="text-[13px] font-semibold text-slate-800">Describe what you want</div>
            <p className="mt-1 text-[12px] leading-relaxed text-slate-500">I can add, change, connect and rearrange blocks for you. You’ll always get to review before anything changes.</p>
          </div>
        )}
        {p.messages.map((m) =>
          m.role === 'user' ? (
            <div key={m.id} className="flex animate-fade-in justify-end">
              <div className="max-w-[88%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-slate-900 px-3.5 py-2 text-[13px] leading-relaxed text-white">
                {m.attachments?.map((a) => (
                  <div key={a.name} className="mb-1.5 flex items-center gap-1.5 rounded-lg bg-white/10 px-2 py-1 text-[12px]">
                    <Paperclip size={12} /> <span className="truncate">{a.name}</span>
                    <span className="ml-auto shrink-0 text-white/60">{a.chars ? `${Math.round(a.chars / 1000) || '<1'}k chars` : a.note ?? 'unreadable'}</span>
                  </div>
                ))}
                {m.text}
              </div>
            </div>
          ) : (
            <div key={m.id} className="animate-fade-in">
              <div className="flex gap-2">
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-500 to-violet-500 text-white">
                  <Sparkles size={12} />
                </span>
                <div className={`min-w-0 flex-1 text-[13px] leading-relaxed ${m.error ? 'text-red-600' : 'text-slate-700'}`}>
                  <RichText text={m.text} />
                </div>
              </div>
              {m.questions && m.questions.length > 0 && (
                <div className={`ml-8 mt-2 rounded-2xl border p-3 ${m.answered ? 'border-slate-200 bg-white opacity-70' : 'border-indigo-200 bg-indigo-50/50'}`}>
                  <div className="mb-2 text-[12px] font-semibold text-indigo-700">{m.answered ? 'Answered' : 'Before I make changes'}</div>
                  <QuestionForm questions={m.questions} idPrefix={m.id} disabled={m.answered || p.busy} onSubmit={(a) => p.onAnswer(m.id, a)} />
                </div>
              )}
              {m.proposal && (
                <div
                  className={`ml-8 mt-2 rounded-2xl border bg-white p-3 shadow-card transition ${p.previewingId === m.id ? 'border-indigo-300 ring-4 ring-indigo-100' : 'border-slate-200'} ${m.status !== 'pending' ? 'opacity-75' : ''}`}
                >
                  <div className="mb-2 flex items-center gap-2">
                    <Wand2 size={14} className="text-indigo-500" />
                    <span className="flex-1 text-[12.5px] font-semibold text-slate-800">{m.proposal.summary}</span>
                    {m.status === 'applied' && (
                      <span className="flex items-center gap-1 rounded-full bg-green-50 px-2 py-0.5 text-[11px] font-semibold text-green-700">
                        <Check size={11} /> Applied
                      </span>
                    )}
                    {m.status === 'cancelled' && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-500">Cancelled</span>}
                  </div>
                  <ul className="space-y-1">
                    {describeActions(m.proposal.actions, p.project).map((l, i) => {
                      const t = toneStyle[l.tone]
                      const Icon = t.icon
                      return (
                        <li key={i} className="flex items-start gap-2 text-[12px] leading-snug text-slate-600">
                          <span className={`mt-px flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-md ${t.cls}`}>
                            <Icon size={11} strokeWidth={2.5} />
                          </span>
                          <span className="min-w-0">{l.text}</span>
                        </li>
                      )
                    })}
                  </ul>
                  {m.status === 'pending' && (
                    <div className="mt-3 flex gap-1.5">
                      <button onClick={() => p.onApply(m.id)} className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[12px] font-semibold text-white shadow-sm hover:bg-indigo-700">
                        <Check size={13} /> Apply
                      </button>
                      <button
                        onClick={() => p.onPreview(m.id)}
                        className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[12px] font-medium ${p.previewingId === m.id ? 'border-indigo-200 bg-indigo-50 text-indigo-700' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}
                      >
                        {p.previewingId === m.id ? <EyeOff size={13} /> : <Eye size={13} />} {p.previewingId === m.id ? 'Hide preview' : 'Preview'}
                      </button>
                      <button onClick={() => p.onCancel(m.id)} className="ml-auto flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[12px] font-medium text-slate-500 hover:bg-slate-100">
                        <X size={13} /> Cancel
                      </button>
                    </div>
                  )}
                </div>
              )}
              {m.suggestions && m.suggestions.length > 0 && (
                <div className="ml-8 mt-2 flex flex-wrap gap-1.5">
                  {uniqueChips(m.suggestions).map((s) => (
                    <button key={s} onClick={() => send(s)} className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11.5px] text-slate-600 hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700">
                      {s}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ),
        )}
        {p.busy && (
          <div className="flex items-center gap-2 pl-1 text-[12.5px] text-slate-500">
            <Loader2 size={14} className="animate-spin text-indigo-500" /> Thinking…
          </div>
        )}
      </div>

      <div className="border-t border-slate-100 p-3">
        <div className="mb-2 flex gap-1.5 overflow-x-auto pb-0.5 scroll-thin">
          {uniqueChips(p.suggestions, shownChips).map((s) => (
            <button
              key={s}
              onClick={() => send(s)}
              disabled={p.busy}
              className="shrink-0 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11.5px] text-slate-600 transition hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-50"
            >
              {s}
            </button>
          ))}
        </div>
        {files.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {files.map((f) => (
              <span key={f.name} className="flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-2 py-1 text-[11.5px] text-indigo-800">
                <Paperclip size={12} /> {f.name}
                <button onClick={() => setFiles((x) => x.filter((y) => y !== f))} className="rounded p-0.5 hover:bg-indigo-100" aria-label={`Remove ${f.name}`}>
                  <X size={11} />
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="relative rounded-2xl border border-slate-200 bg-white shadow-card focus-within:border-indigo-300 focus-within:ring-4 focus-within:ring-indigo-100">
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            accept=".xlsx,.xlsm,.docx,.pdf,.csv,.txt,.md"
            onChange={(e) => {
              const picked = Array.from(e.target.files ?? [])
              setFiles((x) => [...x.filter((f) => !picked.some((p2) => p2.name === f.name)), ...picked])
              e.target.value = ''
            }}
          />
          <textarea
            ref={inputRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                send()
              }
            }}
            rows={2}
            placeholder={files.length ? 'Add a note, or just send to have the template read…' : p.scope === 'block' ? 'Ask about this block…' : p.scope === 'workflow' ? 'Ask about this workflow…' : 'Ask anything, describe your app, or attach a template…'}
            className="block w-full resize-none rounded-2xl bg-transparent px-3.5 pb-9 pt-2.5 text-[13px] text-slate-800 placeholder:text-slate-400 focus:outline-none"
          />
          <div className="absolute bottom-2 left-3 right-2 flex items-center">
            <span className={`flex items-center gap-1 text-[10.5px] font-medium ${p.live ? 'text-green-600' : 'text-slate-400'}`}>
              <span className={`h-1.5 w-1.5 rounded-full ${p.live ? 'bg-green-500' : 'bg-slate-300'}`} />
              {p.providerName}
            </span>
            <button onClick={() => fileInput.current?.click()} title="Attach a template (Excel, Word or PDF)" className="ml-2 flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-slate-500 hover:bg-slate-100 hover:text-slate-700">
              <Paperclip size={13} /> Template
            </button>
            {p.templates.length > 0 && <span className="ml-1 truncate text-[10.5px] text-slate-400" title={p.templates.map((t) => t.name).join(', ')}>{p.templates.length} attached</span>}
            {p.messages.length > 0 && (
              <button onClick={p.onClear} title="Clear conversation" className="ml-2 rounded p-1 text-slate-400 hover:text-slate-600">
                <RotateCcw size={12} />
              </button>
            )}
            <button
              onClick={() => send()}
              disabled={(!text.trim() && !files.length) || p.busy}
              className="ml-auto flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-600 text-white transition hover:bg-indigo-700 disabled:bg-slate-200 disabled:text-slate-400"
            >
              <ArrowUp size={15} />
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
