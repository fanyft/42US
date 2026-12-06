import type { AIProvider } from '../ai/types'
import type { SpecBlock, SpecWorkflow } from './spec'
import { plural, type Item } from './sampleData'
import { ITEM_SHAPE, resultShapeText, cleanItems, figureLabelsOf, str, strList, workflowBrief, type DecisionResult } from './design'
import { formatAmount, runCalculations, type Calculation } from './calc'
import { skillsPrompt, type SkillVersion } from '../lib/skills'

/**
 * Step-by-step runs: each Process block is its own Claude request with the files,
 * its skills and the earlier steps' results; each Decision is judged on those
 * results and only the chosen path's steps run. Every step leaves a trace.
 */

export interface StepTrace {
  blockId: string
  name: string
  type: 'process' | 'decision'
  status: 'waiting' | 'running' | 'done' | 'error' | 'skipped'
  summary?: string
  items?: number
  figures?: Record<string, string>
  /** Decision: the path taken and why */
  path?: string
  reason?: string
  skills: { name: string; version: number }[]
  /** Calculations the app worked out exactly */
  calcs?: Calculation[]
  /** Earlier steps whose results this step revised */
  replaces?: string[]
  missing?: string[]
  startedAt?: number
  ms?: number
  error?: string
  /** Why a step didn't run (the other side of a decision) */
  skippedBecause?: string
  /** Decision: judged by its rule in the app, without a Claude request */
  byRule?: boolean
}

export interface StepOutput {
  name: string
  summary: string
  items: Item[]
  figures: Record<string, string>
  handoff: string
  replaces: string[]
  missing: string[]
}

export interface StepRun {
  items: Item[]
  summary?: string
  decisions: DecisionResult[]
  missing: string[]
  figures: Record<string, string>
  trace: StepTrace[]
  /** Each step's output, by block id (reused when testing a skill) */
  outputs: Map<string, StepOutput>
}

export interface StepRunOptions {
  /** The skill versions a block uses */
  skillsFor: (blockId: string) => SkillVersion[]
  /** Called whenever a step starts or finishes */
  onUpdate?: (trace: StepTrace[]) => void
  /** Use these skills for one block instead (testing a skill version) */
  override?: { blockId: string; skills: SkillVersion[] }
  /** Stop after this block (testing a skill) */
  stopAfter?: string
  /** Reuse these outputs for steps before `stopAfter` instead of running them again */
  reuse?: Map<string, StepOutput>
}

type FileText = { name: string; text: string; note?: string }

const reach = (from: string, links: SpecWorkflow['links']) => {
  const seen = new Set<string>()
  const stack = [from]
  while (stack.length) {
    const id = stack.pop()!
    if (seen.has(id)) continue
    seen.add(id)
    for (const l of links) if (l.source === id) stack.push(l.target)
  }
  return seen
}

const blockText = (b: SpecBlock) =>
  `"${b.name}" (block id ${b.id})
What it must do: ${b.instructions || '(no instructions)'}${b.considerations ? `\nConsiderations: ${b.considerations}` : ''}${Object.entries(b.fields).filter(([, v]) => v).map(([k, v]) => `\n${k}: ${v}`).join('')}`

function priorText(outputs: Map<string, StepOutput>, budget = 40_000): string {
  if (!outputs.size) return '(this is the first step)'
  const per = Math.floor(budget / outputs.size)
  return [...outputs.entries()]
    .map(([id, o]) =>
      `=== Step "${o.name}" (block id ${id}) ===
Summary: ${o.summary || '(none)'}${o.handoff ? `\nNotes for later steps: ${o.handoff}` : ''}${Object.keys(o.figures).length ? `\nFigures: ${JSON.stringify(o.figures)}` : ''}${o.missing.length ? `\nMissing documents: ${o.missing.join(', ')}` : ''}
Results: ${JSON.stringify(o.items.map((i) => ({ title: i.title, detail: i.detail, category: i.category, severity: i.severity, location: i.location, ...i.cols })))}`.slice(0, per),
    )
    .join('\n\n')
}

function filesText(files: FileText[], budget = 120_000): string {
  const readable = files.filter((f) => f.text.trim())
  const per = Math.floor(budget / Math.max(readable.length, 1))
  return files.map((f) => (f.text.trim() ? `===== FILE: ${f.name} =====\n${f.text.slice(0, per)}` : `===== FILE: ${f.name} ===== (could not be read: ${f.note ?? 'unknown format'})`)).join('\n\n')
}

/** Runs one Process block. */
async function runProcess(
  ai: AIProvider,
  app: { appName: string; appInstructions: string },
  wf: SpecWorkflow,
  b: SpecBlock,
  files: FileText[],
  prior: Map<string, StepOutput>,
  skills: SkillVersion[],
): Promise<{ out: StepOutput; calcs: Calculation[] }> {
  const d = wf.design
  const figureLabels = figureLabelsOf(wf)
  const expected = wf.inputs.map((i) => `"${i.name}": ${i.instructions || '(no description)'}`)
  const prompt = `You are carrying out ONE step of a business workflow on the user's documents. Do only this step, and do it thoroughly.

Application: ${app.appName}
Overall instructions from the user (follow them): ${app.appInstructions || '(none)'}

The whole workflow, for context:
${workflowBrief(wf)}

THIS STEP: ${blockText(b)}

${skillsPrompt(skills)}${expected.length ? `Documents this workflow expects:\n${expected.map((e) => `- ${e}`).join('\n')}\n\n` : ''}Uploaded files:
${filesText(files)}

Results of the earlier steps (build on them; don't redo their work unless this step says to):
${priorText(prior)}

Report:
- "items": the results THIS step produces (issues found, records extracted, items to review), each citing where it came from in "location" (file and page, row or date) with the real amounts, dates and references. Never invent data. ${d ? resultShapeText(wf, b) : 'Choose sensible categories and a few key fields in "cols".'} A step that only prepares data for later steps may return no items.
- "replaces": if this step revises the results of earlier steps (re-classifies, re-evaluates or filters them), the block ids of those steps; then return the complete revised list in "items". Otherwise [].
- "calculations": every calculation your results rely on (totals, differences, balances, percentages, counts), each as a formula of plain numbers, e.g. {"label": "Adjusted bank balance", "formula": "91515.23 + 22000 - 8420", "result": "105095.23", "figure": "adjBank"}. Use + - * / ( ) and sum(a, b, …), round(x, 2), abs(x); no thousands separators; separate arguments with ", ". The app recomputes each one exactly and uses its own result. Set "figure" when a calculation gives one of the figures below.
${figureLabels.size ? `- "figures": values for any of these figures that this step determines (plain amounts like "91515.23"; leave out the ones it doesn't):\n${[...figureLabels].map(([k, l]) => `  ${k}: ${l}`).join('\n')}` : '- "figures": {}'}
- "handoff": short notes the later steps need (key totals, matched or unmatched lists, anything they must check), at most about 1500 characters.
- "missing": expected documents that were not provided and that this step needed; carry on with what is available and add one item explaining what couldn't be checked.
- "summary": one sentence on what this step found.

Reply with only one JSON object:
{"summary": string, "items": [${ITEM_SHAPE}], "replaces": string[], "calculations": [{"label": string, "formula": string, "result": string, "figure"?: string}], "figures": {string: string}, "handoff": string, "missing": string[]}`
  const res = await ai.json!<Record<string, unknown>>(prompt)
  const calcs = runCalculations(res?.calculations)
  const figures: Record<string, string> = {}
  if (res?.figures && typeof res.figures === 'object') for (const [k, v] of Object.entries(res.figures as Record<string, unknown>)) if (v !== null && v !== undefined && v !== '') figures[k] = String(v)
  // the app's exact arithmetic wins over Claude's
  for (const c of calcs) if (c.figure && c.result !== undefined) figures[c.figure] = formatAmount(c.result)
  const items = cleanItems(res?.items, d?.columns.map((c) => c.key) ?? ['amount', 'date', 'reference']).map((it) => ({ ...it, id: '', status: 'open' as const }))
  return {
    out: {
      name: b.name,
      summary: str(res?.summary),
      items,
      figures,
      handoff: str(res?.handoff).slice(0, 3000),
      replaces: strList(res?.replaces, 10),
      missing: strList(res?.missing, 10),
    },
    calcs,
  }
}

const SEV = { low: 0, medium: 1, high: 2 }

/**
 * Applies a Decision's rule to the results so far, when the design gave it one: a count
 * of results in the categories that matter. Returns nothing (so Claude judges it) when
 * any result's category isn't one the design knows, since then the count can't be trusted.
 */
export function judgeByRule(wf: SpecWorkflow, blockId: string, outputs: Map<string, StepOutput>): { path: string; reason: string } | undefined {
  const own = wf.decisions.find((d) => d.block.id === blockId)?.block.spec?.rule
  if (own?.mode === 'judge') return undefined
  const rule = own ? { ...own, minSeverity: undefined } : wf.design?.decisionRules?.find((r) => r.block === blockId)
  if (!rule) return undefined
  const replaced = new Set([...outputs.values()].flatMap((o) => o.replaces))
  const items = [...outputs.entries()].filter(([id]) => !replaced.has(id)).flatMap(([, o]) => o.items)
  const known = new Set((wf.design?.categories ?? []).map((c) => c.toLowerCase()))
  if (items.some((i) => !known.has(i.category.toLowerCase()))) return undefined
  const counts = new Set(rule.categories.map((c) => c.toLowerCase()))
  const n = items.filter((i) => counts.has(i.category.toLowerCase()) && (!rule.minSeverity || SEV[i.severity] >= SEV[rule.minSeverity])).length
  const ok = rule.op === '>' ? n > rule.value : rule.op === '>=' ? n >= rule.value : rule.op === '<' ? n < rule.value : rule.op === '<=' ? n <= rule.value : n === rule.value
  const noun = wf.design?.itemNoun ?? 'result'
  return {
    path: ok ? rule.then : rule.else,
    reason: `${n} ${n === 1 ? noun : wf.design?.itemNounPlural || plural(noun)} in ${rule.categories.join(', ')}${rule.minSeverity ? ` (${rule.minSeverity} priority or above)` : ''}; the rule is ${rule.op} ${rule.value}`,
  }
}

/** Judges one Decision block on the results so far. */
async function runDecision(
  ai: AIProvider,
  app: { appName: string; appInstructions: string },
  d: SpecWorkflow['decisions'][number],
  prior: Map<string, StepOutput>,
  skills: SkillVersion[],
): Promise<{ path: string; reason: string }> {
  const paths = d.paths.map((p) => `- "${p.label || p.target}" → ${p.target}`).join('\n')
  const prompt = `Evaluate ONE decision in a business workflow, using only the results of the steps before it.

Application: ${app.appName}
Overall instructions from the user: ${app.appInstructions || '(none)'}

DECISION: ${blockText(d.block)}

Its paths:
${paths || '(none labelled)'}

${skillsPrompt(skills, 20000)}Results of the steps so far:
${priorText(prior)}

Reply with only one JSON object: {"path": string (exactly one of the path labels above), "reason": string (one sentence citing the results)}`
  const res = await ai.json!<{ path?: unknown; reason?: unknown }>(prompt)
  return { path: str(res?.path), reason: str(res?.reason) }
}

export async function runSteps(ai: AIProvider, app: { appName: string; appInstructions: string }, wf: SpecWorkflow, files: FileText[], opts: StepRunOptions): Promise<StepRun> {
  if (!ai.json) throw new Error('No AI connected')
  const skillsOf = (id: string) => (opts.override?.blockId === id ? opts.override.skills : opts.skillsFor(id))
  const runnable = wf.steps.filter((s) => s.type === 'process' || s.type === 'decision')
  const trace: StepTrace[] = runnable.map((s) => ({ blockId: s.id, name: s.name, type: s.type as 'process' | 'decision', status: 'waiting', skills: skillsOf(s.id).map((v) => ({ name: v.title, version: v.version })) }))
  const emit = () => opts.onUpdate?.(trace.map((t) => ({ ...t })))
  const outputs = new Map<string, StepOutput>()
  const decisions: DecisionResult[] = []
  const excluded = new Map<string, string>()
  emit()

  for (const [i, b] of runnable.entries()) {
    const t = trace[i]
    if (excluded.has(b.id)) {
      t.status = 'skipped'
      t.skippedBecause = excluded.get(b.id)
      emit()
      continue
    }
    const reused = opts.reuse && opts.stopAfter && b.id !== opts.stopAfter ? opts.reuse.get(b.id) : undefined
    if (reused) {
      outputs.set(b.id, reused)
      t.status = 'done'
      t.summary = reused.summary
      t.items = reused.items.length
      emit()
    } else if (b.type === 'process') {
      t.status = 'running'
      t.startedAt = Date.now()
      emit()
      try {
        const { out, calcs } = await runProcess(ai, app, wf, b, files, outputs, skillsOf(b.id))
        outputs.set(b.id, out)
        Object.assign(t, { status: 'done', summary: out.summary, items: out.items.length, figures: out.figures, calcs, replaces: out.replaces, missing: out.missing })
      } catch (e) {
        Object.assign(t, { status: 'error', error: (e as Error).message })
      }
      t.ms = Date.now() - (t.startedAt ?? Date.now())
      emit()
    } else {
      const d = wf.decisions.find((x) => x.block.id === b.id)
      t.status = 'running'
      t.startedAt = Date.now()
      emit()
      if (d) {
        try {
          // a rule defined on the block always applies; a rule Claude inferred for an older app only when no skill decides it
          const local = skillsOf(b.id).length && !b.spec?.rule ? undefined : judgeByRule(wf, b.id, outputs)
          const r = local ?? (await runDecision(ai, app, d, outputs, skillsOf(b.id)))
          if (local) t.byRule = true
          const chosen = d.paths.find((p) => (p.label || p.target).toLowerCase() === r.path.toLowerCase()) ?? d.paths.find((p) => p.label && r.path.toLowerCase().includes(p.label.toLowerCase()))
          decisions.push({ id: b.id, path: chosen?.label || r.path, reason: r.reason })
          Object.assign(t, { status: 'done', path: chosen ? `${chosen.label || 'Path'} → ${chosen.target}` : r.path, reason: r.reason })
          // steps only on the other paths don't run
          if (chosen?.targetId) {
            const keep = reach(chosen.targetId, wf.links)
            for (const p of d.paths)
              if (p !== chosen && p.targetId) for (const id of reach(p.targetId, wf.links)) if (!keep.has(id)) excluded.set(id, `${d.block.name} chose “${chosen.label || chosen.target}”`)
          }
        } catch (e) {
          Object.assign(t, { status: 'error', error: (e as Error).message })
        }
      } else Object.assign(t, { status: 'done', summary: 'No paths to choose from.' })
      t.ms = Date.now() - (t.startedAt ?? Date.now())
      emit()
    }
    if (opts.stopAfter === b.id) break
  }

  const processed = runnable.filter((b) => b.type === 'process' && outputs.has(b.id))
  if (runnable.some((b) => b.type === 'process') && !processed.length) throw new Error(trace.find((t) => t.error)?.error ?? 'No step could be carried out')
  // results: every step's items, minus those a later step replaced
  const replaced = new Set([...outputs.values()].flatMap((o) => o.replaces))
  const items: Item[] = []
  const figures: Record<string, string> = {}
  for (const b of processed) {
    const o = outputs.get(b.id)!
    if (!replaced.has(b.id)) items.push(...o.items)
    Object.assign(figures, o.figures)
  }
  const last = processed[processed.length - 1]
  return {
    items: items.map((it, n) => ({ ...it, id: `${wf.id}_s${n}` })),
    summary: last ? outputs.get(last.id)!.summary || undefined : undefined,
    decisions,
    missing: [...new Set([...outputs.values()].flatMap((o) => o.missing))],
    figures,
    trace,
    outputs,
  }
}

/* ------------------------- testing a skill ------------------------- */

export interface GradeResult {
  found: { title: string; found: boolean; evidence: string }[]
  score: number
  /** Results that raise a problem the answer key doesn't list (possible false alarms). Results that just record an outcome for a sound record don't count. */
  extra: number
}

/** Checks a step's results against the sample files' answer key. */
export async function gradeAgainstKey(ai: AIProvider, expected: { title: string; detail: string }[], items: Item[]): Promise<GradeResult> {
  if (!ai.json) throw new Error('No AI connected')
  const prompt = `Grade a workflow's results against an answer key of issues planted in test files.

Answer key:
${expected.map((e, i) => `${i + 1}. ${e.title}: ${e.detail}`).join('\n')}

Results the workflow produced:
${JSON.stringify(items.map((i) => ({ title: i.title, detail: i.detail, category: i.category, location: i.location, ...i.cols })), null, 1).slice(0, 40000)}

For each answer-key entry, say whether the results found it (the same issue, even if worded differently; amounts must match).
Also count possible false alarms ("extra"): results that raise a problem, concern or exception that matches no answer-key entry. Some workflows give every record a result (a score, a band, a pass); a result that only records that a sound record passed, was accepted or needs nothing is not a false alarm, so don't count it.
Reply with only one JSON object: {"found": [{"title": string (the answer-key title), "found": boolean, "evidence": string (the matching result's title, or why not)}], "extra": number}`
  const res = await ai.json<{ found?: unknown; extra?: unknown }>(prompt)
  const found = (Array.isArray(res?.found) ? res.found : [])
    .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
    .map((x) => ({ title: str(x.title), found: x.found === true, evidence: str(x.evidence) }))
  return { found, score: found.filter((f) => f.found).length, extra: typeof res?.extra === 'number' ? res.extra : 0 }
}
