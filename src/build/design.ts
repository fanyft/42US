import type { AIAction, AIProvider } from '../ai/types'
import { serialize, toAction, type RawAction } from '../ai/live'
import { skillsPrompt, type SkillVersion } from '../lib/skills'
import type { Project, ProjectTemplate } from '../types'
import type { AppSpec, SpecBlock, SpecPage, SpecWorkflow } from './spec'
import { SECTION_CATALOG, cleanSection, figureKeys, type Section } from './sections'
import { overrideOf, wordsFor, type Column, type Item } from './sampleData'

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
  columns: Column[]
  items: DesignItem[]
  /** Claude's page plan for this workflow */
  pages: PlannedPage[]
  /** Sample values for the named figures the sections show */
  sampleFigures: Record<string, string>
  summary?: string
  /** Plural of itemNoun ("breaches") */
  itemNounPlural?: string
  /** What each category means for the reviewer: a problem, something to look at, a good outcome, or neutral */
  categoryTones?: Record<string, CategoryTone>
  /** Categories whose result already amounts to one of the reviewer's decisions ("Decline" → reject) */
  categoryVerdicts?: Record<string, 'approve' | 'reject'>
  /** The words the reviewer uses for the two decisions, from the UI blocks */
  actionLabels?: ActionLabels
  /** Things the flowchart asks for that the app can't do exactly, and what was done instead */
  limits?: string[]
  /** Decisions simple enough for the app to judge itself, without asking Claude */
  decisionRules?: DecisionRule[]
  /** How the design was made (older designs can be upgraded in place) */
  version?: number
}

/** Bump when designs gain features an existing app can only get by being redesigned. */
export const DESIGN_VERSION = 3

/**
 * A Decision that depends only on how many results the earlier steps found, e.g.
 * "if any claim breaks a rule, review it". Only results in the listed categories count,
 * so "checked and allowed" notes can't trip it.
 */
export interface DecisionRule {
  block: string
  categories: string[]
  minSeverity?: 'low' | 'medium' | 'high'
  op: '>' | '>=' | '=' | '<' | '<='
  value: number
  then: string
  else: string
}

export interface ActionLabels {
  approve: string
  approved: string
  reject: string
  rejected: string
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

export const ITEM_SHAPE = `{"title": string, "detail": string (1-2 sentences, specific amounts/dates/references), "category": one of the categories, "severity": "high"|"medium"|"low", "location": string (file and page/row/section), "cols": {<column key>: string value, ...}}`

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

/**
 * The skills attached to the workflows' blocks, in full: they are the user's rulebooks,
 * so every build pass reads them rather than the block's one-line summary of them.
 */
export function skillsBrief(workflows: SpecWorkflow[], skillsFor?: (blockId: string) => SkillVersion[], budget = 30_000): string {
  if (!skillsFor) return ''
  const uses: { block: SpecBlock; skill: SkillVersion }[] = []
  for (const w of workflows) for (const b of w.steps) for (const sk of skillsFor(b.id)) uses.push({ block: b, skill: sk })
  if (!uses.length) return ''
  const per = Math.floor(budget / uses.reduce((n, u) => n + 1 + u.skill.files.length, 0))
  return `Skills attached to blocks. They are the user's own rulebooks and are authoritative: the block applies every rule, limit, category and exception in its skill when the app runs. Design results, categories, columns, pages and sample data from the skill's content, not from the block's short description of it.
${uses
  .map(
    ({ block, skill }) => `=== Block "${block.name}" (id=${block.id}) follows skill "${skill.title}" v${skill.version} ===
${skill.description ? `When to use: ${skill.description}\n` : ''}${skill.instructions.slice(0, per)}
${skill.files.map((f) => `--- Reference: ${f.name} ---\n${f.text.slice(0, per)}`).join('\n')}`,
  )
  .join('\n\n')}
`
}

/** Shared rule: the flowchart is the spec, so never quietly do something else. */
const SPEC_RULE = `The flowchart is the specification. Where a block asks for something, do exactly that. If the sections or features available can't express a request exactly (for example a grouping, a column, an action or a layout they don't support), choose the closest option AND list it in "limits": what the block asked for, and what the app does instead. Never silently substitute.`

export function designPrompt(project: Project, workflows: SpecWorkflow[], chatNotes: string[], analysis?: FlowAnalysis, skills = ''): string {
  return `You are the developer building a working business application from a flowchart a business user drew. Read the whole flowchart carefully, decide what the application needs, and design it.

Application: ${project.appName}
Overall instructions from the user: ${project.appInstructions || '(none)'}
${chatNotes.length ? `\nThings the user said while designing (most recent last):\n${chatNotes.map((m) => `- ${m}`).join('\n')}\n` : ''}
${(project.templates ?? []).length ? `Templates the user attached (Output blocks whose "template" field names one must reproduce its structure; use them to understand the procedures too):\n${(project.templates ?? []).map((t) => `----- ${t.name} -----\n${t.text.slice(0, 8000)}`).join('\n')}\n\n` : ''}${workflows.map((w) => `=== Workflow id "${w.id}": "${w.name}" ===\n${workflowBrief(w)}`).join('\n\n')}
${skills ? `\n${skills}` : ''}
${analysis ? `Your own analysis of this flowchart from the previous step (build on it; it is authoritative about what each block must do):\n${JSON.stringify({ workflows: analysis.workflows.filter((a) => workflows.some((w) => w.id === a.id)) }, null, 1).slice(0, 40000)}\n\nQuestions were already resolved before this step (see "Decisions made before building" in the instructions, if any), so return "questions": [] and follow your analysis's assumptions.\n\n` : ''}You decide the pages. The user's UI / Page blocks are requirements, not a fixed list: every UI block must be fulfilled by some page (list its id in "fromBlocks"), but you may add pages the process needs (for example a summary, a reconciliation, a missing-documents checklist or a sign-off page), merge small ones, or split big ones. Keep it lean: usually 2 to 5 pages per workflow. Each page is composed from the sections below; choose sections whose structure fits this subject (a cash reconciliation should look like a reconciliation, a contract comparison like a side-by-side comparison, data extraction like editable records), follow any design instructions in the UI blocks and app instructions, and arrange them with widths. Exactly one page per workflow contains the "upload" section, and it should be the first page.

${SECTION_CATALOG}

${SPEC_RULE}

Also design:
- "understanding": 3 to 6 short plain-language bullets: what comes in, what each Process step checks or produces (in the user's terms), how each Decision is evaluated and where its paths go, what each Output contains, and how the pages you chose serve the user.
- "questions": only for decisions that would materially change how the app works and that the flowchart and instructions don't settle (0 to 4; usually 0 to 2). For anything minor, make a sensible choice yourself and say so in "understanding" instead of asking. Each question offers 2 to 4 short concrete answers and marks the one you recommend. Questions already answered under "Decisions made before building" in the overall instructions are settled: follow those answers and never ask them again. Even when you ask questions, still design the whole app using your recommended answers.
- Results ("items") must be exactly what the Process steps say to check, find, extract, compare or calculate, in the user's terminology. 6 to 9 realistic, clearly fictional, internally consistent sample results with a mix of severities and categories.
- 3 to 6 table "columns" with short camelCase keys; amounts in their own column with "align":"right". Give each column a "format" (money for currency amounts, number for counts, durations and scores, percent, or text) and "total": true only when adding the column up across rows means something (amounts, minutes, hours), false for scores, ratings, ranks, ages and years. Section "columns"/"fields"/"leftColumn"/"rightColumn"/"measure.column" must use these keys.
- "sampleFigures": a value for every figure key your sections use, consistent with the sample results.
- "theme" for the whole app: "accent" (a hex colour that suits the subject and any design instructions) and "nav" ("sidebar" or "top").
- "actionLabels": the words for the reviewer's two decisions on a result, taken from the UI blocks (e.g. "actions: Approve, reject" → {"approve":"Approve","approved":"Approved","reject":"Reject","rejected":"Rejected"}; for false alarms that are set aside, "Dismiss"/"Dismissed" may fit). Default Approve / Reject.
- "itemNounPlural": the plural of "itemNoun".
- "categoryTones": for each category, what it means to the reviewer: "problem" (an error, breach or rejection), "attention" (needs a person to look or discuss, but isn't wrong), "good" (passed, accepted, ready) or "neutral". The app colours results by it.
- "categoryVerdicts": for categories whose result already amounts to one of the reviewer's decisions, which one, e.g. {"Accept": "approve", "Decline": "reject"}. Leave out categories that need a person to decide. When the reviewer decides the other way, the app shows it as an override.
- "limits": see the rule above (empty when everything the flowchart asks for is done exactly).
- "decisionRules": for each Decision block whose condition depends ONLY on how many results the earlier steps found (e.g. "if any claim breaks a rule, send it for review"), a rule the app can apply itself without asking Claude: "categories" = the result categories that count (never categories for things that checked out or are allowed), optional "minSeverity", a comparison ("op" and "value", e.g. ">" 0), and the path labels to take when it's true ("then") and false ("else"), exactly as labelled on the flowchart. Leave out any decision that needs judgment (materiality, comparing amounts, reading documents, a skill attached to it).

Reply with only one JSON object:
{"theme": {"accent": string, "nav": "sidebar"|"top"}, "workflows": [{"id": string, "understanding": string[], "questions": [{"question": string, "options": string[], "recommended": number (index of the option you recommend)}], "itemNoun": string (singular), "itemNounPlural": string, "categoryTones": {string: "problem"|"attention"|"good"|"neutral"}, "categoryVerdicts": {string: "approve"|"reject"}, "actionLabels": {"approve": string, "approved": string, "reject": string, "rejected": string}, "limits": string[], "decisionRules": [{"block": string (decision block id), "categories": string[], "minSeverity"?: "low"|"medium"|"high", "op": ">"|">="|"="|"<"|"<=", "value": number, "then": string, "else": string}], "accept": string (file types accepted), "sampleFiles": string[], "categories": string[], "columns": [{"key": string, "label": string, "align"?: "right", "format": "money"|"number"|"percent"|"text", "total": boolean}], "summary": string, "sampleFigures": {string: string}, "pages": [{"id": string (short slug), "name": string, "purpose": string (why this page exists, one sentence), "intro": string (one or two sentences shown to the end user), "fromBlocks": string[] (ids of UI blocks it fulfils), "sections": [Section]}], "items": [${ITEM_SHAPE}]}]}`
}

export const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d)
export const strList = (v: unknown, max: number) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()).slice(0, max) : []) as string[]

function cleanDesign(raw: Record<string, unknown> | undefined, w: SpecWorkflow): WorkflowDesign | undefined {
  if (!raw || !Array.isArray(raw.items) || !raw.items.length) return undefined
  const columns = (Array.isArray(raw.columns) ? raw.columns : [])
    .filter((c): c is { key: string; label: string; align?: string; format?: string; total?: unknown } => !!c && typeof c.key === 'string' && typeof c.label === 'string')
    .slice(0, 6)
    .map((c) => ({
      key: c.key,
      label: c.label,
      align: c.align === 'right' ? ('right' as const) : undefined,
      format: (['money', 'number', 'percent', 'text'] as const).find((f) => f === c.format),
      total: typeof c.total === 'boolean' ? c.total : undefined,
    }))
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
    itemNounPlural: str(raw.itemNounPlural) || undefined,
    categoryTones: cleanTones(raw.categoryTones),
    categoryVerdicts: cleanVerdicts(raw.categoryVerdicts),
    actionLabels: cleanLabels(raw.actionLabels),
    limits: strList(raw.limits, 8),
    decisionRules: cleanRules(raw.decisionRules, w),
    version: DESIGN_VERSION,
  }
}

export type CategoryTone = 'problem' | 'attention' | 'good' | 'neutral'
const TONES: CategoryTone[] = ['problem', 'attention', 'good', 'neutral']

function cleanTones(v: unknown): Record<string, CategoryTone> | undefined {
  if (!v || typeof v !== 'object') return undefined
  const out = Object.fromEntries(Object.entries(v as Record<string, unknown>).filter((e): e is [string, CategoryTone] => TONES.includes(e[1] as CategoryTone)))
  return Object.keys(out).length ? out : undefined
}

function cleanVerdicts(v: unknown): Record<string, 'approve' | 'reject'> | undefined {
  if (!v || typeof v !== 'object') return undefined
  const out = Object.fromEntries(Object.entries(v as Record<string, unknown>).filter((e): e is [string, 'approve' | 'reject'] => e[1] === 'approve' || e[1] === 'reject'))
  return Object.keys(out).length ? out : undefined
}

function cleanRules(v: unknown, w: SpecWorkflow): DecisionRule[] {
  return (Array.isArray(v) ? v : [])
    .filter((r): r is Record<string, unknown> => !!r && typeof r === 'object')
    .map((r): DecisionRule | null => {
      const d = w.decisions.find((x) => x.block.id === str(r.block))
      const labels = d?.paths.map((p) => p.label.toLowerCase()) ?? []
      const op = ['>', '>=', '=', '<', '<='].includes(str(r.op)) ? (str(r.op) as DecisionRule['op']) : null
      const value = typeof r.value === 'number' ? r.value : Number(r.value)
      const categories = strList(r.categories, 20)
      const sev = str(r.minSeverity)
      // only rules the app can apply exactly: a real decision, both its paths, a comparison and the categories that count
      if (!d || !op || !Number.isFinite(value) || !categories.length || !labels.includes(str(r.then).toLowerCase()) || !labels.includes(str(r.else).toLowerCase())) return null
      return { block: d.block.id, categories, minSeverity: sev === 'low' || sev === 'medium' || sev === 'high' ? sev : undefined, op, value, then: str(r.then), else: str(r.else) }
    })
    .filter((r): r is DecisionRule => !!r)
}

function cleanLabels(v: unknown): ActionLabels | undefined {
  if (!v || typeof v !== 'object') return undefined
  const o = v as Record<string, unknown>
  const w = (x: unknown) => str(x).trim().slice(0, 24)
  const approve = w(o.approve)
  const reject = w(o.reject)
  if (!approve || !reject) return undefined
  const past = (x: string) => (/e$/i.test(x) ? `${x}d` : `${x}ed`)
  return { approve, reject, approved: w(o.approved) || past(approve), rejected: w(o.rejected) || past(reject) }
}

export function cleanItems(raw: unknown, colKeys: string[]): DesignItem[] {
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
export async function designApp(ai: AIProvider, project: Project, spec: AppSpec, chatNotes: string[], onlyIds?: Set<string>, analysis?: FlowAnalysis, skills = ''): Promise<AppSpec> {
  if (!ai.json) return spec
  const targets = spec.workflows.filter((w) => !onlyIds || onlyIds.has(w.id))
  if (!targets.length) return spec
  const res = await ai.json<DesignResponse>(designPrompt(project, targets, chatNotes, analysis, skills), { depth: 'deep' })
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
export async function analyzeFlow(ai: AIProvider, project: Project, spec: AppSpec, chatNotes: string[], onlyIds?: Set<string>, corrections?: string, skills = ''): Promise<FlowAnalysis> {
  if (!ai.json) throw new Error('No AI connected')
  const targets = spec.workflows.filter((w) => !onlyIds || onlyIds.has(w.id))
  const prompt = `You are a senior developer about to build a working business application from a flowchart a business user drew. Before designing anything, study the flowchart carefully and write down your understanding of what the application must do. Think it through step by step: what each block requires, what data flows between blocks, how decisions are evaluated, what each output must contain, and where the flowchart is incomplete or contradictory.

Application: ${project.appName}
Overall instructions from the user: ${project.appInstructions || '(none)'}
${chatNotes.length ? `\nThings the user said while designing (most recent last):\n${chatNotes.map((m) => `- ${m}`).join('\n')}\n` : ''}${(project.templates ?? []).length ? `\nTemplates the user attached:\n${(project.templates ?? []).map((t) => `----- ${t.name} -----\n${t.text.slice(0, 8000)}`).join('\n')}\n` : ''}
${corrections ? `\nThe user corrected your earlier understanding of these workflows (follow these):\n${corrections}\n` : ''}
${targets.map((w) => `=== Workflow id "${w.id}": "${w.name}" ===\n${workflowBrief(w)}`).join('\n\n')}
${skills ? `\n${skills}` : ''}
For each workflow report:
- "goal": one sentence: what the workflow achieves for the user.
- "inputs": the documents/data it needs and what must be extracted from each.
- "steps": for every Process block, what it must do in concrete terms (calculations, comparisons, matching rules, thresholds — taken from its skill when it has one), what data it needs and what it produces.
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

/**
 * After the user answers Claude's pre-build questions: Claude edits the flowchart so
 * the blocks themselves carry the answers (not just the app instructions), and folds
 * the answers into its analysis, so the build can continue without studying again.
 */
export async function applyAnswers(
  ai: AIProvider,
  project: Project,
  analysis: FlowAnalysis,
  answers: { question: string; answer: string }[],
  round = 1,
  maxRounds = 3,
  skills = '',
): Promise<{ actions: AIAction[]; changes: string[]; analysis: FlowAnalysis; questions: DesignQuestion[] }> {
  if (!ai.json) throw new Error('No AI connected')
  const prompt = `You studied the flowchart below and asked the user some questions before building their application. They have answered. Now update the flowchart so it reflects every answer, and update your analysis.

Current flowchart (JSON, with each block's id):
${serialize(project)}

Your analysis:
${JSON.stringify({ workflows: analysis.workflows }, null, 1).slice(0, 30000)}

${skills ? `${skills}\nWhen a block follows a skill, don't copy the skill into the block; put only what the answers add.\n\n` : ''}Questions and the user's answers:
${answers.map((a, i) => `${i + 1}. ${a.question}\n   Answer: ${a.answer}`).join('\n')}

Edit the flowchart:
- Put each answer into the block(s) it affects, so someone reading the flowchart alone knows it: usually an updateBlock that rewrites that block's "instructions" (give the complete new text, keeping what was there and the user's own voice) or "considerations". A threshold goes in the Process or Decision block that applies it, a document goes in the Document block, a format in the Output block, and so on.
- Add a block (and connect it) only when an answer adds a step, input, page or output that isn't on the flowchart yet. Never delete blocks unless an answer says to.
- Use existing block ids exactly. New blocks get a "ref" such as "new1", used in connect actions.

Then revise the analysis: fold the answers into steps, decisions, inputs and outputs; remove the gaps they settle; keep the same workflow ids.

Follow-up questions (this was round ${round} of at most ${maxRounds}): ask only when an answer itself opens a new decision that would materially change how the app works and that you can't settle sensibly yourself (for example the user chose "flag items over a threshold" but gave no threshold). Never ask again anything already answered, here or under "Decisions made before building" in the app instructions, and never ask about minor details: make a sensible assumption and add it to "assumptions" instead.${round >= maxRounds ? ' This is the last round: return "questions": [] and assume.' : ' Usually return "questions": [].'} Each question offers 2 to 4 short concrete answers and marks the one you recommend.

Reply with only one JSON object:
{"questions": [{"question": string, "options": string[], "recommended": number}], "actions": [Action], "changes": string[] (one short plain-language line per change, e.g. "Reconcile Cash: items over $1,000 are now flagged"), "analysis": {"workflows": [{"id": string, "goal": string, "inputs": string[], "steps": [{"block": string, "does": string, "needs": string, "produces": string}], "decisions": [{"block": string, "condition": string, "paths": string[]}], "outputs": [{"block": string, "contents": string}], "gaps": string[], "assumptions": string[]}]}}
Each Action is an object with "kind" (addBlock, updateBlock or connect) plus only the fields that kind uses:
- updateBlock: "id", and any of "name", "instructions", "considerations", "fields" (array of {"key","value"})
- addBlock: "ref", "block_type" (document|process|output|connector|ui|decision), "name", "instructions", optional "considerations", "fields", "near" (an existing block id to place it next to)
- connect: "source", "target" (block ids or refs), optional "label" (e.g. "Yes"/"No" from a Decision)`
  const res = await ai.json<{ actions?: unknown; changes?: unknown; analysis?: { workflows?: unknown }; questions?: unknown }>(prompt, { depth: 'deep' })
  const nulls: RawAction = { kind: 'updateBlock', ref: null, id: null, source: null, target: null, label: null, near: null, block_type: null, name: null, instructions: null, considerations: null, fields: null, text: null, mode: null, ids: null, for_refs: null }
  const actions = (Array.isArray(res?.actions) ? res.actions : [])
    .filter((a): a is Record<string, unknown> => !!a && typeof a === 'object' && ['addBlock', 'updateBlock', 'connect'].includes(str((a as { kind?: unknown }).kind)))
    .map((a) => {
      try {
        return toAction({ ...nulls, ...a } as RawAction)
      } catch {
        return null
      }
    })
    .filter((a): a is AIAction => !!a)
  const arr = <T,>(v: unknown, f: (x: Record<string, unknown>) => T): T[] => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object').map(f) : [])
  const revised = arr(res?.analysis?.workflows, (w) => ({
    id: str(w.id),
    goal: str(w.goal),
    inputs: strList(w.inputs, 12),
    steps: arr(w.steps, (x) => ({ block: str(x.block), does: str(x.does), needs: str(x.needs), produces: str(x.produces) })),
    decisions: arr(w.decisions, (x) => ({ block: str(x.block), condition: str(x.condition), paths: strList(x.paths, 6) })),
    outputs: arr(w.outputs, (x) => ({ block: str(x.block), contents: str(x.contents) })),
    gaps: strList(w.gaps, 10),
    assumptions: strList(w.assumptions, 10),
  })).filter((w) => w.goal || w.steps.length)
  if (analysis.workflows.length === 1 && revised.length === 1) revised[0].id = analysis.workflows[0].id
  return {
    actions,
    changes: strList(res?.changes, 12),
    // the questions are settled: never carry them forward
    analysis: { workflows: revised.length ? revised : analysis.workflows, questions: [] },
    questions: round >= maxRounds ? [] : cleanQuestionList(res?.questions, answers),
  }
}

/** Validates questions, dropping any that repeat one just answered. */
function cleanQuestionList(raw: unknown, answered: { question: string }[]): DesignQuestion[] {
  const seen = new Set(answered.map((a) => a.question.trim().toLowerCase()))
  return (Array.isArray(raw) ? raw : [])
    .filter((q): q is Record<string, unknown> => !!q && typeof q === 'object' && !!str((q as { question?: unknown }).question).trim())
    .map((q) => {
      const options = strList(q.options, 4)
      const rec = typeof q.recommended === 'number' && q.recommended >= 0 && q.recommended < options.length ? q.recommended : undefined
      return { question: str(q.question).trim(), options, recommended: rec }
    })
    .filter((q) => !seen.has(q.question.toLowerCase()))
    .slice(0, 3)
}

/* ----------------------------- 3. review ----------------------------- */

/** Pass 3: Claude checks its own design against the flowchart and its analysis, and returns a corrected design. */
export async function reviewDesign(ai: AIProvider, project: Project, spec: AppSpec, analysis: FlowAnalysis | undefined, onlyIds?: Set<string>, skills = ''): Promise<{ spec: AppSpec; fixes: string[] }> {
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
${skills ? `\n${skills}` : ''}${analysis ? `\nYour analysis of the flowchart:\n${JSON.stringify({ workflows: analysis.workflows.filter((a) => targets.some((w) => w.id === a.id)) }, null, 1).slice(0, 30000)}\n` : ''}
Your design:
${JSON.stringify(current, null, 1).slice(0, 80000)}

${SECTION_CATALOG}

${SPEC_RULE}

Check at least:
- Every UI / Page block is fulfilled by a page ("fromBlocks"); exactly one page has the "upload" section; the page plan is lean and in a sensible order.
- Every Process step's results are visible somewhere suitable; every Decision's outcome is shown; every Output is reachable (an "outputs" section) and matches its instructions (and its template, if it names one).
- The page structure fits the subject (reconciliations look like reconciliations, comparisons side by side, extracted data as editable records), and follows the user's design instructions.
- Every column key used by a section exists in "columns"; every figure used has a value in "sampleFigures"; categories used by sections exist in "categories".
- Sample results are realistic, internally consistent, and their totals agree with the figures (e.g. a reconciliation's difference really is zero when it should be).
- Results are exactly what the Process steps describe, in the user's terminology; categories cover every rule in the attached skills.
- Every specific request in the UI and Output blocks (groupings, columns, actions and their wording, what a report includes) is met exactly; anything the sections can't do is listed in "limits".
- Figures are labelled and formatted for what they are: counts as counts ("format":"number"), money as money.

Reply with only one JSON object: the complete corrected design in exactly the same format as above (all workflows, all fields, including unchanged ones), plus "fixes": string[] listing each change you made in plain language (empty if the design was already right).`
  const res = await ai.json<DesignResponse>(prompt, { depth: 'deep' })
  const fixes = strList(res?.fixes, 12)
  try {
    return { spec: applyDesignResponse(spec, res, new Set(targets.map((w) => w.id))), fixes }
  } catch {
    return { spec, fixes: [] }
  }
}

/** Named figures the app's pages display (balances, test outcomes…), with the labels they appear under. */
export function figureLabelsOf(wf: SpecWorkflow): Map<string, string> {
  const figureLabels = new Map<string, string>()
  for (const pg of wf.pages)
    for (const sec of pg.sections ?? []) {
      if (sec.type === 'stats') sec.values.forEach((v) => v.source === 'figure' && v.figure && figureLabels.set(v.figure, v.label))
      if (sec.type === 'reconciliation') sec.lines.forEach((v) => v.source === 'figure' && v.figure && figureLabels.set(v.figure, `${sec.title}: ${v.label}`))
      if (sec.type === 'checklist') sec.entries.forEach((e) => e.figure && figureLabels.set(e.figure, `Checklist item "${e.label}" — reply "pass", "fail", "n/a" or a short note`))
    }
  for (const k of figureKeys(wf.pages.flatMap((p) => p.sections ?? []))) if (!figureLabels.has(k)) figureLabels.set(k, k)
  return figureLabels
}

/** Runs a workflow on the user's actual files with Claude in one request ("Quick run"), including its decisions. */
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
  const figureLabels = figureLabelsOf(wf)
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
  skills: SkillVersion[] = [],
  stepSkills: { block: string; skill: SkillVersion }[] = [],
): Promise<OutputDoc> {
  if (!ai.json) throw new Error('No AI connected')
  const per = stepSkills.length ? Math.floor(20_000 / stepSkills.reduce((n, u) => n + 1 + u.skill.files.length, 0)) : 0
  const earlier = stepSkills.length
    ? `Skills the earlier steps followed. They are the user's own rulebooks: where they set targets, limits, terms or rules that bear on this document (for example a balance or quota the result should be checked against, or what each category means), use them.
${stepSkills.map(({ block, skill }) => `=== Step "${block}" follows "${skill.title}" v${skill.version} ===\n${skill.instructions.slice(0, per)}${skill.files.map((f) => `\n--- Reference: ${f.name} ---\n${f.text.slice(0, per)}`).join('')}`).join('\n\n')}

`
    : ''
  const tname = (output.fields.template ?? '').trim().toLowerCase()
  const template = tname ? app.templates?.find((t) => t.name.toLowerCase() === tname) ?? app.templates?.find((t) => t.name.toLowerCase().includes(tname) || tname.includes(t.name.toLowerCase().replace(/\.[^.]+$/, ''))) : undefined
  const words = wordsFor(wf)
  const decision = (i: Item) => (i.status === 'approved' ? words.approved : i.status === 'dismissed' ? words.rejected : 'Not yet decided')
  const anyOverride = items.some((i) => overrideOf(wf, i))
  const counts = { approved: items.filter((i) => i.status === 'approved').length, rejected: items.filter((i) => i.status === 'dismissed').length, open: items.filter((i) => i.status === 'open').length }
  const prompt = `Write the output document "${output.name}" for this business application.

Application: ${app.appName}
Overall instructions: ${app.appInstructions || '(none)'}
Workflow "${wf.name}":
${workflowBrief(wf)}

Output block to produce: "${output.name}" (format: ${output.fields.format || 'PDF'})
Its instructions: ${output.instructions || '(none)'}${output.considerations ? `\nConsiderations: ${output.considerations}` : ''}${output.fields.notes ? `\nNotes: ${output.fields.notes}` : ''}

Every result of the run${summary ? ` (${summary})` : ''}, each with the reviewer's decision and comment (${counts.approved} ${words.approved.toLowerCase()}, ${counts.rejected} ${words.rejected.toLowerCase()}, ${counts.open} not yet decided):
${JSON.stringify(items.map((i) => ({ title: i.title, detail: i.detail, category: i.category, severity: i.severity, location: i.location, decision: decision(i), overrides: overrideOf(wf, i), comment: i.note || undefined, ...i.cols })), null, 1).slice(0, 60000)}
${anyOverride ? `\nWhere a result has "overrides", the reviewer decided against the step's own verdict (its category). The decision is the outcome: list the result with the others that got that decision, and don't present the step's verdict or its reasons as the outcome. Say it was overridden, with the reviewer's comment.\n` : ''}
Which results the document includes, and how it shows the decisions, is set by the output's instructions above: follow them exactly. Where they don't say, include every result with its decision and comment, and make the decisions clear.

${template ? `This output must reproduce the user's template "${template.name}" exactly. Its content:
${template.text.slice(0, 30000)}

Reproduce its structure: ${/\.xls/i.test(template.name) ? 'one section per worksheet tab, in the same order, with "heading" set to the exact tab name; inside each, the same row labels and column headings (as a table), filled in with values from the results; keep its legends, procedure lists and sign-off lines.' : 'the same headings in the same order, the same tables with the same column headings, filled in from the results; keep its procedure lists and sign-off lines.'} Leave a cell blank rather than inventing data.
` : ''}${earlier}${skillsPrompt(skills, 30000)}Follow the output's instructions${skills.length ? ' and skills' : ''} for structure and content. For Excel or CSV formats, put the main content in tables (each section becomes a worksheet). Use only the data above.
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
  /** Documents Claude planned but couldn't write */
  missing?: string[]
}

const cellRows = (v: unknown) => (Array.isArray(v) ? v.filter(Array.isArray).slice(0, 250).map((r) => (r as unknown[]).map((c) => String(c ?? ''))) : [])
const TABLE_KINDS = new Set(['table', 'spreadsheet', 'sheet', 'excel', 'xlsx', 'csv', 'workbook'])

/** Reads one file from Claude's reply, tolerating the usual variations in shape. */
function cleanSampleFile(f: Record<string, unknown>): SampleInput | null {
  const name = str(f.name).trim().replace(/[\\/:*?"<>|]+/g, '_').slice(0, 90)
  if (!name) return null
  const about = str(f.about)
  const t = (f.table ?? (Array.isArray(f.sheets) ? { sheets: f.sheets } : undefined)) as Record<string, unknown> | undefined
  const isTable = TABLE_KINDS.has(str(f.kind).toLowerCase()) || (!!t && !f.document) || /\.(xlsx|xls|csv)$/i.test(name)
  if (isTable && t) {
    // {sheets:[...]} or a single sheet given directly as {columns, rows}
    const rawSheets = Array.isArray(t.sheets) ? t.sheets : [t]
    const sheets = rawSheets
      .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
      .map((x, i) => ({ name: (str(x.name) || `Sheet${i + 1}`).slice(0, 31), columns: (Array.isArray(x.columns) ? x.columns.map((c) => String(c ?? '')) : []).slice(0, 30), rows: cellRows(x.rows) }))
      .filter((x) => x.columns.length)
    if (sheets.length) return { name, about, kind: 'table', table: { sheets } }
  }
  const d = (f.document ?? f) as Record<string, unknown>
  let sections = (Array.isArray(d.sections) ? d.sections : [])
    .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
    .map((x) => {
      const tt = x.table as { columns?: unknown; rows?: unknown } | undefined
      const columns = tt && Array.isArray(tt.columns) ? tt.columns.map((c) => String(c ?? '')).slice(0, 14) : []
      const lines = Array.isArray(x.lines) ? strList(x.lines, 120) : str(x.text) ? str(x.text).split('\n').filter((l) => l.trim()) : []
      return { heading: str(x.heading), lines, table: columns.length ? { columns, rows: cellRows(tt!.rows) } : undefined }
    })
    .filter((x) => x.heading || x.lines.length || x.table)
  if (!sections.length && (Array.isArray(d.lines) || str(d.text))) {
    sections = [{ heading: '', lines: Array.isArray(d.lines) ? strList(d.lines, 150) : str(d.text).split('\n').filter((l) => l.trim()), table: undefined }]
  }
  return sections.length ? { name, about, kind: 'document', document: { title: str(d.title) || name.replace(/\.[^.]+$/, ''), sections } } : null
}

interface PlannedFile {
  name: string
  kind: string
  forBlock: string
  about: string
  contents: string
}
interface KitPlan {
  workflows?: { id?: unknown; scenario?: unknown; files?: unknown; expected?: unknown }[]
}

const cleanExpected = (v: unknown) =>
  (Array.isArray(v) ? v : [])
    .filter((e): e is Record<string, unknown> => !!e && typeof e === 'object')
    .map((e) => ({ title: str(e.title), detail: str(e.detail) }))
    .filter((e) => e.title)
    .slice(0, 15)

/** Runs tasks a few at a time. */
async function pool<T>(items: T[], limit: number, fn: (x: T, i: number) => Promise<void>) {
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++
        await fn(items[i], i)
      }
    }),
  )
}

/**
 * Pass 4: Claude creates realistic sample input files for everything the workflow
 * needs uploaded, with issues planted for the Process steps to catch, and an answer key.
 *
 * Step 1 (deep): Claude reads the whole workflow and plans every distinct document
 * a user would upload, the shared facts that keep them consistent, and the planted
 * issues. Step 2: each planned file is written in its own request (so no file is
 * dropped to fit one reply), a few at a time. Step 3: any file that failed is retried once.
 */
export async function generateSampleInputs(
  ai: AIProvider,
  app: { appName: string; appInstructions: string; templates?: ProjectTemplate[] },
  spec: AppSpec,
  analysis?: FlowAnalysis,
  onlyIds?: Set<string>,
  onProgress?: (msg: string) => void,
  skills = '',
): Promise<AppSpec> {
  if (!ai.json) return spec
  const json = ai.json.bind(ai)
  const targets = spec.workflows.filter((w) => (!onlyIds || onlyIds.has(w.id)) && (w.inputs.length || w.pullConnectors.length || w.processes.length))
  if (!targets.length) return spec

  onProgress?.('Working out every document the flowchart needs…')
  const planPrompt = `You are preparing realistic test data for the application below so the user can run it end to end. First, plan the complete set of input files a real user would have to upload for each workflow to run fully. Do not write the files yet.

Application: ${app.appName}
Overall instructions: ${app.appInstructions || '(none)'}
${(app.templates ?? []).length ? `\nTemplates the user attached (they show the procedures and what evidence is needed):\n${(app.templates ?? []).map((t) => `----- ${t.name} -----\n${t.text.slice(0, 6000)}`).join('\n')}\n` : ''}
${targets
  .map(
    (w) => `=== Workflow id "${w.id}": "${w.name}" ===
${workflowBrief(w)}
${w.design ? `Results the app reports: ${w.design.itemNoun}s in categories ${w.design.categories.join(', ')}; columns ${w.design.columns.map((c) => c.label).join(', ')}` : ''}`,
  )
  .join('\n\n')}
${analysis ? `\nAnalysis of what each step does:\n${JSON.stringify({ workflows: analysis.workflows.filter((a) => targets.some((w) => w.id === a.id)) }, null, 1).slice(0, 20000)}\n` : ''}${skills ? `\n${skills}\nPlant issues against the skills' actual rules and limits (and include allowed exceptions the skills describe), so the answer key tests what the app really applies.\n` : ''}
How to find every required document:
- Read every Document block's name, instructions, example and notes. A single Document block often describes SEVERAL documents (for example "bank statements, bank confirmations and the general ledger", or "statements for each account"). Each distinct document is its own file.
- Also read the Process, Decision and Output blocks: any document they compare against, tie out to, check for, or say may be missing (for example "agree to the bank confirmation", "compare to the prior-year workpaper", "check the reconciliation is signed") must be provided too. Pull connectors' data is a file as well.
- When several of the same kind are implied (several bank accounts, several months, several vendors), create one file for each, enough to exercise the steps (usually 2 or 3).
- Never merge different documents into one file. Plan exactly as many files as the workflow really takes: one is right when it takes a single export or document; several when it compares or ties out documents. At most 10.

For each file give: "name" (a realistic file name with extension: .pdf for statements, letters, contracts, confirmations and reports; .xlsx or .csv for ledgers, listings, exports and workpapers), "kind" ("document" or "table"), "forBlock" (the Document block id it satisfies), "about" (a few words), and "contents": a precise brief for whoever writes the file: the figures other files depend on (balances, references, key transactions with dates and amounts), and which planted issue(s) appear in it, so every file agrees with the others. Don't fix totals for a file that nothing else ties to; let them follow from realistic rows, and never ask for an implausible row just to reach a number.

Also give for each workflow:
- "scenario": the shared facts every file must use: a made-up company, banks or counterparties, account numbers (masked), the period, people, and the key balances.
- 3 to 6 planted issues for the Process steps to catch (amounts that don't agree between files, missing or duplicate items, calculation errors, items over a threshold, stale or unsigned documents), with enough clean data that most things check out. If the app must cope with missing documents, still plan every document.
- "expected": the answer key, one entry per planted issue: a short title and a detail naming the exact amounts, dates and files.
All names must be clearly fictional.

Reply with only one JSON object:
{"workflows": [{"id": string, "scenario": string, "files": [{"name": string, "kind": "document"|"table", "forBlock": string, "about": string, "contents": string}], "expected": [{"title": string, "detail": string}]}]}`
  const plan = await json<KitPlan>(planPrompt, { depth: 'deep' })
  const planned = (Array.isArray(plan?.workflows) ? plan.workflows : []).filter((x) => !!x && typeof x === 'object')

  type Job = { wf: SpecWorkflow; scenario: string; files: PlannedFile[]; file: PlannedFile }
  const jobs: Job[] = []
  const perWf = new Map<string, { scenario: string; files: PlannedFile[]; expected: { title: string; detail: string }[] }>()
  targets.forEach((w, i) => {
    const raw = planned.find((x) => x.id === w.id) ?? (targets.length === 1 ? planned[0] : planned[i])
    if (!raw) return
    const files: PlannedFile[] = (Array.isArray(raw.files) ? raw.files : [])
      .filter((f): f is Record<string, unknown> => !!f && typeof f === 'object' && !!str((f as { name?: unknown }).name))
      .slice(0, 10)
      .map((f) => ({ name: str(f.name), kind: TABLE_KINDS.has(str(f.kind).toLowerCase()) || /\.(xlsx|xls|csv)$/i.test(str(f.name)) ? 'table' : 'document', forBlock: str(f.forBlock), about: str(f.about), contents: str(f.contents) }))
    if (!files.length) return
    const scenario = str(raw.scenario)
    perWf.set(w.id, { scenario, files, expected: cleanExpected(raw.expected) })
    for (const file of files) jobs.push({ wf: w, scenario, files, file })
  })
  if (!jobs.length) throw new Error('Claude’s sample-file plan came back empty')

  const writePrompt = (j: Job) => `Write one realistic sample input file for testing the application "${app.appName}" (workflow "${j.wf.name}"). It will be uploaded into the app and read exactly like a real document.

Shared facts every file in this set uses:
${j.scenario || '(see the brief)'}

The full set of files (so references and figures match between them):
${j.files.map((f) => `- ${f.name} (${f.kind}): ${f.about}`).join('\n')}

Write this file: ${j.file.name}
Kind: ${j.file.kind === 'table' ? 'a spreadsheet / data export' : 'a document (rendered as PDF)'}
Brief: ${j.file.contents || j.file.about}

Rules:
- Include every figure, item and planted issue in the brief exactly as stated; fill in the rest with realistic, internally consistent detail (running balances and totals must add up, dates fall in the period). Every row must be plausible for what it is; where the brief states a total for this file alone, a total that follows from realistic rows is better than an odd row added to match it.
- Make it look like the real thing: headers, account details, column headings, totals, signatures or notes where a real one would have them. Clearly fictional names only.
- At most 80 rows per sheet and about 80 lines per document.

Reply with only one JSON object:
${j.file.kind === 'table'
  ? `{"name": "${j.file.name}", "about": string, "kind": "table", "table": {"sheets": [{"name": string, "columns": string[], "rows": string[][]}]}}`
  : `{"name": "${j.file.name}", "about": string, "kind": "document", "document": {"title": string, "sections": [{"heading": string, "lines": string[], "table"?: {"columns": string[], "rows": string[][]}}]}}`}`

  const written = new Map<Job, SampleInput>()
  let done = 0
  const total = jobs.length
  onProgress?.(`Writing ${total} file${total === 1 ? '' : 's'}: ${jobs.map((j) => j.file.name).join(', ')}`)
  const attempt = async (j: Job) => {
    try {
      const raw = await json<Record<string, unknown>>(writePrompt(j))
      const file = raw && typeof raw === 'object' ? cleanSampleFile({ ...raw, name: str(raw.name) || j.file.name, kind: raw.kind ?? j.file.kind, about: str(raw.about) || j.file.about }) : null
      if (file) {
        written.set(j, file)
        done++
        onProgress?.(`Written ${done} of ${total} files (latest: ${file.name})`)
      }
    } catch {
      /* retried below */
    }
  }
  await pool(jobs, 3, attempt)
  const failed = jobs.filter((j) => !written.has(j))
  if (failed.length) {
    onProgress?.(`Retrying ${failed.map((j) => j.file.name).join(', ')}…`)
    await pool(failed, 3, attempt)
  }

  let made = 0
  const workflows = spec.workflows.map((w) => {
    const p = perWf.get(w.id)
    if (!p) return w
    const mine = jobs.filter((j) => j.wf === w)
    const files = mine.map((j) => written.get(j)).filter((f): f is SampleInput => !!f)
    if (!files.length) return w
    // keep names unique
    const seen = new Set<string>()
    for (const f of files) {
      let n = f.name
      for (let k = 2; seen.has(n.toLowerCase()); k++) n = f.name.replace(/(\.[^.]+)?$/, ` (${k})$1`)
      f.name = n
      seen.add(n.toLowerCase())
    }
    const missing = mine.filter((j) => !written.has(j)).map((j) => j.file.name)
    made++
    return { ...w, sampleKit: { files, expected: p.expected, createdAt: Date.now(), missing: missing.length ? missing : undefined } }
  })
  if (!made) throw new Error('Claude couldn’t write the sample files')
  return { ...spec, workflows }
}
