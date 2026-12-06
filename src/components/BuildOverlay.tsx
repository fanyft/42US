import { useEffect, useState } from 'react'
import { AlertTriangle, Check, HelpCircle, Loader2, Sparkles } from 'lucide-react'
import { describeChange, type AppSpec } from '../build/spec'
import type { FlowAnalysis } from '../build/design'
import { plural } from '../build/sampleData'

interface Props {
  spec: AppSpec
  mode: 'build' | 'update' | 'rebuild'
  onDone: () => void
  /** Claude is designing the app */
  pending?: boolean
  /** Whether Claude takes part in this build */
  ai?: boolean
  /** When the Claude request started (for the timer) */
  startedAt?: number
  /** Why Claude's design failed, if it did */
  error?: string
  /** Workflow ids Claude was asked to (re)design */
  designing?: string[]
  /** Answers to Claude's questions: the app is designed again with them */
  onAnswer?: (answers: { question: string; answer: string }[]) => void
  /** Why Claude wasn't used, when it wasn't */
  noAiReason?: string
  /** Where the three Claude passes are */
  stage?: 'analyzing' | 'questions' | 'applying' | 'drafting' | 'designing' | 'reviewing' | 'sampling' | 'done'
  /** When the current pass started */
  stageStartedAt?: number
  /** Seconds each finished pass took */
  times?: { analyze?: number; draft?: number; design?: number; review?: number; sample?: number }
  /** Claude's analysis of the flowchart (pass 1) */
  analysis?: FlowAnalysis
  /** Problems found checking the blocks' details against each other */
  checks?: string[]
  /** Details Claude wrote on blocks that didn't define them */
  proposed?: { blockId: string; name: string; parts: string[] }[]
  /** Why Claude couldn't write the details, if it couldn't */
  draftError?: string
  /** Continue without answering Claude's questions */
  onSkip?: () => void
  /** What the sample-data pass is doing right now */
  sampleProgress?: string
  /** How Claude changed the flowchart from the answers to its questions */
  answerChanges?: string[]
  /** Why the answers couldn't be put on the flowchart */
  answerError?: string
  /** Which round of questions is showing (2+ are follow-ups raised by earlier answers) */
  round?: number
}

const SECTION_NAME: Record<string, string> = {
  upload: 'file upload & run',
  stats: 'headline figures',
  reconciliation: 'reconciliation',
  findings: 'findings to review',
  table: 'results table',
  records: 'editable records',
  comparison: 'side-by-side comparison',
  document: 'document view',
  chart: 'chart',
  checklist: 'checklist',
  decision: 'decision outcome',
  missing: 'document status',
  outputs: 'outputs',
  signoff: 'sign-off',
  text: 'explanation',
}

const PART_LABEL: Record<string, string> = { produces: 'what it produces', rule: 'its rule', page: 'layout and actions', arrives: 'how often it comes in' }

const KIND_NAME: Record<string, string> = {
  upload: 'add files',
  review: 'review results',
  dashboard: 'dashboard',
  table: 'results table',
  generic: 'page',
}

/**
 * Build progress that reports only what is really happening:
 * 1) reading the flowchart (instant, local), 2) the Claude request (live timer,
 * then what Claude understood and designed), 3) opening the preview.
 */
export default function BuildOverlay({ spec, mode, onDone, pending, ai, error, designing, onAnswer, noAiReason, stage, stageStartedAt, times, analysis, checks, proposed, draftError, onSkip, sampleProgress, answerChanges, answerError, round }: Props) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!pending) return
    const t = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(t)
  }, [pending])

  // Without Claude (or when nothing needs redesigning) there is nothing to read: continue on our own
  const claudeDone = ai && !pending
  const designed = spec.workflows.filter((w) => w.design && (!designing || designing.includes(w.id)))
  const st = stage ?? (pending ? 'designing' : 'done')
  const questions = st === 'questions' ? (analysis?.questions ?? []) : []
  const asking = questions.length > 0 && !!onAnswer
  const needsReading = (claudeDone && !error && designed.length > 0) || !!noAiReason || !!error || asking
  const [choice, setChoice] = useState<Record<number, number | 'other'>>({})
  const [other, setOther] = useState<Record<number, string>>({})
  // follow-up questions start with fresh selections
  useEffect(() => {
    setChoice({})
    setOther({})
  }, [round])
  const answerOf = (i: number) => {
    const q = questions[i]
    const c = choice[i] ?? (q.recommended !== undefined ? q.recommended : q.options.length ? 0 : 'other')
    return c === 'other' ? (other[i] ?? '').trim() : q.options[c]
  }
  const allAnswered = questions.every((_, i) => !!answerOf(i))
  const submit = (useRecommended: boolean) =>
    onAnswer?.(
      questions.map((q, i) => ({
        question: q.question,
        answer: useRecommended ? (q.options[q.recommended ?? 0] ?? answerOf(i)) : answerOf(i),
      })).filter((a) => a.answer),
    )
  useEffect(() => {
    if (pending || needsReading) return
    const t = setTimeout(onDone, error ? 2600 : 700)
    return () => clearTimeout(t)
  }, [pending, needsReading, onDone, error])

  const live = stageStartedAt ? Math.max(0, Math.round((now - stageStartedAt) / 1000)) : 0
  const order = ['analyzing', 'questions', 'applying', 'drafting', 'designing', 'reviewing', 'sampling', 'done']
  const after = (x: string) => order.indexOf(st) > order.indexOf(x)
  const blocks = spec.counts.blocks
  const uiBlocks = spec.workflows.flatMap((w) => w.steps.filter((x) => x.type === 'ui'))
  const docBlocks = spec.workflows.flatMap((w) => w.inputs)
  const outputs = spec.workflows.flatMap((w) => w.outputs)
  const decisions = spec.workflows.flatMap((w) => w.decisions)
  const ch = spec.changes ?? []

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-sm md:p-6">
      <div className="flex max-h-full w-full max-w-[620px] animate-fade-in flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="shrink-0 bg-gradient-to-br from-indigo-600 via-indigo-600 to-violet-600 px-6 pb-5 pt-5 text-white md:px-7">
          <div className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-[.12em] text-indigo-100">
            <Sparkles size={14} /> {mode === 'update' ? `Updating to version ${spec.version}` : mode === 'rebuild' ? 'Rebuilding your app from scratch' : 'Building your app'}
          </div>
          <div className="mt-1.5 text-[22px] font-semibold tracking-tight">{spec.name}</div>
        </div>

        <ol className="scroll-thin min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5 md:px-7">
          {/* 1. Local, instant: what the flowchart contains */}
          <Step state="done" title={mode === 'update' ? `Compared your flowchart with version ${spec.version - 1}` : 'Read your flowchart'}>
            {mode === 'update' ? (
              <>
                <Line>
                  {ch.length} change{ch.length === 1 ? '' : 's'} found:
                </Line>
                {ch.slice(0, 6).map((c, i) => (
                  <Line key={i}>• {describeChange(c)}</Line>
                ))}
                {ch.length > 6 && <Line>…and {ch.length - 6} more</Line>}
              </>
            ) : (
              <>
                <Line>
                  {blocks} blocks · {spec.counts.connections} connections · {spec.workflows.length} workflow{spec.workflows.length === 1 ? '' : 's'} ({spec.workflows.map((w) => w.name).join(', ')})
                </Line>
                <Line>Page blocks: {uiBlocks.map((b) => b.name).join(', ') || 'none'} · Document blocks: {docBlocks.map((b) => b.name).join(', ') || 'none'}</Line>
                {(outputs.length > 0 || decisions.length > 0) && (
                  <Line>
                    {outputs.length > 0 && `Outputs: ${outputs.map((o) => `${o.name} (${o.fields.format || 'PDF'})`).join(', ')}`}
                    {outputs.length > 0 && decisions.length > 0 && ' · '}
                    {decisions.length > 0 && `Decisions: ${decisions.map((d) => d.block.name).join(', ')}`}
                  </Line>
                )}
              </>
            )}
          </Step>

          {/* 2–4. The real Claude passes */}
          {ai ? (
            <>
              <Step
                state={st === 'analyzing' ? 'active' : analysis ? 'done' : error && !after('analyzing') ? 'error' : 'skipped'}
                title={st === 'analyzing' ? `Claude is studying your flowchart… ${live}s` : analysis ? `Claude studied your flowchart${times?.analyze !== undefined ? ` (${times.analyze}s)` : ''}` : 'Study the flowchart'}
              >
                {st === 'analyzing' && (
                  <Line>
                    Working out what every block must do, the data flowing between them, how decisions route and what each output needs
                    {designing && designing.length < spec.workflows.length ? ` (for ${designing.length} changed workflow${designing.length === 1 ? '' : 's'})` : ''}. Most capable model, thinking hard: this can take a minute or two.
                  </Line>
                )}
                {analysis?.workflows.map((a) => {
                  const w = spec.workflows.find((x) => x.id === a.id)
                  return (
                    <div key={a.id} className="mt-2 rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 text-[12.5px] leading-relaxed text-slate-600">
                      <div className="font-semibold text-slate-800">{w?.name ?? 'Workflow'}: {a.goal}</div>
                      <div className="mt-1 text-slate-500">
                        Understood {a.steps.length} processing step{a.steps.length === 1 ? '' : 's'}, {a.decisions.length} decision{a.decisions.length === 1 ? '' : 's'}, {a.outputs.length} output{a.outputs.length === 1 ? '' : 's'} and {a.inputs.length} input{a.inputs.length === 1 ? '' : 's'}.
                      </div>
                      {a.steps.slice(0, 4).map((x, i) => (
                        <div key={i} className="mt-1 flex gap-2">
                          <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-slate-400" />
                          <span>
                            <b className="font-medium text-slate-700">{x.block}:</b> {x.does}
                          </span>
                        </div>
                      ))}
                      {a.assumptions.length > 0 && (
                        <div className="mt-2">
                          <div className="font-medium text-slate-700">Claude will assume</div>
                          {a.assumptions.map((x, i) => (
                            <div key={i}>• {x}</div>
                          ))}
                        </div>
                      )}
                      {a.gaps.length > 0 && (
                        <div className="mt-2 text-amber-800">
                          <div className="font-medium">Gaps found</div>
                          {a.gaps.map((x, i) => (
                            <div key={i}>• {x}</div>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })}
              </Step>

              {(st === 'applying' || answerChanges || answerError) && (
                <Step
                  state={st === 'applying' ? 'active' : answerError ? 'error' : 'done'}
                  title={st === 'applying' ? `Claude is putting your answers on the flowchart… ${live}s` : answerError ? 'Your answers couldn’t be put on the flowchart' : 'Claude updated your flowchart with your answers'}
                >
                  {st === 'applying' && <Line>Editing the blocks your answers affect. It won’t study the whole flowchart again; it only asks a follow-up if an answer opens something new (at most 3 rounds).</Line>}
                  {answerError && <Line tone="error">{answerError.replace(/\.$/, '')}. Your answers were saved in the decision log (Brief tab) and the build continued with them.</Line>}
                  {!answerError && answerChanges && (answerChanges.length ? answerChanges.map((c, i) => <Line key={i}>• {c}</Line>) : <Line>No block needed changing; your answers are saved in the decision log (Brief tab).</Line>)}
                  {!answerError && answerChanges && answerChanges.length > 0 && <Line>Undo in the builder reverts these edits.</Line>}
                </Step>
              )}

              <Step
                state={st === 'drafting' ? 'active' : after('drafting') ? (draftError ? 'error' : 'done') : 'todo'}
                title={st === 'drafting' ? `Claude is writing the app’s details on your flowchart… ${live}s` : after('drafting') ? (draftError ? 'Claude couldn’t write the details' : proposed?.length ? `Claude proposed details for ${proposed.length} block${proposed.length === 1 ? '' : 's'}${times?.draft !== undefined ? ` (${times.draft}s)` : ''}` : 'Every block already defines its details') : 'Define what each block does in the app'}
              >
                {st === 'drafting' && <Line>For blocks that don’t define them yet: what each step produces, each decision’s rule, each page’s layout and actions. Details you’ve already set are kept exactly.</Line>}
                {draftError && <Line tone="error">{draftError.replace(/\.$/, '')}. Blocks without details use plain defaults.</Line>}
                {after('drafting') && !!proposed?.length && (
                  <>
                    {proposed.map((x) => (
                      <Line key={x.blockId}>
                        • <b className="font-medium text-slate-700">{x.name}</b>: {x.parts.map((p) => PART_LABEL[p] ?? p).join(', ')}
                      </Line>
                    ))}
                    <Line>They’re on the flowchart, marked “Proposed”: open a block to check or change them, then Update App.</Line>
                  </>
                )}
              </Step>

              <Step
                state={st === 'designing' ? 'active' : order.indexOf(st) < order.indexOf('designing') ? 'todo' : error && !designed.length ? 'error' : 'done'}
                title={st === 'designing' ? `Claude is writing the content… ${live}s` : error && after('designing') && !designed.length ? 'Claude couldn’t write the content' : after('designing') ? `Claude wrote the content${times?.design !== undefined ? ` (${times.design}s)` : ''}` : 'Write the content'}
              >
                {st === 'designing' && <Line>Sample results, page introductions and its understanding of each workflow, following the details on your blocks.</Line>}
                {error && <Line tone="error">{error.replace(/\.$/, '')}. The app was built from built-in templates instead; try again with Update App.</Line>}
                {after('designing') &&
                  !error &&
                designed.map((w) => (
                  <div key={w.id} className="mt-2 rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5">
                    <div className="text-[13px] font-semibold text-slate-800">How Claude understood “{w.name}”</div>
                    <ul className="mt-1.5 space-y-1 text-[12.5px] leading-relaxed text-slate-600">
                      {(w.design!.understanding.length ? w.design!.understanding : [w.design!.summary ?? '']).map((u, i) => (
                        <li key={i} className="flex gap-2">
                          <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-slate-400" />
                          <span>{u}</span>
                        </li>
                      ))}
                    </ul>
                    <div className="mt-2.5 grid gap-1 text-[12px] text-slate-500">
                      <div>
                        <b className="font-semibold text-slate-700">Results:</b> {w.design!.itemNounPlural || plural(w.design!.itemNoun)} in {w.design!.categories.length} categories ({w.design!.categories.join(', ')}) · {w.design!.items.length} sample results
                      </div>
                      <div>
                        <b className="font-semibold text-slate-700">Fields:</b> {w.design!.columns.map((c) => c.label).join(', ') || 'none'}
                      </div>
                      <div>
                        <b className="font-semibold text-slate-700">Pages (from your UI blocks):</b>
                        <ul className="mt-1 space-y-1">
                          {w.pages.map((p) => (
                            <li key={p.id} className="rounded-lg bg-white px-2.5 py-1.5 ring-1 ring-slate-200">
                              <span className="font-semibold text-slate-700">{p.name}</span>
                              {p.actions && <span className="text-slate-400"> · {p.actions.length ? p.actions.map((a) => a.label).join(' / ') : 'read-only'}</span>}
                              {p.sections?.length ? (
                                <div className="mt-0.5 text-[11.5px] text-slate-400">{p.sections.map((x) => SECTION_NAME[x.type] ?? x.type).join(' · ')}</div>
                              ) : (
                                <span className="text-slate-400"> ({KIND_NAME[p.kind] ?? p.kind})</span>
                              )}
                            </li>
                          ))}
                        </ul>
                      </div>
                      <div>
                        <b className="font-semibold text-slate-700">Accepts:</b> {w.design!.accept}
                      </div>
                    </div>
                    {!!w.design!.limits?.length && (
                      <div className="mt-2.5 rounded-lg bg-amber-50 px-2.5 py-2 text-[12px] text-amber-900 ring-1 ring-amber-200">
                        <div className="flex items-center gap-1.5 font-semibold">
                          <AlertTriangle size={13} /> Not exactly as your flowchart asks
                        </div>
                        <ul className="mt-1 space-y-0.5">
                          {w.design!.limits!.map((l, i) => (
                            <li key={i}>• {l}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                ))}
              </Step>

              <Step
                state={st === 'reviewing' ? 'active' : after('reviewing') && times?.review !== undefined ? (checks?.length ? 'error' : 'done') : 'todo'}
                title={st === 'reviewing' ? 'Checking the details against each other…' : after('reviewing') && times?.review !== undefined ? (checks?.length ? `${checks.length} thing${checks.length === 1 ? '' : 's'} to fix on your flowchart` : 'The details fit together') : 'Check the details fit together'}
              >
                {after('reviewing') && times?.review !== undefined && (checks?.length ? (
                  <>
                    {checks.map((f, i) => (
                      <Line key={i}>• {f}</Line>
                    ))}
                    <Line>The app is built anyway; what can’t be shown is left out until you fix it.</Line>
                  </>
                ) : (
                  <Line>Every column, category, figure, rule and action a block names exists.</Line>
                ))}
              </Step>

              <Step
                state={st === 'sampling' ? 'active' : st === 'done' && times?.sample !== undefined ? 'done' : st === 'done' && !error && times?.review !== undefined ? 'skipped' : 'todo'}
                title={st === 'sampling' ? `Claude is creating sample data to run the app… ${live}s` : st === 'done' && times?.sample !== undefined ? `Claude created sample data (${times.sample}s)` : 'Create sample data'}
              >
                {st === 'sampling' && <Line>{sampleProgress ?? 'Working out every document the flowchart needs…'} Each file is written separately, with issues planted for the app to find.</Line>}
                {st === 'done' &&
                  times?.sample !== undefined &&
                  spec.workflows
                    .filter((w) => w.sampleKit && (!designing || designing.includes(w.id)))
                    .map((w) => (
                      <div key={w.id} className="mt-1 text-[12.5px] leading-relaxed text-slate-500">
                        <b className="font-medium text-slate-700">{w.name}:</b> {w.sampleKit!.files.map((f) => f.name).join(', ')} · {w.sampleKit!.expected.length} planted issue{w.sampleKit!.expected.length === 1 ? '' : 's'} to find. They’re loaded on the upload page, ready to run.{w.sampleKit!.missing?.length ? ` Couldn’t write: ${w.sampleKit!.missing.join(', ')}.` : ''}
                      </div>
                    ))}
                {st === 'done' && times?.sample === undefined && times?.review !== undefined && !error && <Line>Couldn’t create sample files this time; the app’s built-in sample files are used.</Line>}
              </Step>
            </>
          ) : (
            <Step state="skipped" title="Claude wasn’t used">
              <Line tone="error">{noAiReason ?? 'No live AI in this view.'} The app was built from built-in templates and sample data instead.</Line>
            </Step>
          )}

          {asking && (
            <li className="rounded-2xl border-2 border-indigo-200 bg-indigo-50/50 p-4">
              <div className="flex items-center gap-2 text-[14px] font-semibold text-slate-900">
                <HelpCircle size={16} className="text-indigo-600" /> {(round ?? 1) > 1 ? `Your answers raised ${questions.length === 1 ? 'a follow-up question' : `${questions.length} follow-up questions`}` : `Before I build, ${questions.length === 1 ? 'one question' : `${questions.length} questions`}`}
              </div>
              <p className="mt-0.5 text-[12.5px] text-slate-500">Claude puts your answers on the flowchart (and in the decision log, so you won’t be asked again), then carries on building.</p>
              <div className="mt-3 space-y-4">
                {questions.map((q, i) => {
                  const cur = choice[i] ?? (q.recommended !== undefined ? q.recommended : q.options.length ? 0 : 'other')
                  return (
                    <fieldset key={i}>
                      <legend className="text-[13px] font-medium text-slate-800">{q.question}</legend>
                      <div className="mt-1.5 space-y-1.5">
                        {q.options.map((o, j) => (
                          <label key={j} className={`flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2 text-[12.5px] transition ${cur === j ? 'border-indigo-300 bg-white shadow-sm' : 'border-transparent hover:bg-white/70'}`}>
                            <input type="radio" name={`q${i}`} checked={cur === j} onChange={() => setChoice((c) => ({ ...c, [i]: j }))} className="mt-0.5 accent-indigo-600" />
                            <span className="flex-1 text-slate-700">{o}</span>
                            {q.recommended === j && <span className="shrink-0 rounded-full bg-indigo-100 px-2 py-0.5 text-[10.5px] font-semibold text-indigo-700">Recommended</span>}
                          </label>
                        ))}
                        <label className={`flex items-start gap-2.5 rounded-xl border px-3 py-2 text-[12.5px] ${cur === 'other' ? 'border-indigo-300 bg-white shadow-sm' : 'border-transparent'}`}>
                          <input type="radio" name={`q${i}`} checked={cur === 'other'} onChange={() => setChoice((c) => ({ ...c, [i]: 'other' }))} className="mt-1 accent-indigo-600" />
                          <input
                            id={`build-q-${i}-other`}
                            value={other[i] ?? ''}
                            onFocus={() => setChoice((c) => ({ ...c, [i]: 'other' }))}
                            onChange={(e) => setOther((o) => ({ ...o, [i]: e.target.value }))}
                            placeholder="Something else…"
                            className="min-w-0 flex-1 bg-transparent text-slate-700 placeholder:text-slate-400 focus:outline-none"
                          />
                        </label>
                      </div>
                    </fieldset>
                  )
                })}
              </div>
            </li>
          )}

          {/* 3. Local */}
          <Step state={pending || asking ? 'todo' : 'done'} title="Prepare the preview">
            {!pending && !asking && <Line>{mode === 'update' ? 'Untouched workflows keep their design, files and review decisions.' : 'Ready.'}</Line>}
          </Step>
        </ol>

        {needsReading && asking && (
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-slate-100 bg-slate-50/70 px-6 py-3 md:px-7">
            <button onClick={() => (onSkip ? onSkip() : onDone())} className="mr-auto rounded-xl px-3 py-2 text-[12.5px] font-medium text-slate-500 hover:bg-slate-100" title="Continue with Claude's assumptions, without saving answers">
              Skip for now
            </button>
            <button onClick={() => submit(true)} className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-[13px] font-medium text-slate-700 hover:bg-slate-50">
              Use Claude’s recommendations
            </button>
            <button disabled={!allAnswered} onClick={() => submit(false)} className="rounded-xl bg-indigo-600 px-4 py-2 text-[13px] font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50">
              Build with my answers
            </button>
          </div>
        )}
        {needsReading && !asking && (
          <div className="flex shrink-0 items-center justify-end gap-3 border-t border-slate-100 bg-slate-50/70 px-6 py-3 md:px-7">
            <span className="text-[12px] text-slate-500">{noAiReason ? 'Built without Claude.' : error ? 'Claude’s design failed; built from templates.' : 'Check Claude understood it right before you run anything.'}</span>
            <button onClick={onDone} className="rounded-xl bg-indigo-600 px-4 py-2 text-[13px] font-semibold text-white shadow-sm hover:bg-indigo-700">
              Open the app
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

function Step({ state, title, children }: { state: 'done' | 'active' | 'todo' | 'error' | 'skipped'; title: string; children?: React.ReactNode }) {
  const icon =
    state === 'done' ? (
      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-green-500 text-white">
        <Check size={13} strokeWidth={3} />
      </span>
    ) : state === 'active' ? (
      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-indigo-100 text-indigo-600">
        <Loader2 size={13} className="animate-spin" />
      </span>
    ) : state === 'error' ? (
      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-amber-100 text-amber-700">
        <AlertTriangle size={13} />
      </span>
    ) : (
      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 text-slate-400">–</span>
    )
  return (
    <li className="flex gap-3">
      <span className="shrink-0 pt-px">{icon}</span>
      <div className="min-w-0 flex-1">
        <div className={`text-[14px] font-medium ${state === 'todo' || state === 'skipped' ? 'text-slate-400' : 'text-slate-800'}`}>{title}</div>
        <div className="mt-0.5">{children}</div>
      </div>
    </li>
  )
}

function Line({ children, tone }: { children: React.ReactNode; tone?: 'error' }) {
  return <div className={`text-[12.5px] leading-relaxed ${tone === 'error' ? 'text-amber-800' : 'text-slate-500'}`}>{children}</div>
}
