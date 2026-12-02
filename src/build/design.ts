import type { AIProvider } from '../ai/types'
import type { Project, ProjectTemplate } from '../types'
import type { AppSpec, SpecBlock, SpecPage, SpecWorkflow } from './spec'
import { SECTION_CATALOG, cleanSection, figureKeys, type Section } from './sections'
import type { Item } from './sampleData'

/**
 * What Claude designs for one workflow: how it understood the workflow, what the
 * pages show, the shape of its results and realistic sample data. The preview
 * renders it with the same components for any subject.
 */
export interface WorkflowDesign {
  understanding: string[]
  questions: DesignQuestion[]
  itemNoun: string
  accept: string
  sampleFiles: string[]
  categories: string[]
  columns: { key: string; label: string; align?: 'right' }[]
  items: DesignItem[]
  /** Claude's page plan for this workflow */
  pages: PlannedPage[]
  /** Sample values for the named figures the sections show */
  sampleFigures: Record<string, string>
  summary?: string
}

export interface DesignQuestion {
  question: string
  options: string[]
  /** index into options of Claude's recommended answer */
  recommended?: number
}

export interface PlannedPage {
  id: string
  name: string
  purpose: string
  intro: string
  fromBlocks: string[]
  sections: Section[]
}

export interface AppTheme {
  accent?: string
  nav?: 'sidebar' | 'top'
}

export interface DesignItem {
  title: string
  detail: string
  category: string
  severity: 'high' | 'medium' | 'low'
  location: string
  cols?: Record<string, string>
}

export interface DecisionResult {
  id: string
  path: string
  reason: string
}

const ITEM_SHAPE = `{"title": string, "detail": string (1-2 sentences, specific amounts/dates/references), "category": one of the categories, "severity": "high"|"medium"|"low", "location": string (file and page/row/section), "cols": {<column key>: string value, ...}}`

function fieldsText(s: SpecBlock) {
  return Object.entries(s.fields)
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}: ${v}`)
    .join('; ')
}

/** The workflow as Claude sees it: every block with its instructions, and every connection. */
export function workflowBrief(w: SpecWorkflow): string {
  const byId = new Map(w.steps.map((s) => [s.id, s]))
  const blocks = w.steps
    .map((s) => {
      const f = fieldsText(s)
      return `- [${s.type}] id=${s.id} "${s.name}": ${s.instructions || '(no instructions)'}${s.considerations ? ` | Considerations: ${s.considerations}` : ''}${f ? ` | ${f}` : ''}`
    })
    .join('\n')
  const links = w.links
    .map((l) => `- "${byId.get(l.source)?.name ?? l.source}" → "${byId.get(l.target)?.name ?? l.target}"${l.label ? ` [${l.label}]` : ''}`)
    .join('\n')
  return `Blocks (in flow order):\n${blocks}\nConnections:\n${links || '- (none)'}`
}

export function designPrompt(project: Project, workflows: SpecWorkflow[], chatNotes: string[], analysis?: FlowAnalysis): string {
  return `You are the developer building a working business application from a flowchart a business user drew. Read the whole flowchart carefully, decide what the application needs, and design it.

Application: ${project.appName}
Overall instructions from the user: ${project.appInstructions || '(none)'}
${chatNotes.length ? `\nThings the user said while designing (most recent last):\n${chatNotes.map((m) => `- ${m}`).join('\n')}\n` : ''}
${(project.templates ?? []).length ? `Templates the user attached (Output blocks whose "template" field names one must reproduce its structure; use them to understand the procedures too):\n${(project.templates ?? []).map((t) => `----- ${t.name} -----\n${t.text.slice(0, 8000)}`).join('\n')}\n\n` : ''}${workflows.map((w) => `=== Workflow id "${w.id}": "${w.name}" ===\n${workflowBrief(w)}`).join('\n\n')}

${analysis ? `Your own analysis of this flowchart from the previous step (build on it; it is authoritative about what each block must do):\n${JSON.stringify({ workflows: analysis.workflows.filter((a) => workflows.some((w) => w.id === a.id)) }, null, 1).slice(0, 40000)}\n\nQuestions were already resolved before this step (see "Decisions made before building" in the instructions, if any), so return "questions": [] and follow your analysis's assumptions.\n\n` : ''}You decide the pages. The user's UI / Page blocks are requirements, not a fixed list: every UI block must be fulfilled by some page (list its id in "fromBlocks"), but you may add pages the process needs (for example a summary, a reconciliation, a missing-documents checklist or a sign-off page), merge small ones, or split big ones. Keep it lean: usually 2 to 5 pages per workflow. Each page is composed from the sections below; choose sections whose structure fits this subject (a cash reconciliation should look like a reconciliation, a contract comparison like a side-by-side comparison, data extraction like editable records), follow any design instructions in the UI blocks and app instructions, and arrange them with widths. Exactly one page per workflow contains the "upload" section, and it should be the first page.

${SECTION_CATALOG}

Also design:
- "understanding": 3 to 6 short plain-language bullets: what comes in, what each Process step checks or produces (in the user's terms), how each Decision is evaluated and where its paths go, what each Output contains, and how the pages you chose serve the user.
- "questions": only for decisions that would materially change how the app works and that the flowchart and instructions don't settle (0 to 4; usually 0 to 2). For anything minor, make a sensible choice yourself and say so in "understanding" instead of asking. Each question offers 2 to 4 short concrete answers and marks the one you recommend. Questions already answered under "Decisions made before building" in the overall instructions are settled: follow those answers and never ask them again. Even when you ask questions, still design the whole app using your recommended answers.
- Results ("items") must be exactly what the Process steps say to check, find, extract, compare or calculate, in the user's terminology. 6 to 9 realistic, clearly fictional, internally consistent sample results with a mix of severities and categories.
- 3 to 6 table "columns" with short camelCase keys; amounts in their own column with "align":"right". Section "columns"/"fields"/"leftColumn"/"rightColumn"/"measure.column" must use these keys.
- "sampleFigures": a value for every figure key your sections use, consistent with the sample results.
- "theme" for the whole app: "accent" (a hex colour that suits the subject and any design instructions) and "nav" ("sidebar" or "top").

Reply with only one JSON object:
{"theme": {"accent": string, "nav": "sidebar"|"top"}, "workflows": [{"id": string, "understanding": string[], "questions": [{"question": string, "options": string[], "recommended": number (index of the option you recommend)}], "itemNoun": string (singular), "accept": string (file types accepted), "sampleFiles": string[], "categories": string[], "columns": [{"key": string, "label": string, "align"?: "right"}], "summary": string, "sampleFigures": {string: string}, "pages": [{"id": string (short slug), "name": string, "purpose": string (why this page exists, one sentence), "intro": string (one or two sentences shown to the end user), "fromBlocks": string[] (ids of UI blocks it fulfils), "sections": [Section]}], "items": [${ITEM_SHAPE}]}]}`
}

const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d)
const strList = (v: unknown, max: number) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()).slice(0, max) : []) as string[]

function cleanDesign(raw: Record<string, unknown> | undefined, w: SpecWorkflow): WorkflowDesign | undefined {
  if (!raw || !Array.isArray(raw.items) || !raw.items.length) return undefined
  const columns = (Array.isArray(raw.columns) ? raw.columns : [])
    .filter((c): c is { key: string; label: string; align?: string } => !!c && typeof c.key === 'string' && typeof c.label === 'string')
    .slice(0, 6)
    .map((c) => ({ key: c.key, label: c.label, align: c.align === 'right' ? ('right' as const) : undefined }))
  const pages: PlannedPage[] = (Array.isArray(raw.pages) ? raw.pages : [])
    .filter((p): p is Record<string, unknown> => !!p && typeof p === 'object' && !!str((p as { name?: unknown }).name))
    .slice(0, 8)
    .map((p, i) => ({
      id: `${w.id}:${(str(p.id) || `page${i + 1}`).replace(/[^\w-]/g, '').slice(0, 40) || `page${i + 1}`}`,
      name: str(p.name),
      purpose: str(p.purpose),
      intro: str(p.intro),
      fromBlocks: strList(p.fromBlocks, 10),
      sections: (Array.isArray(p.sections) ? p.sections : []).map(cleanSection).filter((x): x is Section => !!x).slice(0, 12),
    }))
    .filter((p) => p.sections.length)
  const sampleFigures: Record<string, string> = {}
  if (raw.sampleFigures && typeof raw.sampleFigures === 'object')
    for (const [k, v] of Object.entries(raw.sampleFigures as Record<string, unknown>)) if (v !== null && v !== undefined) sampleFigures[k] = String(v)
  return {
    understanding: strList(raw.understanding, 8),
    questions: (Array.isArray(raw.questions) ? raw.questions : [])
      .map((q): DesignQuestion | null => {
        if (typeof q === 'string') return q.trim() ? { question: q, options: [] } : null
        if (!q || typeof q !== 'object') return null
        const o = q as Record<string, unknown>
        const options = strList(o.options, 4)
        const rec = typeof o.recommended === 'number' && o.recommended >= 0 && o.recommended < options.length ? o.recommended : undefined
        return str(o.question) ? { question: str(o.question), options, recommended: rec } : null
      })
      .filter((q): q is DesignQuestion => !!q)
      .slice(0, 4),
    itemNoun: str(raw.itemNoun) || 'result',
    accept: str(raw.accept) || 'common document formats',
    sampleFiles: strList(raw.sampleFiles, 4),
    categories: strList(raw.categories, 8),
    columns: columns.length ? columns : [{ key: 'title', label: 'Result' }, { key: 'location', label: 'Source' }, { key: 'category', label: 'Type' }],
    items: cleanItems(raw.items, columns.map((c) => c.key)),
    pages,
    sampleFigures,
    summary: str(raw.summary) || undefined,
  }
}

function cleanItems(raw: unknown, colKeys: string[]): DesignItem[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((i): i is Record<string, unknown> => !!i && typeof i === 'object' && typeof (i as { title?: unknown }).title === 'string')
    .slice(0, 60)
    .map((i) => {
      const cols: Record<string, string> = {}
      const rc = (i.cols && typeof i.cols === 'object' ? i.cols : {}) as Record<string, unknown>
      for (const k of colKeys) if (rc[k] !== undefined && rc[k] !== null) cols[k] = String(rc[k])
      const sev = String(i.severity)
      return {
        title: String(i.title),
        detail: str(i.detail),
        category: str(i.category) || 'Result',
        severity: sev === 'high' || sev === 'low' ? sev : 'medium',
        location: str(i.location),
        cols,
      }
    })
}

/**
 * Replaces the workflow's pages with Claude's page plan, making sure the workflow
 * can always start (an upload page) and that every UI block is fulfilled.
 */
function applyPlan(w: SpecWorkflow, d: WorkflowDesign): SpecWorkflow {
  if (!d.pages.length) return { ...w, design: d }
  const pages: SpecPage[] = d.pages.map((p) => ({
    id: p.id,
    name: p.name,
    kind: 'composed',
    description: p.intro || p.purpose,
    intro: p.intro || undefined,
    purpose: p.purpose,
    fromBlockIds: p.fromBlocks,
    sections: p.sections,
    synthesized: false,
    workflowId: w.id,
  }))
  if (!pages.some((p) => p.sections?.some((s) => s.type === 'upload')) && (w.inputs.length || w.pullConnectors.length)) {
    pages.unshift({ id: `${w.id}:start`, name: w.inputs[0]?.name ?? 'Add files', kind: 'composed', description: w.inputs[0]?.instructions ?? '', sections: [{ type: 'upload' }], synthesized: true, workflowId: w.id, fromBlockIds: [] })
  }
  for (const ui of w.steps.filter((s) => s.type === 'ui')) {
    if (!pages.some((p) => p.fromBlockIds?.includes(ui.id)))
      pages.push({ id: `${w.id}:${ui.id}`, name: ui.name, kind: 'composed', description: ui.instructions, sections: [{ type: 'findings' }], synthesized: true, workflowId: w.id, fromBlockIds: [ui.id] })
  }
  return { ...w, design: d, pages }
}

/**
 * Asks Claude to design the given workflows (all of them, or only `onlyIds` on an
 * incremental update) and returns the spec with designs attached.
 */
type DesignResponse = { workflows?: Record<string, unknown>[]; theme?: { accent?: unknown; nav?: unknown }; fixes?: unknown }

/** Turns Claude's design JSON into the spec: validated designs, page plans and theme. */
function applyDesignResponse(spec: AppSpec, res: DesignResponse, onlyIds?: Set<string>): AppSpec {
  const targets = spec.workflows.filter((w) => !onlyIds || onlyIds.has(w.id))
  const list = Array.isArray(res?.workflows) ? res.workflows : []
  let designed = 0
  const workflows = spec.workflows.map((w) => {
    if (onlyIds && !onlyIds.has(w.id)) return w
    const raw = list.find((d) => d?.id === w.id) ?? (targets.length === 1 ? list[0] : list[targets.indexOf(w)])
    const design = cleanDesign(raw, w)
    if (!design) return w
    designed++
    return applyPlan(w, design)
  })
  if (!designed) throw new Error('Claude’s design came back empty')
  const accent = typeof res?.theme?.accent === 'string' && /^#[0-9a-f]{6}$/i.test(res.theme.accent) ? res.theme.accent : undefined
  const theme: AppTheme = { accent: accent ?? spec.theme?.accent, nav: res?.theme?.nav === 'top' ? 'top' : res?.theme?.nav === 'sidebar' ? 'sidebar' : spec.theme?.nav }
  return { ...spec, workflows, aiBuilt: true, theme, counts: { ...spec.counts, pages: workflows.reduce((n, w) => n + w.pages.length, 0) }, ...(theme.accent ? { accent: theme.accent, accentSoft: `${theme.accent}14` } : {}) }
}

/**
 * Asks Claude to design the given workflows (all of them, or only `onlyIds` on an
 * incremental update) and returns the spec with designs attached.
 */
export async function designApp(ai: AIProvider, project: Project, spec: AppSpec, chatNotes: string[], onlyIds?: Set<string>, analysis?: FlowAnalysis): Promise<AppSpec> {
  if (!ai.json) return spec
  const targets = spec.workflows.filter((w) => !onlyIds || onlyIds.has(w.id))
  if (!targets.length) return spec
  const res = await ai.json<DesignResponse>(designPrompt(project, targets, chatNotes, analysis), { depth: 'deep' })
  return applyDesignResponse(spec, res, onlyIds)
}

/* ---------------------------- 1. understand ---------------------------- */

export interface FlowAnalysis {
  workflows: {
    id: string
    goal: string
    inputs: string[]
    steps: { block: string; does: string; needs: string; produces: string }[]
    decisions: { block: string; condition: string; paths: string[] }[]
    outputs: { block: string; contents: string }[]
    gaps: string[]
    assumptions: string[]
  }[]
  questions: DesignQuestion[]
}

/** Pass 1: Claude studies the flowchart before designing anything, and raises questions. */
export async function analyzeFlow(ai: AIProvider, project: Project, spec: AppSpec, chatNotes: string[], onlyIds?: Set<string>): Promise<FlowAnalysis> {
  if (!ai.json) throw new Error('No AI connected')
  const targets = spec.workflows.filter((w) => !onlyIds || onlyIds.has(w.id))
  const prompt = `You are a senior developer about to build a working business application from a flowchart a business user drew. Before designing anything, study the flowchart carefully and write down your understanding of what the application must do. Think it through step by step: what each block requires, what data flows between blocks, how decisions are evaluated, what each output must contain, and where the flowchart is incomplete or contradictory.

Application: ${project.appName}
Overall instructions from the user: ${project.appInstructions || '(none)'}
${chatNotes.length ? `\nThings the user said while designing (most recent last):\n${chatNotes.map((m) => `- ${m}`).join('\n')}\n` : ''}${(project.templates ?? []).length ? `\nTemplates the user attached:\n${(project.templates ?? []).map((t) => `----- ${t.name} -----\n${t.text.slice(0, 8000)}`).join('\n')}\n` : ''}
${targets.map((w) => `=== Workflow id "${w.id}": "${w.name}" ===\n${workflowBrief(w)}`).join('\n\n')}

For each workflow report:
- "goal": one sentence: what the workflow achieves for the user.
- "inputs": the documents/data it needs and what must be extracted from each.
- "steps": for every Process block, what it must do in concrete terms (calculations, comparisons, matching rules, thresholds), what data it needs and what it produces.
- "decisions": for every Decision block, how the condition is evaluated from the results and where each path leads.
- "outputs": for every Output block, what it must contain (and, if it names a template, how the template is filled).
- "gaps": anything missing, ambiguous or contradictory in the flowchart (empty if none).
- "assumptions": the sensible choices you will make for minor gaps (so the user can see them).

"questions": only for gaps that would materially change how the app works and that the instructions don't settle (0 to 4; usually 0 to 2). Each offers 2 to 4 short concrete answers and marks the one you recommend. Never ask about anything answered under "Decisions made before building" in the instructions; follow those answers.

Reply with only one JSON object:
{"workflows": [{"id": string, "goal": string, "inputs": string[], "steps": [{"block": string, "does": string, "needs": string, "produces": string}], "decisions": [{"block": string, "condition": string, "paths": string[]}], "outputs": [{"block": string, "contents": string}], "gaps": string[], "assumptions": string[]}], "questions": [{"question": string, "options": string[], "recommended": number}]}`
  const res = await ai.json<Record<string, unknown>>(prompt, { depth: 'deep' })
  const arr = <T,>(v: unknown, f: (x: Record<string, unknown>) => T): T[] => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object').map(f) : [])
  const workflows = arr(res?.workflows, (w) => ({
    id: str(w.id),
    goal: str(w.goal),
    inputs: strList(w.inputs, 12),
    steps: arr(w.steps, (x) => ({ block: str(x.block), does: str(x.does), needs: str(x.needs), produces: str(x.produces) })),
    decisions: arr(w.decisions, (x) => ({ block: str(x.block), condition: str(x.condition), paths: strList(x.paths, 6) })),
    outputs: arr(w.outputs, (x) => ({ block: str(x.block), contents: str(x.contents) })),
    gaps: strList(w.gaps, 10),
    assumptions: strList(w.assumptions, 10),
  }))
  // single-workflow answers may come back without the id
  if (targets.length === 1 && workflows.length === 1) workflows[0].id = targets[0].id
  if (!workflows.length) throw new Error('Claude’s analysis came back empty')
  return { workflows, questions: cleanDesign({ items: [{ title: 'x' }], questions: res?.questions } as Record<string, unknown>, targets[0])?.questions ?? [] }
}

/* ----------------------------- 3. review ----------------------------- */

/** Pass 3: Claude checks its own design against the flowchart and its analysis, and returns a corrected design. */
export async function reviewDesign(ai: AIProvider, project: Project, spec: AppSpec, analysis: FlowAnalysis | undefined, onlyIds?: Set<string>): Promise<{ spec: AppSpec; fixes: string[] }> {
  if (!ai.json) return { spec, fixes: [] }
  const targets = spec.workflows.filter((w) => (!onlyIds || onlyIds.has(w.id)) && w.design)
  if (!targets.length) return { spec, fixes: [] }
  const current = {
    theme: spec.theme,
    workflows: targets.map((w) => ({
      id: w.id,
      ...w.design,
      pages: w.design!.pages.map((p) => ({ ...p, id: p.id.replace(`${w.id}:`, '') })),
    })),
  }
  const prompt = `You designed the application below from a flowchart. Now review your design critically, as a demanding reviewer would, and fix every problem you find.

Application: ${project.appName}
Overall instructions from the user: ${project.appInstructions || '(none)'}

${targets.map((w) => `=== Workflow id "${w.id}": "${w.name}" ===\n${workflowBrief(w)}`).join('\n\n')}
${analysis ? `\nYour analysis of the flowchart:\n${JSON.stringify({ workflows: analysis.workflows.filter((a) => targets.some((w) => w.id === a.id)) }, null, 1).slice(0, 30000)}\n` : ''}
Your design:
${JSON.stringify(current, null, 1).slice(0, 80000)}

${SECTION_CATALOG}

Check at least:
- Every UI / Page block is fulfilled by a page ("fromBlocks"); exactly one page has the "upload" section; the page plan is lean and in a sensible order.
- Every Process step's results are visible somewhere suitable; every Decision's outcome is shown; every Output is reachable (an "outputs" section) and matches its instructions (and its template, if it names one).
- The page structure fits the subject (reconciliations look like reconciliations, comparisons side by side, extracted data as editable records), and follows the user's design instructions.
- Every column key used by a section exists in "columns"; every figure used has a value in "sampleFigures"; categories used by sections exist in "categories".
- Sample results are realistic, internally consistent, and their totals agree with the figures (e.g. a reconciliation's difference really is zero when it should be).
- Results are exactly what the Process steps describe, in the user's terminology.

Reply with only one JSON object: the complete corrected design in exactly the same format as above (all workflows, all fields, including unchanged ones), plus "fixes": string[] listing each change you made in plain language (empty if the design was already right).`
  const res = await ai.json<DesignResponse>(prompt, { depth: 'deep' })
  const fixes = strList(res?.fixes, 12)
  try {
    return { spec: applyDesignResponse(spec, res, new Set(targets.map((w) => w.id))), fixes }
  } catch {
    return { spec, fixes: [] }
  }
}

/** Runs a workflow on the user's actual files with Claude, including its decisions. */
export async function analyzeFiles(
  ai: AIProvider,
  app: { appName: string; appInstructions: string },
  wf: SpecWorkflow,
  files: { name: string; text: string; note?: string }[],
): Promise<{ items: Item[]; summary?: string; decisions: DecisionResult[]; missing: string[]; figures: Record<string, string> }> {
  if (!ai.json) throw new Error('No AI connected')
  const d = wf.design
  const readable = files.filter((f) => f.text.trim())
  const budget = Math.floor(150_000 / Math.max(readable.length, 1))
  const expected = wf.inputs.map((i) => `"${i.name}": ${i.instructions || '(no description)'}`)
  // Named figures the app's pages display (balances, test outcomes…), with the labels they appear under
  const figureLabels = new Map<string, string>()
  for (const pg of wf.pages)
    for (const sec of pg.sections ?? []) {
      if (sec.type === 'stats') sec.values.forEach((v) => v.source === 'figure' && v.figure && figureLabels.set(v.figure, v.label))
      if (sec.type === 'reconciliation') sec.lines.forEach((v) => v.source === 'figure' && v.figure && figureLabels.set(v.figure, `${sec.title}: ${v.label}`))
      if (sec.type === 'checklist') sec.entries.forEach((e) => e.figure && figureLabels.set(e.figure, `Checklist item "${e.label}" — reply "pass", "fail", "n/a" or a short note`))
    }
  for (const k of figureKeys(wf.pages.flatMap((p) => p.sections ?? []))) if (!figureLabels.has(k)) figureLabels.set(k, k)
  const prompt = `You are the processing engine of a business application. Carry out this workflow on the user's uploaded files, exactly as the blocks describe, and report the results.

Application: ${app.appName}
Overall instructions from the user (follow them): ${app.appInstructions || '(none)'}

Workflow "${wf.name}":
${workflowBrief(wf)}
${expected.length ? `\nDocuments this workflow expects:\n${expected.map((e) => `- ${e}`).join('\n')}` : ''}

${d ? `Report results using these categories: ${d.categories.join(', ') || '(choose sensible ones)'}
Table columns (keys for "cols"): ${d.columns.map((c) => `${c.key} = ${c.label}`).join(', ')}` : 'Choose sensible categories and include a few key fields in "cols".'}

Uploaded files:
${files
  .map((f) => (f.text.trim() ? `===== FILE: ${f.name} =====\n${f.text.slice(0, budget)}` : `===== FILE: ${f.name} ===== (could not be read: ${f.note ?? 'unknown format'})`))
  .join('\n\n')}

Rules:
- Work only from the file contents above. Perform every Process step carefully (recalculate totals, compare figures between files, match transactions, and so on).
- Every result must cite where it came from in "location" (file name and page, row or date) and use the real amounts, dates and references from the files.
- Include an item for each genuine issue. If something checks out, you may include a short low-severity confirmation. Never invent data that is not in the files.
- If an expected document is missing or unreadable, list it in "missing" and continue with what is available, as the overall instructions say; add one item explaining what could not be checked because of it.
- Evaluate each Decision block using its condition and your results, and choose one of its outgoing paths by its label.
${figureLabels.size ? `- Report these figures from the documents (numbers as plain amounts like "91515.23"; use "" if a figure can't be determined):\n${[...figureLabels].map(([k, l]) => `  ${k}: ${l}`).join('\n')}` : ''}

Reply with only one JSON object:
{"summary": string (one sentence), "missing": string[] (names of expected documents not provided), "decisions": [{"id": string (decision block id), "path": string (label of the chosen path), "reason": string (short)}], "figures": {string: string}, "items": [${ITEM_SHAPE}]}`
  const res = await ai.json<{ summary?: unknown; items?: unknown; decisions?: unknown; missing?: unknown; figures?: unknown }>(prompt)
  const figures: Record<string, string> = {}
  if (res?.figures && typeof res.figures === 'object') for (const [k, v] of Object.entries(res.figures as Record<string, unknown>)) if (v !== null && v !== undefined) figures[k] = String(v)
  const items = cleanItems(res?.items, d?.columns.map((c) => c.key) ?? ['amount', 'date', 'reference'])
  if (!items.length) throw new Error('Claude returned no results')
  const decisions = (Array.isArray(res?.decisions) ? res.decisions : [])
    .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
    .map((x) => ({ id: str(x.id), path: str(x.path), reason: str(x.reason) }))
    .filter((x) => x.id && x.path)
  return {
    summary: str(res?.summary) || undefined,
    missing: strList(res?.missing, 10),
    decisions,
    figures,
    items: items.map((it, n) => ({ ...it, id: `${wf.id}_f${n}`, status: 'open' as const })),
  }
}

/* ------------------------------ outputs ------------------------------ */

export interface OutputDoc {
  title: string
  sections: { heading: string; paragraphs: string[]; table?: { columns: string[]; rows: string[][] } }[]
}

/** Has Claude write an output (report, workpaper, export) following the Output block's own instructions. */
export async function generateOutputDoc(
  ai: AIProvider,
  app: { appName: string; appInstructions: string; templates?: ProjectTemplate[] },
  wf: SpecWorkflow,
  output: SpecBlock,
  items: Item[],
  summary: string | undefined,
): Promise<OutputDoc> {
  if (!ai.json) throw new Error('No AI connected')
  const tname = (output.fields.template ?? '').trim().toLowerCase()
  const template = tname ? app.templates?.find((t) => t.name.toLowerCase() === tname) ?? app.templates?.find((t) => t.name.toLowerCase().includes(tname) || tname.includes(t.name.toLowerCase().replace(/\.[^.]+$/, ''))) : undefined
  const approved = items.filter((i) => i.status === 'approved')
  const pool = approved.length ? approved : items.filter((i) => i.status !== 'dismissed')
  const prompt = `Write the output document "${output.name}" for this business application.

Application: ${app.appName}
Overall instructions: ${app.appInstructions || '(none)'}
Workflow "${wf.name}":
${workflowBrief(wf)}

Output block to produce: "${output.name}" (format: ${output.fields.format || 'PDF'})
Its instructions: ${output.instructions || '(none)'}${output.considerations ? `\nConsiderations: ${output.considerations}` : ''}${output.fields.notes ? `\nNotes: ${output.fields.notes}` : ''}

Results of the run${summary ? ` (${summary})` : ''}, with the reviewer's decisions (${approved.length ? 'only approved results are listed' : 'nothing was approved yet; dismissed results are excluded'}):
${JSON.stringify(pool.map((i) => ({ title: i.title, detail: i.detail, category: i.category, severity: i.severity, location: i.location, status: i.status, note: i.note, ...i.cols })), null, 1).slice(0, 60000)}

${template ? `This output must reproduce the user's template "${template.name}" exactly. Its content:
${template.text.slice(0, 30000)}

Reproduce its structure: ${/\.xls/i.test(template.name) ? 'one section per worksheet tab, in the same order, with "heading" set to the exact tab name; inside each, the same row labels and column headings (as a table), filled in with values from the results; keep its legends, procedure lists and sign-off lines.' : 'the same headings in the same order, the same tables with the same column headings, filled in from the results; keep its procedure lists and sign-off lines.'} Leave a cell blank rather than inventing data.
` : ''}Follow the output's instructions for structure and content. For Excel or CSV formats, put the main content in tables (each section becomes a worksheet). Use only the data above.
Reply with only one JSON object: {"title": string, "sections": [{"heading": string, "paragraphs": string[], "table"?: {"columns": string[], "rows": string[][]}}]}`
  const res = await ai.json<{ title?: unknown; sections?: unknown }>(prompt)
  const sections = (Array.isArray(res?.sections) ? res.sections : [])
    .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
    .map((x) => {
      const t = x.table as { columns?: unknown; rows?: unknown } | undefined
      const columns = t && Array.isArray(t.columns) ? t.columns.map(String) : undefined
      const rows = t && Array.isArray(t.rows) ? t.rows.filter(Array.isArray).map((r) => (r as unknown[]).map((c) => String(c ?? ''))) : undefined
      return { heading: str(x.heading), paragraphs: strList(x.paragraphs, 20), table: columns && rows ? { columns, rows } : undefined }
    })
  if (!sections.length) throw new Error('Claude returned an empty document')
  return { title: str(res?.title) || output.name, sections }
}

/* --------------------------- 4. sample data --------------------------- */

export interface SampleInput {
  name: string
  /** what the file is, in a few words */
  about: string
  kind: 'table' | 'document'
  table?: { sheets: { name: string; columns: string[]; rows: string[][] }[] }
  document?: { title: string; sections: { heading: string; lines: string[]; table?: { columns: string[]; rows: string[][] } }[] }
}

export interface SampleKit {
  files: SampleInput[]
  /** What a correct run should find (the issues Claude planted) */
  expected: { title: string; detail: string }[]
  createdAt: number
}

type KitResponse = { workflows?: { id?: unknown; files?: unknown; expected?: unknown }[] }

function cleanKit(raw: { files?: unknown; expected?: unknown } | undefined): SampleKit | undefined {
  if (!raw || !Array.isArray(raw.files)) return undefined
  const rows = (v: unknown) => (Array.isArray(v) ? v.filter(Array.isArray).slice(0, 200).map((r) => (r as unknown[]).map((c) => String(c ?? ''))) : [])
  const files: SampleInput[] = raw.files
    .filter((f): f is Record<string, unknown> => !!f && typeof f === 'object' && !!str((f as { name?: unknown }).name))
    .slice(0, 6)
    .map((f): SampleInput | null => {
      const name = str(f.name).replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80)
      const about = str(f.about)
      if (f.kind === 'table') {
        const t = (f.table ?? {}) as { sheets?: unknown }
        const sheets = (Array.isArray(t.sheets) ? t.sheets : [])
          .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
          .map((x) => ({ name: str(x.name) || 'Sheet1', columns: strList(x.columns, 20), rows: rows(x.rows) }))
          .filter((x) => x.columns.length)
        return sheets.length ? { name, about, kind: 'table', table: { sheets } } : null
      }
      const d = (f.document ?? {}) as { title?: unknown; sections?: unknown }
      const sections = (Array.isArray(d.sections) ? d.sections : [])
        .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
        .map((x) => {
          const t = x.table as { columns?: unknown; rows?: unknown } | undefined
          const columns = t ? strList(t.columns, 12) : []
          return { heading: str(x.heading), lines: strList(x.lines, 60), table: columns.length ? { columns, rows: rows(t!.rows) } : undefined }
        })
      return sections.length ? { name, about, kind: 'document', document: { title: str(d.title) || name, sections } } : null
    })
    .filter((x): x is SampleInput => !!x)
  if (!files.length) return undefined
  const expected = (Array.isArray(raw.expected) ? raw.expected : [])
    .filter((e): e is Record<string, unknown> => !!e && typeof e === 'object')
    .map((e) => ({ title: str(e.title), detail: str(e.detail) }))
    .filter((e) => e.title)
    .slice(0, 15)
  return { files, expected, createdAt: Date.now() }
}

/**
 * Pass 4: Claude creates realistic sample input files for every Document block,
 * with issues planted for the Process steps to catch, and an answer key.
 */
export async function generateSampleInputs(
  ai: AIProvider,
  app: { appName: string; appInstructions: string; templates?: ProjectTemplate[] },
  spec: AppSpec,
  analysis?: FlowAnalysis,
  onlyIds?: Set<string>,
): Promise<AppSpec> {
  if (!ai.json) return spec
  const targets = spec.workflows.filter((w) => (!onlyIds || onlyIds.has(w.id)) && (w.inputs.length || w.pullConnectors.length || w.processes.length))
  if (!targets.length) return spec
  const prompt = `Create realistic sample input files so the user can test the application below end to end. These files will be uploaded into the app and processed exactly like real documents.

Application: ${app.appName}
Overall instructions: ${app.appInstructions || '(none)'}

${targets
  .map(
    (w) => `=== Workflow id "${w.id}": "${w.name}" ===
${workflowBrief(w)}
${w.design ? `Results the app reports: ${w.design.itemNoun}s in categories ${w.design.categories.join(', ')}; columns ${w.design.columns.map((c) => c.label).join(', ')}` : ''}`,
  )
  .join('\n\n')}
${analysis ? `\nYour analysis of what each step does:\n${JSON.stringify({ workflows: analysis.workflows.filter((a) => targets.some((w) => w.id === a.id)) }, null, 1).slice(0, 20000)}\n` : ''}
For each workflow:
- Create one file per Document block (and per pull connector's data), 1 to 4 files in total, with the file names and formats a real user would upload (for example a bank statement PDF and a general-ledger Excel export). Use "kind":"table" for spreadsheets/CSV exports (one or more sheets) and "kind":"document" for statements, contracts, letters or reports (rendered as PDF).
- Make the data realistic, clearly fictional (made-up company, bank and people names), and internally consistent across files: balances, totals and running balances must add up, dates fall in one period, references match between files.
- Deliberately plant 3 to 6 issues that the workflow's Process steps should catch (for example amounts that don't match between files, missing items, duplicates, calculation errors, items above a threshold), plus enough clean data that most things check out. If the app instructions say it must cope with missing documents, still provide all documents.
- "expected": the answer key, one entry per planted issue: a short title and a detail with the exact amounts, dates and file locations, so the user can check the app finds them.
- Keep it compact: at most 60 rows per sheet and about 60 lines per document.

Reply with only one JSON object:
{"workflows": [{"id": string, "files": [{"name": string (with extension: .pdf for documents, .xlsx or .csv for tables), "about": string, "kind": "table"|"document", "table"?: {"sheets": [{"name": string, "columns": string[], "rows": string[][]}]}, "document"?: {"title": string, "sections": [{"heading": string, "lines": string[], "table"?: {"columns": string[], "rows": string[][]}}]}}], "expected": [{"title": string, "detail": string}]}]}`
  const res = await ai.json<KitResponse>(prompt)
  const list = Array.isArray(res?.workflows) ? res.workflows : []
  let made = 0
  const workflows = spec.workflows.map((w) => {
    if (!targets.includes(w)) return w
    const raw = list.find((x) => x?.id === w.id) ?? (targets.length === 1 ? list[0] : list[targets.indexOf(w)])
    const kit = cleanKit(raw as { files?: unknown; expected?: unknown })
    if (!kit) return w
    made++
    return { ...w, sampleKit: kit }
  })
  if (!made) throw new Error('Claude’s sample files came back empty')
  return { ...spec, workflows }
}
