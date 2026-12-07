import type { Block, BlockKind, Change, ChatMessage, Project, Run } from '../model'
import { KINDS, kindInfo } from '../blocks'
import { askJson } from '../lib/claude'
import { clip, uid } from '../lib/util'
import { byId, enclosing, valueNames } from '../engine/graph'
import { buildOrder } from './compile'
import { scopeOrder } from '../engine/graph'
import { describeValue } from '../engine/values'

/**
 * The assistant: the builder lists what's wrong or what they want, Claude proposes
 * changes to the flowchart — blocks, words, arrows, what screens show — and the
 * builder applies them or not. Words stay the source of truth: the assistant
 * changes words, then the tool is built from them as usual.
 */

const NODE_W = 240, NODE_H = 96, GAP = 44

function flowListing(p: Project): string {
  const map = byId(p)
  const names = valueNames(p)
  const lines = buildOrder(p).map((b) => {
    const pad = '  '.repeat(enclosing(b, map).length)
    const u = b.understanding
    return `${pad}[${b.id}] ${kindInfo(b.kind).name} “${b.title}” (result: ${names.get(b.id)})${b.parent ? ` inside [${b.parent}]` : ''}
${pad}  words: ${b.words.trim() ? clip(b.words.trim().replace(/\s+/g, ' '), 1200) : '(none)'}${b.view?.trim() ? `\n${pad}  what people see: ${clip(b.view.trim(), 400)}` : ''}${u?.summary.length ? `\n${pad}  Claude’s reading when built: ${clip(u.summary.join(' '), 600)}` : ''}${u?.cannot.length ? `\n${pad}  flagged: ${clip(u.cannot.join(' '), 400)}` : ''}`
  })
  const edges = p.edges.map((e) => `[${e.from}] → [${e.to}]${e.label ? ` “${e.label}”` : ''}`)
  return `${lines.join('\n')}\nArrows: ${edges.length ? edges.join(', ') : 'none'}`
}

const CHANGE_DOC = `Changes (each a JSON object with "op" and a "why" naming the issue it addresses):
- {"op": "add", "ref": "n1", "kind": "<kind>", "title": "<short>", "words": "<what it does, in the auditor’s words, specific enough to build from>", "view": "<optional: what people see on its screen>", "inside": "<id of a For each box, or omit for the top level>", "after": "<id or ref of the block it comes after>"}
- {"op": "edit", "block": "<id or ref>", "title"?: "...", "words"?: "<the complete new words, not a fragment>", "view"?: "...", "kind"?: "<kind>"}
- {"op": "remove", "block": "<id>"}  (removing a For each box removes what is inside it)
- {"op": "connect", "from": "<id or ref>", "to": "<id or ref>", "label"?: "<path name, on arrows leaving a Branch>"}
- {"op": "disconnect", "from": "<id>", "to": "<id>"}
- {"op": "move", "block": "<id>", "inside": "<id of a For each box, or \\"\\" to take it out>"}
- {"op": "app", "text": "<the complete new words about the app as a whole>"}
- {"op": "rename", "text": "<new name for the tool>"}
Arrows: a block runs after the blocks with arrows into it. Inside a box, arrows connect the blocks inside; an arrow into the box means it starts after that step. When you add a block between two connected blocks, disconnect them and connect through the new one.`

interface Raw { reply?: unknown; changes?: unknown; questions?: unknown }

const KIND_SET = new Set<string>(KINDS.map((k) => k.kind))
const OPS = new Set<Change['op']>(['add', 'edit', 'remove', 'connect', 'disconnect', 'move', 'app', 'rename'])
const S = (v: unknown) => (typeof v === 'string' ? v : v == null ? undefined : String(v))

function cleanChanges(v: unknown): Change[] {
  if (!Array.isArray(v)) return []
  return v.filter((c) => c && typeof c === 'object' && OPS.has((c as Change).op)).map((c0) => {
    const c = c0 as Record<string, unknown>
    const out: Change = { op: c.op as Change['op'] }
    for (const k of ['ref', 'block', 'title', 'words', 'view', 'inside', 'after', 'from', 'to', 'label', 'text', 'why'] as const) if (c[k] !== undefined && c[k] !== null) (out as unknown as Record<string, unknown>)[k] = S(c[k])
    if (KIND_SET.has(S(c.kind) ?? '')) out.kind = c.kind as BlockKind
    return out
  }).filter((c) => c.op !== 'add' || !!c.kind)
}

/** A run as the auditor sees it in the app: what each step produced, for feedback on it */
export async function seenText(p: Project, run: Run, screen?: string): Promise<string> {
  const parts: string[] = [`${run.name}, ${run.test ? 'on the sample files' : 'on real files'}; ${run.status === 'done' ? 'finished' : run.status === 'waiting' ? `waiting: ${run.pending?.label ?? ''}` : run.status === 'failed' ? 'stopped with a problem' : 'in progress'}${screen ? `; they are on the “${screen}” screen` : ''}.`]
  let budget = 40000
  for (const b of scopeOrder(p, undefined)) {
    const st = run.steps[b.id]
    const failed = Object.values(run.steps).filter((s) => s.status === 'failed' && (s.blockId === b.id || p.blocks.find((x) => x.id === s.blockId)?.parent === b.id))
    if (failed.length) parts.push(`“${b.title}” failed: ${failed.map((f) => f.error).join('; ')}`)
    if (!st || st.status !== 'done') continue
    if (st.chose) { parts.push(`“${b.title}” went to “${st.chose}”.`); continue }
    if (!st.value || budget < 2000) continue
    const d = await describeValue(`Result of “${b.title}”`, st.value, Math.min(12000, budget))
    budget -= d.length
    parts.push(d)
  }
  const c = p.app?.samples?.check
  if (run.test && c?.runId === run.id) parts.push(`Check against the planted problems: ${c.results.map((r) => `${r.caught ? 'caught' : 'MISSED'}: ${r.problem}`).join('; ')}`)
  return parts.join('\n\n')
}

export async function askAssistant(p: Project, message: string, history: ChatMessage[], signal?: AbortSignal, revising?: ChatMessage, seen?: string): Promise<{ text: string; changes: Change[]; questions: string[] }> {
  const check = p.app?.samples?.check
  const missed = check?.results.filter((r) => !r.caught) ?? []
  const convo = history.slice(-10).map((m) => `${m.role === 'you' ? 'Auditor' : 'You'}: ${clip(m.text, 1500)}${m.changes?.length ? `\n  (proposed ${m.changes.length} change${m.changes.length === 1 ? '' : 's'}; ${m.status === 'applied' ? 'applied' : m.status === 'discarded' ? 'not applied' : m.status === 'revised' ? 'replaced by a revised proposal' : 'not decided yet'})` : ''}`).join('\n')
  const prompt = `You are the assistant in Flowbuild, where an auditor builds an audit tool as a flowchart of blocks, each described in their own words. The tool is built from those words, and its app’s screens are laid out from them. The auditor tells you what is wrong or what they want; you propose concrete changes to the flowchart that fix it. They see your changes and decide whether to apply them, so be specific and complete.

The blocks (use any kind, as often as needed):
${KINDS.map((k) => `- ${k.kind} (${k.name}): ${k.line}`).join('\n')}

The tool: ${p.name}
${p.procedure ? `The documented procedure it carries out (excerpt):\n${clip(p.procedure, 6000)}\n` : ''}${p.app?.words?.trim() ? `What the auditor said about the app: ${clip(p.app.words.trim(), 1500)}\n` : ''}${p.app?.design ? `The app’s screens now: ${p.app.design.screens.map((s) => `“${s.title}”`).join(', ')}\n` : ''}
The flowchart (ids in brackets; indented blocks are inside a For each box and repeat per item):
${flowListing(p)}
${missed.length ? `\nThe last try on sample files missed these planted problems:\n${missed.map((m) => `- ${m.problem}: ${m.how}`).join('\n')}${check?.other.length ? `\nOther problems in the results: ${check.other.join(' ')}` : ''}\n` : ''}
${convo ? `The conversation so far:\n${convo}\n` : ''}${seen ? `\nThe auditor has been trying the app; what they are looking at (a run of the tool and its results):\n${clip(seen, 45000)}\n\nTheir feedback is about this run and how the app shows it. Trace each point to the block whose words produced it (a wrong result, a missed exception, a step that asked the wrong thing) or to what a screen shows, and fix those words — or what people see — so the next build does it right.\n` : ''}
${revising ? `Your last proposal, which the auditor has NOT applied:
${clip(JSON.stringify(revising.changes ?? []), 16000)}

Their feedback on it:
${clip(message, 8000)}

Revise the proposal according to their feedback. Return the complete revised list of changes: it replaces the last proposal entirely, so repeat the changes they are happy with. In "reply", say briefly what you changed in the proposal.` : `The auditor now says:
${clip(message, 8000)}`}

${CHANGE_DOC}

How to answer:
- Take each issue they raise in turn. Fix it in the words of the right block (rewrite the block’s words completely, keeping what still applies), or by adding, removing, moving or reconnecting blocks. Don’t change what they didn’t ask about, unless it is needed for the fix; say so when it is.
- Keep to audit practice and the procedure. If an issue needs a connection Flowbuild doesn’t have, or something you can’t do with these blocks, say so plainly and suggest the nearest thing.
- If you need an answer from them before you can change something, ask in "questions" and change only what is clear.
- "reply": short, in plain language: for each issue, what you’re changing and why (or why not). No ids in the reply; name blocks by title.

Reply with ONLY JSON: {"reply": "<markdown>", "changes": [<changes>], "questions": ["..."]}`
  const r = await askJson<Raw>(prompt, { signal, tier: 'complex' })
  return { text: S(r.reply) ?? '', changes: cleanChanges(r.changes), questions: Array.isArray(r.questions) ? r.questions.map((q) => S(q) ?? '').filter(Boolean) : [] }
}

/** A change in a line, for the person deciding */
export function describeChange(p: Project, c: Change, refs: Map<string, string> = new Map()): string {
  const name = (id?: string) => { if (!id) return '?'; const b = p.blocks.find((x) => x.id === id); return b ? `“${b.title}”` : refs.get(id) ? `“${refs.get(id)}”` : `“${id}”` }
  switch (c.op) {
    case 'add': refs.set(c.ref ?? '', c.title ?? ''); return `Add ${kindInfo(c.kind!).name} “${c.title ?? kindInfo(c.kind!).name}”${c.inside ? ` inside ${name(c.inside)}` : ''}${c.after ? ` after ${name(c.after)}` : ''}`
    case 'edit': return `Change ${name(c.block)}: ${[c.kind && `make it ${kindInfo(c.kind).name}`, c.title && `rename to “${c.title}”`, c.words !== undefined && 'rewrite its words', c.view !== undefined && 'change what people see'].filter(Boolean).join(', ')}`
    case 'remove': return `Remove ${name(c.block)}`
    case 'connect': return `Arrow from ${name(c.from)} to ${name(c.to)}${c.label ? ` (“${c.label}”)` : ''}`
    case 'disconnect': return `Remove the arrow from ${name(c.from)} to ${name(c.to)}`
    case 'move': return c.inside ? `Move ${name(c.block)} into ${name(c.inside)}` : `Take ${name(c.block)} out of its box`
    case 'app': return 'Change what you said about the app'
    case 'rename': return `Rename the tool to “${c.text}”`
  }
}

/** Applies the changes in order; anything that can't be done is reported, not guessed */
export function applyChanges(p0: Project, changes: Change[]): { project: Project; done: string[]; skipped: string[] } {
  // Only the latest changes are marked on the flowchart
  let p: Project = { ...p0, blocks: p0.blocks.map(({ changed: _, ...b }) => ({ ...b })), edges: p0.edges.map(({ changed: _, ...e }) => e) }
  const now = Date.now()
  const mark = (b: Block, also?: string) => {
    b.changed ??= { at: now, title: b.title, words: b.words, ...(b.view ? { view: b.view } : {}) }
    if (also && !b.changed.added) b.changed.also = [...(b.changed.also ?? []), also]
  }
  const refs = new Map<string, string>()
  const id = (x?: string) => (x ? refs.get(x) ?? (p.blocks.some((b) => b.id === x) ? x : undefined) : undefined)
  const get = (x?: string) => { const i = id(x); return i ? p.blocks.find((b) => b.id === i) : undefined }
  const done: string[] = [], skipped: string[] = []
  const names = new Map<string, string>()
  const scopeOf = (parent?: string) => p.blocks.filter((b) => (b.parent ?? '') === (parent ?? ''))
  /** A box grows to fit what's in it, and what sits below it moves down to make room */
  const growBox = (boxId?: string) => {
    const box = boxId ? p.blocks.find((b) => b.id === boxId) : undefined
    if (!box) return
    const kids = scopeOf(box.id)
    const oldH = box.h ?? 320
    box.w = Math.max(box.w ?? 560, ...kids.map((k) => k.x + (k.kind === 'foreach' ? k.w ?? 560 : NODE_W) + 30))
    box.h = Math.max(oldH, ...kids.map((k) => k.y + (k.kind === 'foreach' ? k.h ?? 320 : NODE_H) + 30))
    const dh = box.h - oldH
    if (dh > 0) {
      for (const x of scopeOf(box.parent)) if (x.id !== box.id && x.y >= box.y + oldH - 10) x.y += dh
      growBox(box.parent)
    }
  }
  /** A free spot in a scope, just below a block if given, pushing later blocks down */
  const place = (b: Block, parent: string | undefined, after?: Block) => {
    const scope = scopeOf(parent).filter((x) => x.id !== b.id)
    const h = b.kind === 'foreach' ? b.h ?? 320 : NODE_H
    if (after && (after.parent ?? '') === (parent ?? '')) {
      b.x = after.x
      b.y = after.y + (after.kind === 'foreach' ? after.h ?? 320 : NODE_H) + GAP
      for (const x of scope) if (x.y >= b.y - 10 && x.x < b.x + NODE_W && x.x + (x.kind === 'foreach' ? x.w ?? 560 : NODE_W) > b.x) x.y += h + GAP
    } else {
      const bottom = scope.length ? Math.max(...scope.map((x) => x.y + (x.kind === 'foreach' ? x.h ?? 320 : NODE_H))) : parent ? 34 : 0
      b.x = scope.length ? Math.min(...scope.map((x) => x.x)) : parent ? 30 : 0
      b.y = bottom + GAP
    }
    growBox(parent)
  }
  for (const c of changes) {
    const say = describeChange(p, c, names)
    try {
      switch (c.op) {
        case 'add': {
          const box = c.inside ? get(c.inside) : undefined
          if (c.inside && box?.kind !== 'foreach') throw new Error('the box isn’t there')
          const b: Block = { id: uid('b'), kind: c.kind!, title: (c.title ?? kindInfo(c.kind!).name).slice(0, 80), words: c.words ?? '', x: 0, y: 0, ...(c.view ? { view: c.view } : {}), ...(box ? { parent: box.id } : {}), ...(c.kind === 'foreach' ? { w: 560, h: 320 } : {}), changed: { at: now, added: true } }
          p.blocks.push(b)
          place(b, box?.id, get(c.after))
          if (c.ref) refs.set(c.ref, b.id)
          break
        }
        case 'edit': {
          const b = get(c.block)
          if (!b) throw new Error('that block isn’t there')
          mark(b, c.kind && c.kind !== b.kind ? `Now a ${kindInfo(c.kind).name} block (was ${kindInfo(b.kind).name})` : undefined)
          if (c.title) b.title = c.title.slice(0, 80)
          if (c.words !== undefined) b.words = c.words
          if (c.view !== undefined) b.view = c.view || undefined
          if (c.kind && c.kind !== b.kind) {
            if (b.kind === 'foreach' && p.blocks.some((x) => x.parent === b.id)) throw new Error('a box with blocks in it can’t become another kind')
            b.kind = c.kind
            if (c.kind === 'foreach') { b.w ??= 560; b.h ??= 320 }
          }
          break
        }
        case 'remove': {
          const b = get(c.block)
          if (!b) throw new Error('that block isn’t there')
          const gone = new Set([b.id])
          for (let again = true; again;) { again = false; for (const x of p.blocks) if (x.parent && gone.has(x.parent) && !gone.has(x.id)) { gone.add(x.id); again = true } }
          p.blocks = p.blocks.filter((x) => !gone.has(x.id))
          p.edges = p.edges.filter((e) => !gone.has(e.from) && !gone.has(e.to))
          break
        }
        case 'connect': {
          const a = get(c.from), b = get(c.to)
          if (!a || !b || a.id === b.id) throw new Error('one of the blocks isn’t there')
          const existing = p.edges.find((e) => e.from === a.id && e.to === b.id)
          if (existing) { if (c.label) p.edges = p.edges.map((e) => (e === existing ? { ...e, label: c.label } : e)); break }
          p.edges.push({ id: uid('e'), from: a.id, to: b.id, ...(c.label ? { label: c.label } : {}), changed: now })
          mark(a, `New arrow to “${b.title}”`)
          mark(b, `New arrow from “${a.title}”`)
          break
        }
        case 'disconnect': {
          const a = id(c.from), b = id(c.to)
          const n = p.edges.length
          p.edges = p.edges.filter((e) => !(e.from === a && e.to === b))
          if (p.edges.length === n) throw new Error('there was no such arrow')
          const fa = get(a), fb = get(b)
          if (fa && fb) { mark(fa, `Arrow to “${fb.title}” removed`); mark(fb, `Arrow from “${fa.title}” removed`) }
          break
        }
        case 'move': {
          const b = get(c.block)
          if (!b) throw new Error('that block isn’t there')
          const box = c.inside ? get(c.inside) : undefined
          if (c.inside && box?.kind !== 'foreach') throw new Error('the box isn’t there')
          if (box && (box.id === b.id || enclosing(box, byId(p)).some((x) => x.id === b.id))) throw new Error('a box can’t go inside itself')
          if (b.parent) { const old = p.blocks.find((x) => x.id === b.parent); if (old) { b.x += old.x; b.y += old.y } }
          b.parent = box?.id
          mark(b, box ? `Moved into “${box.title}”` : 'Taken out of its box')
          place(b, box?.id)
          break
        }
        case 'app':
          p = { ...p, app: { ...p.app, words: c.text ?? '' } }
          break
        case 'rename':
          if (!c.text?.trim()) throw new Error('no name given')
          p = { ...p, name: c.text.trim().slice(0, 80) }
          break
      }
      done.push(say)
    } catch (e) {
      skipped.push(`${say}: ${(e as Error).message}`)
    }
  }
  return { project: { ...p, updatedAt: Date.now() }, done, skipped }
}
