import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, BookOpen, Download, FileBox, FileCode2, FileText, FlaskConical, FolderOpen, Loader2, MessageSquareText, Paperclip, Pencil, Plus, RefreshCw, ScrollText, Settings2, Sparkles, Trash2, Upload, Wand2, X, type LucideIcon } from 'lucide-react'
import type { Blueprint, FileRole, PackageFile } from '../model'
import { kindInfo } from '../kinds'
import { packageState, yoursPath, zipPackage } from '../package'
import { extractText } from '../lib/read'
import { uid } from '../lib/util'
import { CopyButton } from './StepPanel'
import { saveFile } from './Panels'

const ICON: Record<FileRole, LucideIcon> = { skill: FileText, script: FileCode2, reference: BookOpen, prompt: MessageSquareText, test: FlaskConical, config: Settings2, readme: ScrollText, example: FileBox, yours: Paperclip }
const ROLE_NAME: Record<FileRole, string> = { skill: 'Skill instructions', script: 'Script', reference: 'Reference', prompt: 'Prompt', test: 'Tests', config: 'Configuration', readme: 'Read me', example: 'Example', yours: 'Your file' }

/** Reads files the person adds into package files of their own */
export async function readYours(bp: Blueprint, list: FileList | File[]): Promise<{ files: PackageFile[]; notes: string[] }> {
  const files: PackageFile[] = [], notes: string[] = []
  let draft = bp
  for (const file of Array.from(list)) {
    const plain = /\.(md|txt|csv|tsv|json|ya?ml|sql|py|xml|html?)$/i.test(file.name) || file.type.startsWith('text/')
    const { text, note } = await extractText(file)
    if (!text) { notes.push(`${file.name}: ${note ?? 'nothing could be read'}`); continue }
    const f: PackageFile = { id: uid('f'), path: yoursPath(draft, file.name, !plain), role: 'reference', about: `Your file: ${file.name}`, content: text, yours: true }
    files.push(f)
    draft = { ...draft, files: [...(draft.files ?? []), f] }
  }
  return { files, notes }
}

export function YourFiles({ bp, onChange, compact }: { bp: Blueprint; onChange: (b: Blueprint) => void; compact?: boolean }) {
  const mine = (bp.files ?? []).filter((f) => f.yours)
  const [notes, setNotes] = useState<string[]>([])
  const [reading, setReading] = useState(false)
  const add = async (list: FileList) => {
    setReading(true)
    const r = await readYours(bp, list)
    setNotes(r.notes)
    onChange({ ...bp, files: [...(bp.files ?? []), ...r.files], updatedAt: Date.now() })
    setReading(false)
  }
  return (
    <div data-testid="your-files">
      {!compact && <div className="mb-1 text-[12px] font-semibold uppercase tracking-[.06em] text-slate-500">Your reference files <span className="font-normal normal-case tracking-normal text-slate-400">— optional</span></div>}
      {!compact && <p className="mb-2 text-[12.5px] leading-relaxed text-slate-500">Field lists, a database schema, a policy, sample documents, a template. Claude designs around them, and they go into the package as reference files.</p>}
      {mine.length > 0 && (
        <ul className="mb-2 space-y-1">{mine.map((f) => (
          <li key={f.id} className="flex items-center gap-2 rounded-lg bg-white px-2.5 py-1.5 text-[12.5px] ring-1 ring-slate-200">
            <Paperclip size={13} className="shrink-0 text-slate-400" />
            <code className="shrink-0 text-[11.5px] text-slate-700">{f.path}</code>
            <input value={f.about} onChange={(e) => onChange({ ...bp, files: bp.files!.map((x) => (x.id === f.id ? { ...x, about: e.target.value } : x)) })} className="min-w-0 flex-1 rounded px-1 text-slate-500 outline-none hover:bg-slate-50 focus:bg-slate-50" title="What it is" />
            <span className="shrink-0 text-[11px] text-slate-400">{Math.round((f.content?.length ?? 0) / 100) / 10}k chars</span>
            <button onClick={() => onChange({ ...bp, files: bp.files!.filter((x) => x.id !== f.id) })} className="shrink-0 rounded p-0.5 text-slate-400 hover:text-rose-600" title="Remove"><X size={13} /></button>
          </li>
        ))}</ul>
      )}
      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-white px-2.5 py-1.5 text-[12.5px] font-medium text-slate-700 ring-1 ring-slate-200 hover:ring-indigo-300">
        {reading ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />} Add files
        <input type="file" multiple className="hidden" accept=".md,.txt,.csv,.tsv,.json,.yaml,.yml,.sql,.py,.xml,.pdf,.docx,.xlsx" onChange={(e) => { const l = e.target.files; if (l?.length) void add(l); e.target.value = '' }} data-testid="add-yours" />
      </label>
      <span className="ml-2 text-[11.5px] text-slate-400">Text, CSV, JSON, SQL, PDF, Word, Excel</span>
      {notes.length > 0 && <div className="mt-1.5 text-[12px] text-amber-700">{notes.join(' · ')}</div>}
    </div>
  )
}

function Tree({ files, sel, onSel }: { files: PackageFile[]; sel?: string; onSel: (id: string) => void }) {
  const groups = useMemo(() => {
    const m = new Map<string, PackageFile[]>()
    for (const f of [...files].sort((a, b) => a.path.localeCompare(b.path))) {
      const dir = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : ''
      m.set(dir, [...(m.get(dir) ?? []), f])
    }
    return [...m.entries()].sort((a, b) => (a[0] === '' ? -1 : b[0] === '' ? 1 : a[0].localeCompare(b[0])))
  }, [files])
  return (
    <div className="space-y-2" data-testid="tree">
      {groups.map(([dir, fs]) => (
        <div key={dir}>
          {dir && <div className="flex items-center gap-1.5 px-2 py-1 text-[12px] font-semibold text-slate-500"><FolderOpen size={13} /> {dir}/</div>}
          {fs.map((f) => {
            const I = ICON[f.yours ? 'yours' : f.role] ?? FileText
            return (
              <button key={f.id} onClick={() => onSel(f.id)} className={`flex w-full items-center gap-2 rounded-lg py-1.5 pr-2 text-left text-[13px] ${dir ? 'pl-6' : 'pl-2'} ${sel === f.id ? 'bg-indigo-50 text-indigo-900' : 'text-slate-700 hover:bg-slate-50'}`} data-file={f.path}>
                <I size={14} className={f.yours ? 'text-slate-400' : 'text-slate-500'} />
                <span className="min-w-0 flex-1 truncate">{f.path.slice(dir ? dir.length + 1 : 0)}</span>
                {f.writing ? <Loader2 size={12} className="animate-spin text-violet-500" /> : f.error ? <AlertTriangle size={12} className="text-amber-500" /> : f.changed ? <Sparkles size={12} className="text-violet-500" /> : f.edited ? <Pencil size={11} className="text-slate-400" /> : !f.content ? <span className="text-[11px] text-slate-300">—</span> : null}
              </button>
            )
          })}
        </div>
      ))}
    </div>
  )
}

function Improve({ busy, onGo, script }: { busy: boolean; onGo: (t: string) => void; script: boolean }) {
  const [text, setText] = useState('')
  const go = () => { if (text.trim() && !busy) { onGo(text.trim()); setText('') } }
  return (
    <div className="rounded-2xl bg-violet-50/60 p-3 ring-1 ring-violet-200" data-testid="file-improve">
      <div className="mb-1.5 flex items-center gap-1.5 text-[12.5px] font-semibold text-violet-900"><Wand2 size={13} /> Change this file</div>
      <div className="flex items-end gap-2">
        <textarea value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); go() } }} placeholder={script ? 'e.g. Also accept .docx files; store amounts as integer cents; skip rows already in the database' : 'e.g. Add the fields for credit notes; make vendor_name required'} className="min-h-[56px] flex-1 resize-none rounded-lg border border-violet-200 bg-white px-2.5 py-1.5 text-[12.5px] outline-none focus:border-violet-400" data-testid="file-improve-text" />
        <button disabled={busy || !text.trim()} onClick={go} className="rounded-lg bg-violet-600 px-3 py-2 text-[12.5px] font-semibold text-white hover:bg-violet-700 disabled:opacity-40" data-testid="file-improve-go">Rewrite</button>
      </div>
    </div>
  )
}

export default function PackageView({ bp, onChange, busy, onBuild, onWrite, onStep, open }: { bp: Blueprint; onChange: (f: (b: Blueprint) => Blueprint) => void; busy: boolean; onBuild: () => void; onWrite: (ids: string[], notes?: Map<string, string>) => void; onStep: (id: string) => void; open?: { id: string; n: number } }) {
  const files = bp.files ?? []
  const [sel, setSel] = useState<string | undefined>(() => open?.id ?? (files.find((f) => f.role === 'skill') ?? files[0])?.id)
  useEffect(() => { if (open?.id) setSel(open.id) }, [open?.n]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!files.some((f) => f.id === sel)) setSel((files.find((f) => f.role === 'skill') ?? files[0])?.id) }, [files.length]) // eslint-disable-line react-hooks/exhaustive-deps
  const f = files.find((x) => x.id === sel)
  const state = packageState(bp)
  const made = files.filter((x) => !x.yours)
  const writing = made.filter((x) => x.writing).length
  const step = bp.steps.find((s) => s.id === f?.step)
  const editor = useRef<HTMLTextAreaElement>(null)
  const set = (patch: Partial<PackageFile>) => onChange((b) => ({ ...b, files: (b.files ?? []).map((x) => (x.id === f!.id ? { ...x, ...patch } : x)) }))
  const addYours = async (list: FileList) => {
    const r = await readYours(bp, list)
    onChange((b) => ({ ...b, files: [...(b.files ?? []), ...r.files] }))
    if (r.files[0]) setSel(r.files[0].id)
  }

  if (!made.length) {
    return (
      <div className="h-full overflow-auto px-4 py-10" data-testid="package-empty">
        <div className="mx-auto max-w-[620px]">
          <h2 className="text-[20px] font-semibold text-slate-900">The package</h2>
          <p className="mt-1.5 text-[14px] leading-relaxed text-slate-500">Everything you need to build this design, written out: {bp.platform === 'skill' ? 'SKILL.md, Python scripts for the code steps, reference files such as which fields to extract for each kind of document, tests and a README' : 'the instructions, scripts for the code steps, reference files, tests and a README'}. You can download it as a zip.</p>
          <div className="mt-5 rounded-2xl bg-white p-4 shadow-card ring-1 ring-slate-200"><YourFiles bp={bp} onChange={(b) => onChange(() => b)} /></div>
          <button disabled={busy || bp.steps.some((s) => s.writing)} onClick={onBuild} className="mt-5 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-[14px] font-semibold text-white shadow-card hover:bg-indigo-700 disabled:opacity-40" data-testid="build-package">{busy ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />} Build the package</button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="package">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-4 py-2.5">
        <span className="text-[14px] font-semibold text-slate-900">The package</span>
        <span className="text-[12px] text-slate-500">{files.length} files{writing ? ` · writing ${writing}…` : ''}</span>
        <span className="ml-auto" />
        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium text-slate-600 hover:bg-slate-100"><Plus size={13} /> Add your file<input type="file" multiple className="hidden" accept=".md,.txt,.csv,.tsv,.json,.yaml,.yml,.sql,.py,.xml,.pdf,.docx,.xlsx" onChange={(e) => { const l = e.target.files; if (l?.length) void addYours(l); e.target.value = '' }} /></label>
        <button disabled={busy || writing > 0} onClick={onBuild} className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12.5px] font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-40" title="Plan the files again from the design and rewrite them. Your files and files you edited are kept." data-testid="rebuild-package"><RefreshCw size={13} /> Rebuild</button>
        <button disabled={writing > 0} onClick={() => void saveFile(`${bp.name.replace(/[^\w\- ]+/g, '').trim() || 'package'}.zip`, zipPackage(bp), 'application/zip')} className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-[12.5px] font-semibold text-white hover:bg-slate-700 disabled:opacity-40" data-testid="zip"><Download size={13} /> Download .zip</button>
      </div>
      {state === 'stale' && (
        <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-[12.5px] text-amber-900" data-testid="package-stale">
          <AlertTriangle size={14} /> <span className="flex-1">The design or your files changed since these files were written.</span>
          <button disabled={busy} onClick={onBuild} className="rounded-lg bg-amber-600 px-2.5 py-1 text-[12px] font-semibold text-white hover:bg-amber-700 disabled:opacity-40">Update the package</button>
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <nav className="max-h-[38vh] shrink-0 overflow-auto border-b border-slate-200 bg-white p-2 md:max-h-none md:w-[290px] md:border-b-0 md:border-r">
          <Tree files={files} sel={sel} onSel={setSel} />
        </nav>
        {f ? (
          <section className="flex min-h-0 min-w-0 flex-1 flex-col" data-testid="file">
            <div className="border-b border-slate-200 bg-white px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <code className="text-[13.5px] font-semibold text-slate-900" data-testid="file-path">{f.path}</code>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">{f.yours ? 'Your file' : ROLE_NAME[f.role]}</span>
                {f.edited && <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-700 ring-1 ring-sky-200" title="Kept when the package is rebuilt">Edited by you</span>}
                {step && <button onClick={() => onStep(step.id)} className="rounded-full bg-white px-2 py-0.5 text-[11px] font-medium text-indigo-700 ring-1 ring-indigo-200 hover:bg-indigo-50">Step: {step.title} ({kindInfo(step.kind).name})</button>}
                <span className="ml-auto flex items-center gap-0.5">
                  {f.content && <CopyButton text={f.content} />}
                  {f.content && <button onClick={() => void saveFile(f.path.split('/').pop()!, f.content!, 'text/plain')} className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800"><Download size={12} /> File</button>}
                  {!f.yours && <button disabled={f.writing} onClick={() => onWrite([f.id])} className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-40" data-testid="file-rewrite"><RefreshCw size={12} /> Write again</button>}
                  <button onClick={() => { if (confirm(`Remove ${f.path} from the package?`)) onChange((b) => ({ ...b, files: (b.files ?? []).filter((x) => x.id !== f.id) })) }} className="rounded-md p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600" title="Remove from the package"><Trash2 size={13} /></button>
                </span>
              </div>
              <input value={f.about} onChange={(e) => set({ about: e.target.value })} className="mt-1 w-full rounded px-1 text-[12.5px] text-slate-500 outline-none hover:bg-slate-50 focus:bg-slate-50" title="What this file is for: Claude writes it from this" data-testid="file-about" />
              {f.changed && <div className="mt-1.5 flex items-center gap-2 text-[12px] text-violet-800"><Sparkles size={12} /> Changed by the assistant <button onClick={() => set({ changed: false })} className="font-semibold hover:underline">Got it</button></div>}
            </div>
            <div className="min-h-0 flex-1 space-y-3 overflow-auto bg-slate-50 p-4">
              {f.writing ? (
                <div className="flex items-center gap-2 rounded-xl bg-violet-50 px-3 py-3 text-[13px] text-violet-800"><Loader2 size={15} className="animate-spin" /> Claude is writing this file…</div>
              ) : f.error && !f.content ? (
                <div className="rounded-xl bg-amber-50 px-3 py-3 text-[13px] text-amber-900 ring-1 ring-amber-200"><div className="mb-2">{f.error}</div><button onClick={() => onWrite([f.id])} className="rounded-lg bg-amber-600 px-2.5 py-1 text-[12px] font-semibold text-white">Try again</button></div>
              ) : !f.content ? (
                <div className="rounded-xl bg-white px-3 py-3 text-[13px] text-slate-500 ring-1 ring-slate-200">Not written yet. <button onClick={() => onWrite([f.id])} className="font-semibold text-indigo-700 hover:underline">Write it</button></div>
              ) : (
                <textarea ref={editor} value={f.content} onChange={(e) => set({ content: e.target.value, ...(f.yours ? {} : { edited: true }) })} spellCheck={false} className="block min-h-[55vh] w-full resize-y rounded-xl border border-slate-200 bg-white p-3 font-mono text-[12px] leading-[1.6] text-slate-800 outline-none focus:border-indigo-400" data-testid="file-content" />
              )}
              {!f.yours && f.content && !f.writing && <Improve busy={busy} script={f.role === 'script' || f.role === 'test'} onGo={(t) => onWrite([f.id], new Map([[f.id, t]]))} />}
              {f.role === 'script' && f.content && <p className="text-[11.5px] text-slate-400">Scripts aren’t run here. Run the tests in the package (pytest) on your machine before relying on them.</p>}
            </div>
          </section>
        ) : <div className="flex-1" />}
      </div>
    </div>
  )
}
