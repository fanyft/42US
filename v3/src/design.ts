/**
 * Everything Claude does here: ask what's unclear, design the flowchart, write
 * each AI step's prompt, try a prompt, improve it, and revise the design.
 */
import type { Blueprint, Change, ChatMessage, Kind, Link, Platform, PlanItem, Prompt, Question, Step, Variable } from './model'
import { PLATFORMS } from './model'
import { KINDS, kindInfo } from './kinds'
import { askJson, askText, pool } from './lib/claude'
import { clip, slug, uid } from './lib/util'
import { layout } from './layout'

const KIND_IDS = KINDS.map((k) => k.kind)
const str = (v: unknown, n = 4000): string => (typeof v === 'string' ? v : v == null ? '' : typeof v === 'object' ? JSON.stringify(v, null, 2) : String(v)).slice(0, n)
const strs = (v: unknown, n = 20): string[] => (Array.isArray(v) ? v.map((x) => str(x, 600)).filter(Boolean).slice(0, n) : [])
const kindOf = (v: unknown): Kind => (KIND_IDS.includes(v as Kind) ? (v as Kind) : 'ai')

const PLATFORM_GUIDE: Record<Platform, string> = {
  unsure: 'They have not chosen where to build it. Pick what fits best for someone who may not code (usually a Claude Project with connectors for a person-driven task, an automation tool for something triggered by events, the API for high volume), say which in the summary and why, and write the build notes for it.',
  skill: 'They will package it as an Agent Skill: a folder with SKILL.md (YAML frontmatter with a name and a description of what it does and when to use it; the body is the procedure Claude follows), scripts/ with Python that Claude runs for exact or mechanical work (parsing files, validating, writing to a database), references/ with knowledge Claude reads when it needs it (which fields to extract for each kind of document, a database schema, rules, examples), and assets/ for templates. Claude itself does the AI steps by following SKILL.md, so the AI steps’ prompts become sections of SKILL.md or reference files. Code steps become scripts.',
  'claude-app': 'They will build it in the Claude app with no code: a Project holds the standing instructions (the system prompt) and reference files; connectors reach their systems (email, drive, CRM, web search); skills package a repeatable procedure; a person starts each run with a message and files. Steps that need exact logic can be done by Claude running code in the conversation (code execution / analysis), or by a skill with a script.',
  api: 'They will build it in code calling the Claude API: system prompt + user message per AI step, structured outputs (JSON) between steps, tool use for lookups, ordinary code for exact rules, and a queue or script to run it.',
  agent: 'They will build it as an agent (Claude Code or the Claude Agent SDK): one agent with tools and skills working through the task, subagents for focused jobs, hooks for checks, files for state. Map each AI step to the agent, a subagent, or a skill.',
  nocode: 'They will build it in an automation tool (Zapier, Make, n8n, Power Automate): a trigger, then actions; AI steps are the tool’s Claude/AI action with a prompt field (system + message), outputs mapped into later steps by field; formatter/code steps for exact rules; approval steps for people.',
}

const platformName = (p: Platform) => PLATFORMS.find((x) => x.id === p)?.name ?? p

/** The flowchart as text, for Claude */
export function flowText(bp: Blueprint): string {
  const lines = bp.steps.map((s) => {
    const k = kindInfo(s.kind).name
    const io = [s.inputs?.length ? `in: ${s.inputs.join(', ')}` : '', s.outputs?.length ? `out: ${s.outputs.join(', ')}` : ''].filter(Boolean).join('; ')
    return `[${s.id}] ${k} “${s.title}”${s.inside ? ` (inside ${s.inside})` : ''}: ${s.does}${io ? ` (${io})` : ''}${s.detail ? `\n    detail: ${clip(s.detail, 500)}` : ''}${s.prompt ? `\n    prompt asks for: ${clip(s.prompt.output, 300)}` : ''}`
  })
  const links = bp.links.map((l) => `${l.from} → ${l.to}${l.label ? ` [${l.label}]` : ''}`)
  const files = (bp.files ?? []).map((f) => `${f.path} (${f.yours ? 'their own file' : f.role}${f.step ? `, for ${f.step}` : ''}): ${clip(f.about, 200)}`)
  return `Steps:\n${lines.join('\n')}\nArrows:\n${links.join('\n') || '(none)'}${files.length ? `\nPackage files:\n${files.join('\n')}` : ''}`
}

/** The person's own files, as context: each clipped so several fit */
export function yoursText(bp: Blueprint, budget = 40000): string {
  const mine = (bp.files ?? []).filter((f) => f.yours && f.content)
  if (!mine.length) return ''
  const each = Math.max(3000, Math.floor(budget / mine.length))
  return `\nThey added these files of their own. Design around them: use what they define (fields, schemas, rules, examples) rather than inventing your own, and refer to them by path. They go into the package as they are.\n${mine.map((f) => `--- ${f.path}${f.about ? ` (${f.about})` : ''} ---\n${clip(f.content!, each)}`).join('\n')}\n`
}

export function briefText(bp: Blueprint): string {
  const answered = (bp.questions ?? []).filter((q) => q.answer?.trim())
  return `What they want the AI to do, in their words:\n"""\n${bp.brief.trim()}\n"""\n${answered.length ? `\nTheir answers to your questions:\n${answered.map((q) => `- ${q.q} → ${q.answer}`).join('\n')}\n` : ''}${yoursText(bp)}\nWhere they’ll build it: ${platformName(bp.platform)}. ${PLATFORM_GUIDE[bp.platform]}`
}

/* ---------------- 1. What's unclear ---------------- */

export async function clarify(bp: Blueprint, signal?: AbortSignal): Promise<{ name: string; questions: Question[] }> {
  const r = await askJson<{ name?: string; questions?: { q?: string; why?: string; options?: string[] }[] }>(`You help people design an AI workflow before they build it. Someone has described what they want an AI to do. Before designing it, decide what you’d need to know to design it well.

${briefText(bp)}

Ask at most 4 questions, only ones whose answers would change the design (what comes in and in what form, what should come out and for whom, what decisions the AI may make on its own versus a person, volumes, systems it must read or write, what “good” looks like). Don’t ask what you can sensibly assume; don’t ask about tone or naming. If the description is already clear enough, ask none.

For each question give 2–4 short likely answers they can pick from.

Answer in JSON: {"name": "a short name for the tool, 2–4 words", "questions": [{"q": "…", "why": "what it changes in the design, one short clause", "options": ["…", "…"]}]}`, { tier: 'default', signal })
  return {
    name: str(r?.name, 60) || 'AI workflow',
    questions: (Array.isArray(r?.questions) ? r.questions : []).slice(0, 4).map((q) => ({ q: str(q?.q, 300), why: str(q?.why, 200) || undefined, options: strs(q?.options, 4) })).filter((q) => q.q),
  }
}

/* ---------------- 2. The flowchart ---------------- */

interface RawStep { ref?: string; kind?: string; title?: string; does?: string; inside?: string; inputs?: string[]; outputs?: string[]; detail?: string; build?: string }
interface RawDesign { name?: string; summary?: string; steps?: RawStep[]; links?: { from?: string; to?: string; label?: string }[]; plan?: string[]; risks?: string[] }

const DESIGN_RULES = `How to design it:
- Use the AI only where it needs judgement, reading or writing. Exact work — matching, arithmetic, filtering, dates, lookups by key — is a Rule/code step. Fetching from or sending to a system is a Tool step.
- Give each AI step one focused job. Split when one prompt would do unrelated jobs (e.g. extract the facts, then judge them, then write the memo); don’t split when it adds nothing. Most flows need 1–5 AI steps.
- Put a Person-checks step where the stakes need it: before anything is sent or posted, where the AI’s call has consequences, for exceptions.
- Name each step’s inputs and outputs in snake_case. An AI step’s inputs become its prompt’s variables, so they must be outputs of earlier steps or the flow’s inputs.
- A Decision step’s outgoing arrows carry labels (the paths).
- For each: steps that repeat per item have "inside" set to the loop’s ref. Arrows go loop → first step inside → … → last step inside → the step after the loop.
- Code that has to be written (parsing a file type, validating against a schema, writing to a database, calling an API) is a Rule/code step; each will get a script. Say in its detail what the script takes and gives back.
- Knowledge the AI needs that would otherwise be guessed — which fields to extract for each kind of document, a database schema, a policy, a style guide, worked examples — belongs in a reference file. Say in the AI step’s detail which reference it reads (or the person’s own file, if they gave one).
- Usually 5–14 steps. Keep titles to 2–5 words.

Kinds: ${KINDS.map((k) => `"${k.kind}" (${k.name}: ${k.about})`).join('; ')}.`

export async function designFlow(bp: Blueprint, signal?: AbortSignal): Promise<Blueprint> {
  const r = await askJson<RawDesign>(`You design AI workflows. Someone has described what they want an AI to do. Turn it into a flowchart of the pieces they should build, so they can see its shape at a glance and a builder can follow it step by step. You’ll write the prompts for the AI steps separately, later.

${briefText(bp)}

${DESIGN_RULES}

For each step:
- "does": what it does, one or two plain sentences.
- "detail": for steps that aren’t AI, the specifics: the exact rule or formula, which tool or connector and what it’s asked, what the person checks and decides, the output’s format and sections. For AI steps, what the AI must decide or produce and what it must never do.
- "build": how to build this step where they’re building it: the feature, node, tool or setting to use, in 1–3 concrete sentences.

Also:
- "summary": 2–3 sentences: what the tool does and the shape of the flow${bp.platform === 'unsure' ? ', and where you recommend building it and why' : ''}.
- "plan": the order to build it in, 5–10 checklist items, starting with the smallest useful version and including trying it on real examples.
- "risks": 3–6 things that could go wrong or that they must decide, each with what to do about it.

Answer in JSON: {"name": "2–4 words", "summary": "…", "steps": [{"ref": "s1", "kind": "input", "title": "…", "does": "…", "inside": "ref of the loop, if it repeats", "inputs": ["…"], "outputs": ["…"], "detail": "…", "build": "…"}], "links": [{"from": "s1", "to": "s2", "label": "only from Decision steps"}], "plan": ["…"], "risks": ["…"]}`, { tier: 'complex', signal })
  const steps = Array.isArray(r?.steps) ? r.steps.slice(0, 30) : []
  if (!steps.length) throw new Error('Claude didn’t return any steps. Try again, or say more about what it should do.')
  const ids = new Map<string, string>()
  steps.forEach((s, i) => ids.set(str(s.ref, 40) || `s${i + 1}`, uid('s')))
  const made: Step[] = steps.map((s, i) => {
    const id = ids.get(str(s.ref, 40) || `s${i + 1}`)!
    const kind = kindOf(s.kind)
    return {
      id, kind,
      title: str(s.title, 60) || kindInfo(kind).name,
      does: str(s.does, 600),
      ...(s.inside && ids.has(str(s.inside, 40)) ? { inside: ids.get(str(s.inside, 40)) } : {}),
      inputs: strs(s.inputs, 12).map(slug),
      outputs: strs(s.outputs, 12).map(slug),
      detail: str(s.detail, 3000) || undefined,
      build: str(s.build, 1500) || undefined,
      ...(kind === 'ai' ? { writing: true } : {}),
      x: 0, y: 0,
    }
  })
  // A step can only be inside a loop
  for (const s of made) if (s.inside && made.find((x) => x.id === s.inside)?.kind !== 'loop') delete s.inside
  const links: Link[] = []
  for (const l of Array.isArray(r?.links) ? r.links : []) {
    const from = ids.get(str(l?.from, 40)), to = ids.get(str(l?.to, 40))
    if (from && to && from !== to && !links.some((x) => x.from === from && x.to === to)) links.push({ id: uid('l'), from, to, ...(l.label ? { label: str(l.label, 40) } : {}) })
  }
  return layout({
    ...bp,
    name: str(r?.name, 60) || bp.name,
    summary: str(r?.summary, 1500),
    steps: made,
    links,
    plan: strs(r?.plan, 14).map((text): PlanItem => ({ text })),
    risks: strs(r?.risks, 10),
    stage: 'designing',
    error: undefined,
    updatedAt: Date.now(),
  })
}

/* ---------------- 3. The prompts ---------------- */

const PROMPT_LABELS: Record<Platform, string> = {
  unsure: 'system prompt',
  skill: 'SKILL.md (the procedure Claude follows) or a reference file it reads',
  'claude-app': 'Project instructions (or the skill’s instructions)',
  api: 'system prompt',
  agent: 'system prompt (or the subagent’s / skill’s instructions)',
  nocode: 'the AI action’s system / instructions field',
}

function normPrompt(r: Partial<Prompt> | undefined, step: Step): Prompt {
  const vars = Array.isArray(r?.variables) ? r.variables : []
  return {
    system: str(r?.system, 12000),
    user: str(r?.user, 6000),
    variables: (vars.length
      ? vars.map((v): Variable => ({ name: slug(str((v as { name?: string })?.name, 60)), about: str((v as { about?: string })?.about, 400), example: str((v as { example?: string })?.example, 2000) || undefined }))
      : (step.inputs ?? []).map((name): Variable => ({ name, about: '' }))).filter((v) => v.name).slice(0, 12),
    output: str(r?.output, 4000),
    ...(r?.example && (r.example as { input?: string }).input ? { example: { input: str((r.example as { input?: string }).input, 3000), output: str((r.example as { output?: string }).output, 3000) } } : {}),
    settings: str(r?.settings, 800) || undefined,
    why: strs(r?.why, 6),
  }
}

const PROMPT_CRAFT = `What makes these prompts work:
- The instructions (system) say plainly who the model is working for and why the task matters, then what to do in order, then the rules and edge cases specific to this task: missing or unreadable input, ambiguity, conflicting information, things outside its remit. They say what never to do (never guess a number, a date or a name: say it wasn’t found; never invent sources) and how to show uncertainty. They’re concrete and specific to this job, in plain sentences and short lists, 150–450 words. No “You are a world-class expert”, no filler.
- The message (user) is the template sent each run: each input in its own XML tag with {{variable}} inside, e.g. <invoice>{{invoice_text}}</invoice>, then the ask in one or two sentences. Use the step’s inputs as the variables (rename or split them if it’s clearer).
- The output says exactly what the answer looks like. When a rule, code or another system uses it next, give a JSON shape with each field, its type, and what to put when something isn’t known; when a person reads it, give the structure of the text. Ask for the evidence (the quote, page or cell) behind any judgement.
- An example only if it really helps: short, realistic, consistent with the rules.
- Settings: which model to use (fast and cheap for simple extraction or sorting; the most capable for judgement and writing), whether to turn on extended thinking, tools to enable — one or two sentences, for where they’re building it.
- Why: 3–5 short points on the choices made, so the person learns to write prompts like it.`

const PROMPT_JSON = `Answer in JSON: {"system": "…", "user": "… {{variable}} …", "variables": [{"name": "snake_case", "about": "what goes in it and where it comes from in the flow", "example": "a short realistic value"}], "output": "…", "example": {"input": "…", "output": "…"} or null, "settings": "…", "why": ["…"]}`

export async function writePrompt(bp: Blueprint, step: Step, signal?: AbortSignal, note?: string): Promise<Prompt> {
  const r = await askJson<Partial<Prompt>>(`You write production prompts for AI steps in a workflow. Write the prompt for one step, ready to paste in.

${briefText(bp)}

The whole flow (so you know what comes before and after):
${flowText(bp)}

The step to write the prompt for: [${step.id}] “${step.title}”: ${step.does}
${step.detail ? `What it must decide or produce: ${step.detail}\n` : ''}Inputs: ${(step.inputs ?? []).join(', ') || '(none named)'}; outputs: ${(step.outputs ?? []).join(', ') || '(none named)'}.
The instructions go in: ${PROMPT_LABELS[bp.platform]}.
${step.prompt ? `\nThe current prompt, to revise rather than start over:\n${JSON.stringify(step.prompt, null, 1)}\n` : ''}${note ? `\nWhat to change: ${note}\n` : ''}
${PROMPT_CRAFT}

${PROMPT_JSON}`, { tier: 'complex', signal })
  const p = normPrompt(r, step)
  if (!p.system && !p.user) throw new Error('Claude didn’t return a prompt.')
  return p
}

/** Writes every AI step's prompt that isn't written yet, a couple at a time */
export async function writePrompts(get: () => Blueprint, set: (f: (b: Blueprint) => Blueprint) => void, ids: string[], signal?: AbortSignal, notes?: Map<string, string>): Promise<void> {
  set((b) => ({ ...b, steps: b.steps.map((s) => (ids.includes(s.id) ? { ...s, writing: true, error: undefined } : s)) }))
  await pool(ids, 2, async (id) => {
    const step = get().steps.find((s) => s.id === id)
    if (!step || signal?.aborted) return
    try {
      const prompt = await writePrompt(get(), step, signal, notes?.get(id))
      set((b) => ({ ...b, steps: b.steps.map((s) => (s.id === id ? { ...s, prompt, writing: false, error: undefined } : s)) }))
    } catch (e) {
      set((b) => ({ ...b, steps: b.steps.map((s) => (s.id === id ? { ...s, writing: false, error: (e as Error).message } : s)) }))
    }
  })
}

/* ---------------- 4. Trying a prompt ---------------- */

export const fill = (template: string, values: Record<string, string>) => template.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k: string) => (k in values ? values[k] : m))

export async function makeInput(bp: Blueprint, step: Step, signal?: AbortSignal): Promise<{ values: Record<string, string>; note: string }> {
  const p = step.prompt!
  const r = await askJson<{ values?: Record<string, unknown>; note?: string }>(`Make a realistic test input for one AI step of a workflow, so its prompt can be tried.

${briefText(bp)}

The step: “${step.title}”: ${step.does}
Its prompt’s variables: ${p.variables.map((v) => `${v.name} (${v.about})`).join('; ')}

Write a value for every variable, as it would really arrive (full text of a document, a realistic table as CSV, an email with headers…), long enough to be a fair test but not padded. Include one realistic complication the prompt has to handle well (a missing field, a conflicting figure, an ambiguous request) and say what it is.

Answer in JSON: {"values": {${p.variables.map((v) => `"${v.name}": "…"`).join(', ')}}, "note": "the complication, one sentence"}`, { tier: 'default', signal })
  const values: Record<string, string> = {}
  for (const v of p.variables) values[v.name] = str(r?.values?.[v.name], 20000)
  return { values, note: str(r?.note, 400) }
}

export async function tryPrompt(p: Prompt, values: Record<string, string>, signal?: AbortSignal, onText?: (t: string) => void): Promise<string> {
  return askText(`${p.system}\n\n---\n\n${fill(p.user, values)}${p.output ? `\n\nFormat of your answer:\n${p.output}` : ''}`, { tier: 'default', signal, onText })
}

export async function improvePrompt(bp: Blueprint, step: Step, feedback: string, signal?: AbortSignal): Promise<{ prompt: Prompt; changed: string[] }> {
  const last = step.tests?.[step.tests.length - 1]
  const r = await askJson<Partial<Prompt> & { changed?: string[] }>(`You write production prompts for AI steps in a workflow. Improve one step’s prompt from the person’s feedback.

${briefText(bp)}

The step: [${step.id}] “${step.title}”: ${step.does}

The current prompt:
${JSON.stringify(step.prompt, null, 1)}
${last ? `\nThey tried it. The input:\n${clip(JSON.stringify(last.values, null, 1), 12000)}\nWhat it answered:\n${clip(last.output, 8000)}\n` : ''}
Their feedback: """${feedback}"""

Change what the feedback needs, and anything else that’s clearly causing the problem; keep what works. Don’t make it longer than it needs to be.

${PROMPT_CRAFT}

${PROMPT_JSON.replace('"why": ["…"]}', '"why": ["…"], "changed": ["what you changed, one short line each"]}')}`, { tier: 'complex', signal })
  return { prompt: normPrompt(r, step), changed: strs(r?.changed, 8) }
}

/* ---------------- 5. Revising the design ---------------- */

export async function askAssistant(bp: Blueprint, message: string, history: ChatMessage[], signal?: AbortSignal): Promise<{ reply: string; changes: Change[] }> {
  const convo = history.slice(-8).map((m) => `${m.role === 'you' ? 'Them' : 'You'}: ${clip(m.text, 1500)}${m.changes?.length ? ` [proposed ${m.changes.length} changes: ${m.status ?? 'proposed'}]` : ''}`).join('\n')
  const r = await askJson<{ reply?: string; changes?: Change[] }>(`You are the assistant in Flowbuild, where people design AI workflows: a flowchart of what to build, with a prompt for every AI step. Help them improve this design: answer questions, and when they want something changed, propose changes they can apply.

${briefText(bp)}

The design so far: ${bp.summary ?? ''}
${flowText(bp)}
${convo ? `\nThe conversation so far:\n${convo}\n` : ''}
They say: """${message}"""

${DESIGN_RULES}

Changes you can propose (refer to steps by their [id]; new steps get a "ref" like "n1" that later changes can use):
- {"op":"add","ref":"n1","kind":"…","title":"…","does":"…","detail":"…","build":"…","inside":"loop id, if it repeats"}
- {"op":"edit","step":"id", and any of "kind","title","does","detail","build"}
- {"op":"remove","step":"id"}
- {"op":"connect","from":"id","to":"id","label":"for a Decision's path"} / {"op":"disconnect","from":"id","to":"id"}
- {"op":"prompt","step":"id","text":"what to change in that AI step’s prompt"} — the prompt is then rewritten with that note. Added AI steps get a prompt written automatically; edited AI steps get theirs updated.
- {"op":"file","path":"scripts/x.py","text":"what to change in that file, or what a new file should contain"} — the file is (re)written with that note. Use it for scripts, reference files, SKILL.md, tests.
- {"op":"rename","text":"…"}, {"op":"summary","text":"…"}, {"op":"plan","items":["…"]}, {"op":"risks","items":["…"]}
Each change has a "why" (a few words). When you add a step between two others, remove the old arrow and connect through the new one.

Reply briefly and plainly (a few sentences or a short list). Only propose changes they asked for or that clearly follow from it; if something is unclear, ask instead.

Answer in JSON: {"reply": "…", "changes": [ … ]}`, { tier: 'complex', signal })
  return { reply: str(r?.reply, 4000) || 'Done.', changes: (Array.isArray(r?.changes) ? r.changes : []).slice(0, 30) }
}

export function describeChange(bp: Blueprint, c: Change, names: Map<string, string>): string {
  const name = (id?: string) => { const s = bp.steps.find((x) => x.id === id); return s ? `“${s.title}”` : names.get(id ?? '') ? `“${names.get(id ?? '')}”` : `“${id ?? '?'}”` }
  switch (c.op) {
    case 'add': names.set(c.ref ?? '', c.title ?? ''); return `Add ${kindInfo(kindOf(c.kind)).name} “${c.title ?? ''}”${c.inside ? ` inside ${name(c.inside)}` : ''}`
    case 'edit': return `Change ${name(c.step)}: ${[c.kind && `make it ${kindInfo(kindOf(c.kind)).name}`, c.title && `rename to “${c.title}”`, c.does && 'what it does', c.detail && 'its details', c.build && 'how to build it'].filter(Boolean).join(', ')}`
    case 'remove': return `Remove ${name(c.step)}`
    case 'connect': return `Arrow from ${name(c.from)} to ${name(c.to)}${c.label ? ` (“${c.label}”)` : ''}`
    case 'disconnect': return `Remove the arrow from ${name(c.from)} to ${name(c.to)}`
    case 'prompt': return `Rewrite the prompt of ${name(c.step)}: ${c.text ?? ''}`
    case 'file': return `${(bp.files ?? []).some((f) => f.path === c.path) ? 'Rewrite' : 'Add'} ${c.path ?? 'a file'}: ${c.text ?? ''}`
    case 'rename': return `Rename to “${c.text ?? ''}”`
    case 'summary': return 'Update the summary'
    case 'plan': return 'Update the build plan'
    case 'risks': return 'Update the risks'
    default: return 'Unknown change'
  }
}

/** Applies changes in order. Returns the AI steps whose prompts need (re)writing, with a note */
export function applyChanges(bp0: Blueprint, changes: Change[]): { bp: Blueprint; done: string[]; skipped: string[]; rewrite: Map<string, string>; rewriteFiles: Map<string, string> } {
  let bp: Blueprint = { ...bp0, steps: bp0.steps.map(({ changed: _, ...s }) => ({ ...s })), links: [...bp0.links], files: (bp0.files ?? []).map(({ changed: _, ...f }) => ({ ...f })) }
  const rewriteFiles = new Map<string, string>()
  const refs = new Map<string, string>()
  const names = new Map<string, string>()
  const id = (x?: string) => (x ? refs.get(x) ?? (bp.steps.some((s) => s.id === x) ? x : undefined) : undefined)
  const get = (x?: string) => { const i = id(x); return i ? bp.steps.find((s) => s.id === i) : undefined }
  const done: string[] = [], skipped: string[] = []
  const rewrite = new Map<string, string>()
  let moved = false
  for (const c of changes) {
    const say = describeChange(bp, c, names)
    try {
      switch (c.op) {
        case 'add': {
          const kind = kindOf(c.kind)
          const loop = c.inside ? get(c.inside) : undefined
          if (c.inside && loop?.kind !== 'loop') throw new Error('the loop isn’t there')
          const s: Step = { id: uid('s'), kind, title: str(c.title, 60) || kindInfo(kind).name, does: str(c.does, 600), detail: str(c.detail, 3000) || undefined, build: str(c.build, 1500) || undefined, ...(loop ? { inside: loop.id } : {}), x: 0, y: 0, changed: 'added' }
          bp.steps.push(s)
          if (c.ref) refs.set(c.ref, s.id)
          if (kind === 'ai') rewrite.set(s.id, '')
          moved = true
          break
        }
        case 'edit': {
          const s = get(c.step)
          if (!s) throw new Error('that step isn’t there')
          if (c.kind) s.kind = kindOf(c.kind)
          if (c.title) s.title = str(c.title, 60)
          if (c.does) s.does = str(c.does, 600)
          if (c.detail) s.detail = str(c.detail, 3000)
          if (c.build) s.build = str(c.build, 1500)
          s.changed ??= 'changed'
          if (s.kind === 'ai' && (c.does || c.detail || c.kind || !s.prompt)) rewrite.set(s.id, [rewrite.get(s.id), `The step changed: ${[c.does, c.detail].filter(Boolean).join(' ')}`].filter(Boolean).join(' '))
          if (s.kind !== 'ai') { delete s.prompt; rewrite.delete(s.id) }
          break
        }
        case 'remove': {
          const s = get(c.step)
          if (!s) throw new Error('that step isn’t there')
          const gone = new Set([s.id])
          for (let again = true; again;) { again = false; for (const x of bp.steps) if (x.inside && gone.has(x.inside) && !gone.has(x.id)) { gone.add(x.id); again = true } }
          bp.steps = bp.steps.filter((x) => !gone.has(x.id))
          bp.links = bp.links.filter((l) => !gone.has(l.from) && !gone.has(l.to))
          for (const g of gone) rewrite.delete(g)
          moved = true
          break
        }
        case 'connect': {
          const a = get(c.from), b = get(c.to)
          if (!a || !b || a.id === b.id) throw new Error('one of the steps isn’t there')
          if (!bp.links.some((l) => l.from === a.id && l.to === b.id)) bp.links.push({ id: uid('l'), from: a.id, to: b.id, ...(c.label ? { label: str(c.label, 40) } : {}) })
          moved = true
          break
        }
        case 'disconnect': {
          const a = id(c.from), b = id(c.to)
          const n = bp.links.length
          bp.links = bp.links.filter((l) => !(l.from === a && l.to === b))
          if (bp.links.length === n) throw new Error('there was no such arrow')
          moved = true
          break
        }
        case 'prompt': {
          const s = get(c.step)
          if (!s) throw new Error('that step isn’t there')
          if (s.kind !== 'ai') throw new Error('only AI steps have prompts')
          rewrite.set(s.id, [rewrite.get(s.id), c.text].filter(Boolean).join(' '))
          s.changed ??= 'changed'
          break
        }
        case 'file': {
          const path = str(c.path, 160).replace(/^\/+/, '')
          if (!path) throw new Error('no path given')
          let f = bp.files!.find((x) => x.path === path)
          if (f?.yours) throw new Error('that’s your own file; edit it yourself')
          if (!f) {
            f = { id: uid('f'), path, role: roleOf(path), about: str(c.text, 600), ...(get(c.step) ? { step: get(c.step)!.id } : {}) }
            bp.files!.push(f)
          }
          f.changed = true
          rewriteFiles.set(f.id, [rewriteFiles.get(f.id), c.text].filter(Boolean).join(' '))
          break
        }
        case 'rename': if (!c.text?.trim()) throw new Error('no name given'); bp = { ...bp, name: str(c.text, 60) }; break
        case 'summary': bp = { ...bp, summary: str(c.text, 1500) }; break
        case 'plan': bp = { ...bp, plan: strs(c.items, 14).map((text) => ({ text, done: bp.plan?.find((p) => p.text === text)?.done })) }; break
        case 'risks': bp = { ...bp, risks: strs(c.items, 10) }; break
        default: throw new Error('unknown change')
      }
      done.push(say)
    } catch (e) {
      skipped.push(`${say}: ${(e as Error).message}`)
    }
  }
  if (moved) {
    // Steps added or removed: lay it out again. Only arrows changed: keep where things are
    if (bp.steps.length !== bp0.steps.length || bp.steps.some((s) => s.changed === 'added')) bp = layout(bp)
  }
  return { bp: { ...bp, updatedAt: Date.now() }, done, skipped, rewrite, rewriteFiles }
}

/** What kind of file a path is */
export function roleOf(path: string): import('./model').FileRole {
  const p = path.toLowerCase()
  if (/(^|\/)skill\.md$/.test(p)) return 'skill'
  if (/(^|\/)readme(\.md)?$/.test(p)) return 'readme'
  if (/(^|\/)tests?\/|test_[^/]+\.py$/.test(p)) return 'test'
  if (/\.(py|js|ts|sh|sql)$/.test(p)) return 'script'
  if (/(^|\/)prompts?\//.test(p)) return 'prompt'
  if (/(requirements\.txt|\.toml|\.ya?ml|\.ini|\.cfg|\.env\.example)$/.test(p)) return 'config'
  if (/(^|\/)(examples?|assets)\//.test(p)) return 'example'
  return 'reference'
}

/* ---------------- 6. Export ---------------- */

export function toMermaid(bp: Blueprint): string {
  const n = new Map(bp.steps.map((s, i) => [s.id, `S${i + 1}`]))
  const esc = (t: string) => t.replace(/"/g, '#quot;')
  const shape = (s: Step) => {
    const t = `"${esc(s.title)}"`
    switch (s.kind) {
      case 'input': return `[/${t}/]`
      case 'output': return `[\\${t}\\]`
      case 'branch': return `{${t}}`
      case 'human': return `([${t}])`
      case 'tool': return `[[${t}]]`
      case 'code': return `[${t}]`
      case 'loop': return `[${t}]`
      default: return `(${t})`
    }
  }
  const lines = ['flowchart TD']
  const top = bp.steps.filter((s) => !s.inside)
  const emit = (s: Step, pad: string) => {
    lines.push(`${pad}${n.get(s.id)}${shape(s)}`)
    const inner = bp.steps.filter((x) => x.inside === s.id)
    if (s.kind === 'loop' && inner.length) {
      lines.push(`${pad}subgraph ${n.get(s.id)}_each["For each: ${esc(s.title)}"]`)
      for (const x of inner) emit(x, pad + '  ')
      lines.push(`${pad}end`)
    }
  }
  for (const s of top) emit(s, '  ')
  for (const l of bp.links) if (n.has(l.from) && n.has(l.to)) lines.push(`  ${n.get(l.from)} -->${l.label ? `|${esc(l.label)}|` : ''} ${n.get(l.to)}`)
  return lines.join('\n')
}

export function toMarkdown(bp: Blueprint): string {
  const out: string[] = [`# ${bp.name}`, '', bp.summary ?? '', '', `**Where it’s built:** ${platformName(bp.platform)}`, '', '## What it should do', '', bp.brief.trim(), '']
  const answered = (bp.questions ?? []).filter((q) => q.answer?.trim())
  if (answered.length) out.push('**Decisions made up front:**', '', ...answered.map((q) => `- ${q.q} — ${q.answer}`), '')
  out.push('## The flow', '', '```mermaid', toMermaid(bp), '```', '')
  out.push('## The steps', '')
  bp.steps.forEach((s, i) => {
    out.push(`### ${i + 1}. ${s.title} — ${kindInfo(s.kind).name}`, '', s.does, '')
    if (s.inside) out.push(`Repeats inside “${bp.steps.find((x) => x.id === s.inside)?.title ?? ''}”.`, '')
    if (s.inputs?.length || s.outputs?.length) out.push(`- **In:** ${(s.inputs ?? []).join(', ') || '—'}`, `- **Out:** ${(s.outputs ?? []).join(', ') || '—'}`, '')
    if (s.detail) out.push(s.detail, '')
    if (s.build) out.push(`**How to build it:** ${s.build}`, '')
    const p = s.prompt
    if (p) {
      out.push('#### Instructions (system prompt)', '', '```text', p.system, '```', '', '#### Message template', '', '```text', p.user, '```', '')
      if (p.variables.length) out.push('**Variables:**', '', ...p.variables.map((v) => `- \`{{${v.name}}}\` — ${v.about}`), '')
      if (p.output) out.push('#### Output', '', '```text', p.output, '```', '')
      if (p.example) out.push('#### Example', '', '**Input**', '', '```text', p.example.input, '```', '', '**Output**', '', '```text', p.example.output, '```', '')
      if (p.settings) out.push(`**Settings:** ${p.settings}`, '')
      if (p.why.length) out.push('**Why it’s written this way:**', '', ...p.why.map((w) => `- ${w}`), '')
    }
  })
  if (bp.files?.length) out.push('## The package', '', ...[...bp.files].sort((a, b) => a.path.localeCompare(b.path)).map((f) => `- \`${f.path}\` — ${f.yours ? '(your file) ' : ''}${f.about}`), '')
  if (bp.plan?.length) out.push('## Build plan', '', ...bp.plan.map((p) => `- [${p.done ? 'x' : ' '}] ${p.text}`), '')
  if (bp.risks?.length) out.push('## Risks and decisions', '', ...bp.risks.map((r) => `- ${r}`), '')
  return out.join('\n')
}
