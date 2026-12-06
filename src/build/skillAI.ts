import type { AIProvider } from '../ai/types'
import type { SpecWorkflow } from './spec'
import type { SampleInput, SampleKit } from './design'
import { str, strList } from './design'
import { gradeAgainstKey, runSteps, type GradeResult, type StepTrace } from './steps'
import type { SkillVersion } from '../lib/skills'

/** What Claude writes for a skill */
export interface SkillDraftText {
  title: string
  description: string
  instructions: string
  changes?: string[]
}

const SKILL_RULES = `A skill is reusable expertise for one kind of work (like a senior colleague's checklist), not a description of one flowchart. Write it in Markdown:
- "title": a short name (e.g. "Bank reconciliation (audit)").
- "description": one or two sentences saying what it does and WHEN to use it (this is how it gets picked; Anthropic Agent Skills style).
- "instructions": the procedure as numbered steps, then "## Rules" (thresholds, judgement calls, what to escalate), then "## Output" (exactly what to report and in which terms). Concrete and testable; no filler. Refer to reference files by name where they matter.`

/** Claude drafts a skill from a document (audit program, policy, procedure). */
export async function draftSkillFromDocument(ai: AIProvider, doc: { name: string; text: string }, hint?: string, refName = doc.name): Promise<SkillDraftText> {
  if (!ai.json) throw new Error('No AI connected')
  const prompt = `Turn this document into a reusable skill that a step in a business workflow can follow.

${SKILL_RULES}

Keep the document's own procedures, thresholds and terminology; don't invent requirements it doesn't state. The document will be attached to the skill as the reference file "${refName}", so summarise rather than copy long tables, and when the instructions point to it, use exactly that name.
${hint ? `\nThe user says: ${hint}\n` : ''}
Document "${doc.name}":
${doc.text.slice(0, 60000)}

Reply with only one JSON object: {"title": string, "description": string, "instructions": string}`
  const res = await ai.json<Record<string, unknown>>(prompt, { depth: 'deep' })
  const out = { title: str(res?.title).trim(), description: str(res?.description).trim(), instructions: str(res?.instructions).trim() }
  if (!out.instructions) throw new Error('Claude’s draft came back empty')
  return out
}

/** Claude revises a skill as the user asks (optionally using the last test results). */
export async function refineSkill(ai: AIProvider, v: Pick<SkillVersion, 'title' | 'description' | 'instructions' | 'files'>, request: string, testReport?: string): Promise<SkillDraftText> {
  if (!ai.json) throw new Error('No AI connected')
  const prompt = `Revise this skill as the user asks. Change only what the request (and the test results, if given) call for; keep everything else word for word.

${SKILL_RULES}

Current skill:
Title: ${v.title}
Description: ${v.description}
Instructions:
${v.instructions}
${v.files.length ? `\nReference files: ${v.files.map((f) => `${f.name}:\n${f.text.slice(0, 8000)}`).join('\n---\n')}\n` : ''}
The user's request: ${request}
${testReport ? `\nResults of testing the skill on sample files with a known answer key:\n${testReport}\nFix what made it miss issues or report wrong ones.\n` : ''}
Reply with only one JSON object: {"title": string, "description": string, "instructions": string (the complete revised instructions), "changes": string[] (one short line per change)}`
  const res = await ai.json<Record<string, unknown>>(prompt, { depth: 'deep' })
  const out = { title: str(res?.title).trim() || v.title, description: str(res?.description).trim() || v.description, instructions: str(res?.instructions).trim(), changes: strList(res?.changes, 12) }
  if (!out.instructions) throw new Error('Claude’s revision came back empty')
  return out
}

/** Plain text of one of Claude's sample input files (what the run would read). */
export function sampleInputText(f: SampleInput): string {
  if (f.kind === 'table' && f.table) return f.table.sheets.map((sh) => `=== Sheet: ${sh.name} ===\n${[sh.columns, ...sh.rows].map((r) => r.join(' | ')).join('\n')}`).join('\n\n')
  const d = f.document
  if (!d) return ''
  return [d.title, ...d.sections.flatMap((s) => [s.heading ? `## ${s.heading}` : '', ...s.lines, ...(s.table ? [s.table.columns.join(' | '), ...s.table.rows.map((r) => r.join(' | '))] : [])])].filter(Boolean).join('\n')
}

export interface SkillTestSide {
  label: string
  version?: SkillVersion
  trace: StepTrace[]
  itemCount: number
  grade: GradeResult
  ms: number
}

export interface SkillTestResult {
  blockName: string
  expected: { title: string; detail: string }[]
  sides: SkillTestSide[]
}

/**
 * Runs the workflow on the sample files up to one block, once with each skill
 * version (the steps before it are run once and shared), and grades each run
 * against the sample files' answer key.
 */
export async function testSkillVersions(
  ai: AIProvider,
  app: { appName: string; appInstructions: string },
  wf: SpecWorkflow,
  kit: SampleKit,
  blockId: string,
  skillId: string,
  versions: { label: string; version?: SkillVersion }[],
  skillsFor: (blockId: string) => SkillVersion[],
  onProgress: (msg: string) => void,
): Promise<SkillTestResult> {
  const block = wf.steps.find((s) => s.id === blockId)
  if (!block) throw new Error('That block isn’t in the built app yet. Update the app first.')
  if (!kit.expected.length) throw new Error('The sample files have no answer key.')
  const files = kit.files.map((f) => ({ name: f.name, text: sampleInputText(f) }))
  const others = skillsFor(blockId).filter((s) => s.skillId !== skillId)
  const sides: SkillTestSide[] = []
  let reuse: Map<string, import('./steps').StepOutput> | undefined
  for (const v of versions) {
    onProgress(`Running “${block.name}” with ${v.label}…`)
    const t0 = Date.now()
    const run = await runSteps(ai, app, wf, files, {
      skillsFor,
      override: { blockId, skills: v.version ? [...others, v.version] : others },
      stopAfter: blockId,
      reuse,
    })
    reuse = run.outputs
    onProgress(`Checking ${v.label} against the answer key…`)
    const grade = await gradeAgainstKey(ai, kit.expected, run.items)
    sides.push({ label: v.label, version: v.version, trace: run.trace, itemCount: run.items.length, grade, ms: Date.now() - t0 })
  }
  return { blockName: block.name, expected: kit.expected, sides }
}

/** A short text report of a test, for refining the skill with Claude. */
export function testReport(r: SkillTestResult): string {
  return r.sides
    .map((s) => `${s.label}: found ${s.grade.score} of ${r.expected.length}, ${s.grade.extra} possible false alarm(s) (problems raised that the answer key doesn't list).\n${s.grade.found.map((f) => `- ${f.found ? 'FOUND' : 'MISSED'}: ${f.title} (${f.evidence})`).join('\n')}`)
    .join('\n\n')
}
