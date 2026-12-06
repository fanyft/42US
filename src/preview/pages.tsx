import { useMemo, useRef, useState, type ReactNode } from 'react'
import {
  ArrowRight,
  Check,
  CheckCircle2,
  CircleAlert,
  CloudUpload,
  Download,
  FileSpreadsheet,
  FileText,
  FileType2,
  FolderOpen,
  Globe,
  Loader2,
  RefreshCw,
  Pencil,
  Play,
  Send,
  Sparkles,
  Undo2,
  X,
  XCircle,
} from 'lucide-react'
import type { SpecBlock, SpecPage, SpecWorkflow } from '../build/spec'
import { TracedValue } from './EvidenceViewer'
import { actionsFor, countOf, decisionLabel, decisionTally, decisionText, metaFor, overrideOf, routedTo, toneOf, wordsFor, type Item } from '../build/sampleData'
import { sampleFileName } from '../build/files'
import { firstResultPage, templateOf, uploadPage, useApp } from './state'
import { StepList } from './StepList'
import { formatValue, groupTotal } from './sections'

/* ---------------------------- shared ---------------------------- */

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-3 md:flex-row md:items-start md:gap-6">
      <div className="min-w-0 flex-1">
        <h1 className="text-[20px] font-semibold tracking-tight text-slate-900 md:text-[22px]">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-[13.5px] leading-relaxed text-slate-500">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function Btn({ children, onClick, primary, disabled, small }: { children: ReactNode; onClick?: () => void; primary?: boolean; disabled?: boolean; small?: boolean }) {
  const { spec } = useApp()
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex items-center gap-1.5 rounded-lg font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${small ? 'px-2.5 py-1 text-[12px]' : 'px-3.5 py-2 text-[13px]'} ${primary ? 'text-white shadow-sm hover:brightness-110' : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}
      style={primary ? { background: spec.accent } : undefined}
    >
      {children}
    </button>
  )
}

const TONE = {
  problem: { color: '#dc2626', label: 'A problem' },
  attention: { color: '#d97706', label: 'Needs a look' },
  good: { color: '#16a34a', label: 'Looks fine' },
  neutral: { color: '#64748b', label: 'For information' },
}

/** A result's decision, as the page's action calls it; and the category it overrides, when the reviewer decided against it. */
export function StatusBadge({ wf, it }: { wf: SpecWorkflow; it: Item }) {
  const badge = <DecisionBadge wf={wf} it={it} />
  const overrides = overrideOf(wf, it)
  if (!overrides) return badge
  return (
    <span className="inline-flex shrink-0 flex-col items-end gap-0.5">
      {badge}
      <span className="whitespace-nowrap text-[10.5px] font-medium text-violet-700" title={`The reviewer decided against “${overrides}”`}>
        Overrides “{overrides}”
      </span>
    </span>
  )
}

function DecisionBadge({ wf, it }: { wf: SpecWorkflow; it: Item }) {
  const text = decisionText(wf, it)
  const tone = it.decision?.tone ?? (it.status === 'approved' ? 'positive' : it.status === 'dismissed' ? 'negative' : undefined)
  if (it.status === 'info')
    return <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">For information</span>
  if (tone === 'positive')
    return (
      <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-green-50 px-2 py-0.5 text-[11px] font-semibold text-green-700">
        <CheckCircle2 size={11} /> {text}
      </span>
    )
  if (tone === 'negative')
    return (
      <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700">
        <XCircle size={11} /> {text}
      </span>
    )
  if (tone === 'neutral')
    return (
      <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">
        <Check size={11} /> {text}
      </span>
    )
  return (
    <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700">
      <CircleAlert size={11} /> Open
    </span>
  )
}

/**
 * What a person can do to a result on this page: the page's own actions (as its UI block
 * defines them), or Undo once decided. Results reported for information, and pages without
 * actions, show none.
 */
export function ItemActions({ wf, it, page, compact }: { wf: SpecWorkflow; it: Item; page?: SpecPage; compact?: boolean }) {
  const { decideItem } = useApp()
  const actions = actionsFor(wf, page)
  if (it.status === 'info' || !actions.length) return null
  if (it.status !== 'open')
    return compact ? (
      <button title="Undo the decision" onClick={() => decideItem(wf.id, it.id, null)} className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[12px] text-slate-500 hover:bg-slate-100">
        <Undo2 size={13} /> Undo
      </button>
    ) : (
      <Btn small onClick={() => decideItem(wf.id, it.id, null)}>
        <Undo2 size={13} /> Undo
      </Btn>
    )
  const hover = { positive: 'hover:bg-green-50 hover:text-green-700', negative: 'hover:bg-red-50 hover:text-red-700', neutral: 'hover:bg-indigo-50 hover:text-indigo-700' }
  return (
    <span className="inline-flex flex-wrap gap-1">
      {actions.map((a, i) =>
        compact ? (
          <button key={a.label} title={a.label} onClick={() => decideItem(wf.id, it.id, a)} className={`inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[12px] font-medium text-slate-600 ${hover[a.tone]}`}>
            {a.tone === 'positive' ? <Check size={14} /> : a.tone === 'negative' ? <X size={14} /> : null} {a.label}
          </button>
        ) : (
          <Btn key={a.label} small primary={i === 0 && a.tone !== 'negative'} onClick={() => decideItem(wf.id, it.id, a)}>
            {a.tone === 'positive' ? <Check size={13} /> : a.tone === 'negative' ? <X size={13} /> : null} {a.label}
          </Btn>
        ),
      )}
    </span>
  )
}

export function EmptyRun({ wf }: { wf: SpecWorkflow }) {
  const { go, state } = useApp()
  const up = uploadPage(wf)
  const s = state[wf.id]
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
        <FolderOpen size={22} />
      </div>
      <h3 className="mt-3 text-[15px] font-semibold text-slate-800">{s.status === 'running' ? 'Processing…' : 'Nothing to show yet'}</h3>
      <p className="mt-1 max-w-sm text-[13px] text-slate-500">Results appear here once documents have been added and processed in “{wf.name}”.</p>
      {up && s.status !== 'running' && (
        <div className="mt-4">
          <Btn primary onClick={() => go({ kind: 'page', pageId: up.id })}>
            Go to {up.name} <ArrowRight size={14} />
          </Btn>
        </div>
      )}
    </div>
  )
}

export function OutputButtons({ wf }: { wf: SpecWorkflow }) {
  const { generate, downloadOutput, state, generating } = useApp()
  const s = state[wf.id]
  return (
    <>
      {wf.outputs.map((o) =>
        s.generated[o.id] ? (
          <Btn key={o.id} onClick={() => downloadOutput(wf, o)}>
            <Download size={14} /> {o.name}
          </Btn>
        ) : (
          <Btn key={o.id} primary disabled={s.status !== 'done' || generating[o.id]} onClick={() => generate(wf, o)}>
            {generating[o.id] ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />} Generate {o.name}
          </Btn>
        ),
      )}
    </>
  )
}

/** Says whether results came from the user's files or are sample data. */
export function SourceNote({ wf }: { wf: SpecWorkflow }) {
  const { state, go, kitFor, spec } = useApp()
  const s = state[wf.id]
  const kit = kitFor(wf)
  if (s.status !== 'done') return null
  const up = uploadPage(wf)
  const ran = s.processed ?? s.files
  if (s.source === 'files')
    return (
      <div className="mb-4 flex items-start gap-2 rounded-xl border border-green-200 bg-green-50 px-3.5 py-2.5 text-[12.5px] text-green-900">
        <FileText size={15} className="mt-px shrink-0" />
        <span>
          <b className="font-semibold">{kit && ran.length > 0 && ran.every((f) => kit.files.some((k) => sampleFileName(k) === f)) ? 'Results from Claude’s sample files' : 'Results from your files'}</b> ({ran.join(', ')}). {s.summary}{s.missing?.length ? ` Not provided: ${s.missing.join(', ')}.` : ''}
          {s.runNote && <b className="mt-1 block font-semibold text-amber-800">{s.runNote}</b>}
          {kit && kit.expected.length > 0 && ran.some((f) => kit.files.some((k) => sampleFileName(k) === f)) && (
            <details className="mt-1.5">
              <summary className="cursor-pointer font-semibold">Answer key: what a correct run should find ({kit.expected.length})</summary>
              <ul className="mt-1 space-y-0.5">
                {kit.expected.map((e, i) => (
                  <li key={i}>
                    • <b className="font-medium">{e.title}</b>
                    {e.detail ? `: ${e.detail}` : ''}
                  </li>
                ))}
              </ul>
            </details>
          )}
          {s.grade && (
            <div className="mt-1.5">
              {s.grade.status === 'checking' && (
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <Loader2 size={13} className="animate-spin" /> Checking these results against the answer key…
                </span>
              )}
              {s.grade.status === 'error' && <span className="text-amber-800">Couldn’t check against the answer key ({s.grade.error}).</span>}
              {s.grade.status === 'done' && s.grade.result && (
                <details>
                  <summary className="cursor-pointer font-semibold">
                    Score: found {s.grade.result.score} of {kit?.expected.length ?? s.grade.result.found.length} planted issues
                    {s.grade.result.extra ? `, plus ${s.grade.result.extra} possible false alarm${s.grade.result.extra === 1 ? '' : 's'} (problems raised that the answer key doesn’t list)` : ', with no false alarms'}
                  </summary>
                  <ul className="mt-1 space-y-0.5">
                    {s.grade.result.found.map((f, i) => (
                      <li key={i} className={f.found ? '' : 'text-red-700'}>
                        {f.found ? '✓' : '✗'} <b className="font-medium">{f.title}</b>
                        {f.evidence ? `: ${f.evidence}` : ''}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          )}
          {s.trace && s.trace.length > 0 && (
            <details className="mt-1.5">
              <summary className="cursor-pointer font-semibold">How these results were produced: {s.trace.filter((t) => t.status === 'done').length} step{s.trace.filter((t) => t.status === 'done').length === 1 ? '' : 's'}{s.trace.some((t) => t.skills.length) ? ', with skills' : ''}</summary>
              <div className="text-slate-700">
                <StepList steps={s.trace} accent={spec.accent} />
              </div>
            </details>
          )}
        </span>
      </div>
    )
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[12.5px] text-amber-900">
      <span className="min-w-0 flex-1">
        <b className="font-semibold">Sample results.</b> {s.runNote ?? 'Upload your own files and run again to have them analyzed.'}
      </span>
      {up && (
        <button onClick={() => go({ kind: 'page', pageId: up.id })} className="shrink-0 rounded-lg px-2 py-1 font-medium underline-offset-2 hover:underline">
          Upload files
        </button>
      )}
    </div>
  )
}

/* ---------------------------- upload ---------------------------- */

export function UploadPage({ page, wf, bare }: { page?: SpecPage; wf: SpecWorkflow; bare?: boolean }) {
  const { state, addFiles, removeFile, newRun, run, browse, spec, kitFor, addKitFiles, downloadSample, regenerateSamples, regenerating, canGenerate, setUi } = useApp()
  const regular = [...wf.inputs, ...wf.pullConnectors].some((b) => b.spec?.arrives === 'regularly')
  const s = state[wf.id]
  const meta = metaFor(wf)
  const kit = kitFor(wf)
  const kitFiles = kit ? kit.files.map((f) => ({ name: sampleFileName(f), about: f.about })) : []
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const docText = wf.inputs.map((i) => i.instructions).join(' ')
  const accepts = wf.design ? meta.accept : /\bpdf\b/i.test(docText) && !/word|excel/i.test(docText) ? 'PDF' : meta.accept
  const next = firstResultPage(wf)
  return (
    <div className={bare ? '' : 'mx-auto max-w-3xl'}>
      {!bare && page && <PageHeader title={page.name} description={page.intro || page.description || wf.inputs[0]?.instructions} />}
      {wf.inputs.length > 1 && (
        <div className="mb-4 rounded-2xl border border-slate-200 bg-white p-4">
          <div className="text-[12.5px] font-semibold text-slate-700">This workflow expects</div>
          <ul className="mt-1.5 space-y-1 text-[12.5px] text-slate-600">
            {wf.inputs.map((d) => (
              <li key={d.id} className="flex gap-2">
                <FileText size={14} className="mt-0.5 shrink-0 text-slate-400" />
                <span>
                  <b className="font-medium text-slate-800">{d.name}</b>
                  {d.instructions ? ` — ${d.instructions}` : ''}
                </span>
              </li>
            ))}
          </ul>
          <div className="mt-1.5 text-[11.5px] text-slate-400">Add them all here. Claude works out which file is which when you run.</div>
        </div>
      )}
      {kit ? (
        <div className="mb-4 rounded-2xl border border-violet-200 bg-violet-50/60 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <Sparkles size={15} className="text-violet-600" />
            <span className="flex-1 text-[13px] font-semibold text-slate-800">Sample files created by Claude</span>
            {canGenerate && (
              <Btn small disabled={!!regenerating[wf.id]} onClick={() => regenerateSamples(wf)}>
                {regenerating[wf.id] ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} New sample files
              </Btn>
            )}
          </div>
          <p className="mt-1 text-[12px] text-slate-500">
            Realistic, fictional files for this workflow with {kit.expected.length} issue{kit.expected.length === 1 ? '' : 's'} planted for the app to find. They’re added below; click Run to process them like real documents.
          </p>
          <ul className="mt-2 space-y-1">
            {kitFiles.map((f) => (
              <li key={f.name} className="flex items-center gap-2 text-[12.5px]">
                <FileText size={14} className="shrink-0 text-violet-500" />
                <span className="font-medium text-slate-700">{f.name}</span>
                <span className="min-w-0 flex-1 truncate text-slate-400">{f.about}</span>
                <button onClick={() => downloadSample(wf, f.name)} className="shrink-0 rounded-md px-1.5 py-0.5 text-[11.5px] font-medium text-violet-700 hover:bg-violet-100">
                  Download
                </button>
              </li>
            ))}
          </ul>
          {kit.missing?.length ? <p className="mt-2 text-[12px] text-amber-700">Claude couldn’t write {kit.missing.join(', ')}. Click New sample files to try again.</p> : null}
          {regenerating[wf.id] && <p className="mt-2 text-[12px] text-violet-700">Claude: {regenerating[wf.id]}</p>}
          {kitFiles.some((f) => !s.files.includes(f.name)) && (
            <button onClick={() => addKitFiles(wf)} className="mt-2 text-[12px] font-medium text-violet-700 hover:underline">
              Add them to this run
            </button>
          )}
        </div>
      ) : (
        canGenerate && (
          <div className="mb-4 flex flex-wrap items-center gap-2 rounded-2xl border border-dashed border-violet-300 px-4 py-3 text-[12.5px] text-slate-600">
            <Sparkles size={14} className="text-violet-600" />
            <span className="flex-1">No documents to hand? Claude can create realistic sample files for this workflow, with issues planted to find.</span>
            <Btn small disabled={!!regenerating[wf.id]} onClick={() => regenerateSamples(wf)}>
              {regenerating[wf.id] ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />} Create sample files
            </Btn>
            {regenerating[wf.id] && <div className="w-full text-[12px] text-violet-700">Claude: {regenerating[wf.id]}</div>}
          </div>
        )
      )}
      <div
        onDragOver={(e) => {
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setOver(false)
          addFiles(wf.id, Array.from(e.dataTransfer.files))
        }}
        onClick={() => input.current?.click()}
        className={`cursor-pointer rounded-2xl border-2 border-dashed bg-white px-6 py-12 text-center transition ${over ? 'border-current bg-slate-50' : 'border-slate-300 hover:border-slate-400'}`}
        style={over ? { color: spec.accent } : undefined}
      >
        <input ref={input} type="file" multiple hidden onChange={(e) => addFiles(wf.id, Array.from(e.target.files ?? []))} />
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl" style={{ background: spec.accentSoft, color: spec.accent }}>
          <CloudUpload size={22} />
        </div>
        <div className="mt-3 text-[15px] font-semibold text-slate-800">Drop files here or click to browse</div>
        <div className="mt-1 text-[12.5px] text-slate-500">Accepted: {accepts} · up to 50 MB each</div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {!kit && (
          <button onClick={() => addFiles(wf.id, meta.fileNames)} className="text-[12.5px] font-medium underline-offset-2 hover:underline" style={{ color: spec.accent }}>
            Use sample files
          </button>
        )}
        {wf.pullConnectors.map((c) => (
          <Btn key={c.id} small onClick={() => browse(wf, c)}>
            <Globe size={13} /> Browse {c.fields.tool || c.name}
          </Btn>
        ))}
      </div>

      {s.files.length > 0 && (
        <div className="mt-6 overflow-hidden rounded-2xl border border-slate-200 bg-white">
          {s.files.map((f) => {
            const done = s.status === 'done' && (s.processed ?? s.files).includes(f)
            return (
              <div key={f} className="flex items-center gap-3 border-b border-slate-100 px-4 py-3 last:border-0">
                <FileIcon name={f} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-medium text-slate-800">{f}</div>
                  <div className="text-[11.5px] text-slate-400">
                    {kitFiles.some((k) => k.name === f) ? 'Sample from Claude · ' : ''}
                    {done ? 'Processed' : s.status === 'done' ? 'New: not in these results yet' : 'Ready to process'}
                  </div>
                </div>
                {done ? (
                  <Check size={16} className="text-green-600" />
                ) : (
                  <button onClick={() => removeFile(wf.id, f)} title="Remove" className="rounded-md p-1 text-slate-400 hover:bg-slate-100">
                    <X size={14} />
                  </button>
                )}
              </div>
            )
          })}
        </div>
      )}

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-4 md:px-5">
        <div className="text-[13px] text-slate-600">
          {wf.processes.length ? (
            <>
              Next: <b className="font-semibold text-slate-800">{wf.processes.map((p) => p.name).join(' → ')}</b>
            </>
          ) : (
            'Files will be passed to the next step.'
          )}
          {canGenerate && wf.processes.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[12px]">
              <span className="text-slate-500">Run</span>
              {(
                [
                  ['steps', 'Step by step', 'Each block is its own Claude request, with its skills and the earlier steps’ results. Every step is traced.'],
                  ['quick', 'Quick (one request)', 'All blocks in a single Claude request: faster, less detail, no step trace.'],
                ] as const
              ).map(([k, label, tip]) => {
                const on = (s.ui?.runMode === 'quick' ? 'quick' : 'steps') === k
                return (
                  <button key={k} title={tip} onClick={() => setUi(wf.id, 'runMode', k)} className={`rounded-full border px-2.5 py-0.5 font-medium transition ${on ? 'border-transparent text-white' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`} style={on ? { background: spec.accent } : undefined}>
                    {label}
                  </button>
                )
              })}
            </div>
          )}
        </div>
        {s.status === 'done' && next ? (
          <span className="flex flex-wrap gap-2">
            <Btn onClick={() => newRun(wf.id)}>
              <RefreshCw size={14} /> {regular ? 'Start the next run' : 'Start a new run'}
            </Btn>
            <Btn primary onClick={() => run(wf.id)}>
              <Play size={14} /> {s.files.some((f) => !(s.processed ?? []).includes(f)) ? 'Run with the new files' : 'Run again'}
            </Btn>
          </span>
        ) : (
          <Btn primary disabled={!s.files.length || s.status === 'running'} onClick={() => run(wf.id)}>
            {s.status === 'running' ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />} {wf.processes[0]?.name ? `Run ${wf.processes[0].name.toLowerCase().startsWith('review') ? 'review' : 'analysis'}` : 'Continue'}
          </Btn>
        )}
      </div>
      {!!s.history?.length && <EarlierRuns wf={wf} />}
    </div>
  )
}

/** Runs kept when a new one started: what came in, what was found and decided. */
function EarlierRuns({ wf }: { wf: SpecWorkflow }) {
  const { state } = useApp()
  const runs = state[wf.id].history ?? []
  const w = wordsFor(wf)
  return (
    <div className="mt-6">
      <h2 className="mb-2 text-[13px] font-semibold uppercase tracking-[.08em] text-slate-400">Earlier runs</h2>
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        {runs.map((r) => {
          const tally = decisionTally(wf, r.items)
          return (
            <details key={r.runAt} className="border-b border-slate-100 last:border-0">
              <summary className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-0.5 px-4 py-3 text-[13px] hover:bg-slate-50">
                <span className="font-medium text-slate-800">{new Date(r.runAt).toLocaleString()}</span>
                <span className="text-slate-500">{countOf(r.items.length, w.one, w.many)}{tally ? ` · ${tally}` : ''}</span>
                {r.source === 'sample' && <span className="rounded bg-amber-100 px-1.5 text-[10.5px] font-semibold text-amber-800">sample</span>}
              </summary>
              <div className="space-y-1.5 px-4 pb-3 text-[12.5px] text-slate-600">
                <div className="text-slate-500">Files: {r.files.join(', ') || '—'}</div>
                {r.summary && <div>{r.summary}</div>}
                {r.decisionPath && <div className="text-cyan-800">{r.decisionPath}</div>}
                <ul className="divide-y divide-slate-100 rounded-lg border border-slate-100">
                  {r.items.map((i) => (
                    <li key={i.id} className="flex items-start gap-2 px-2.5 py-1.5">
                      <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: TONE[toneOf(wf, i)].color }} />
                      <span className="min-w-0 flex-1">
                        <span className="font-medium text-slate-800">{i.title}</span> <span className="text-slate-400">· {i.category}</span>
                        {i.note && <span className="block italic text-slate-500">Note: {i.note}</span>}
                      </span>
                      <StatusBadge wf={wf} it={i} />
                    </li>
                  ))}
                </ul>
              </div>
            </details>
          )
        })}
      </div>
    </div>
  )
}

function FileIcon({ name }: { name: string }) {
  const ext = name.split('.').pop()?.toLowerCase()
  const xl = ext === 'xlsx' || ext === 'csv' || ext === 'xls'
  const Icon = xl ? FileSpreadsheet : ext === 'docx' || ext === 'doc' ? FileType2 : FileText
  return (
    <span className={`flex h-9 w-9 items-center justify-center rounded-lg ${xl ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-600'}`}>
      <Icon size={17} />
    </span>
  )
}

/* ---------------------------- review ---------------------------- */

export function ReviewPage({ page, wf, bare, categories }: { page?: SpecPage; wf: SpecWorkflow; bare?: boolean; categories?: string[] }) {
  const { state, editItem, spec } = useApp()
  const s = state[wf.id]
  const meta = metaFor(wf)
  const words = wordsFor(wf)
  const actions = actionsFor(wf, page)
  const [filter, setFilter] = useState<string>('All')
  const [active, setActive] = useState<string | undefined>()
  const [editing, setEditing] = useState<string | undefined>()
  const [draft, setDraft] = useState('')
  const dom = templateOf(wf, s)
  const reviewable = s.items.filter((i) => !categories?.length || categories.includes(i.category))
  const shown = reviewable.filter((i) => filter === 'All' || i.category === filter || (filter === 'Open' && i.status === 'open'))
  const tiles: [string, number, string][] = actions.length
    ? [
        ['Open', reviewable.filter((i) => i.status === 'open').length, '#b45309'],
        ...actions.slice(0, 3).map((a) => [a.done, reviewable.filter((i) => (decisionLabel(wf, i) ?? '').toLowerCase() === a.label.toLowerCase()).length, a.tone === 'positive' ? '#15803d' : a.tone === 'negative' ? '#b91c1c' : '#4338ca'] as [string, number, string]),
      ]
    : [[`${words.many[0].toUpperCase()}${words.many.slice(1)}`, reviewable.length, '#334155']]
  const info = reviewable.filter((i) => i.status === 'info').length
  if (info) tiles.push(['For information', info, '#64748b'])
  const split = dom !== 'tb' && !bare

  return (
    <div>
      {!bare && page && <PageHeader title={page.name} description={page.intro || page.description} actions={<OutputButtons wf={wf} />} />}
      {!bare && <SourceNote wf={wf} />}
      {!bare && wf.decisions.length > 0 && s.decisionPath && (
        <div className="mb-4 flex items-center gap-2 rounded-xl border border-cyan-200 bg-cyan-50 px-3.5 py-2 text-[12.5px] text-cyan-900">
          <Sparkles size={14} /> <span>{s.source === 'files' ? s.decisionPath : `${wf.decisions[0].block.name}: ${s.decisionPath} (sample rule)`}</span>
        </div>
      )}
      {s.status !== 'done' ? (
        <EmptyRun wf={wf} />
      ) : (
        <div className={`grid grid-cols-1 gap-5 ${split ? 'lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]' : ''}`}>
          {split && (
            <div className="h-[420px] overflow-hidden rounded-2xl border border-slate-200 bg-slate-100 lg:sticky lg:top-0 lg:h-[calc(100vh-190px)] lg:min-h-[460px]">
              <div className="flex items-center gap-2 border-b border-slate-200 bg-white px-4 py-2.5 text-[12.5px] text-slate-600">
                <FileText size={14} /> {s.docPreview?.name ?? s.files[0] ?? meta.fileNames[0]}
                <span className="ml-auto text-slate-400">{s.docPreview ? 'Extracted text' : 'Page 3 of 24'}</span>
              </div>
              <div className="h-full overflow-auto p-3 pb-16 md:p-5">
                <DocumentViewer wf={wf} items={reviewable} activeId={active} onPick={setActive} dom={dom} doc={s.docPreview} />
              </div>
            </div>
          )}
          <div className="min-w-0">
            <div className="mb-3 grid gap-2" style={{ gridTemplateColumns: `repeat(${Math.min(tiles.length, 4)}, minmax(0, 1fr))` }}>
              {tiles.map(([k, v, c]) => (
                <div key={k as string} className="rounded-xl border border-slate-200 bg-white px-3 py-2.5">
                  <div className="text-[20px] font-semibold" style={{ color: c as string }}>
                    {v}
                  </div>
                  <div className="text-[11.5px] text-slate-500">{k}</div>
                </div>
              ))}
            </div>
            <div className="mb-3 flex flex-wrap gap-1.5">
              {['All', 'Open', ...meta.categories.filter((c) => reviewable.some((i) => i.category === c))].map((f) => (
                <button
                  key={f}
                  onClick={() => setFilter(f)}
                  className={`rounded-full px-3 py-1 text-[12px] font-medium transition ${filter === f ? 'text-white' : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}
                  style={filter === f ? { background: spec.accent } : undefined}
                >
                  {f}
                </button>
              ))}
            </div>
            <div className="space-y-2">
              {shown.map((it) => (
                <div
                  key={it.id}
                  onMouseEnter={() => setActive(it.id)}
                  className={`rounded-xl border bg-white p-3.5 transition ${active === it.id ? 'border-slate-300 shadow-md' : 'border-slate-200'} ${it.status === 'dismissed' ? 'opacity-60' : ''}`}
                >
                  <div className="flex items-start gap-2.5">
                    <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: TONE[toneOf(wf, it)].color }} title={TONE[toneOf(wf, it)].label} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-[13.5px] font-semibold text-slate-800">{it.title}</span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11.5px] text-slate-400">
                        <span className="font-medium text-slate-500">{it.category}</span>·<span>{it.location}</span>
                      </div>
                      {editing === it.id ? (
                        <div className="mt-2">
                          <textarea
                            autoFocus
                            value={draft}
                            onChange={(e) => setDraft(e.target.value)}
                            className="w-full rounded-lg border border-slate-200 p-2 text-[12.5px] focus:outline-none focus:ring-2"
                            rows={3}
                          />
                          <div className="mt-1.5 flex gap-1.5">
                            <Btn
                              small
                              primary
                              onClick={() => {
                                editItem(wf.id, it.id, { note: draft })
                                setEditing(undefined)
                              }}
                            >
                              Save note
                            </Btn>
                            <Btn small onClick={() => setEditing(undefined)}>
                              Cancel
                            </Btn>
                          </div>
                        </div>
                      ) : (
                        <>
                          <p className="mt-1.5 text-[12.5px] leading-relaxed text-slate-600">{it.detail}</p>
                          {it.note && <p className="mt-1.5 rounded-lg bg-slate-50 px-2.5 py-1.5 text-[12px] italic text-slate-600">Note: {it.note}</p>}
                        </>
                      )}
                    </div>
                    <StatusBadge wf={wf} it={it} />
                  </div>
                  {editing !== it.id && (
                    <div className="mt-2.5 flex flex-wrap gap-1.5 pl-[18px]">
                      <ItemActions wf={wf} it={it} page={page} />
                      <Btn
                        small
                        onClick={() => {
                          setDraft(it.note ?? '')
                          setEditing(it.id)
                        }}
                      >
                        <Pencil size={12} /> {it.note ? 'Edit note' : 'Add note'}
                      </Btn>
                    </div>
                  )}
                </div>
              ))}
              {!shown.length && <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-[13px] text-slate-500">No {words.many} in this view.</div>}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export function DocumentViewer({ items, activeId, onPick, dom, doc }: { wf: SpecWorkflow; items: Item[]; activeId?: string; onPick: (id: string) => void; dom: string; doc?: { name: string; text: string } }) {
  const mark = (anchor: string) => items.find((i) => i.anchor === anchor && i.status !== 'dismissed')
  const H = ({ anchor, children }: { anchor: string; children: ReactNode }) => {
    const it = mark(anchor)
    if (!it) return <>{children}</>
    const on = activeId === it.id
    return (
      <span
        onMouseEnter={() => onPick(it.id)}
        className={`relative cursor-pointer rounded px-0.5 ring-2 transition ${on ? 'bg-red-100 ring-red-500' : 'bg-red-50 ring-red-300'} ${it.status === 'approved' ? '!bg-green-50 !ring-green-500' : ''}`}
      >
        {children}
        <span className="absolute -right-2 -top-2 flex h-4 w-4 items-center justify-center rounded-full bg-red-500 text-[9px] font-bold text-white">!</span>
      </span>
    )
  }
  if (doc?.text) {
    return (
      <div className="mx-auto max-w-[620px] rounded-md bg-white px-5 py-5 shadow-md">
        <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-[1.55] text-slate-700">{doc.text.slice(0, 12000)}</pre>
      </div>
    )
  }
  if (dom === 'fs') {
    const rows: [string, string, string, string?][] = [
      ['Cash and cash equivalents', '1,204,800', '1,688,300'],
      ['Accounts receivable, net', '1,512,600', '1,377,200'],
      ['Inventories', '1,286,400', '1,198,750'],
      ['Prepaid expenses', '209,500', '187,100'],
    ]
    return (
      <div className="mx-auto min-w-[300px] max-w-[520px] rounded-md bg-white px-4 py-6 font-serif md:px-10 md:py-9 text-[12px] text-slate-800 shadow-md">
        <div className="text-center">
          <div className="text-[13px] font-bold uppercase tracking-wide">Northwind Traders, Inc.</div>
          <div className="mt-0.5 font-semibold">Consolidated Balance Sheet</div>
          <div className="text-[11px] text-slate-500">As of December 31, 2026 and 2025</div>
        </div>
        <table className="mt-5 w-full">
          <thead>
            <tr className="border-b border-slate-400 text-[11px]">
              <th className="pb-1 text-left font-semibold">Assets</th>
              <th className="pb-1 text-right font-semibold">2026</th>
              <th className="pb-1 text-right font-semibold">2025</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([a, b, c]) => (
              <tr key={a}>
                <td className="py-0.5">{a}</td>
                <td className="text-right tabular-nums">{b}</td>
                <td className="text-right tabular-nums">{c}</td>
              </tr>
            ))}
            <tr className="border-t border-slate-400 font-semibold">
              <td className="py-1">Total current assets</td>
              <td className="text-right tabular-nums">
                <H anchor="tca">4,212,300</H>
              </td>
              <td className="text-right tabular-nums">4,451,350</td>
            </tr>
            <tr>
              <td className="py-0.5">Property and equipment, net</td>
              <td className="text-right tabular-nums">9,820,000</td>
              <td className="text-right tabular-nums">9,410,500</td>
            </tr>
            <tr>
              <td className="py-0.5">
                Right-of-use assets (<H anchor="note9">Note 9</H>)
              </td>
              <td className="text-right tabular-nums">1,250,000</td>
              <td className="text-right tabular-nums">—</td>
            </tr>
            <tr className="border-y-2 border-double border-slate-500 font-bold">
              <td className="py-1">Total assets</td>
              <td className="text-right tabular-nums">15,282,300</td>
              <td className="text-right tabular-nums">13,861,850</td>
            </tr>
          </tbody>
        </table>
        <table className="mt-5 w-full">
          <thead>
            <tr className="border-b border-slate-400 text-[11px]">
              <th className="pb-1 text-left font-semibold">Liabilities and equity</th>
              <th />
              <th />
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="py-0.5">Accounts payable</td>
              <td className="text-right tabular-nums">944,100</td>
              <td className="text-right tabular-nums">871,600</td>
            </tr>
            <tr>
              <td className="py-0.5">Accrued liabilities</td>
              <td className="text-right tabular-nums">1,120,750</td>
              <td className="text-right tabular-nums">680,200</td>
            </tr>
            <tr>
              <td className="py-0.5">Long-term debt (Note 7)</td>
              <td className="text-right tabular-nums">
                <H anchor="debt">12,600,000</H>
              </td>
              <td className="text-right tabular-nums">13,400,000</td>
            </tr>
            <tr>
              <td className="py-0.5">
                Net income for the year (<H anchor="ni">see cash flows</H>)
              </td>
              <td className="text-right tabular-nums">1,284,500</td>
              <td className="text-right tabular-nums">1,102,900</td>
            </tr>
          </tbody>
        </table>
        <p className="mt-6 text-[10.5px] italic text-slate-500">The accompanying notes are an integral part of these consolidated financial statements.</p>
      </div>
    )
  }
  // Generic document mock with highlights mapped to items
  return (
    <div className="mx-auto max-w-[520px] rounded-md bg-white px-5 py-6 shadow-md md:px-9 md:py-8">
      <div className="h-3 w-40 rounded bg-slate-300" />
      <div className="mt-2 h-2 w-24 rounded bg-slate-200" />
      {items.slice(0, 6).map((it, i) => (
        <div key={it.id} className="mt-5 space-y-1.5" onMouseEnter={() => onPick(it.id)}>
          <div className="h-2 w-full rounded bg-slate-100" />
          <div
            className={`flex items-center rounded px-1.5 py-1 text-[11px] ring-2 transition ${activeId === it.id ? 'bg-amber-100 ring-amber-500' : it.status === 'approved' ? 'bg-green-50 ring-green-400' : it.status === 'dismissed' ? 'bg-white ring-slate-200' : 'bg-amber-50 ring-amber-300'}`}
          >
            <span className="truncate text-slate-700">{it.location} — {it.title}</span>
          </div>
          <div className="h-2 rounded bg-slate-100" style={{ width: `${70 + ((i * 13) % 30)}%` }} />
        </div>
      ))}
      <div className="mt-5 h-2 w-3/4 rounded bg-slate-100" />
    </div>
  )
}

/* --------------------------- dashboard --------------------------- */

export function DashboardPage({ page, wf }: { page: SpecPage; wf: SpecWorkflow }) {
  const { state, spec } = useApp()
  const s = state[wf.id]
  const dom = templateOf(wf, s)
  const flagged = s.items.filter((i) => i.status !== 'info' && (toneOf(wf, i) === 'problem' || toneOf(wf, i) === 'attention'))
  const bars = useMemo(() => {
    if (dom === 'tb')
      return s.items
        .map((i) => ({ label: String(i.cols?.account ?? i.title), value: Number(i.cols?._abs ?? 0), display: String(i.cols?.change ?? '') }))
        .sort((a, b) => b.value - a.value)
        .slice(0, 7)
    const by = new Map<string, number>()
    s.items.forEach((i) => by.set(i.category, (by.get(i.category) ?? 0) + 1))
    return [...by.entries()].map(([label, value]) => ({ label, value, display: String(value) }))
  }, [s.items, dom])
  const max = Math.max(...bars.map((b) => b.value), 1)
  return (
    <div>
      <PageHeader title={page.name} description={page.intro || page.description} actions={<OutputButtons wf={wf} />} />
      <SourceNote wf={wf} />
      {s.status !== 'done' ? (
        <EmptyRun wf={wf} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {[
              ['Files processed', s.files.length],
              [dom === 'tb' ? 'Accounts analyzed' : `${wordsFor(wf).many[0].toUpperCase()}${wordsFor(wf).many.slice(1)}`, s.items.length],
              [`Flagged`, flagged.length],
              ['Resolved', flagged.filter((i) => i.status !== 'open').length],
            ].map(([k, v]) => (
              <div key={k as string} className="rounded-2xl border border-slate-200 bg-white p-4">
                <div className="text-[12px] font-medium text-slate-500">{k}</div>
                <div className="mt-1 text-[22px] font-semibold tracking-tight text-slate-900 md:text-[26px]">{v}</div>
              </div>
            ))}
          </div>
          <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
            <div className="rounded-2xl border border-slate-200 bg-white p-5">
              <div className="text-[13.5px] font-semibold text-slate-800">{dom === 'tb' ? 'Largest movements vs prior year' : `${wordsFor(wf).many[0].toUpperCase()}${wordsFor(wf).many.slice(1)} by type`}</div>
              <div className="mt-4 space-y-2.5">
                {bars.map((b) => (
                  <div key={b.label} className="group" title={`${b.label}: ${b.display}`}>
                    <div className="mb-1 flex justify-between text-[11.5px]">
                      <span className="truncate text-slate-600">{b.label}</span>
                      <span className="tabular-nums text-slate-500">{b.display}</span>
                    </div>
                    <div className="h-2.5 rounded-full bg-slate-100">
                      <div className="h-full rounded-full transition-all group-hover:brightness-110" style={{ width: `${(b.value / max) * 100}%`, background: spec.accent }} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <ItemsTable wf={wf} items={dom === 'tb' ? flagged : s.items} compact />
          </div>
        </>
      )}
    </div>
  )
}

/* ----------------------------- table ----------------------------- */

export function ItemsTable({ wf, page, items, compact, columnKeys, groupBy }: { wf: SpecWorkflow; page?: SpecPage; items: Item[]; compact?: boolean; columnKeys?: string[]; groupBy?: string }) {
  const { editItem, evidence } = useApp()
  /** With a source document open beside the table, rows drop their explanations to keep the figures in view */
  const narrow = evidence?.wfId === wf.id
  const currency = wf.design?.currency
  const meta = metaFor(wf)
  const words = wordsFor(wf)
  const picked = columnKeys?.length ? meta.columns.filter((c) => columnKeys.includes(c.key)) : []
  const cols = picked.length ? picked : compact ? meta.columns.slice(0, 3) : meta.columns
  const [editing, setEditing] = useState<string>()
  const [draft, setDraft] = useState('')
  const groupOf = (it: Item): string =>
    groupBy === 'category' ? it.category : groupBy === 'severity' ? `${it.severity[0].toUpperCase()}${it.severity.slice(1)} priority` : groupBy === 'status' ? decisionText(wf, it) : String(it.cols?.[groupBy ?? ''] ?? '—')
  const groups: [string | null, Item[]][] = []
  if (groupBy) {
    const m = new Map<string, Item[]>()
    for (const it of items) m.set(groupOf(it), [...(m.get(groupOf(it)) ?? []), it])
    groups.push(...m.entries())
  } else groups.push([null, items])
  const span = cols.length + 2
  const row = (it: Item) => (
    <tr key={it.id} className={`border-t border-slate-100 align-top hover:bg-slate-50/60 ${it.status === 'dismissed' ? 'text-slate-400' : ''}`}>
      {cols.map((c) => (
        <td key={c.key} className={`px-3.5 py-2.5 text-slate-700 ${c.align === 'right' ? 'text-right tabular-nums' : ''} ${c !== cols[0] ? 'whitespace-nowrap' : narrow ? 'min-w-[150px] max-w-[220px]' : 'min-w-[220px]'}`}>
          {c === cols[0] && <span className="mr-1.5 inline-block h-2 w-2 rounded-full align-middle" style={{ background: TONE[toneOf(wf, it)].color }} title={TONE[toneOf(wf, it)].label} />}
          <TracedValue wf={wf} it={it} field={c.key}>{formatValue(it.cols?.[c.key] ?? (it as unknown as Record<string, unknown>)[c.key] ?? '', c.format, currency)}</TracedValue>
          {c === cols[0] && !compact && (
            <div className="mt-0.5 max-w-[46ch] text-[11.5px] leading-snug text-slate-500">
              <div className="font-medium text-slate-700">{[groupBy !== 'category' && it.category, c.key !== 'title' && it.title].filter(Boolean).join(' · ')}</div>
              {it.detail && !narrow && <div>{it.detail}</div>}
            </div>
          )}
          {c === cols[0] && editing === it.id && (
            <div className="mt-1.5">
              <textarea autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} rows={2} placeholder="Add a note (it doesn’t change the decision)…" className="w-full rounded-md border border-slate-200 px-2 py-1 text-[12px]" />
              <div className="mt-1 flex gap-1">
                <Btn
                  small
                  primary
                  onClick={() => {
                    editItem(wf.id, it.id, { note: draft.trim() || undefined })
                    setEditing(undefined)
                  }}
                >
                  Save note
                </Btn>
                <Btn small onClick={() => setEditing(undefined)}>
                  Cancel
                </Btn>
              </div>
            </div>
          )}
          {c === cols[0] && it.note && editing !== it.id && <div className="mt-1 rounded-md bg-slate-50 px-2 py-1 text-[11.5px] italic text-slate-600">Note: {it.note}</div>}
        </td>
      ))}
      <td className="px-3.5 py-2.5">
        <StatusBadge wf={wf} it={it} />
      </td>
      <td className="whitespace-nowrap px-3.5 py-2 text-right">
        <span className="inline-flex gap-1">
          <ItemActions wf={wf} it={it} page={page} compact />
          <button
            title={it.note ? 'Edit note' : 'Add note'}
            onClick={() => {
              setDraft(it.note ?? '')
              setEditing(it.id)
            }}
            className="rounded-md p-1 text-slate-500 hover:bg-slate-100"
          >
            <Pencil size={14} />
          </button>
        </span>
      </td>
    </tr>
  )
  return (
    <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
      <table className="w-full min-w-[560px] text-[12.5px]">
        <thead className="bg-slate-50 text-[11.5px] font-semibold text-slate-500">
          <tr>
            {cols.map((c) => (
              <th key={c.key} className={`px-3.5 py-2.5 ${c.align === 'right' ? 'text-right' : 'text-left'}`}>
                {c.label}
              </th>
            ))}
            <th className="px-3.5 py-2.5 text-left">Decision</th>
            <th className="px-3.5 py-2.5" />
          </tr>
        </thead>
        {groups.map(([name, list]) => (
          <tbody key={name ?? 'all'}>
            {name !== null && (
              <tr className="border-t border-slate-200 bg-slate-50/70">
                <td colSpan={span} className="px-3.5 py-2 text-[12px] font-semibold text-slate-700">
                  {name} <span className="font-normal text-slate-500">· {countOf(list.length, words.one, words.many)}{(() => {
                    const t = groupTotal(cols, list, currency)
                    return t ? ` · ${t.label} ${t.text}` : ''
                  })()}</span>
                </td>
              </tr>
            )}
            {list.map(row)}
          </tbody>
        ))}
      </table>
    </div>
  )
}

export function TablePage({ page, wf }: { page: SpecPage; wf: SpecWorkflow }) {
  const { state } = useApp()
  const s = state[wf.id]
  return (
    <div>
      <PageHeader title={page.name} description={page.intro || page.description} actions={<OutputButtons wf={wf} />} />
      <SourceNote wf={wf} />
      {s.status !== 'done' ? <EmptyRun wf={wf} /> : <ItemsTable wf={wf} items={s.items} />}
    </div>
  )
}

export function GenericPage({ page, wf }: { page: SpecPage; wf: SpecWorkflow }) {
  const { state, toast } = useApp()
  const s = state[wf.id]
  const actions = (page.block?.fields.actions || '')
    .split(/[,;]|\band\b/)
    .map((a) => a.trim().replace(/\.$/, ''))
    .filter(Boolean)
    .slice(0, 4)
  return (
    <div>
      <PageHeader
        title={page.name}
        description={page.intro || page.description}
        actions={
          <>
            {actions.map((a) => (
              <Btn key={a} onClick={() => toast(`${a[0].toUpperCase()}${a.slice(1)} — done`)}>
                {a[0].toUpperCase() + a.slice(1)}
              </Btn>
            ))}
            <OutputButtons wf={wf} />
          </>
        }
      />
      <SourceNote wf={wf} />
      {s.status === 'done' && (
        <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
          {[
            ['Results', s.items.length],
            ['Open', s.items.filter((i) => i.status === 'open').length],
            ['Decided', s.items.filter((i) => i.status === 'approved' || i.status === 'dismissed').length],
            ['Files', s.files.length],
          ].map(([k, v]) => (
            <div key={k as string} className="rounded-2xl border border-slate-200 bg-white p-4">
              <div className="text-[12px] font-medium text-slate-500">{k}</div>
              <div className="mt-1 text-[20px] font-semibold text-slate-900">{v}</div>
            </div>
          ))}
        </div>
      )}
      {s.status !== 'done' ? <EmptyRun wf={wf} /> : <ItemsTable wf={wf} items={s.items} />}
    </div>
  )
}

/* ---------------------------- outputs ---------------------------- */

export function OutputsPage({ wf, bare }: { wf: SpecWorkflow; bare?: boolean }) {
  const { state, generate, downloadOutput, send, generating, spec } = useApp()
  const s = state[wf.id]
  const w = wordsFor(wf)
  const decided = (o: SpecBlock) => {
    const r = routedTo(wf, o.id, s.items)
    const parts = decisionTally(wf, r.items)
    return r.via
      ? `Receives the ${w.many} marked ${r.via.map((v) => `“${v}”`).join(' or ')}: ${r.items.length} so far.`
      : `${countOf(r.items.length, w.one, w.many)}${parts ? `: ${parts}` : ''}. Claude includes them as the output’s instructions say.`
  }
  return (
    <div className={bare ? '' : 'mx-auto max-w-3xl'}>
      {!bare && <PageHeader title="Outputs" description={`Files produced by “${wf.name}”.`} />}
      {s.status !== 'done' && <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-[12.5px] text-amber-800">Run the workflow first to generate outputs.</div>}
      <div className="space-y-3">
        {wf.outputs.map((o) => (
          <OutputCard key={o.id} o={o} ready={s.status === 'done'} done={!!s.generated[o.id]} busy={!!generating[o.id]} sub={decided(o)} onGenerate={() => generate(wf, o)} onDownload={() => downloadOutput(wf, o)} accent={spec.accent} />
        ))}
        {wf.pushConnectors.map((c) => (
          <div key={c.id} className="flex items-center gap-4 rounded-2xl border border-slate-200 bg-white p-4">
            <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
              <Send size={19} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[14px] font-semibold text-slate-800">{c.name}</div>
              <div className="truncate text-[12.5px] text-slate-500">{c.instructions}</div>
              {s.sent[c.id] && <div className="mt-0.5 text-[12px] font-medium text-green-700">Sent {new Date(s.sent[c.id]).toLocaleTimeString()}</div>}
            </div>
            <Btn primary disabled={!wf.outputs.every((o) => s.generated[o.id])} onClick={() => send(wf, c)}>
              <Send size={14} /> Send
            </Btn>
          </div>
        ))}
      </div>
    </div>
  )
}

function OutputCard({ o, ready, done, busy, sub, onGenerate, onDownload, accent }: { o: SpecBlock; ready: boolean; done: boolean; busy: boolean; sub: string; onGenerate: () => void; onDownload: () => void; accent: string }) {
  const fmt = o.fields.format || 'PDF'
  const xl = fmt === 'Excel' || fmt === 'CSV'
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 md:flex-nowrap md:gap-4">
      <span className={`flex h-11 w-11 items-center justify-center rounded-xl ${xl ? 'bg-green-50 text-green-700' : fmt === 'Word' ? 'bg-blue-50 text-blue-700' : 'bg-red-50 text-red-600'}`}>
        {xl ? <FileSpreadsheet size={20} /> : <FileText size={20} />}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-[14px] font-semibold text-slate-800">
          {o.name} <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10.5px] font-semibold text-slate-500">{fmt}</span>
        </div>
        <div className="truncate text-[12.5px] text-slate-500">{o.instructions}</div>
        <div className="mt-0.5 text-[11.5px] text-slate-400">{done ? 'Ready to download' : sub}</div>
      </div>
      {done ? (
        <button onClick={onDownload} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3.5 py-2 text-[13px] font-medium text-slate-700 hover:bg-slate-50">
          <Download size={14} /> Download
        </button>
      ) : (
        <button disabled={!ready || busy} onClick={onGenerate} className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-[13px] font-medium text-white disabled:opacity-50" style={{ background: accent }}>
          {busy ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />} Generate
        </button>
      )}
    </div>
  )
}
