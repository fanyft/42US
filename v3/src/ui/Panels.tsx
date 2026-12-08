import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, ArrowRight, Check, CheckSquare, Download, FileJson, FileText, ListChecks, Loader2, MessageSquare, Package, Send, ShieldAlert, Sparkles, Square, Upload, X } from 'lucide-react'
import type { Blueprint, ChatMessage, Platform, Question } from '../model'
import { PLATFORMS } from '../model'
import { KINDS } from '../kinds'
import { describeChange, toMarkdown } from '../design'
import { CopyButton } from './StepPanel'

/* ---------------- files out ---------------- */

type DownloadsApi = { save: (r: { filename: string; data: Blob }) => Promise<unknown> }
export async function saveFile(name: string, data: string | Uint8Array, type: string): Promise<void> {
  const blob = new Blob([typeof data === 'string' ? data : new Uint8Array(data)], { type })
  const host = (window as unknown as { claude?: { use?: (n: string) => Promise<unknown> } }).claude
  const api = host?.use ? ((await host.use('downloads').catch(() => null)) as DownloadsApi | null) : null
  if (api) { try { await api.save({ filename: name, data: blob }); return } catch { return } }
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url; a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}
const fileName = (bp: Blueprint, ext: string) => `${bp.name.replace(/[^\w\- ]+/g, '').trim() || 'blueprint'}.${ext}`

/* ---------------- overview ---------------- */

export function Overview({ bp, onChange, onSelect, onPackage }: { bp: Blueprint; onChange: (b: Blueprint) => void; onSelect: (id: string) => void; onPackage: () => void }) {
  const ai = bp.steps.filter((s) => s.kind === 'ai')
  const done = bp.plan?.filter((p) => p.done).length ?? 0
  const md = toMarkdown(bp)
  return (
    <div className="h-full overflow-auto px-4 py-4" data-testid="overview">
      <h2 className="text-[17px] font-semibold text-slate-900">{bp.name}</h2>
      {bp.summary && <p className="mt-1.5 text-[13px] leading-relaxed text-slate-600" data-testid="summary">{bp.summary}</p>}
      <div className="mt-2 text-[12px] text-slate-500">Built in: {PLATFORMS.find((p) => p.id === bp.platform)?.name}</div>

      <div className="mt-4 flex flex-wrap gap-1.5">
        <button onClick={() => void saveFile(fileName(bp, 'md'), md, 'text/markdown')} className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-[12.5px] font-semibold text-white hover:bg-slate-700" data-testid="export-md"><Download size={13} /> Build spec (.md)</button>
        <CopyButton text={md} label="Copy as Markdown" testid="copy-md" />
        <button onClick={() => void saveFile(fileName(bp, 'json'), JSON.stringify({ flowbuild: 3, blueprint: { ...bp, chat: undefined } }, null, 1), 'application/json')} className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800"><FileJson size={12} /> Save to open later</button>
      </div>
      <p className="mt-1.5 text-[11.5px] text-slate-400">The build spec has the flowchart (as Mermaid), every step, every prompt, the package’s files, the plan and the risks.</p>

      <button onClick={onPackage} className="mt-5 flex w-full items-center gap-3 rounded-2xl bg-indigo-50/70 px-3 py-2.5 text-left ring-1 ring-indigo-200 hover:bg-indigo-50" data-testid="open-package">
        <Package size={18} className="shrink-0 text-indigo-600" />
        <span className="flex-1"><span className="block text-[13px] font-semibold text-indigo-950">The package{bp.files?.length ? ` · ${bp.files.length} files` : ''}</span><span className="block text-[12px] text-indigo-800/80">{bp.files?.some((f) => !f.yours) ? 'Instructions, scripts, reference files and tests, ready to download' : 'Build the scripts, reference files and instructions'}</span></span>
        <ArrowRight size={14} className="text-indigo-400" />
      </button>

      <section className="mt-5">
        <div className="mb-1.5 flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-[.06em] text-slate-500"><Sparkles size={12} /> The prompts · {ai.length}</div>
        <ul className="space-y-1">
          {ai.map((s) => (
            <li key={s.id}><button onClick={() => onSelect(s.id)} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-slate-50" data-testid="prompt-link">
              {s.writing ? <Loader2 size={13} className="animate-spin text-violet-500" /> : s.prompt ? <Check size={13} className="text-emerald-500" /> : <AlertTriangle size={13} className="text-amber-500" />}
              <span className="flex-1 truncate text-slate-800">{s.title}</span><ArrowRight size={13} className="text-slate-300" />
            </button></li>
          ))}
        </ul>
      </section>

      {bp.plan?.length ? (
        <section className="mt-5" data-testid="plan">
          <div className="mb-1.5 flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-[.06em] text-slate-500"><ListChecks size={12} /> Build plan · {done}/{bp.plan.length}</div>
          <ul className="space-y-1">
            {bp.plan.map((p, i) => (
              <li key={i}><button onClick={() => onChange({ ...bp, plan: bp.plan!.map((x, j) => (j === i ? { ...x, done: !x.done } : x)), updatedAt: Date.now() })} className="flex w-full gap-2 rounded-lg px-2 py-1 text-left text-[13px] leading-relaxed hover:bg-slate-50">
                {p.done ? <CheckSquare size={15} className="mt-0.5 shrink-0 text-emerald-600" /> : <Square size={15} className="mt-0.5 shrink-0 text-slate-300" />}
                <span className={p.done ? 'text-slate-400 line-through' : 'text-slate-700'}>{p.text}</span>
              </button></li>
            ))}
          </ul>
        </section>
      ) : null}

      {bp.risks?.length ? (
        <section className="mt-5" data-testid="risks">
          <div className="mb-1.5 flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-[.06em] text-slate-500"><ShieldAlert size={12} /> Risks and decisions</div>
          <ul className="space-y-1.5">{bp.risks.map((r, i) => <li key={i} className="rounded-lg bg-amber-50/70 px-2.5 py-1.5 text-[12.5px] leading-relaxed text-amber-950 ring-1 ring-amber-100">{r}</li>)}</ul>
        </section>
      ) : null}

      <section className="mt-5">
        <div className="mb-1.5 text-[11.5px] font-semibold uppercase tracking-[.06em] text-slate-500">Kinds of step</div>
        <ul className="grid grid-cols-1 gap-1">{KINDS.map((k) => { const I = k.icon; return <li key={k.kind} className="flex items-start gap-2 text-[12px]"><span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md ${k.color.bg} ${k.color.text} ring-1 ${k.color.ring}`}><I size={11} /></span><span><b className="font-semibold text-slate-700">{k.name}</b> <span className="text-slate-500">— {k.about}</span></span></li> })}</ul>
      </section>
      <p className="mt-4 text-[12px] text-slate-400">Click a step to see its details and, for AI steps, its prompt.</p>
    </div>
  )
}

/* ---------------- start ---------------- */

const EXAMPLES = [
  { label: 'Documents → SQLite skill', text: 'A skill that takes business documents (PDF or Word: invoices, receipts, purchase orders, contracts), works out what kind of document each one is, extracts the right fields for that kind of document, checks them, and loads them into a SQLite database with one table per document type. Anything it isn’t sure about should be flagged for me to confirm rather than guessed.', platform: 'skill' as const },
  { label: 'Vouch invoices', text: 'I want the AI to vouch a sample of expense transactions to their supporting invoices. I give it the list of selections (Excel) and a folder of invoice PDFs. For each selection it finds the invoice, checks the vendor, date and amount agree, and flags differences. I review the exceptions and get a workpaper I can file.' },
  { label: 'Triage support email', text: 'Read incoming customer support emails, work out what the customer needs and how urgent it is, draft a reply using our help-centre articles, and route anything about refunds over $200 or legal threats to a person. Log every email in a spreadsheet.' },
  { label: 'Review contracts', text: 'Review supplier contracts against our standard terms: find the payment terms, liability cap, termination, auto-renewal and data-protection clauses, compare each to our playbook, and give legal a one-page summary with the risky clauses highlighted and suggested redlines.' },
  { label: 'Research competitors', text: 'Every Monday, research what our five main competitors announced last week (pricing, product launches, hires, funding) from the web, and send the sales team a short briefing with links and what it means for us.' },
]

export function Start({ bp, files, onChange, onAsk, onDesign, busy, error, recent, onOpen, onExample, onImport }: { bp: Blueprint; files: React.ReactNode; onChange: (b: Blueprint) => void; onAsk: () => void; onDesign: () => void; busy: boolean; error?: string; recent: Blueprint[]; onOpen: (id: string) => void; onExample: () => void; onImport: (text: string) => void }) {
  const others = recent.filter((r) => r.id !== bp.id && r.stage !== 'brief').slice(0, 6)
  return (
    <div className="h-full overflow-auto px-4 py-8 sm:py-12">
      <div className="mx-auto w-full max-w-[720px]">
        <h1 className="text-[26px] font-semibold tracking-tight text-slate-900">What should the AI do?</h1>
        <p className="mt-1.5 text-[14px] leading-relaxed text-slate-500">Describe the job in your own words: what comes in, what it should do with it, what should come out, and who checks it. Claude designs the flowchart of what to build and writes the prompt for every step the AI does.</p>
        <textarea value={bp.brief} onChange={(e) => onChange({ ...bp, brief: e.target.value })} autoFocus placeholder="e.g. Read every new supplier invoice that arrives in our AP inbox, pull out the vendor, amount and due date, match it to the purchase order, and flag anything that doesn’t match for the AP lead to approve…" className="mt-4 min-h-[180px] w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-[14.5px] leading-relaxed shadow-card outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100" data-testid="brief" />
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[12px]">
          <span className="text-slate-400">Try:</span>
          {EXAMPLES.map((e) => <button key={e.label} onClick={() => onChange({ ...bp, brief: e.text, ...('platform' in e ? { platform: e.platform } : {}) })} className="rounded-full bg-white px-2.5 py-1 font-medium text-slate-600 ring-1 ring-slate-200 hover:ring-indigo-300">{e.label}</button>)}
        </div>
        <div className="mt-5">{files}</div>
        <div className="mt-5">
          <div className="mb-1.5 text-[12px] font-semibold uppercase tracking-[.06em] text-slate-500">Where will you build it?</div>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {PLATFORMS.map((p) => (
              <button key={p.id} onClick={() => onChange({ ...bp, platform: p.id as Platform })} className={`rounded-xl px-3 py-2 text-left ring-1 ${bp.platform === p.id ? 'bg-indigo-50 ring-2 ring-indigo-400' : 'bg-white ring-slate-200 hover:ring-slate-300'}`} data-platform={p.id}>
                <div className="text-[13px] font-semibold text-slate-800">{p.name}</div>
                <div className="text-[11.5px] text-slate-500">{p.hint}</div>
              </button>
            ))}
          </div>
        </div>
        {error && <div className="mt-4 rounded-xl bg-rose-50 px-3 py-2 text-[13px] text-rose-800 ring-1 ring-rose-200">{error}</div>}
        <div className="mt-5 flex flex-wrap items-center gap-2">
          <button disabled={busy || bp.brief.trim().length < 20} onClick={onAsk} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-[14px] font-semibold text-white shadow-card hover:bg-indigo-700 disabled:opacity-40" data-testid="next">{busy ? <Loader2 size={16} className="animate-spin" /> : <ArrowRight size={16} />} {busy ? 'Reading it…' : 'Next'}</button>
          <button disabled={busy || bp.brief.trim().length < 20} onClick={onDesign} className="rounded-xl px-3 py-2.5 text-[13px] font-medium text-slate-600 hover:bg-white disabled:opacity-40" data-testid="design-now">Skip questions and design it</button>
          <span className="ml-auto text-[12px] text-slate-400">{bp.brief.trim().length < 20 ? 'A sentence or two at least' : ''}</span>
        </div>

        <div className="mt-10 border-t border-slate-200 pt-5">
          <div className="mb-2 flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[.06em] text-slate-500">Or open one
            <label className="ml-auto inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 font-medium normal-case tracking-normal text-slate-500 hover:bg-white"><Upload size={12} /> Open a saved file<input type="file" accept=".json" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onImport(await f.text()) }} /></label>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <button onClick={onExample} className="rounded-xl bg-white px-3 py-2.5 text-left ring-1 ring-slate-200 hover:ring-indigo-300" data-testid="open-example">
              <div className="flex items-center gap-1.5 text-[13px] font-semibold text-slate-800"><FileText size={13} className="text-indigo-500" /> Example: Invoice vouching</div>
              <div className="mt-0.5 text-[12px] text-slate-500">A finished blueprint with its prompts, to see what you get</div>
            </button>
            {others.map((r) => (
              <button key={r.id} onClick={() => onOpen(r.id)} className="rounded-xl bg-white px-3 py-2.5 text-left ring-1 ring-slate-200 hover:ring-indigo-300">
                <div className="truncate text-[13px] font-semibold text-slate-800">{r.name}</div>
                <div className="mt-0.5 line-clamp-1 text-[12px] text-slate-500">{r.steps.length} steps · {r.steps.filter((s) => s.kind === 'ai').length} prompts</div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

/* ---------------- questions ---------------- */

export function Questions({ bp, onChange, onDesign, onBack, busy }: { bp: Blueprint; onChange: (b: Blueprint) => void; onDesign: () => void; onBack: () => void; busy: boolean }) {
  const qs = bp.questions ?? []
  const set = (i: number, a: string) => onChange({ ...bp, questions: qs.map((q, j) => (j === i ? { ...q, answer: a } : q)) })
  return (
    <div className="h-full overflow-auto px-4 py-8 sm:py-12">
      <div className="mx-auto w-full max-w-[720px]">
        <button onClick={onBack} className="text-[12.5px] font-medium text-slate-500 hover:text-slate-800">← Change the description</button>
        <h1 className="mt-2 text-[24px] font-semibold tracking-tight text-slate-900">{qs.length ? 'A few things to settle first' : 'Ready to design'}</h1>
        <p className="mt-1 text-[14px] text-slate-500">{qs.length ? 'Pick an answer or write your own. Skip any you’re not sure about: Claude will assume something sensible and say so.' : 'Your description is clear enough to design from.'}</p>
        <div className="mt-5 space-y-4">
          {qs.map((q: Question, i) => (
            <div key={i} className="rounded-2xl bg-white p-4 shadow-card ring-1 ring-slate-200" data-testid="question">
              <div className="text-[14px] font-semibold text-slate-900">{q.q}</div>
              {q.why && <div className="mt-0.5 text-[12px] text-slate-500">{q.why}</div>}
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {q.options?.map((o) => <button key={o} onClick={() => set(i, o)} className={`rounded-full px-3 py-1 text-[12.5px] font-medium ring-1 ${q.answer === o ? 'bg-indigo-600 text-white ring-indigo-600' : 'bg-white text-slate-700 ring-slate-200 hover:ring-indigo-300'}`} data-testid="option">{o}</button>)}
              </div>
              <input value={q.options?.includes(q.answer ?? '') ? '' : q.answer ?? ''} onChange={(e) => set(i, e.target.value)} placeholder="Or in your words…" className="mt-2 w-full rounded-lg border border-slate-200 px-3 py-1.5 text-[13px] outline-none focus:border-indigo-400" />
            </div>
          ))}
        </div>
        <button disabled={busy} onClick={onDesign} className="mt-6 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-[14px] font-semibold text-white shadow-card hover:bg-indigo-700 disabled:opacity-40" data-testid="design">{busy ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />} Design it</button>
      </div>
    </div>
  )
}

/* ---------------- the assistant ---------------- */

function Reply({ bp, m, busy, onApply, onDiscard }: { bp: Blueprint; m: ChatMessage; busy: boolean; onApply: (only: number[]) => void; onDiscard: () => void }) {
  const [off, setOff] = useState<Set<number>>(new Set())
  if (m.role === 'you') return <div className="ml-8 whitespace-pre-wrap rounded-2xl rounded-br-md bg-indigo-600 px-3 py-2 text-[13px] leading-relaxed text-white">{m.text}</div>
  const names = new Map<string, string>()
  const all = m.changes ?? []
  const chosen = all.map((_, i) => i).filter((i) => !off.has(i))
  return (
    <div className="mr-4 space-y-2" data-testid="reply">
      <div className="whitespace-pre-wrap rounded-2xl rounded-bl-md bg-slate-100 px-3 py-2 text-[13px] leading-relaxed text-slate-800">{m.text}</div>
      {all.length > 0 && (
        <div className={`rounded-2xl p-2.5 ring-1 ${m.status === 'applied' ? 'bg-emerald-50/60 ring-emerald-200' : m.status === 'discarded' ? 'bg-slate-50 opacity-70 ring-slate-200' : 'bg-indigo-50/50 ring-indigo-200'}`}>
          <div className="mb-1.5 text-[11.5px] font-semibold uppercase tracking-wide text-slate-500">{all.length} change{all.length === 1 ? '' : 's'} {m.status === 'applied' ? '· applied' : m.status === 'discarded' ? '· not applied' : 'proposed'}</div>
          {m.status === 'applied' && m.outcome ? (
            <ul className="space-y-1 text-[12px]">{m.outcome.map((o, i) => <li key={i} className={o.startsWith('Couldn’t') ? 'text-rose-700' : 'text-emerald-800'}>{o.startsWith('Couldn’t') ? '✗' : '✓'} {o}</li>)}</ul>
          ) : (
            <ul className="space-y-1">{all.map((c, i) => (
              <li key={i} className="flex gap-2 rounded-lg bg-white px-2 py-1.5 text-[12.5px] ring-1 ring-slate-200" data-testid="change">
                {m.status === 'proposed' && <input type="checkbox" checked={!off.has(i)} onChange={() => { const n = new Set(off); if (n.has(i)) n.delete(i); else n.add(i); setOff(n) }} className="mt-0.5" />}
                <span><span className="text-slate-800">{describeChange(bp, c, names)}</span>{c.why && <span className="block text-[11.5px] text-slate-500">{c.why}</span>}</span>
              </li>
            ))}</ul>
          )}
          {m.status === 'proposed' && (
            <div className="mt-2 flex gap-1.5">
              <button disabled={busy || !chosen.length} onClick={() => onApply(chosen)} className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-[12.5px] font-semibold text-white hover:bg-indigo-700 disabled:opacity-40" data-testid="apply"><Check size={13} /> Apply{off.size ? ` ${chosen.length}` : ''}</button>
              <button disabled={busy} onClick={onDiscard} className="rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium text-slate-500 hover:bg-white">Not now</button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export function Assistant({ bp, busy, thinking, error, onSend, onApply, onDiscard, onClose, onStop }: { bp: Blueprint; busy: boolean; thinking: boolean; error?: string; onSend: (t: string) => void; onApply: (m: ChatMessage, only: number[]) => void; onDiscard: (m: ChatMessage) => void; onClose: () => void; onStop: () => void }) {
  const [text, setText] = useState('')
  const end = useRef<HTMLDivElement>(null)
  const chat = bp.chat ?? []
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [chat.length, thinking])
  const send = () => { if (text.trim() && !thinking) { onSend(text.trim()); setText('') } }
  return (
    <aside className="fixed right-0 top-[52px] z-40 flex max-h-[calc(100vh-52px)] w-full flex-col rounded-bl-2xl border-b border-l border-slate-200 bg-white shadow-pop sm:w-[420px]" data-testid="assistant-panel">
      <header className="flex items-center gap-2 border-b border-slate-100 px-4 py-3">
        <Sparkles size={15} className="text-indigo-600" />
        <span className="text-[14px] font-semibold text-slate-900">Change the design</span>
        <button onClick={onClose} className="ml-auto rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"><X size={15} /></button>
      </header>
      <div className="min-h-0 shrink space-y-3 overflow-auto p-4">
        {chat.length === 0 && (
          <div className="rounded-2xl bg-slate-50 p-4 text-[13px] leading-relaxed text-slate-600">
            <MessageSquare size={18} className="mb-2 text-slate-400" />
            Say what should be different — a step that’s missing, a check a person should do, a prompt that should be stricter — or ask why it’s designed this way. Claude proposes changes; you choose which to apply, and the affected prompts are rewritten.
          </div>
        )}
        {chat.map((m) => <Reply key={m.id} bp={bp} m={m} busy={busy || thinking} onApply={(only) => onApply(m, only)} onDiscard={() => onDiscard(m)} />)}
        {thinking && <div className="flex items-center gap-2 text-[12.5px] text-slate-500"><Loader2 size={14} className="animate-spin" /> Thinking… <button onClick={onStop} className="text-slate-400 hover:underline">Stop</button></div>}
        {error && <div className="rounded-xl bg-rose-50 px-3 py-2 text-[12.5px] text-rose-800 ring-1 ring-rose-200">{error}</div>}
        <div ref={end} />
      </div>
      <div className="shrink-0 border-t border-slate-100 p-3">
        <div className="flex items-end gap-2">
          <textarea value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }} placeholder={'e.g. Add a step that checks the invoice date is in the audit period, and have a manager approve exceptions over $5,000\n(Enter sends, Shift+Enter for a new line)'} className="min-h-[76px] flex-1 resize-none rounded-xl border border-slate-200 px-3 py-2 text-[13px] outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100" data-testid="assistant-input" />
          <button disabled={!text.trim() || thinking} onClick={send} className="rounded-xl bg-indigo-600 p-2.5 text-white hover:bg-indigo-700 disabled:opacity-40" data-testid="assistant-send"><Send size={15} /></button>
        </div>
      </div>
    </aside>
  )
}
