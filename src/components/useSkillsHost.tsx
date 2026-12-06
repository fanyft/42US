import { useCallback, useMemo, useState } from 'react'
import { AlertTriangle, Loader2, X } from 'lucide-react'
import type { Project } from '../types'
import { isBlock } from '../types'
import type { AIProvider } from '../ai/types'
import type { AppSpec } from '../build/spec'
import type { SampleKit } from '../build/design'
import { extractText } from '../build/fileText'
import { draftSkillFromDocument, testSkillVersions } from '../build/skillAI'
import { BLOCKS } from '../lib/blocks'
import { appStateKey, readJSON } from '../state/projects'
import {
  addVersion,
  attachSkill,
  detachSkill,
  importSkillFile,
  latest,
  loadLibrary,
  newSkill,
  saveLibrary,
  SKILL_BLOCKS,
  updatePins,
  updateStoredProject,
  type ImportedSkill,
  type Skill,
  type SkillVersion,
} from '../lib/skills'
import type { SkillsApi, SkillTab } from './skillsContext'
import SkillEditor, { type SkillDraft } from './SkillEditor'
import SkillImportDialog from './SkillImportDialog'

interface Host {
  project: Project
  projectId: string
  update: (fn: (p: Project) => Project) => void
  provider: AIProvider
  built: AppSpec | null
  skillsFor: (blockId: string) => SkillVersion[]
}

/**
 * The name a document's text is kept under as a skill reference file. Text files keep
 * their name; a PDF, Word or Excel file becomes Markdown, since only its text is kept.
 */
export function referenceName(fileName: string): string {
  return /\.(txt|md|csv|json)$/i.test(fileName) ? fileName : fileName.replace(/\.[^.]+$/, '') + '.md'
}

/** Points the instructions at the reference file's stored name when it differs from the upload's. */
export function renameMentions(text: string, from: string, to: string): string {
  return from === to ? text : text.split(from).join(to)
}

type EditorState = { skillId?: string; draft?: SkillDraft; tab: SkillTab; attachTo?: string; key: number }

/** Everything the builder needs for skills: the library, the shared actions, and the dialogs. */
export function useSkillsHost({ project, projectId, update, provider, built, skillsFor }: Host) {
  const [library, setLibrary] = useState<Skill[]>(loadLibrary)
  const [editor, setEditor] = useState<EditorState | null>(null)
  const [importing, setImporting] = useState<{ imported: ImportedSkill; fileName: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null)
  const canAI = provider.name === 'Claude' && !!provider.json

  const say = useCallback((text: string, error = false) => {
    setNotice({ text, error })
    setTimeout(() => setNotice((n) => (n?.text === text ? null : n)), error ? 9000 : 4500)
  }, [])

  /** Saves the library, re-reading it first so another tab's changes aren't lost. */
  const commit = useCallback(
    (fn: (lib: Skill[]) => Skill[]) => {
      const next = fn(loadLibrary())
      if (!saveLibrary(next)) say('Your browser’s storage is full, so the skill library couldn’t be saved. Remove some reference files or old projects.', true)
      setLibrary(next)
      return next
    },
    [say],
  )

  const blockOf = useCallback((id: string) => project.nodes.find((n) => n.id === id && isBlock(n)), [project.nodes])

  const attach = useCallback(
    (blockId: string, skillId: string) => {
      const s = loadLibrary().find((x) => x.id === skillId)
      const n = blockOf(blockId)
      if (!s || !n || !isBlock(n)) return
      if (!SKILL_BLOCKS.includes(n.data.type)) {
        say(`Skills go on Process, Decision and Output blocks. “${n.data.name}” is a ${BLOCKS[n.data.type].label} block.`, true)
        return
      }
      if (n.data.skills?.some((r) => r.skillId === skillId)) {
        say(`“${n.data.name}” already uses “${latest(s).title}”.`)
        return
      }
      update((p) => attachSkill(p, blockId, latest(s)))
      say(`“${latest(s).title}” v${latest(s).version} added to “${n.data.name}”.`)
    },
    [blockOf, update, say],
  )

  const openDraft = (draft: SkillDraft, attachTo?: string) => setEditor({ draft, tab: 'edit', attachTo, key: Date.now() })

  const api: SkillsApi = useMemo(
    () => ({
      library,
      canAI,
      busy,
      open: (skillId, tab = 'edit') => setEditor({ skillId, tab, key: Date.now() }),
      create: () => openDraft({ title: '', description: '', instructions: '', files: [] }),
      importFile: (file) => {
        void (async () => {
          try {
            const imported = await importSkillFile(file, extractText)
            setImporting({ imported, fileName: file.name })
          } catch (e) {
            say(`Couldn’t import ${file.name}: ${e instanceof Error ? e.message : String(e)}`, true)
          }
        })()
      },
      fromDocument: (file) => {
        void (async () => {
          setBusy(`Reading ${file.name}…`)
          try {
            const { text } = await extractText(file)
            if (!text.trim()) throw new Error('no text could be read from it')
            const ref = { name: referenceName(file.name), text }
            if (canAI) {
              setBusy(`Claude is turning ${file.name} into a skill…`)
              const d = await draftSkillFromDocument(provider, { name: file.name, text }, undefined, ref.name)
              openDraft({ ...d, instructions: renameMentions(d.instructions, file.name, ref.name), files: [ref], note: `Created from ${file.name}` })
            } else {
              const title = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ')
              openDraft({ title, description: `Follow the procedures in ${file.name}.`, instructions: `Follow the procedures, thresholds and terminology in the reference file “${ref.name}”.`, files: [ref], note: `Created from ${file.name}` })
              say('Claude isn’t connected, so the document was attached as-is. Write the instructions yourself, or open this page in claude.ai to have Claude draft them.')
            }
          } catch (e) {
            say(`Couldn’t make a skill from ${file.name}: ${e instanceof Error ? e.message : String(e)}`, true)
          } finally {
            setBusy(null)
          }
        })()
      },
      attach,
      detach: (blockId, skillId) => update((p) => detachSkill(p, blockId, skillId)),
      updatePin: (blockId, skillId) => {
        const s = loadLibrary().find((x) => x.id === skillId)
        if (s) update((p) => updatePins(p, latest(s), [blockId]))
      },
      saveBlockAsSkill: (blockId) => {
        const n = blockOf(blockId)
        if (!n || !isBlock(n)) return
        const def = BLOCKS[n.data.type]
        const fields = def.fields.filter((f) => n.data.fields[f.key]?.trim()).map((f) => `- **${f.label}:** ${n.data.fields[f.key].trim()}`)
        const instructions = [
          n.data.instructions.trim(),
          fields.length ? `## Details\n${fields.join('\n')}` : '',
          n.data.considerations?.trim() ? `## Rules\n${n.data.considerations.trim()}` : '',
          '## Output\nReport each finding with what was checked, what was found, the amounts involved and why it matters.',
        ]
          .filter(Boolean)
          .join('\n\n')
        openDraft({ title: n.data.name, description: `Use when a step needs to: ${n.data.instructions.trim().split(/(?<=[.!?])\s/)[0].slice(0, 200) || n.data.name}`, instructions, files: [], note: `Saved from block “${n.data.name}”` }, blockId)
      },
    }),
    [library, canAI, busy, attach, update, blockOf, provider, say],
  )

  /* --------------------------- testing --------------------------- */
  const skill = editor?.skillId ? library.find((s) => s.id === editor.skillId) : undefined
  const kitFor = useCallback(
    (wfId: string): SampleKit | undefined => {
      const saved = readJSON<{ buildId: string; state: Record<string, { sampleKit?: SampleKit }> }>(appStateKey(projectId))
      const override = saved && built && saved.buildId === built.buildId ? saved.state?.[wfId]?.sampleKit : undefined
      return override ?? built?.workflows.find((w) => w.id === wfId)?.sampleKit
    },
    [projectId, built],
  )
  const usesNow = skill
    ? project.nodes.filter(isBlock).flatMap((n) => (n.data.skills ?? []).filter((r) => r.skillId === skill.id).map((r) => ({ blockId: n.id, blockName: n.data.name, version: r.version, type: n.data.type })))
    : []
  const testBlocks = usesNow
    .filter((u) => u.type === 'process')
    .filter((u) => {
      const wf = built?.workflows.find((w) => w.steps.some((s) => s.id === u.blockId))
      return !!wf && !!kitFor(wf.id)?.expected.length
    })
    .map((u) => ({ id: u.blockId, name: u.blockName, pinned: u.version }))
  const testUnavailable = !canAI
    ? 'Testing runs the step with Claude, so it needs Claude connected (open Flowbuild in claude.ai, or add an API key in Settings).'
    : !usesNow.some((u) => u.type === 'process')
      ? 'Add this skill to a Process block in this project, build the app, then test it here on the app’s sample files.'
      : !built
        ? 'Build the app first: the test runs the workflow on the sample files Claude writes during the build.'
        : !testBlocks.length
          ? 'The blocks using this skill aren’t in the built app yet, or their sample files have no answer key. Update the app (or regenerate its sample files), then try again.'
          : undefined

  const runTest = async (blockId: string, versions: { label: string; version?: SkillVersion }[], onProgress: (m: string) => void) => {
    const wf = built?.workflows.find((w) => w.steps.some((s) => s.id === blockId))
    const kit = wf && kitFor(wf.id)
    if (!wf || !kit) throw new Error('This block has no sample files to test with.')
    return testSkillVersions(provider, { appName: project.appName, appInstructions: project.appInstructions }, wf, kit, blockId, skill!.id, versions, skillsFor, onProgress)
  }

  const save = (d: SkillDraft): Skill => {
    let saved!: Skill
    commit((lib) => {
      const existing = editor?.skillId ? lib.find((s) => s.id === editor.skillId) : undefined
      if (existing) {
        saved = addVersion(existing, d)
        return lib.map((s) => (s.id === existing.id ? saved : s))
      }
      saved = newSkill(d)
      return [...lib, saved]
    })
    if (!editor?.skillId) {
      // A new skill is done: close the editor so the canvas is free to drag it onto a block.
      const attachTo = editor?.attachTo
      const target = attachTo ? blockOf(attachTo) : undefined
      setEditor(null)
      if (attachTo) update((p) => attachSkill(p, attachTo, latest(saved)))
      say(
        target && isBlock(target)
          ? `Skill “${latest(saved).title}” created and added to “${target.data.name}”.`
          : `Skill “${latest(saved).title}” created. Drag it from Skills onto a Process, Decision or Output block to use it.`,
      )
    }
    return saved
  }

  const dialogs = (
    <>
      {editor && (
        <SkillEditor
          key={editor.key}
          skill={skill}
          draft={editor.draft}
          tab={editor.tab}
          ai={canAI ? provider : undefined}
          testBlocks={testBlocks}
          testUnavailable={testUnavailable}
          runTest={runTest}
          currentUses={usesNow.map(({ blockId, blockName, version }) => ({ blockId, blockName, version }))}
          currentProjectId={projectId}
          onSave={save}
          onDelete={(id) => {
            commit((lib) => lib.filter((s) => s.id !== id))
            setEditor(null)
            say('Skill deleted from your library. Blocks that used it keep their pinned copy.')
          }}
          onUpdateCurrent={(v) => update((p) => updatePins(p, v))}
          onUpdateOther={(pid, v) => updateStoredProject(pid, v)}
          onClose={() => setEditor(null)}
        />
      )}
      {importing && (
        <SkillImportDialog
          imported={importing.imported}
          fileName={importing.fileName}
          library={library}
          onClose={() => setImporting(null)}
          onImportNew={() => {
            const s = newSkill({ ...importing.imported.draft, note: `Imported from ${importing.fileName}` })
            commit((lib) => [...lib, s])
            setImporting(null)
            setEditor({ skillId: s.id, tab: 'edit', key: Date.now() })
          }}
          onImportAsVersion={(skillId) => {
            commit((lib) => lib.map((s) => (s.id === skillId ? addVersion(s, { ...importing.imported.draft, slug: undefined, note: `Imported from ${importing.fileName}` }) : s)))
            setImporting(null)
            setEditor({ skillId, tab: 'usage', key: Date.now() })
          }}
        />
      )}
      {(notice || busy) && (
        <div className="pointer-events-none fixed inset-x-0 bottom-20 z-[60] flex justify-center px-4 md:bottom-6">
          <div
            role="status"
            className={`pointer-events-auto flex max-w-[560px] items-start gap-2 rounded-2xl px-4 py-2.5 text-[13px] shadow-pop ${notice?.error && !busy ? 'bg-red-600 text-white' : 'bg-slate-900 text-white'}`}
          >
            {busy ? <Loader2 size={15} className="mt-0.5 shrink-0 animate-spin" /> : notice?.error ? <AlertTriangle size={15} className="mt-0.5 shrink-0" /> : null}
            <span>{busy ?? notice?.text}</span>
            {!busy && (
              <button onClick={() => setNotice(null)} aria-label="Dismiss" className="-mr-1 ml-1 rounded p-0.5 opacity-70 hover:opacity-100">
                <X size={14} />
              </button>
            )}
          </div>
        </div>
      )}
    </>
  )

  return { api, dialogs, attach, say }
}
