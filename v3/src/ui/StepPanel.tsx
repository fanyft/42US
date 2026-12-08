import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Check, ChevronDown, ChevronRight, Copy, FileCode2, FlaskConical, Lightbulb, Loader2, Play, RefreshCw, Sparkles, Undo2, Wand2, X } from 'lucide-react'
import type { Blueprint, Prompt, Step } from '../model'
import { KINDS, kindInfo } from '../kinds'
import { fill, improvePrompt, makeInput, tryPrompt } from '../design'
import { uid } from '../lib/util'

export async function copyText(t: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(t); return true } catch { /* blocked in some frames: fall back */ }
  try {
    const el = document.createElement('textarea')
    el.value = t
    el.style.position = 'fixed'; el.style.opacity = '0'
    document.body.appendChild(el)
    el.select()
    const ok = document.execCommand('copy')
    el.remove()
    return ok
  } catch { return false }
}

export function CopyButton({ text, label = 'Copy', testid }: { text: string; label?: string; testid?: string }) {
  const [done, setDone] = useState<boolean>()
  return (
    <button onClick={async () => { setDone(await copyText(text)); setTimeout(() => setDone(undefined), 1500) }} className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800" data-testid={testid}>
      {done ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />} {done === false ? 'Select and copy' : done ? 'Copied' : label}
    </button>
  )
}

const label = 'mb-1 block text-[11.5px] font-semibold uppercase tracking-[.06em] text-slate-500'

function Area({ value, onChange, mono, min = 2, testid, placeholder }: { value: string; onChange: (v: string) => void; mono?: boolean; min?: number; testid?: string; placeholder?: string }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { const el = ref.current; if (el) { el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight + 2, 560) + 'px' } }, [value])
  return <textarea ref={ref} value={value} onChange={(e) => onChange(e.target.value)} rows={min} placeholder={placeholder} className={`w-full resize-none rounded-xl border border-slate-200 bg-white px-3 py-2 leading-relaxed text-slate-800 outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 ${mono ? 'font-mono text-[12px]' : 'text-[13px]'}`} data-testid={testid} />
}

const DETAIL_LABEL: Record<string, string> = {
  input: 'What comes in', ai: 'What it decides or produces', tool: 'The tool, and what it’s asked', code: 'The rule, exactly', branch: 'How it decides', loop: 'What it repeats over', human: 'What the person checks and decides', output: 'What it looks like',
}

function PromptPart({ title, hint, value, onChange, testid, mono = true }: { title: string; hint?: string; value: string; onChange: (v: string) => void; testid: string; mono?: boolean }) {
  return (
    <div>
      <div className="mb-1 flex items-center gap-2">
        <span className="text-[12px] font-semibold text-slate-700">{title}</span>
        {hint && <span className="truncate text-[11px] text-slate-400">{hint}</span>}
        <span className="ml-auto"><CopyButton text={value} /></span>
      </div>
      <Area value={value} onChange={onChange} mono={mono} testid={testid} />
    </div>
  )
}

export function wholePrompt(p: Prompt): string {
  return `INSTRUCTIONS (system prompt)\n\n${p.system}\n\n---\nMESSAGE TEMPLATE\n\n${p.user}\n\n---\nOUTPUT\n\n${p.output}${p.example ? `\n\n---\nEXAMPLE\n\nInput:\n${p.example.input}\n\nOutput:\n${p.example.output}` : ''}`
}

function TryIt({ bp, step, onChange }: { bp: Blueprint; step: Step; onChange: (s: Step) => void }) {
  const p = step.prompt!
  const last = step.tests?.[step.tests.length - 1]
  const [values, setValues] = useState<Record<string, string>>(() => last?.values ?? Object.fromEntries(p.variables.map((v) => [v.name, v.example ?? ''])))
  const [note, setNote] = useState<string>()
  const [busy, setBusy] = useState<'input' | 'run'>()
  const [out, setOut] = useState(last?.output ?? '')
  const [err, setErr] = useState<string>()
  const abort = useRef<AbortController>(undefined)
  useEffect(() => () => abort.current?.abort(), [])
  const missing = (p.user.match(/\{\{\s*(\w+)\s*\}\}/g) ?? []).map((m) => m.replace(/[{}\s]/g, '')).filter((k) => !(k in values))
  const names = [...new Set([...p.variables.map((v) => v.name), ...missing])]
  const run = async () => {
    abort.current = new AbortController()
    setBusy('run'); setErr(undefined); setOut('')
    try {
      const text = await tryPrompt(p, values, abort.current.signal, setOut)
      setOut(text)
      onChange({ ...step, tests: [...(step.tests ?? []).slice(-4), { id: uid('t'), values, output: text, at: Date.now() }] })
    } catch (e) { setErr((e as Error).message) }
    setBusy(undefined)
  }
  const invent = async () => {
    abort.current = new AbortController()
    setBusy('input'); setErr(undefined)
    try { const r = await makeInput(bp, step, abort.current.signal); setValues(r.values); setNote(r.note) } catch (e) { setErr((e as Error).message) }
    setBusy(undefined)
  }
  return (
    <div className="space-y-2.5 rounded-2xl bg-slate-50 p-3 ring-1 ring-slate-200" data-testid="try">
      <div className="flex items-center gap-2">
        <FlaskConical size={14} className="text-slate-500" />
        <span className="text-[12.5px] font-semibold text-slate-800">Try the prompt</span>
        <button disabled={!!busy} onClick={() => void invent()} className="ml-auto inline-flex items-center gap-1 rounded-lg bg-white px-2 py-1 text-[11.5px] font-medium text-slate-700 ring-1 ring-slate-200 hover:bg-slate-100 disabled:opacity-50" data-testid="make-input">{busy === 'input' ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />} Make up a test input</button>
      </div>
      {note && <div className="rounded-lg bg-amber-50 px-2.5 py-1.5 text-[12px] text-amber-900 ring-1 ring-amber-200">Test case: {note}</div>}
      {names.map((n) => (
        <div key={n}>
          <div className="mb-0.5 font-mono text-[11.5px] text-violet-700">{`{{${n}}}`}<span className="ml-2 font-sans text-slate-400">{p.variables.find((v) => v.name === n)?.about}</span></div>
          <Area value={values[n] ?? ''} onChange={(v) => setValues({ ...values, [n]: v })} mono min={2} testid="test-value" placeholder="Paste a real example here" />
        </div>
      ))}
      <div className="flex items-center gap-2">
        <button disabled={!!busy} onClick={() => void run()} className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-[12.5px] font-semibold text-white hover:bg-slate-700 disabled:opacity-50" data-testid="run-test">{busy === 'run' ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />} Run it</button>
        {busy && <button onClick={() => abort.current?.abort()} className="text-[12px] text-slate-500 hover:underline">Stop</button>}
        <span className="ml-auto text-[11px] text-slate-400">Runs on your Claude account</span>
      </div>
      {err && <div className="rounded-lg bg-rose-50 px-2.5 py-1.5 text-[12px] text-rose-800 ring-1 ring-rose-200">{err}</div>}
      {(out || busy === 'run') && (
        <div>
          <div className="mb-1 flex items-center"><span className="text-[12px] font-semibold text-slate-700">What it answered</span><span className="ml-auto"><CopyButton text={out} /></span></div>
          <pre className="max-h-[420px] overflow-auto whitespace-pre-wrap rounded-xl bg-white p-3 font-mono text-[12px] leading-relaxed text-slate-800 ring-1 ring-slate-200" data-testid="test-output">{out || 'Thinking…'}</pre>
        </div>
      )}
      <details className="text-[12px] text-slate-500">
        <summary className="cursor-pointer select-none">See the full message sent</summary>
        <pre className="mt-1 max-h-[300px] overflow-auto whitespace-pre-wrap rounded-lg bg-white p-2 font-mono text-[11px] ring-1 ring-slate-200">{fill(p.user, values)}</pre>
      </details>
    </div>
  )
}

function Improve({ bp, step, onChange }: { bp: Blueprint; step: Step; onChange: (s: Step) => void }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string>()
  const [done, setDone] = useState<{ changed: string[]; before: Prompt }>()
  const go = async () => {
    setBusy(true); setErr(undefined)
    try {
      const r = await improvePrompt(bp, step, text.trim())
      setDone({ changed: r.changed, before: step.prompt! })
      onChange({ ...step, prompt: r.prompt })
      setText('')
    } catch (e) { setErr((e as Error).message) }
    setBusy(false)
  }
  return (
    <div className="space-y-2 rounded-2xl bg-violet-50/60 p-3 ring-1 ring-violet-200" data-testid="improve">
      <div className="flex items-center gap-2 text-[12.5px] font-semibold text-violet-900"><Wand2 size={14} /> Improve the prompt</div>
      <textarea value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && text.trim() && !busy) { e.preventDefault(); void go() } }} placeholder={step.tests?.length ? 'What was wrong with the answer, or what should it do differently?' : 'What should it do differently? e.g. “Flag anything over $10,000 for a partner”'} className="min-h-[60px] w-full resize-none rounded-lg border border-violet-200 bg-white px-2.5 py-1.5 text-[12.5px] outline-none focus:border-violet-400" data-testid="improve-text" />
      <div className="flex items-center gap-2">
        <button disabled={busy || !text.trim()} onClick={() => void go()} className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-1.5 text-[12.5px] font-semibold text-white hover:bg-violet-700 disabled:opacity-40" data-testid="improve-go">{busy ? <Loader2 size={13} className="animate-spin" /> : <Wand2 size={13} />} Rewrite it</button>
        {step.tests?.length ? <span className="text-[11px] text-violet-700">Claude also sees your last test and its answer.</span> : null}
      </div>
      {err && <div className="text-[12px] text-rose-700">{err}</div>}
      {done && (
        <div className="rounded-lg bg-white p-2.5 text-[12px] ring-1 ring-violet-200" data-testid="improved">
          <div className="mb-1 font-semibold text-slate-800">What changed</div>
          <ul className="space-y-0.5 text-slate-700">{(done.changed.length ? done.changed : ['Rewritten']).map((c, i) => <li key={i}>• {c}</li>)}</ul>
          <button onClick={() => { onChange({ ...step, prompt: done.before }); setDone(undefined) }} className="mt-1.5 inline-flex items-center gap-1 text-[11.5px] font-medium text-slate-500 hover:text-slate-800"><Undo2 size={12} /> Undo</button>
        </div>
      )}
    </div>
  )
}

export default function StepPanel({ bp, step, onChange, onClose, onWrite, onOpenFile, onAddScript }: { bp: Blueprint; step: Step; onChange: (s: Step) => void; onClose: () => void; onWrite: () => void; onOpenFile: (id: string) => void; onAddScript: () => void }) {
  const files = (bp.files ?? []).filter((f) => f.step === step.id)
  const k = kindInfo(step.kind)
  const Icon = k.icon
  const p = step.prompt
  const [more, setMore] = useState(false)
  const setP = (patch: Partial<Prompt>) => onChange({ ...step, prompt: { ...p!, ...patch } })
  const n = bp.steps.findIndex((s) => s.id === step.id) + 1
  return (
    <div className="flex h-full flex-col" data-testid="step-panel">
      <div className="border-b border-slate-200 px-4 py-3">
        <div className="flex items-center gap-2">
          <span className={`flex h-7 w-7 items-center justify-center rounded-lg ${k.color.bg} ${k.color.text} ring-1 ${k.color.ring}`}><Icon size={14} /></span>
          <select value={step.kind} onChange={(e) => onChange({ ...step, kind: e.target.value as Step['kind'] })} className="rounded-md bg-transparent text-[12px] font-semibold uppercase tracking-[.06em] text-slate-600 outline-none hover:bg-slate-50">
            {KINDS.map((x) => <option key={x.kind} value={x.kind}>{x.name}</option>)}
          </select>
          <span className="text-[12px] text-slate-400">Step {n}</span>
          <button onClick={onClose} className="ml-auto rounded-lg p-1.5 text-slate-400 hover:bg-slate-100" title="Back to the overview"><X size={15} /></button>
        </div>
        <input value={step.title} onChange={(e) => onChange({ ...step, title: e.target.value })} className="mt-2 w-full rounded-lg px-1 text-[16px] font-semibold text-slate-900 outline-none hover:bg-slate-50 focus:bg-slate-50" data-testid="step-title" />
      </div>
      <div className="min-h-0 flex-1 space-y-5 overflow-auto px-4 py-4">
        {step.changed && (
          <div className="flex items-center gap-2 rounded-xl bg-violet-50 px-3 py-2 text-[12.5px] text-violet-900 ring-1 ring-violet-200">
            <Sparkles size={13} /> <span className="flex-1">{step.changed === 'added' ? 'The assistant added this step.' : 'The assistant changed this step.'}</span>
            <button onClick={() => { const { changed: _, ...s } = step; onChange(s) }} className="font-semibold hover:underline" data-testid="seen">Got it</button>
          </div>
        )}
        <div>
          <span className={label}>What it does</span>
          <Area value={step.does} onChange={(v) => onChange({ ...step, does: v })} testid="step-does" />
          {(step.inputs?.length || step.outputs?.length) ? (
            <div className="mt-2 space-y-1 text-[12px]">
              {step.inputs?.length ? <div className="flex flex-wrap items-center gap-1"><span className="w-8 text-slate-400">In</span>{step.inputs.map((x) => <code key={x} className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-700">{x}</code>)}</div> : null}
              {step.outputs?.length ? <div className="flex flex-wrap items-center gap-1"><span className="w-8 text-slate-400">Out</span>{step.outputs.map((x) => <code key={x} className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-700">{x}</code>)}</div> : null}
            </div>
          ) : null}
        </div>
        <div>
          <span className={label}>{DETAIL_LABEL[step.kind]}</span>
          <Area value={step.detail ?? ''} onChange={(v) => onChange({ ...step, detail: v })} testid="step-detail" placeholder="—" />
        </div>
        <div>
          <span className={label}>How to build it</span>
          <Area value={step.build ?? ''} onChange={(v) => onChange({ ...step, build: v })} testid="step-build" placeholder="—" />
        </div>

        {(files.length > 0 || step.kind === 'code' || step.kind === 'tool') && (
          <div data-testid="step-files">
            <span className={label}>Files for this step</span>
            {files.length > 0 && <ul className="space-y-1">{files.map((f) => <li key={f.id}><button onClick={() => onOpenFile(f.id)} className="flex w-full items-center gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-left text-[12.5px] ring-1 ring-slate-200 hover:ring-indigo-300"><FileCode2 size={13} className="text-slate-500" /><code className="flex-1 truncate text-slate-800">{f.path}</code>{f.writing && <Loader2 size={12} className="animate-spin text-violet-500" />}</button></li>)}</ul>}
            {(step.kind === 'code' || step.kind === 'tool') && !files.some((f) => f.role === 'script') && <button onClick={onAddScript} className="mt-1.5 inline-flex items-center gap-1.5 rounded-lg bg-white px-2.5 py-1.5 text-[12.5px] font-medium text-slate-700 ring-1 ring-slate-200 hover:ring-indigo-300" data-testid="add-script"><FileCode2 size={13} /> Write a script for this step</button>}
          </div>
        )}

        {step.kind === 'ai' && (
          <div className="space-y-3 border-t border-slate-100 pt-4" data-testid="prompt">
            <div className="flex items-center gap-2">
              <span className="text-[14px] font-semibold text-slate-900">The prompt</span>
              {p && <span className="ml-auto flex items-center gap-1"><CopyButton text={wholePrompt(p)} label="Copy all" testid="copy-all" /><button onClick={onWrite} disabled={step.writing} className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-40" title="Write it again from the step"><RefreshCw size={12} /> Rewrite</button></span>}
            </div>
            {step.writing ? (
              <div className="flex items-center gap-2 rounded-xl bg-violet-50 px-3 py-3 text-[13px] text-violet-800"><Loader2 size={15} className="animate-spin" /> Claude is writing this step’s prompt…</div>
            ) : !p ? (
              <div className="rounded-xl bg-amber-50 px-3 py-3 text-[13px] text-amber-900 ring-1 ring-amber-200">
                {step.error ? <div className="mb-2 flex gap-1.5"><AlertTriangle size={14} className="mt-0.5 shrink-0" /> {step.error}</div> : <div className="mb-2">No prompt yet.</div>}
                <button onClick={onWrite} className="rounded-lg bg-amber-600 px-2.5 py-1 text-[12px] font-semibold text-white hover:bg-amber-700" data-testid="write-prompt">Write the prompt</button>
              </div>
            ) : (
              <>
                <PromptPart title="Instructions" hint={bp.platform === 'claude-app' ? 'project instructions' : 'system prompt'} value={p.system} onChange={(v) => setP({ system: v })} testid="prompt-system" />
                <PromptPart title="Message template" hint="sent each time, inputs filled in" value={p.user} onChange={(v) => setP({ user: v })} testid="prompt-user" />
                {p.variables.length > 0 && (
                  <div className="rounded-xl bg-slate-50 p-2.5 text-[12px] ring-1 ring-slate-200">
                    <div className="mb-1 font-semibold text-slate-700">Inputs</div>
                    <ul className="space-y-1">{p.variables.map((v) => <li key={v.name}><code className="text-violet-700">{`{{${v.name}}}`}</code> <span className="text-slate-600">— {v.about}</span></li>)}</ul>
                  </div>
                )}
                <PromptPart title="What it answers with" value={p.output} onChange={(v) => setP({ output: v })} testid="prompt-output" />
                {p.settings && <div className="rounded-xl bg-sky-50 px-3 py-2 text-[12.5px] text-sky-900 ring-1 ring-sky-200"><span className="font-semibold">Settings:</span> {p.settings}</div>}
                {p.why.length > 0 && (
                  <div className="rounded-xl bg-amber-50/70 px-3 py-2 text-[12.5px] text-amber-950 ring-1 ring-amber-200" data-testid="why">
                    <div className="mb-1 flex items-center gap-1.5 font-semibold"><Lightbulb size={13} /> Why it’s written this way</div>
                    <ul className="space-y-0.5">{p.why.map((w, i) => <li key={i}>• {w}</li>)}</ul>
                  </div>
                )}
                {p.example && (
                  <div>
                    <button onClick={() => setMore(!more)} className="inline-flex items-center gap-1 text-[12px] font-semibold text-slate-700">{more ? <ChevronDown size={13} /> : <ChevronRight size={13} />} Worked example</button>
                    {more && <div className="mt-1.5 space-y-1.5 text-[11.5px]"><pre className="whitespace-pre-wrap rounded-lg bg-slate-50 p-2 font-mono ring-1 ring-slate-200">{p.example.input}</pre><pre className="whitespace-pre-wrap rounded-lg bg-emerald-50/60 p-2 font-mono ring-1 ring-emerald-200">{p.example.output}</pre></div>}
                  </div>
                )}
                <TryIt key={step.id + ':' + p.variables.map((v) => v.name).join(',')} bp={bp} step={step} onChange={onChange} />
                <Improve key={'i' + step.id} bp={bp} step={step} onChange={onChange} />
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
