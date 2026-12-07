import type { AppDesign, Block, Cell, Figure, Project, Screen, Section, SectionType, SectionWidth, Shape, Tone } from '../model'
import { kindInfo } from '../blocks'
import { askJson } from '../lib/claude'
import { clip, hash, uid } from '../lib/util'
import { scopeOrder, valueNames } from '../engine/graph'
import { shapeText } from '../engine/values'
import { flowText, outShape } from './compile'

/**
 * The app people use. Claude lays out its screens from the builder's words: which
 * screen each part of the flowchart happens on, and what each screen shows, from a
 * fixed set of sections. The app renders the same sections for any tool.
 */

/** Blocks where a person does something in the app */
export const isInteractive = (b: Block) => b.kind === 'data' || b.kind === 'person' || b.kind === 'send' || b.kind === 'review'

/** Top-level blocks a screen can be about: anything a person does, inside a box or not, and every result */
export function screenBlocks(p: Project): Block[] {
  return scopeOrder(p, undefined)
}

/** Does this top-level block need a person, itself or inside its box? */
export function needsPerson(p: Project, b: Block): boolean {
  if (isInteractive(b)) return true
  if (b.kind !== 'foreach') return false
  return p.blocks.some((x) => x.parent === b.id && (isInteractive(x) || needsPerson(p, x)))
}

export function designBasis(p: Project): string {
  return hash([
    p.app?.words?.trim() ?? '',
    p.name,
    p.blocks.map((b) => [b.id, b.kind, b.title, b.parent ?? '', (b.view ?? '').trim(), b.understanding?.basis ?? '']),
    p.edges.map((e) => [e.from, e.to, e.label ?? '']),
  ])
}

export type DesignState = 'none' | 'stale' | 'current'
export function designState(p: Project): DesignState {
  const d = p.app?.design
  if (!d) return 'none'
  return d.basis === designBasis(p) ? 'current' : 'stale'
}

/** The values a screen can show: the result of every top-level block */
export function displayable(p: Project): { name: string; block: Block; shape: Shape }[] {
  const names = valueNames(p)
  return scopeOrder(p, undefined).map((b) => ({ name: names.get(b.id)!, block: b, shape: outShape(b.understanding?.spec, p, b.id) }))
}

const SECTION_DOC = `Sections (each a JSON object with "type", optional "title", and "width": "full" | "twoThirds" | "half" | "third"; sections fill a 12-column grid left to right and wrap):
- {"type": "text", "text": "<markdown: guidance for the person on this screen, a short explanation, a checklist of what to do>"}
- {"type": "action", "blocks": ["<ids of this screen's blocks whose upload/form/review/approval goes here>"]} — where the person does their part. Every screen whose blocks include a Data in, Person input, Send and wait or Review block (or a For each box with one inside) needs one.
- {"type": "figures", "figures": [{"label": "<short>", "from": "<value name>", "agg": "count" | "sum" | "average" | "min" | "max" | "value", "column": "<column key or record field>", "where": {"column": "<key>", "equals": <value>}, "tone": "good" | "bad" | "warn" | "neutral"}]} — headline numbers worked out from a value (count of rows, total of a column, count of exceptions…). "value" shows one field of a record.
- {"type": "table", "from": "<value name of a table>", "columns": ["<column keys to show, in order; omit for all>"], "tones": [{"column": "<key>", "equals": <value>, "tone": "bad" | "warn" | "good"}], "filter": {"column": "<key>", "equals": <value>}} — rows coloured by tone, or only some rows (e.g. only exceptions). Values found in documents can be clicked to see the page they came from.
- {"type": "chart", "from": "<value name of a table>", "chart": {"kind": "bar" | "donut", "by": "<column key to group by>", "sum": "<column key to add up; omit to count rows>"}}
- {"type": "record", "from": "<value name of a record>"} — fields and values, e.g. the parameters someone entered.
- {"type": "files", "from": "<value name of files>"} — the documents, openable.
- {"type": "document", "from": "<value name of a document (Output)>"} — the written memo or workpaper, with its download.`

interface Raw {
  name?: string
  tagline?: string
  intro?: string
  accent?: string
  screens?: { title?: string; nav?: string; blocks?: unknown; sections?: unknown }[]
  notes?: unknown
}

const TYPES = new Set<SectionType>(['text', 'figures', 'table', 'record', 'files', 'document', 'chart', 'action'])
const WIDTHS = new Set<SectionWidth>(['full', 'twoThirds', 'half', 'third'])
const TONES = new Set<Tone>(['good', 'bad', 'warn', 'neutral'])
const AGGS = new Set<Figure['agg']>(['count', 'sum', 'average', 'min', 'max', 'value'])
const ACCENTS = new Set<AppDesign['accent']>(['indigo', 'emerald', 'sky', 'violet', 'rose', 'amber', 'slate'])
const S = (v: unknown, d = '') => (typeof v === 'string' ? v : v == null ? d : String(v))
const cell = (v: unknown): Cell => (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? v : S(v))

/** Makes Claude's design safe to render: known blocks and values only; every person-facing block on a screen */
export function cleanDesign(p: Project, raw: Raw, basis: string): AppDesign {
  const top = scopeOrder(p, undefined)
  const topIds = new Set(top.map((b) => b.id))
  const byTitle = (s: string) => top.find((b) => b.id === s) ?? top.find((b) => b.title.trim().toLowerCase() === s.trim().toLowerCase())
  const values = new Map(displayable(p).map((d) => [d.name, d]))
  const notes = Array.isArray(raw.notes) ? raw.notes.map((x) => S(x)).filter(Boolean) : []
  const seen = new Set<string>()
  const screens: Screen[] = []
  for (const r of raw.screens ?? []) {
    const blocks: string[] = []
    for (const x of Array.isArray(r.blocks) ? r.blocks : []) {
      const b = byTitle(S(x))
      if (b && topIds.has(b.id) && !seen.has(b.id)) { seen.add(b.id); blocks.push(b.id) }
    }
    const sections: Section[] = []
    for (const s0 of Array.isArray(r.sections) ? r.sections : []) {
      const s = (s0 ?? {}) as Record<string, unknown>
      const type = S(s.type) as SectionType
      if (!TYPES.has(type)) continue
      const sec: Section = { id: uid('s'), type, width: WIDTHS.has(S(s.width) as SectionWidth) ? (S(s.width) as SectionWidth) : 'full', ...(s.title ? { title: S(s.title) } : {}) }
      if (type === 'text') { sec.text = S(s.text); if (!sec.text.trim()) continue }
      if (type === 'action') {
        const ids = (Array.isArray(s.blocks) ? s.blocks : []).map((x) => byTitle(S(x))?.id).filter((x): x is string => !!x && blocks.includes(x))
        if (ids.length) sec.blocks = ids
      }
      if (type === 'table' || type === 'record' || type === 'files' || type === 'document' || type === 'chart') {
        const v = values.get(S(s.from))
        if (!v) { notes.push(`A ${type} on “${S(r.title)}” referred to “${S(s.from)}”, which isn’t a result in the flowchart; it was left out.`); continue }
        sec.from = v.name
        if (type === 'table') {
          if (Array.isArray(s.columns)) sec.columns = s.columns.map((c) => S(c)).filter(Boolean)
          if (Array.isArray(s.tones)) sec.tones = (s.tones as Record<string, unknown>[]).filter((t) => t && S(t.column) && TONES.has(S(t.tone) as Tone)).map((t) => ({ column: S(t.column), equals: cell(t.equals), tone: S(t.tone) as Tone }))
          const f = s.filter as Record<string, unknown> | undefined
          if (f && S(f.column)) sec.filter = { column: S(f.column), equals: cell(f.equals) }
        }
        if (type === 'chart') {
          const c = (s.chart ?? {}) as Record<string, unknown>
          if (!S(c.by)) continue
          sec.chart = { kind: S(c.kind) === 'donut' ? 'donut' : 'bar', by: S(c.by), ...(c.sum ? { sum: S(c.sum) } : {}) }
        }
      }
      if (type === 'figures') {
        sec.figures = (Array.isArray(s.figures) ? s.figures : []).map((f0) => {
          const f = (f0 ?? {}) as Record<string, unknown>
          const from = values.get(S(f.from))?.name
          if (!from || !AGGS.has(S(f.agg) as Figure['agg'])) return null
          const w = f.where as Record<string, unknown> | undefined
          return { label: S(f.label, 'Figure'), from, agg: S(f.agg) as Figure['agg'], ...(f.column ? { column: S(f.column) } : {}), ...(w && S(w.column) ? { where: { column: S(w.column), equals: cell(w.equals) } } : {}), ...(TONES.has(S(f.tone) as Tone) ? { tone: S(f.tone) as Tone } : {}) } as Figure
        }).filter((x): x is Figure => !!x)
        if (!sec.figures.length) continue
      }
      sections.push(sec)
    }
    if (!blocks.length && !sections.length) continue
    screens.push({ id: uid('scr'), title: S(r.title, 'Screen'), nav: S(r.nav || r.title, 'Screen').slice(0, 28), blocks, sections })
  }
  // Every block a person acts on has a screen: next to the screen of the block before it
  for (const b of top) {
    if (seen.has(b.id) || !needsPerson(p, b)) continue
    const before = top.slice(0, top.indexOf(b)).reverse().find((x) => seen.has(x.id))
    const at = before ? screens.findIndex((s) => s.blocks.includes(before.id)) + 1 : 0
    screens.splice(at, 0, { id: uid('scr'), title: b.title, nav: b.title.slice(0, 28), blocks: [b.id], sections: [] })
    seen.add(b.id)
  }
  // A screen where a person acts has a place to do it
  for (const s of screens) {
    const acting = s.blocks.filter((id) => needsPerson(p, top.find((b) => b.id === id)!))
    const covered = new Set(s.sections.filter((x) => x.type === 'action').flatMap((x) => x.blocks ?? s.blocks))
    const missing = acting.filter((id) => !covered.has(id))
    if (missing.length) {
      const firstText = s.sections.findIndex((x) => x.type !== 'text')
      s.sections.splice(firstText < 0 ? s.sections.length : firstText, 0, { id: uid('s'), type: 'action', width: 'full', blocks: missing })
    }
  }
  // Results nobody would otherwise see — the box's table, the written output — get a closing screen
  const shown = new Set([...screens.flatMap((x) => x.blocks), ...screens.flatMap((x) => x.sections.map((y) => y.from))])
  const names = valueNames(p)
  const unseen = top.filter((b) => (b.kind === 'output' || b.kind === 'foreach') && !shown.has(b.id) && !shown.has(names.get(b.id)))
  if (unseen.length) {
    screens.push({ id: uid('scr'), title: 'Results', nav: 'Results', blocks: [], sections: unseen.map((b) => ({ id: uid('s'), type: b.kind === 'output' ? 'document' : 'table', title: b.title, width: 'full', from: names.get(b.id)! })) })
  }
  return {
    basis,
    name: S(raw.name, p.name).slice(0, 60) || p.name,
    tagline: S(raw.tagline).slice(0, 140),
    intro: S(raw.intro),
    accent: ACCENTS.has(S(raw.accent) as AppDesign['accent']) ? (S(raw.accent) as AppDesign['accent']) : 'indigo',
    screens,
    notes,
    at: Date.now(),
  }
}

export async function designApp(p: Project, signal?: AbortSignal): Promise<AppDesign> {
  const top = scopeOrder(p, undefined)
  const vals = displayable(p)
  const prev = p.app?.design
  const kids = (b: Block) => p.blocks.filter((x) => x.parent === b.id)
  const blockLine = (b: Block): string => {
    const spec = b.understanding?.spec
    const what = spec?.kind === 'data' ? `asks: ${spec.ask}` : spec?.kind === 'person' ? `asks: ${spec.prompt} (fields: ${spec.fields.map((f) => f.label).join(', ')})` : spec?.kind === 'review' ? `reviews ${spec.of}` : spec?.kind === 'send' ? `sends: ${clip(spec.message, 160)}` : ''
    const inside = b.kind === 'foreach' ? kids(b).filter((x) => isInteractive(x)).map((x) => `${kindInfo(x.kind).name} “${x.title}”`) : []
    return `- [${b.id}] ${kindInfo(b.kind).name} “${b.title}”${needsPerson(p, b) ? ' — a person acts here' : ''}${what ? `; ${what}` : ''}${inside.length ? `; inside, per item: ${inside.join(', ')}` : ''}${b.view?.trim() ? `\n    What the builder wants people to see: ${clip(b.view.trim(), 1500)}` : ''}`
  }
  const prompt = `You design the app an auditor will use to carry out a test. The auditor built the test as a flowchart; the app follows it step by step. You decide the app’s screens: which steps happen on which screen, and what each screen shows, so a person doing the test always sees what they need — and nothing they don’t.

The tool: ${p.name}
${p.app?.words?.trim() ? `What the builder wants from the app, in their words (follow it):\n${clip(p.app.words.trim(), 4000)}\n` : ''}
The flowchart (indented blocks are inside a For each box and repeat per item):
${flowText(p)}

The steps at the top level, in order (ids in brackets):
${top.map(blockLine).join('\n')}

Results that screens can show (value name: what it is):
${vals.map((v) => `- ${v.name}: result of “${v.block.title}” — ${shapeText(v.shape)}`).join('\n')}

${SECTION_DOC}

How to design:
- Screens follow the flow. Group steps that belong together (e.g. the uploads and the parameters on one “Set up” screen); give the main working step its own screen; end with the results and the output. Usually 3 to 6 screens.
- Each screen lists the step ids it is about in "blocks" (each step on at most one screen). Every step where a person acts must be on a screen, with an "action" section.
- Show results where they help the person act: e.g. above a review, figures (items tested, exceptions found, total value) and the table to review, with exceptions coloured. Use the column keys from the results above; values worked out from them must be exact (use "where" to count exceptions).
- Follow what the builder said about each screen. Where they said nothing, keep screens clean and conventional for audit work.
- "text" sections are short and practical: what to do on this screen, in the firm’s voice. Don’t repeat what the action itself says.
${prev ? `\nThe current design${prev.adjusted ? ' (the builder adjusted its layout by hand: keep their arrangement wherever the flowchart and words haven’t changed)' : ''}:\n${clip(JSON.stringify({ name: prev.name, tagline: prev.tagline, accent: prev.accent, screens: prev.screens.map((s) => ({ title: s.title, nav: s.nav, blocks: s.blocks, sections: s.sections.map(({ id: _id, ...x }) => x) })) }), 12000)}\nChange what the flowchart or the words now call for; keep the rest as it is.\n` : ''}
Reply with ONLY JSON:
{"name": "<the app’s name>", "tagline": "<one line: what it does>", "intro": "<markdown for the home screen: what the tool does and the steps, a few lines>", "accent": "indigo" | "emerald" | "sky" | "violet" | "rose" | "amber" | "slate", "screens": [{"title": "<screen heading>", "nav": "<menu label, 1–3 words>", "blocks": ["<step ids>"], "sections": [<sections>]}], "notes": ["<anything the builder asked for that the sections can’t show, and what you did instead>"]}`
  const raw = await askJson<Raw>(prompt, { signal, tier: 'default' })
  return cleanDesign(p, raw, designBasis(p))
}

/** The screen where a block's part happens: its own, or its box's */
export function screenOf(design: AppDesign, p: Project, blockId: string): Screen | undefined {
  let id: string | undefined = blockId
  while (id) {
    const s = design.screens.find((x) => x.blocks.includes(id!))
    if (s) return s
    id = p.blocks.find((b) => b.id === id)?.parent
  }
  return undefined
}
