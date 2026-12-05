import { useMemo, useState } from 'react'
import { AlertTriangle, GraduationCap, X } from 'lucide-react'
import { diffLines, latest, versionText, type ImportedSkill, type Skill, type SkillVersion } from '../lib/skills'

interface Props {
  imported: ImportedSkill
  fileName: string
  library: Skill[]
  onImportNew: () => void
  onImportAsVersion: (skillId: string) => void
  onClose: () => void
}

/** Importing a skill: as a new skill, or as the next version of one already in the library. */
export default function SkillImportDialog({ imported, fileName, library, onImportNew, onImportAsVersion, onClose }: Props) {
  const d = imported.draft
  const match = library.find((s) => latest(s).slug === d.slug) ?? library.find((s) => latest(s).title.toLowerCase() === d.title.toLowerCase())
  const [choice, setChoice] = useState<'version' | 'new'>(match ? 'version' : 'new')
  const asVersion: SkillVersion | undefined = match ? { ...latest(match), title: d.title, description: d.description, instructions: d.instructions, files: d.files } : undefined
  const diff = useMemo(() => (match && asVersion ? diffLines(versionText(latest(match)), versionText(asVersion)) : []), [match, asVersion])
  const changed = diff.filter((l) => l.kind !== 'same').length
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 p-3 backdrop-blur-[2px] md:p-6">
      <div className="flex max-h-full w-full max-w-[680px] animate-fade-in flex-col overflow-hidden rounded-3xl bg-white shadow-2xl" role="dialog" aria-label="Import skill">
        <div className="flex items-start gap-3 border-b border-slate-100 px-5 pb-3 pt-4">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-violet-100 text-violet-700">
            <GraduationCap size={18} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[16px] font-semibold text-slate-900">Import “{d.title}”</div>
            <div className="text-[12px] text-slate-500">
              From {fileName} · {d.files.length} reference file{d.files.length === 1 ? '' : 's'}
            </div>
          </div>
          <button onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100">
            <X size={17} />
          </button>
        </div>
        <div className="scroll-thin min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4 text-[13px]">
          {d.description && <p className="text-slate-600">{d.description}</p>}
          {imported.ignored.length > 0 && (
            <p className="flex gap-2 rounded-xl bg-amber-50 px-3 py-2 text-[12.5px] text-amber-900">
              <AlertTriangle size={15} className="mt-0.5 shrink-0" />
              <span>Left out (scripts can’t run in Flowbuild; the instructions and reference files are used): {imported.ignored.join(', ')}</span>
            </p>
          )}
          <p className="rounded-xl bg-slate-50 px-3 py-2 text-[12px] text-slate-600">A skill is a set of instructions Claude will follow. Check the content below is what you expect before using it.</p>
          {match && (
            <div className="space-y-1.5">
              <label className={`flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2 ${choice === 'version' ? 'border-violet-300 bg-violet-50/60' : 'border-slate-200'}`}>
                <input type="radio" checked={choice === 'version'} onChange={() => setChoice('version')} className="mt-1 accent-violet-600" />
                <span>
                  <b className="font-medium text-slate-800">
                    Save as version {latest(match).version + 1} of “{latest(match).title}”
                  </b>
                  <span className="block text-[12px] text-slate-500">{changed ? `${changed} line(s) differ from v${latest(match).version}. Blocks keep their version until you update them.` : 'Identical to the current version: nothing would change.'}</span>
                </span>
              </label>
              <label className={`flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2 ${choice === 'new' ? 'border-violet-300 bg-violet-50/60' : 'border-slate-200'}`}>
                <input type="radio" checked={choice === 'new'} onChange={() => setChoice('new')} className="mt-1 accent-violet-600" />
                <b className="font-medium text-slate-800">Import as a separate skill</b>
              </label>
            </div>
          )}
          {match && choice === 'version' && changed > 0 ? (
            <pre className="scroll-thin max-h-[340px] overflow-auto rounded-xl border border-slate-200 py-1 text-[11.5px] leading-relaxed">
              {diff.map((l, i) => (
                <div key={i} className={`whitespace-pre-wrap px-3 ${l.kind === 'add' ? 'bg-green-50 text-green-800' : l.kind === 'del' ? 'bg-red-50 text-red-700 line-through decoration-red-300' : 'text-slate-500'}`}>
                  {l.kind === 'add' ? '+ ' : l.kind === 'del' ? '− ' : '  '}
                  {l.text || ' '}
                </div>
              ))}
            </pre>
          ) : (
            <pre className="scroll-thin max-h-[340px] overflow-auto whitespace-pre-wrap rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11.5px] text-slate-700">{d.instructions}</pre>
          )}
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-100 bg-slate-50/70 px-5 py-3">
          <button onClick={onClose} className="rounded-lg px-3 py-2 text-[13px] text-slate-600 hover:bg-slate-100">
            Cancel
          </button>
          <button
            disabled={choice === 'version' && !changed}
            onClick={() => (choice === 'version' && match ? onImportAsVersion(match.id) : onImportNew())}
            className="rounded-lg bg-violet-600 px-4 py-2 text-[13px] font-semibold text-white hover:bg-violet-700 disabled:opacity-50"
          >
            {choice === 'version' && match ? `Save as version ${latest(match).version + 1}` : 'Import skill'}
          </button>
        </div>
      </div>
    </div>
  )
}
