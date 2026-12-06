import { useMemo, useRef, useState } from 'react'
import { ArrowUpCircle, Check, Download, FileText, FlaskConical, GraduationCap, History, Loader2, Paperclip, RotateCcw, Sparkles, Trash2, Users, Wand2, X } from 'lucide-react'
import { AutoTextarea, Label } from './ui'
import type { SkillTab } from './skillsContext'
import { diffLines, exportSkillZip, latest, sameContent, skillUsage, versionText, type Skill, type SkillFile, type SkillVersion } from '../lib/skills'
import { download } from '../build/files'
import { extractText } from '../build/fileText'
import type { AIProvider } from '../ai/types'
import { refineSkill, testReport, type SkillTestResult } from '../build/skillAI'

export type SkillDraft = { title: string; description: string; instructions: string; files: SkillFile[]; slug?: string; note?: string }

interface Props {
  /** The skill being edited (absent while creating a new one) */
  skill?: Skill
  /** Starting content for a new skill (from a block, a document or blank) */
  draft?: SkillDraft
  tab: SkillTab
  ai?: AIProvider
  /** Blocks in this project that can test this skill (Process blocks using it, in the built app, with sample files) */
  testBlocks: { id: string; name: string; pinned: number }[]
  /** Why testing isn't possible, if it isn't */
  testUnavailable?: string
  runTest: (blockId: string, versions: { label: string; version?: SkillVersion }[], onProgress: (m: string) => void) => Promise<SkillTestResult>
  /** Pinned versions in the open project, by block */
  currentUses: { blockId: string; blockName: string; version: number }[]
  currentProjectId: string
  onSave: (d: SkillDraft) => Skill
  onDelete: (skillId: string) => void
  /** Move the open project's blocks that use this skill to version v */
  onUpdateCurrent: (v: SkillVersion) => void
  /** Move another stored project's blocks to version v */
  onUpdateOther: (projectId: string, v: SkillVersion) => void
  onClose: () => void
}

const TABS: [SkillTab, string, typeof GraduationCap][] = [
  ['edit', 'Edit', GraduationCap],
  ['versions', 'Versions', History],
  ['test', 'Test', FlaskConical],
  ['refine', 'Refine with Claude', Sparkles],
  ['usage', 'Used in', Users],
]

export default function SkillEditor(p: Props) {
  const [skill, setSkill] = useState<Skill | undefined>(p.skill)
  const cur = skill ? latest(skill) : undefined
  const base: SkillDraft = cur ? { title: cur.title, description: cur.description, instructions: cur.instructions, files: cur.files } : (p.draft ?? { title: '', description: '', instructions: '', files: [] })
  const [form, setForm] = useState<SkillDraft>(base)
  const [note, setNote] = useState(p.draft?.note && !skill ? '' : '')
  const [tab, setTab] = useState<SkillTab>(skill ? p.tab : 'edit')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [savedMsg, setSavedMsg] = useState<string | null>(null)
  const [lastTest, setLastTest] = useState<SkillTestResult | null>(null)
  const dirty = !skill || !sameContent(form, cur!)
  const save = (extraNote?: string) => {
    const s = p.onSave({ ...form, note: extraNote ?? (note.trim() || (skill ? 'Edited' : p.draft?.note ?? 'Created')) })
    setSkill(s)
    const v = latest(s)
    setForm({ title: v.title, description: v.description, instructions: v.instructions, files: v.files })
    setNote('')
    setSavedMsg(skill ? `Saved as version ${v.version}.` : 'Skill created.')
    setTimeout(() => setSavedMsg(null), 3500)
    return s
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 p-3 backdrop-blur-[2px] md:p-6">
      <div className="flex max-h-full w-full max-w-[860px] animate-fade-in flex-col overflow-hidden rounded-3xl bg-white shadow-2xl" role="dialog" aria-label="Skill">
        <div className="flex shrink-0 items-start gap-3 border-b border-slate-100 px-5 pb-3 pt-4 md:px-6">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-violet-100 text-violet-700">
            <GraduationCap size={18} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[16px] font-semibold text-slate-900">{form.title || (skill ? cur!.title : 'New skill')}</div>
            <div className="text-[12px] text-slate-500">
              {skill ? `Version ${cur!.version} · saved ${new Date(cur!.savedAt).toLocaleString()} · in your personal library` : 'Not saved yet'}
            </div>
          </div>
          {skill && (
            <button onClick={() => void download(exportSkillZip(cur!), `${cur!.slug}.zip`)} title="Download as an Agent Skills folder (SKILL.md + references), to refine elsewhere and import back" className="flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[12.5px] font-medium text-slate-700 hover:bg-slate-50">
              <Download size={14} /> Export
            </button>
          )}
          <button onClick={p.onClose} title="Close" aria-label="Close" className="shrink-0 rounded-lg p-1.5 text-slate-500 hover:bg-slate-100">
            <X size={17} />
          </button>
        </div>

        {skill && (
          <div className="scroll-thin flex shrink-0 gap-1 overflow-x-auto border-b border-slate-100 px-4 md:px-5">
            {TABS.map(([k, label, Icon]) => (
              <button key={k} onClick={() => setTab(k)} className={`flex shrink-0 items-center gap-1.5 border-b-2 px-2.5 py-2.5 text-[12.5px] font-medium ${tab === k ? 'border-violet-600 text-violet-700' : 'border-transparent text-slate-500 hover:text-slate-700'}`}>
                <Icon size={14} /> {label}
              </button>
            ))}
          </div>
        )}

        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-5 py-4 md:px-6">
          {tab === 'edit' && <EditTab form={form} setForm={setForm} />}
          {tab === 'versions' && skill && (
            <VersionsTab
              skill={skill}
              onRestore={(v) => {
                setForm({ title: v.title, description: v.description, instructions: v.instructions, files: v.files })
                setNote(`Restored version ${v.version}`)
                setTab('edit')
              }}
            />
          )}
          {tab === 'test' && skill && <TestTab skill={skill} {...p} onResult={setLastTest} last={lastTest} />}
          {tab === 'refine' && skill && (
            <RefineTab
              ai={p.ai}
              current={form}
              lastTest={lastTest}
              onUse={(d, changes) => {
                setForm({ ...form, ...d })
                setNote(`Refined with Claude: ${changes.slice(0, 3).join('; ') || 'revised'}`)
                setTab('edit')
              }}
            />
          )}
          {tab === 'usage' && skill && <UsageTab skill={skill} {...p} />}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-slate-100 bg-slate-50/70 px-5 py-3 md:px-6">
          {skill && !confirmDelete && (
            <button onClick={() => setConfirmDelete(true)} className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-[12.5px] text-slate-500 hover:bg-red-50 hover:text-red-600">
              <Trash2 size={14} /> Delete
            </button>
          )}
          {confirmDelete && (
            <span className="flex items-center gap-2 text-[12.5px] text-red-700">
              Delete from your library? Blocks keep their pinned copy.
              <button onClick={() => p.onDelete(skill!.id)} className="rounded-lg bg-red-600 px-2.5 py-1 font-semibold text-white hover:bg-red-700">
                Delete
              </button>
              <button onClick={() => setConfirmDelete(false)} className="rounded-lg px-2 py-1 text-slate-600 hover:bg-slate-100">
                Keep
              </button>
            </span>
          )}
          <span className="mr-auto" />
          {savedMsg && (
            <span className="flex items-center gap-1 text-[12.5px] text-green-700">
              <Check size={14} /> {savedMsg}
            </span>
          )}
          {tab === 'edit' && (
            <>
              {skill && dirty && <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="What changed? (optional)" className="w-[220px] rounded-lg border border-slate-200 px-2.5 py-1.5 text-[12.5px] focus:border-violet-400 focus:outline-none" />}
              <button
                disabled={!dirty || !form.title.trim() || !form.instructions.trim()}
                onClick={() => save()}
                title={!form.instructions.trim() ? 'Write the instructions first' : undefined}
                className="rounded-lg bg-violet-600 px-4 py-2 text-[13px] font-semibold text-white shadow-sm hover:bg-violet-700 disabled:opacity-50"
              >
                {skill ? (dirty ? `Save as version ${cur!.version + 1}` : 'Saved') : 'Create skill'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

/* ------------------------------ edit ------------------------------ */

function EditTab({ form, setForm }: { form: SkillDraft; setForm: (f: SkillDraft) => void }) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [reading, setReading] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const addFiles = async (list: FileList | null) => {
    if (!list?.length) return
    setReading(true)
    const added: SkillFile[] = []
    for (const f of Array.from(list)) {
      const r = await extractText(f)
      if (r.text.trim()) added.push({ name: f.name, text: r.text })
    }
    setForm({ ...form, files: [...form.files.filter((x) => !added.some((a) => a.name === x.name)), ...added] })
    setReading(false)
  }
  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <Label>Name</Label>
          <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Bank reconciliation (audit)" className="w-full rounded-xl border border-slate-200 px-3 py-2 text-[14px] font-semibold focus:border-violet-400 focus:outline-none focus:ring-4 focus:ring-violet-100" />
        </div>
        <div>
          <Label hint="how Claude knows when it applies">When to use it</Label>
          <AutoTextarea minRows={1} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="e.g. Reconciling a bank account to the general ledger at period end." />
        </div>
      </div>
      <div>
        <Label hint="Markdown">Instructions</Label>
        <AutoTextarea
          minRows={12}
          value={form.instructions}
          onChange={(e) => setForm({ ...form, instructions: e.target.value })}
          placeholder={'1. Match bank lines to GL entries by amount, date and reference.\n2. Classify what is left as deposits in transit, outstanding checks, unrecorded items or errors.\n\n## Rules\n- Anything over $1,000 unexplained is material.\n\n## Output\n- One result per reconciling item, with date, reference and amount.'}
          className="font-mono text-[12.5px]"
        />
      </div>
      <div>
        <Label hint="policies, audit programs, worked examples">Reference files</Label>
        <div className="space-y-1.5">
          {form.files.map((f) => (
            <div key={f.name} className="rounded-xl border border-slate-200">
              <div className="flex items-center gap-2 px-3 py-2">
                <FileText size={14} className="shrink-0 text-slate-400" />
                <button onClick={() => setOpen(open === f.name ? null : f.name)} className="min-w-0 flex-1 truncate text-left text-[12.5px] font-medium text-slate-700 hover:underline">
                  {f.name}
                </button>
                <span className="shrink-0 text-[11px] text-slate-400">{f.text.length.toLocaleString()} characters</span>
                <button onClick={() => setForm({ ...form, files: form.files.filter((x) => x !== f) })} title="Remove" className="rounded p-0.5 text-slate-400 hover:text-red-600">
                  <X size={13} />
                </button>
              </div>
              {open === f.name && <pre className="scroll-thin max-h-56 overflow-auto whitespace-pre-wrap border-t border-slate-100 bg-slate-50 px-3 py-2 text-[11.5px] text-slate-600">{f.text.slice(0, 20000)}</pre>}
            </div>
          ))}
        </div>
        <button onClick={() => fileRef.current?.click()} className="mt-2 flex items-center gap-1.5 rounded-lg border border-dashed border-slate-300 px-3 py-1.5 text-[12.5px] font-medium text-slate-600 hover:bg-slate-50">
          {reading ? <Loader2 size={14} className="animate-spin" /> : <Paperclip size={14} />} Add reference file
        </button>
        <input ref={fileRef} type="file" multiple accept=".pdf,.docx,.xlsx,.xls,.csv,.txt,.md,.json" className="hidden" onChange={(e) => void addFiles(e.target.files).then(() => (e.target.value = ''))} />
        <p className="mt-1.5 text-[11.5px] text-slate-400">Their text is kept with the skill and given to Claude whenever a step uses it.</p>
      </div>
    </div>
  )
}

/* ------------------------------ diff ------------------------------ */

function DiffView({ before, after }: { before: string; after: string }) {
  const lines = useMemo(() => diffLines(before, after), [before, after])
  const changed = lines.filter((l) => l.kind !== 'same').length
  return (
    <div className="rounded-xl border border-slate-200">
      <div className="border-b border-slate-100 px-3 py-1.5 text-[11.5px] text-slate-500">{changed ? `${lines.filter((l) => l.kind === 'add').length} line(s) added, ${lines.filter((l) => l.kind === 'del').length} removed` : 'No differences'}</div>
      <pre className="scroll-thin max-h-[420px] overflow-auto px-0 py-1 text-[11.5px] leading-relaxed">
        {lines.map((l, i) => (
          <div key={i} className={`whitespace-pre-wrap px-3 ${l.kind === 'add' ? 'bg-green-50 text-green-800' : l.kind === 'del' ? 'bg-red-50 text-red-700 line-through decoration-red-300' : 'text-slate-500'}`}>
            {l.kind === 'add' ? '+ ' : l.kind === 'del' ? '− ' : '  '}
            {l.text || ' '}
          </div>
        ))}
      </pre>
    </div>
  )
}

/* ---------------------------- versions ---------------------------- */

function VersionsTab({ skill, onRestore }: { skill: Skill; onRestore: (v: SkillVersion) => void }) {
  const vs = skill.versions
  const [a, setA] = useState(Math.max(0, vs.length - 2))
  const [b, setB] = useState(vs.length - 1)
  return (
    <div className="space-y-4">
      <ol className="space-y-1">
        {[...vs].reverse().map((v) => (
          <li key={v.version} className="flex items-center gap-3 rounded-xl px-3 py-2 hover:bg-slate-50">
            <span className="w-9 shrink-0 text-[12.5px] font-semibold text-violet-700">v{v.version}</span>
            <span className="min-w-0 flex-1 text-[12.5px] text-slate-700">
              {v.note || 'Saved'} <span className="text-slate-400">· {new Date(v.savedAt).toLocaleString()}</span>
            </span>
            {v !== vs[vs.length - 1] && (
              <button onClick={() => onRestore(v)} className="flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[12px] font-medium text-slate-600 hover:bg-slate-100" title="Load this version into the editor, to save it as a new version">
                <RotateCcw size={13} /> Restore
              </button>
            )}
          </li>
        ))}
      </ol>
      {vs.length > 1 && (
        <div>
          <div className="mb-2 flex flex-wrap items-center gap-2 text-[12.5px] text-slate-600">
            Compare
            <select value={a} onChange={(e) => setA(+e.target.value)} className="rounded-lg border border-slate-200 px-2 py-1">
              {vs.map((v, i) => (
                <option key={v.version} value={i}>
                  v{v.version}
                </option>
              ))}
            </select>
            with
            <select value={b} onChange={(e) => setB(+e.target.value)} className="rounded-lg border border-slate-200 px-2 py-1">
              {vs.map((v, i) => (
                <option key={v.version} value={i}>
                  v{v.version}
                </option>
              ))}
            </select>
          </div>
          <DiffView before={versionText(vs[a])} after={versionText(vs[b])} />
        </div>
      )}
    </div>
  )
}

/* ------------------------------ test ------------------------------ */

function TestTab({ skill, testBlocks, testUnavailable, runTest, onResult, last }: Props & { skill: Skill; onResult: (r: SkillTestResult) => void; last: SkillTestResult | null }) {
  const vs = skill.versions
  const [blockId, setBlockId] = useState(testBlocks[0]?.id ?? '')
  const block = testBlocks.find((b) => b.id === blockId)
  // compare the version the block uses (or the previous one) with the latest
  const defaultA = block && block.pinned !== latest(skill).version ? String(block.pinned) : vs.length > 1 ? String(vs[vs.length - 2].version) : 'none'
  const [a, setA] = useState<string>(defaultA)
  const [b, setB] = useState<string>(String(latest(skill).version))
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [res, setRes] = useState<SkillTestResult | null>(last)
  const pick = (k: string) => (k === 'none' ? { label: 'without this skill', version: undefined } : { label: `version ${k}`, version: vs.find((v) => String(v.version) === k) })
  const go = async () => {
    setErr(null)
    setBusy('Starting…')
    try {
      const r = await runTest(blockId, a === b ? [pick(b)] : [pick(a), pick(b)], setBusy)
      setRes(r)
      onResult(r)
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setBusy(null)
    }
  }
  if (testUnavailable) return <p className="rounded-xl bg-amber-50 px-4 py-3 text-[13px] leading-relaxed text-amber-900">{testUnavailable}</p>
  return (
    <div className="space-y-4">
      <p className="text-[12.5px] leading-relaxed text-slate-600">
        Runs the workflow on Claude’s sample files up to the chosen step, once with each version, and checks what each found against the sample files’ answer key. The steps before it run once and are shared, so differences come from this skill.
      </p>
      <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-slate-700">
        Step
        <select value={blockId} onChange={(e) => setBlockId(e.target.value)} className="rounded-lg border border-slate-200 px-2 py-1">
          {testBlocks.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name} (uses v{t.pinned})
            </option>
          ))}
        </select>
        compare
        <select value={a} onChange={(e) => setA(e.target.value)} className="rounded-lg border border-slate-200 px-2 py-1">
          <option value="none">without this skill</option>
          {vs.map((v) => (
            <option key={v.version} value={String(v.version)}>
              v{v.version}
            </option>
          ))}
        </select>
        with
        <select value={b} onChange={(e) => setB(e.target.value)} className="rounded-lg border border-slate-200 px-2 py-1">
          {vs.map((v) => (
            <option key={v.version} value={String(v.version)}>
              v{v.version}
            </option>
          ))}
        </select>
        <button disabled={!!busy || !blockId} onClick={() => void go()} className="ml-auto flex items-center gap-1.5 rounded-lg bg-violet-600 px-3.5 py-1.5 text-[12.5px] font-semibold text-white hover:bg-violet-700 disabled:opacity-60">
          {busy ? <Loader2 size={14} className="animate-spin" /> : <FlaskConical size={14} />} Run test
        </button>
      </div>
      {busy && <p className="text-[12.5px] text-violet-700">{busy}</p>}
      {err && <p className="rounded-xl bg-amber-50 px-3 py-2 text-[12.5px] text-amber-900">{err}</p>}
      {res && !busy && <TestResultView r={res} />}
    </div>
  )
}

function TestResultView({ r }: { r: SkillTestResult }) {
  const best = Math.max(...r.sides.map((s) => s.grade.score))
  return (
    <div className="space-y-3">
      <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${r.sides.length}, minmax(0, 1fr))` }}>
        {r.sides.map((s) => (
          <div key={s.label} className={`rounded-xl border px-3 py-2.5 ${s.grade.score === best && r.sides.length > 1 ? 'border-green-300 bg-green-50' : 'border-slate-200'}`}>
            <div className="text-[12px] font-medium capitalize text-slate-500">{s.label}</div>
            <div className="text-[20px] font-semibold text-slate-900">
              {s.grade.score} <span className="text-[13px] font-normal text-slate-500">of {r.expected.length} found</span>
            </div>
            <div className="text-[11.5px] text-slate-500">
              {s.itemCount} result{s.itemCount === 1 ? '' : 's'} · {s.grade.extra} possible false alarm{s.grade.extra === 1 ? '' : 's'} · {Math.round(s.ms / 1000)}s
            </div>
          </div>
        ))}
      </div>
      <table className="w-full text-[12px]">
        <thead>
          <tr className="text-left text-slate-500">
            <th className="py-1 pr-2 font-medium">Planted issue (answer key)</th>
            {r.sides.map((s) => (
              <th key={s.label} className="py-1 pr-2 font-medium capitalize">
                {s.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {r.expected.map((e) => (
            <tr key={e.title} className="border-t border-slate-100 align-top">
              <td className="py-1.5 pr-2 text-slate-700">{e.title}</td>
              {r.sides.map((s) => {
                const f = s.grade.found.find((x) => x.title.toLowerCase() === e.title.toLowerCase()) ?? s.grade.found[r.expected.indexOf(e)]
                return (
                  <td key={s.label} className={`py-1.5 pr-2 ${f?.found ? 'text-green-700' : 'text-red-600'}`} title={f?.evidence}>
                    {f?.found ? '✓ Found' : '✗ Missed'}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/* ----------------------------- refine ----------------------------- */

function RefineTab({ ai, current, lastTest, onUse }: { ai?: AIProvider; current: SkillDraft; lastTest: SkillTestResult | null; onUse: (d: Pick<SkillDraft, 'title' | 'description' | 'instructions'>, changes: string[]) => void }) {
  const [request, setRequest] = useState('')
  const [useTest, setUseTest] = useState(!!lastTest)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [out, setOut] = useState<{ title: string; description: string; instructions: string; changes?: string[] } | null>(null)
  if (!ai?.json) return <p className="rounded-xl bg-amber-50 px-4 py-3 text-[13px] text-amber-900">Refining with Claude needs Claude connected (the badge in the top bar says “Claude”). You can still export the skill, refine it elsewhere and import it back.</p>
  const go = async () => {
    setBusy(true)
    setErr(null)
    try {
      setOut(await refineSkill(ai, current, request.trim() || 'Make it clearer and more complete, without changing what it requires.', useTest && lastTest ? testReport(lastTest) : undefined))
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const asText = (d: { description: string; instructions: string }) => `Description: ${d.description}\n\n${d.instructions}`
  return (
    <div className="space-y-3">
      <Label>What should change?</Label>
      <AutoTextarea minRows={3} value={request} onChange={(e) => setRequest(e.target.value)} placeholder="e.g. Also check that the bank confirmation date is within 30 days of year end, and treat anything over $1,000 as material." />
      <div className="flex flex-wrap items-center gap-3">
        {lastTest && (
          <label className="flex items-center gap-1.5 text-[12.5px] text-slate-600">
            <input type="checkbox" checked={useTest} onChange={(e) => setUseTest(e.target.checked)} className="accent-violet-600" /> Use the last test results (what it missed)
          </label>
        )}
        <button disabled={busy} onClick={() => void go()} className="ml-auto flex items-center gap-1.5 rounded-lg bg-violet-600 px-3.5 py-1.5 text-[12.5px] font-semibold text-white hover:bg-violet-700 disabled:opacity-60">
          {busy ? <Loader2 size={14} className="animate-spin" /> : <Wand2 size={14} />} {busy ? 'Claude is revising…' : 'Ask Claude'}
        </button>
      </div>
      {err && <p className="rounded-xl bg-amber-50 px-3 py-2 text-[12.5px] text-amber-900">{err}</p>}
      {out && (
        <div className="space-y-2">
          {out.changes && out.changes.length > 0 && (
            <ul className="rounded-xl bg-violet-50 px-3 py-2 text-[12.5px] text-violet-900">
              {out.changes.map((c) => (
                <li key={c}>• {c}</li>
              ))}
            </ul>
          )}
          <DiffView before={asText(current)} after={asText(out)} />
          <div className="flex justify-end gap-2">
            <button onClick={() => setOut(null)} className="rounded-lg px-3 py-1.5 text-[12.5px] text-slate-600 hover:bg-slate-100">
              Discard
            </button>
            <button onClick={() => onUse(out, out.changes ?? [])} className="rounded-lg bg-violet-600 px-3.5 py-1.5 text-[12.5px] font-semibold text-white hover:bg-violet-700">
              Use this (review, then save)
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

/* ------------------------------ usage ------------------------------ */

function UsageTab({ skill, currentUses, currentProjectId, onUpdateCurrent, onUpdateOther }: Props & { skill: Skill }) {
  const v = latest(skill)
  const [tick, setTick] = useState(0)
  const others = useMemo(() => skillUsage(skill.id).filter((u) => u.projectId !== currentProjectId), [skill.id, currentProjectId, tick])
  const row = (name: string, blocks: { name: string; version: number }[], onUpdate?: () => void) => (
    <div className="rounded-xl border border-slate-200 px-3 py-2.5">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 text-[13px] font-medium text-slate-800">{name}</span>
        {onUpdate && blocks.some((b) => b.version < v.version) && (
          <button onClick={onUpdate} className="flex shrink-0 items-center gap-1 rounded-lg bg-violet-600 px-2.5 py-1 text-[12px] font-semibold text-white hover:bg-violet-700">
            <ArrowUpCircle size={13} /> Update to v{v.version}
          </button>
        )}
      </div>
      <div className="mt-1 flex flex-wrap gap-1.5">
        {blocks.map((b, i) => (
          <span key={i} className={`rounded-md px-1.5 py-0.5 text-[11.5px] ${b.version < v.version ? 'bg-amber-50 text-amber-800' : 'bg-slate-100 text-slate-600'}`}>
            {b.name}: v{b.version}
          </span>
        ))}
      </div>
    </div>
  )
  return (
    <div className="space-y-3">
      <p className="text-[12.5px] leading-relaxed text-slate-600">Blocks keep the exact version they were given until you update them, so an app behaves the same until you choose otherwise. The latest version is v{v.version}.</p>
      <h3 className="text-[12px] font-semibold uppercase tracking-wide text-slate-400">This project</h3>
      {currentUses.length ? row('This project', currentUses.map((u) => ({ name: u.blockName, version: u.version })), () => onUpdateCurrent(v)) : <p className="text-[12.5px] text-slate-500">Not used here yet. Drag it onto a Process, Decision or Output block.</p>}
      <h3 className="text-[12px] font-semibold uppercase tracking-wide text-slate-400">Other projects</h3>
      {others.length ? (
        others.map((o) => (
          <div key={o.projectId}>
            {row(
              o.projectName,
              o.blocks,
              () => {
                onUpdateOther(o.projectId, v)
                setTick((t) => t + 1)
              },
            )}
          </div>
        ))
      ) : (
        <p className="text-[12.5px] text-slate-500">Not used in other projects.</p>
      )}
    </div>
  )
}
