import { useEffect, useState } from 'react'
import { FileText, X } from 'lucide-react'
import { Modal } from './ui'

const PROMPTS = [
  ['Purpose', 'This application will help…'],
  ['Users', 'It will be used by…'],
  ['Design', 'It should look…'],
  ['Business rules', 'Important: …'],
  ['Security & privacy', 'Documents are confidential…'],
  ['AI behavior', 'When unsure, the AI should…'],
]

interface Props {
  open: boolean
  value: string
  onClose: () => void
  onSave: (v: string) => void
}

export default function AppInstructionsDialog({ open, value, onClose, onSave }: Props) {
  const [text, setText] = useState(value)
  useEffect(() => {
    if (open) setText(value)
  }, [open, value])
  const add = (starter: string) => setText((t) => `${t.trim()}${t.trim() ? '\n\n' : ''}${starter}`)
  return (
    <Modal open={open} onClose={onClose} width={720}>
      <div className="flex items-start gap-3 border-b border-slate-100 px-6 pb-4 pt-5">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
          <FileText size={19} />
        </span>
        <div className="flex-1">
          <h2 className="text-[17px] font-semibold text-slate-900">App instructions</h2>
          <p className="text-[13px] text-slate-500">Tell the AI what this application is for. Write it like you would brief a colleague.</p>
        </div>
        <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100">
          <X size={18} />
        </button>
      </div>
      <div className="px-6 py-4">
        <textarea
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="e.g. This application will be used by an audit team to review draft financial statements. It should have a professional modern design. Users must be able to review findings before generating the final report."
          className="h-[300px] w-full resize-none rounded-2xl border border-slate-200 p-4 text-[14px] leading-relaxed text-slate-800 placeholder:text-slate-400 focus:border-indigo-400 focus:outline-none focus:ring-4 focus:ring-indigo-100"
        />
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[12px] text-slate-400">Add a thought about:</span>
          {PROMPTS.map(([label, starter]) => (
            <button key={label} onClick={() => add(starter)} className="rounded-full border border-slate-200 px-2.5 py-1 text-[12px] text-slate-600 hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700">
              + {label}
            </button>
          ))}
        </div>
      </div>
      <div className="flex justify-end gap-2 border-t border-slate-100 bg-slate-50/60 px-6 py-3">
        <button onClick={onClose} className="rounded-xl px-4 py-2 text-[13px] font-medium text-slate-600 hover:bg-slate-100">
          Cancel
        </button>
        <button
          onClick={() => {
            onSave(text)
            onClose()
          }}
          className="rounded-xl bg-indigo-600 px-4 py-2 text-[13px] font-semibold text-white shadow-sm hover:bg-indigo-700"
        >
          Save instructions
        </button>
      </div>
    </Modal>
  )
}
