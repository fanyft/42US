import { useEffect, useState } from 'react'
import { KeyRound, X } from 'lucide-react'
import { Modal } from './ui'

interface Props {
  open: boolean
  apiKey: string
  onClose: () => void
  onSave: (key: string) => void
}

export default function SettingsDialog({ open, apiKey, onClose, onSave }: Props) {
  const [key, setKey] = useState(apiKey)
  useEffect(() => {
    if (open) setKey(apiKey)
  }, [open, apiKey])
  return (
    <Modal open={open} onClose={onClose} width={520}>
      <div className="flex items-start gap-3 px-6 pb-2 pt-5">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
          <KeyRound size={19} />
        </span>
        <div className="flex-1">
          <h2 className="text-[17px] font-semibold text-slate-900">AI connection</h2>
          <p className="text-[13px] leading-relaxed text-slate-500">
            The assistant runs in <b>demo mode</b> by default. Add a Claude API key to use a live model for the assistant and “Improve with AI”.
          </p>
        </div>
        <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100">
          <X size={18} />
        </button>
      </div>
      <div className="px-6 py-3">
        <input
          type="password"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder="sk-ant-…"
          className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-[13px] focus:border-indigo-400 focus:outline-none focus:ring-4 focus:ring-indigo-100"
        />
        <p className="mt-2 text-[11.5px] leading-relaxed text-slate-400">
          Prototype only: the key is stored in this browser and sent directly to the Claude API. In production this call would go through your own server.
        </p>
      </div>
      <div className="flex justify-between gap-2 border-t border-slate-100 bg-slate-50/60 px-6 py-3">
        <button
          onClick={() => {
            onSave('')
            onClose()
          }}
          className="rounded-xl px-3 py-2 text-[13px] font-medium text-slate-600 hover:bg-slate-100"
        >
          Use demo AI
        </button>
        <button
          onClick={() => {
            onSave(key)
            onClose()
          }}
          className="rounded-xl bg-indigo-600 px-4 py-2 text-[13px] font-semibold text-white shadow-sm hover:bg-indigo-700"
        >
          Save
        </button>
      </div>
    </Modal>
  )
}
