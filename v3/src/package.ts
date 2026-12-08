/**
 * The package: the files someone needs to build the design — for a skill,
 * SKILL.md, Python scripts for the code steps, reference files the AI reads,
 * tests — planned from the flowchart and written one by one.
 */
import { strToU8, zipSync } from 'fflate'
import type { Blueprint, FileRole, PackageFile, Step } from './model'
import { askJson, askText, pool } from './lib/claude'
import { clip, hash, slug, uid } from './lib/util'
import { briefText, flowText, roleOf, toMarkdown } from './design'
import { kindInfo } from './kinds'

const ROLES: FileRole[] = ['skill', 'script', 'reference', 'prompt', 'test', 'config', 'readme', 'example']
const str = (v: unknown, n = 2000) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, n)

/** What the package depends on: the steps, prompts, arrows, where it's built and the person's own files */
export function packageBasis(bp: Blueprint): string {
  return hash([bp.platform, bp.steps.map((s) => [s.kind, s.title, s.does, s.detail ?? '', s.inside ?? '', s.prompt ?? null]), bp.links.map((l) => [l.from, l.to, l.label ?? '']), (bp.files ?? []).filter((f) => f.yours).map((f) => [f.path, hash(f.content ?? '')])])
}

export type PackageState = 'none' | 'writing' | 'stale' | 'current'
export function packageState(bp: Blueprint): PackageState {
  const made = (bp.files ?? []).filter((f) => !f.yours)
  if (!made.length) return 'none'
  if (made.some((f) => f.writing)) return 'writing'
  return bp.packageBasis === packageBasis(bp) ? 'current' : 'stale'
}

/** The person's own file goes in references/ unless they said where */
export function yoursPath(bp: Blueprint, name: string, converted: boolean): string {
  const base = name.replace(/\.[^.]+$/, '')
  const ext = converted ? 'md' : (name.match(/\.([^.]+)$/)?.[1] ?? 'txt').toLowerCase()
  let path = `references/${slug(base).replace(/_/g, '-')}.${ext}`
  for (let i = 2; (bp.files ?? []).some((f) => f.path === path); i++) path = `references/${slug(base).replace(/_/g, '-')}-${i}.${ext}`
  return path
}

const LAYOUT: Record<string, string> = {
  skill: `An Agent Skill folder:
- SKILL.md (required): frontmatter name + description; the procedure.
- scripts/*.py: one per piece of code work (a script can serve several Rule/code steps). Python 3.10+, standard library where possible.
- references/*.md (or .json/.yaml/.sql where that's the natural format): knowledge Claude reads on demand — for document work, which fields to extract for each kind of document and how to recognise them; the database schema; validation rules; examples of hard cases.
- tests/test_*.py: pytest tests for each script.
- requirements.txt: only if a script needs packages beyond the standard library.
- README.md: for the person installing it: what it does, the files, how to install and try it.`,
  'claude-app': `Files for a Claude Project: PROJECT_INSTRUCTIONS.md (pasted into the project), references/ to upload as project knowledge (fields to extract, schemas, rules, examples), scripts/ only for code Claude runs with code execution, and README.md with setup steps.`,
  api: `A small Python project: main.py (the pipeline, calling the API with each AI step's prompt and passing JSON between steps), prompts/<step>.md (each AI step's prompt), scripts or modules for the code steps, references/ for knowledge loaded into prompts, tests/, requirements.txt, README.md.`,
  agent: `An agent setup: CLAUDE.md or the agent's system prompt, .claude/skills/<name>/SKILL.md for repeatable procedures, .claude/agents/<name>.md for subagents doing focused AI steps, scripts/ for code steps, references/, tests/, README.md.`,
  nocode: `Files for an automation tool: SETUP.md (each step of the automation: the trigger, each action and its field mappings), prompts/<step>.md (paste into the AI action), scripts/ only for code steps the tool runs (a code step / function), references/ for knowledge pasted into prompts, README.md.`,
  unsure: `Choose the layout for where the summary recommends building it; if that's a skill or Claude Project, use SKILL.md / PROJECT_INSTRUCTIONS.md, scripts/, references/, tests/, README.md.`,
}

/* ---------------- planning ---------------- */

export async function planPackage(bp: Blueprint, signal?: AbortSignal): Promise<PackageFile[]> {
  const mine = (bp.files ?? []).filter((f) => f.yours)
  const r = await askJson<{ files?: { path?: string; role?: string; about?: string; step?: string }[] }>(`You plan the files someone needs to build an AI workflow that has been designed as a flowchart. Each file will then be written in full, one at a time, from your plan, so each "about" must say exactly what goes in it.

${briefText(bp)}

The design: ${bp.summary ?? ''}
${flowText(bp)}

Layout to use:
${LAYOUT[bp.platform]}

${mine.length ? `Their own files are already in the package (don't plan them again; plan files that use them): ${mine.map((f) => f.path).join(', ')}.\n` : ''}Plan:
- A script for each Rule/code or Tool step that needs code, named for what it does (extract_text.py, write_to_sqlite.py). Say its command-line arguments and what it prints.
- Reference files for the knowledge the AI steps need, unless their own files already cover it. For documents: the fields to extract per document type, with names, types and where they’re found. For databases: the schema.
- Tests for the scripts, the configuration, and the instructions file(s).
- Link each file to the step it implements or serves, by the step’s [id], where there is one.
Usually 5–14 files. Paths are relative, lower-case, with folders as in the layout.

Answer in JSON: {"files": [{"path": "scripts/extract_text.py", "role": "${ROLES.join('" | "')}", "about": "what it contains and does, its inputs and outputs, 1–3 sentences", "step": "step id or null"}]}`, { tier: 'complex', signal })
  const ids = new Set(bp.steps.map((s) => s.id))
  const taken = new Set(mine.map((f) => f.path))
  const out: PackageFile[] = []
  for (const f of Array.isArray(r?.files) ? r.files.slice(0, 24) : []) {
    const path = str(f?.path, 160).trim().replace(/^\.?\/+/, '')
    if (!path || taken.has(path) || path.includes('..')) continue
    taken.add(path)
    const role = ROLES.includes(f.role as FileRole) ? (f.role as FileRole) : roleOf(path)
    out.push({ id: uid('f'), path, role, about: str(f.about, 800), ...(f.step && ids.has(str(f.step, 40)) ? { step: str(f.step, 40) } : {}) })
  }
  if (!out.length) throw new Error('Claude didn’t plan any files. Try again.')
  return out
}

/* ---------------- writing ---------------- */

const HOW: Record<string, string> = {
  skill: `Write SKILL.md. Start with YAML frontmatter: "name" (lower-case words joined by hyphens, at most 64 characters) and "description" (at most 1024 characters: what it does AND when Claude should use it, with the words people would use to ask for it). Then the body, for Claude to follow:
- a short overview and when to use it;
- the procedure, step by step, following the flowchart: for code steps, the exact command to run (python scripts/x.py …) and what to do with its output; for AI steps, the instructions from their prompts, adapted for Claude doing it directly; where a person checks, what to show them and wait for;
- when to read each reference file (by path) and for what;
- the rules: never guess a value, how to show uncertainty, what to do on errors;
- what the final output looks like.
Keep it under 500 lines: details belong in the reference files.`,
  script: `Write the complete script. It must:
- start with a docstring: what it does, and usage examples with the exact command lines;
- take its inputs as command-line arguments (argparse) and print its result as JSON to stdout when another step reads it; errors go to stderr with a non-zero exit code and a message that says what to fix;
- use the standard library unless the plan lists a package in requirements.txt; type hints; small functions; no placeholders, TODOs or "implement here";
- handle the edge cases in the step’s detail (empty or unreadable input, missing fields, duplicates, bad types);
- use exactly the paths, names and fields the other files use (the reference files define fields and schemas: follow them, read them at run time where it makes sense).`,
  reference: `Write the reference file in full, specific to this job, in the format its path suggests (Markdown with tables, or JSON / YAML / SQL). Make it complete enough that Claude never has to guess: for fields to extract, for each kind of document, every field with its name (snake_case, matching the database or output), type, whether it’s required, what it means, where it usually appears and what it’s labelled, its format and normalisation, and an example; how to tell the kinds of document apart. For a schema, the full definitions with constraints and comments.`,
  test: `Write pytest tests for the script(s) it covers: build small fixtures in tmp_path (write sample files, create an empty SQLite database), run the functions or the command line with subprocess, and check the outputs, including the edge cases. Tests must run offline with only the standard library and pytest (plus requirements.txt).`,
  prompt: `Write the prompt file in Markdown: ## Instructions (the system prompt), ## Message template (with {{variables}}), ## Inputs (each variable and where it comes from), ## Output (exact format), ## Settings. Use the step’s prompt from the design, adapted to the files in the package.`,
  config: `Write the file exactly as it should be on disk, with a comment for anything that isn’t obvious. For requirements.txt, one package per line with a minimum version, only what the scripts import.`,
  readme: `Write README.md for the person installing and using it: what it does in two sentences; the file tree with one line per file; how to install it (for a skill: where the folder goes, e.g. upload the zip in Claude’s Settings → Capabilities → Skills, or put it in ~/.claude/skills/); how to run the tests; how to try it on a first example; what to check before relying on it.`,
  example: `Write the example file: realistic, consistent with the reference files and scripts, small enough to read.`,
}

function filesContext(bp: Blueprint, f: PackageFile, budget = 36000): string {
  const others = (bp.files ?? []).filter((x) => x.id !== f.id && x.content)
  const pick = (roles: FileRole[], each: number) => others.filter((x) => roles.includes(x.role) || (x.yours && roles.includes('reference'))).map((x) => `--- ${x.path} ---\n${clip(x.content!, each)}`)
  let parts: string[] = []
  if (f.role === 'script') parts = pick(['reference', 'config', 'example'], 6000)
  else if (f.role === 'test') parts = [...pick(['script'], 9000), ...pick(['reference'], 2500)]
  else if (f.role === 'skill' || f.role === 'readme') parts = [...pick(['script'], 2500), ...pick(['reference', 'prompt', 'config'], 1800), ...(f.role === 'readme' ? pick(['skill'], 4000) : [])]
  else parts = pick(['reference', 'script'], 3000)
  const text = parts.join('\n')
  return text ? `\nFiles already written that this one must agree with:\n${clip(text, budget)}\n` : ''
}

function promptsContext(bp: Blueprint, f: PackageFile): string {
  const ai = bp.steps.filter((s) => s.kind === 'ai' && s.prompt && (f.role === 'skill' || f.role === 'prompt' || f.role === 'readme' || s.id === f.step))
  if (!ai.length) return ''
  return `\nThe AI steps’ prompts:\n${clip(ai.map((s) => `--- [${s.id}] ${s.title} ---\nINSTRUCTIONS:\n${s.prompt!.system}\nMESSAGE:\n${s.prompt!.user}\nOUTPUT:\n${s.prompt!.output}`).join('\n'), 30000)}\n`
}

const unfence = (t: string) => {
  const m = t.trim().match(/^```[\w.+-]*\n([\s\S]*?)\n```\s*$/)
  return (m ? m[1] : t.trim()) + '\n'
}

export async function writeFile(bp: Blueprint, f: PackageFile, signal?: AbortSignal, note?: string): Promise<string> {
  const step: Step | undefined = bp.steps.find((s) => s.id === f.step)
  const plan = (bp.files ?? []).map((x) => `${x.path}${x.yours ? ' (their own file)' : ''}: ${clip(x.about, 240)}`).join('\n')
  const text = await askText(`You write one file of a package that builds an AI workflow. Write it complete and ready to use: it goes on disk exactly as you write it.

${briefText(bp)}

The design: ${bp.summary ?? ''}
${flowText(bp)}
${promptsContext(bp, f)}
All the files in the package:
${plan}
${filesContext(bp, f)}
The file to write: ${f.path}
What it is for: ${f.about}
${step ? `It implements the step [${step.id}] ${kindInfo(step.kind).name} “${step.title}”: ${step.does}${step.detail ? `\nDetail: ${step.detail}` : ''}\n` : ''}${f.content && note ? `\nIts current content, to revise rather than start over:\n${clip(f.content, 30000)}\n` : ''}${note ? `\nWhat to change: ${note}\n` : ''}
${HOW[f.role] ?? HOW.reference}

Answer with the file’s content only: no introduction, no explanation after it, no code fence around the whole file.`, { tier: 'complex', signal })
  const out = unfence(text)
  if (out.trim().length < 10) throw new Error('Claude returned an empty file.')
  return out
}

const ORDER: FileRole[][] = [['reference', 'config', 'example'], ['script'], ['test', 'prompt'], ['skill'], ['readme']]

/** Writes the given files (default: every file that isn't theirs or edited by hand), in an order where later files can read earlier ones */
export async function writePackage(get: () => Blueprint, set: (f: (b: Blueprint) => Blueprint) => void, ids: string[], signal?: AbortSignal, notes?: Map<string, string>): Promise<void> {
  set((b) => ({ ...b, files: (b.files ?? []).map((f) => (ids.includes(f.id) ? { ...f, writing: true, error: undefined } : f)) }))
  const group = (id: string) => Math.max(0, ORDER.findIndex((g) => g.includes(get().files?.find((f) => f.id === id)?.role ?? 'reference')))
  for (let g = 0; g < ORDER.length; g++) {
    const batch = ids.filter((id) => group(id) === g)
    await pool(batch, 2, async (id) => {
      const f = get().files?.find((x) => x.id === id)
      if (!f || signal?.aborted) { set((b) => ({ ...b, files: (b.files ?? []).map((x) => (x.id === id ? { ...x, writing: false } : x)) })); return }
      try {
        const content = await writeFile(get(), f, signal, notes?.get(id))
        set((b) => ({ ...b, files: (b.files ?? []).map((x) => (x.id === id ? { ...x, content, writing: false, error: undefined, edited: false } : x)) }))
      } catch (e) {
        set((b) => ({ ...b, files: (b.files ?? []).map((x) => (x.id === id ? { ...x, writing: false, error: (e as Error).message } : x)) }))
      }
    })
  }
}

/** Plans the package again from the design and writes it; keeps their own files and files they edited */
export async function buildPackage(get: () => Blueprint, set: (f: (b: Blueprint) => Blueprint) => void, signal?: AbortSignal): Promise<void> {
  const basis = packageBasis(get())
  const planned = await planPackage(get(), signal)
  const kept = (get().files ?? []).filter((f) => f.yours || (f.edited && f.content))
  const keptPaths = new Set(kept.map((f) => f.path))
  const fresh = planned.filter((f) => !keptPaths.has(f.path))
  set((b) => ({ ...b, files: [...kept, ...fresh], packageBasis: basis }))
  await writePackage(get, set, fresh.map((f) => f.id), signal)
}

/** The whole package as a zip, in a folder named for it, with the build spec alongside */
export function zipPackage(bp: Blueprint): Uint8Array {
  const root = (bp.files ?? []).find((f) => f.role === 'skill' && f.content)?.content?.match(/^name:\s*([\w-]+)/m)?.[1] ?? slug(bp.name).replace(/_/g, '-')
  const entries: Record<string, Uint8Array> = {}
  for (const f of bp.files ?? []) if (f.content) entries[`${root}/${f.path}`] = strToU8(f.content)
  if (!(bp.files ?? []).some((f) => f.path.toLowerCase() === 'blueprint.md')) entries[`${root}/BLUEPRINT.md`] = strToU8(toMarkdown(bp))
  return zipSync(entries, { level: 6 })
}
