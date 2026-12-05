import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import type { BlockData, Project, SkillRef } from '../types'
import { isBlock } from '../types'
import { uid } from './id'
import { loadIndex, loadProject, saveProject, readJSON, writeJSON } from '../state/projects'

/**
 * Skills: reusable expertise a block can use (procedure, rules, reference knowledge,
 * output format). Stored in a personal library shared by all projects in this
 * browser, in Anthropic's Agent Skills shape (name + description + instructions +
 * reference files) so they export as a SKILL.md folder and import back.
 *
 * Blocks pin an exact version; the project keeps a snapshot of every pinned version
 * so an app keeps behaving the same until its owner chooses to update.
 */

export interface SkillFile {
  name: string
  /** Text of the reference (extracted from PDF / Word / Excel when imported) */
  text: string
}

export interface SkillVersion {
  skillId: string
  version: number
  /** Agent Skills "name": lowercase letters, digits and hyphens */
  slug: string
  /** Display title */
  title: string
  /** When to use this skill (Agent Skills "description") */
  description: string
  /** The procedure, rules and output format, in Markdown */
  instructions: string
  /** Reference knowledge: policies, audit programs, worked examples */
  files: SkillFile[]
  savedAt: number
  /** What changed in this version */
  note?: string
}

export interface Skill {
  id: string
  versions: SkillVersion[]
}

const LIB_KEY = 'flowbuild.skills.v1'
/** Block types that can use skills */
export const SKILL_BLOCKS: BlockData['type'][] = ['process', 'decision', 'output']
/** Biggest reference text kept per file (keeps storage and requests manageable) */
export const MAX_REF_CHARS = 60_000

export const latest = (s: Skill) => s.versions[s.versions.length - 1]
export const snapKey = (skillId: string, version: number) => `${skillId}@${version}`

export function slugify(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || 'skill'
  )
}

/* ------------------------------ library ------------------------------ */

export function loadLibrary(): Skill[] {
  return readJSON<{ skills: Skill[] }>(LIB_KEY)?.skills ?? []
}

export function saveLibrary(skills: Skill[]): boolean {
  return writeJSON(LIB_KEY, { skills })
}

type Draft = Pick<SkillVersion, 'title' | 'description' | 'instructions' | 'files'> & { slug?: string; note?: string }

const clip = (f: SkillFile): SkillFile => ({ name: f.name, text: f.text.length > MAX_REF_CHARS ? `${f.text.slice(0, MAX_REF_CHARS)}\n[…cut to ${MAX_REF_CHARS.toLocaleString()} characters]` : f.text })

export function newSkill(draft: Draft): Skill {
  const id = uid('sk')
  return {
    id,
    versions: [{ skillId: id, version: 1, slug: draft.slug ? slugify(draft.slug) : slugify(draft.title), title: draft.title.trim() || 'Untitled skill', description: draft.description.trim(), instructions: draft.instructions, files: draft.files.map(clip), savedAt: Date.now(), note: draft.note ?? 'Created' }],
  }
}

/** Adds a version (only if something actually changed). Returns the new skill. */
export function addVersion(skill: Skill, draft: Draft): Skill {
  const cur = latest(skill)
  const next: SkillVersion = {
    skillId: skill.id,
    version: cur.version + 1,
    slug: draft.slug ? slugify(draft.slug) : cur.slug,
    title: draft.title.trim() || cur.title,
    description: draft.description.trim(),
    instructions: draft.instructions,
    files: draft.files.map(clip),
    savedAt: Date.now(),
    note: draft.note,
  }
  if (sameContent(cur, next)) return skill
  return { ...skill, versions: [...skill.versions, next] }
}

export const sameContent = (a: Pick<SkillVersion, 'title' | 'description' | 'instructions' | 'files'>, b: Pick<SkillVersion, 'title' | 'description' | 'instructions' | 'files'>) =>
  a.title === b.title && a.description === b.description && a.instructions === b.instructions && JSON.stringify(a.files) === JSON.stringify(b.files)

/* ------------------------- blocks and projects ------------------------- */

export const refOf = (v: SkillVersion): SkillRef => ({ skillId: v.skillId, version: v.version, name: v.title })

/** Pins a skill version on a block and keeps its snapshot in the project. */
export function attachSkill(project: Project, blockId: string, v: SkillVersion): Project {
  const nodes = project.nodes.map((n) => {
    if (n.id !== blockId || !isBlock(n)) return n
    const refs = (n.data.skills ?? []).filter((r) => r.skillId !== v.skillId)
    return { ...n, data: { ...n.data, skills: [...refs, refOf(v)] } }
  })
  return prune({ ...project, nodes, skills: { ...(project.skills ?? {}), [snapKey(v.skillId, v.version)]: v } })
}

export function detachSkill(project: Project, blockId: string, skillId: string): Project {
  const nodes = project.nodes.map((n) => (n.id === blockId && isBlock(n) ? { ...n, data: { ...n.data, skills: (n.data.skills ?? []).filter((r) => r.skillId !== skillId) } } : n))
  return prune({ ...project, nodes })
}

/** Moves every block (or only `blockIds`) that uses a skill to version `v`. */
export function updatePins(project: Project, v: SkillVersion, blockIds?: string[]): Project {
  const nodes = project.nodes.map((n) => {
    if (!isBlock(n) || (blockIds && !blockIds.includes(n.id))) return n
    if (!(n.data.skills ?? []).some((r) => r.skillId === v.skillId)) return n
    return { ...n, data: { ...n.data, skills: (n.data.skills ?? []).map((r) => (r.skillId === v.skillId ? refOf(v) : r)) } }
  })
  return prune({ ...project, nodes, skills: { ...(project.skills ?? {}), [snapKey(v.skillId, v.version)]: v } })
}

/** Drops snapshots no block uses any more. */
function prune(project: Project): Project {
  const used = new Set(project.nodes.filter(isBlock).flatMap((n) => (n.data.skills ?? []).map((r) => snapKey(r.skillId, r.version))))
  const skills = Object.fromEntries(Object.entries(project.skills ?? {}).filter(([k]) => used.has(k)))
  return { ...project, skills }
}

/** The exact skill versions a block uses (from the project's snapshots). */
export function skillsOf(project: Project, data: BlockData): SkillVersion[] {
  return (data.skills ?? []).map((r) => project.skills?.[snapKey(r.skillId, r.version)]).filter((v): v is SkillVersion => !!v)
}

/** Every pinned version that is behind the library's latest. */
export function updatesAvailable(project: Project, library: Skill[]): { blockId: string; blockName: string; ref: SkillRef; latest: SkillVersion }[] {
  const byId = new Map(library.map((s) => [s.id, s]))
  const out: { blockId: string; blockName: string; ref: SkillRef; latest: SkillVersion }[] = []
  for (const n of project.nodes.filter(isBlock))
    for (const r of n.data.skills ?? []) {
      const s = byId.get(r.skillId)
      if (s && latest(s).version > r.version) out.push({ blockId: n.id, blockName: n.data.name, ref: r, latest: latest(s) })
    }
  return out
}

/** Where a skill is used across all projects in this browser. */
export function skillUsage(skillId: string): { projectId: string; projectName: string; blocks: { id: string; name: string; version: number }[] }[] {
  const ix = loadIndex()
  const out: { projectId: string; projectName: string; blocks: { id: string; name: string; version: number }[] }[] = []
  for (const m of ix.list) {
    const p = loadProject(m.id)
    if (!p) continue
    const blocks = p.nodes.filter(isBlock).flatMap((n) => (n.data.skills ?? []).filter((r) => r.skillId === skillId).map((r) => ({ id: n.id, name: n.data.name, version: r.version })))
    if (blocks.length) out.push({ projectId: m.id, projectName: m.name, blocks })
  }
  return out
}

/** Updates a stored (not currently open) project's pins to version `v`. */
export function updateStoredProject(projectId: string, v: SkillVersion) {
  const p = loadProject(projectId)
  if (p) saveProject(projectId, updatePins(p, v))
}

/* --------------------------- Agent Skills format --------------------------- */

const SCRIPT_EXT = /\.(py|sh|bash|js|mjs|ts|rb|pl|ps1|bat|exe)$/i

function frontmatter(v: SkillVersion): string {
  const esc = (s: string) => (/[:#\n"']/.test(s) ? JSON.stringify(s) : s)
  return `---\nname: ${v.slug}\ndescription: ${esc(v.description.replace(/\s+/g, ' ').slice(0, 1024) || v.title)}\n---\n`
}

/** SKILL.md text: front matter, a title, then the instructions. */
export function skillMarkdown(v: SkillVersion): string {
  const refs = v.files.length ? `\n\n## Reference files\n\n${v.files.map((f) => `- [${f.name}](references/${refName(f.name)})`).join('\n')}\n` : '\n'
  return `${frontmatter(v)}\n# ${v.title}\n\n${v.instructions.trim()}${refs}`
}

const refName = (n: string) => `${n.replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '_')}.md`

/** Zips a skill as <slug>/SKILL.md + references/*.md (Anthropic Agent Skills layout). */
export function exportSkillZip(v: SkillVersion): Blob {
  const files: Record<string, Uint8Array> = { [`${v.slug}/SKILL.md`]: strToU8(skillMarkdown(v)) }
  for (const f of v.files) files[`${v.slug}/references/${refName(f.name)}`] = strToU8(`# ${f.name}\n\n${f.text}`)
  const bytes = zipSync(files)
  return new Blob([bytes as BlobPart], { type: 'application/zip' })
}

export interface ImportedSkill {
  draft: Draft & { slug: string }
  /** Files that were left out (scripts can't run here) */
  ignored: string[]
}

/** Parses SKILL.md text (front matter + body). */
export function parseSkillMarkdown(text: string, fallbackName = 'skill'): Draft & { slug: string } {
  let body = text.replace(/^﻿/, '')
  const meta: Record<string, string> = {}
  const fm = body.match(/^---\s*\n([\s\S]*?)\n---\s*\n?/)
  if (fm) {
    body = body.slice(fm[0].length)
    let key = ''
    for (const line of fm[1].split('\n')) {
      const m = line.match(/^([A-Za-z_-]+):\s*(.*)$/)
      if (m) {
        key = m[1].toLowerCase()
        meta[key] = m[2].trim()
      } else if (key && /^\s+\S/.test(line)) meta[key] += ` ${line.trim()}`
    }
    for (const k of Object.keys(meta)) {
      const v = meta[k]
      if (/^".*"$/.test(v)) {
        try {
          meta[k] = JSON.parse(v)
        } catch {
          meta[k] = v.slice(1, -1)
        }
      } else if (/^'.*'$/.test(v)) meta[k] = v.slice(1, -1)
      else if (v === '|' || v === '>') meta[k] = ''
    }
  }
  const h1 = body.match(/^\s*#\s+(.+)\s*\n/)
  const slug = slugify(meta.name || fallbackName)
  const title = h1 ? h1[1].trim() : slug.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
  if (h1) body = body.slice(body.indexOf(h1[0]) + h1[0].length)
  // the reference list is rebuilt from the files on export
  body = body.replace(/\n## Reference files\n[\s\S]*$/, '\n')
  return { slug, title, description: meta.description ?? '', instructions: body.trim(), files: [] }
}

/**
 * Reads a skill from a .zip (Agent Skills folder) or a single SKILL.md.
 * `extract` turns binary references (PDF, Word, Excel) into text.
 */
export async function importSkillFile(file: File, extract: (f: File) => Promise<{ text: string; note?: string }>): Promise<ImportedSkill> {
  if (/\.(md|markdown|txt)$/i.test(file.name)) {
    return { draft: parseSkillMarkdown(await file.text(), file.name.replace(/\.[^.]+$/, '')), ignored: [] }
  }
  const entries = unzipSync(new Uint8Array(await file.arrayBuffer()))
  const names = Object.keys(entries).filter((n) => !n.endsWith('/') && !n.startsWith('__MACOSX/') && !/(^|\/)\.[^/]+$/.test(n))
  const skillPath = names.filter((n) => /(^|\/)SKILL\.md$/i.test(n)).sort((a, b) => a.length - b.length)[0]
  if (!skillPath) throw new Error('No SKILL.md found in the zip')
  const root = skillPath.replace(/SKILL\.md$/i, '')
  const draft = parseSkillMarkdown(strFromU8(entries[skillPath]), root.split('/').filter(Boolean).pop() ?? 'skill')
  const ignored: string[] = []
  for (const n of names) {
    if (n === skillPath || !n.startsWith(root)) continue
    const rel = n.slice(root.length)
    if (SCRIPT_EXT.test(n)) {
      ignored.push(rel)
      continue
    }
    const base = rel.split('/').pop()!
    const bytes = entries[n]
    let text = ''
    if (/\.(md|markdown|txt|csv|json|ya?ml|xml|html?)$/i.test(n)) text = strFromU8(bytes)
    else {
      const r = await extract(new File([bytes as BlobPart], base))
      text = r.text
      if (!text.trim()) {
        ignored.push(`${rel} (${r.note ?? 'unreadable'})`)
        continue
      }
    }
    // our own export prefixes "# <original name>": restore the original name
    const own = text.match(/^# (.+)\n\n/)
    draft.files.push(own && rel.startsWith('references/') ? { name: own[1], text: text.slice(own[0].length) } : { name: rel, text })
  }
  return { draft, ignored }
}

/* ------------------------------ diffing ------------------------------ */

export type DiffLine = { kind: 'same' | 'add' | 'del'; text: string }

/** Line diff (LCS) between two texts, for comparing skill versions. */
export function diffLines(a: string, b: string): DiffLine[] {
  const x = a.split('\n')
  const y = b.split('\n')
  if (x.length * y.length > 400_000) return [...x.map((t) => ({ kind: 'del' as const, text: t })), ...y.map((t) => ({ kind: 'add' as const, text: t }))]
  const dp: number[][] = Array.from({ length: x.length + 1 }, () => new Array(y.length + 1).fill(0))
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) dp[i][j] = x[i] === y[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
  const out: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < x.length && j < y.length) {
    if (x[i] === y[j]) {
      out.push({ kind: 'same', text: x[i] })
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ kind: 'del', text: x[i++] })
    else out.push({ kind: 'add', text: y[j++] })
  }
  while (i < x.length) out.push({ kind: 'del', text: x[i++] })
  while (j < y.length) out.push({ kind: 'add', text: y[j++] })
  return out
}

/** Everything about a version as one comparable text (description, instructions, file list). */
export const versionText = (v: SkillVersion) =>
  `Description: ${v.description}\n\n${v.instructions}\n\nReference files: ${v.files.map((f) => `${f.name} (${f.text.length.toLocaleString()} chars)`).join(', ') || 'none'}`

/** Prompt block giving Claude the skills a step must follow. */
export function skillsPrompt(skills: SkillVersion[], budget = 40_000): string {
  if (!skills.length) return ''
  const per = Math.floor(budget / Math.max(1, skills.reduce((n, s) => n + Math.max(1, s.files.length), 0)))
  return `Skills to apply in this step (expert procedures written by the user; follow them closely, they take precedence over general practice):\n${skills
    .map(
      (s) => `=== Skill: ${s.title} (v${s.version}) ===
When to use: ${s.description || '(not stated)'}
${s.instructions}
${s.files.map((f) => `--- Reference: ${f.name} ---\n${f.text.slice(0, per)}`).join('\n')}`,
    )
    .join('\n\n')}\n`
}
