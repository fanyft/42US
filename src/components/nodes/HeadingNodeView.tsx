import { memo, useEffect, useRef, useState } from 'react'
import { type NodeProps } from '@xyflow/react'
import { useCanvasActions } from '../canvasActions'
import { Layers } from 'lucide-react'
import type { HeadingNode } from '../../types'

function HeadingNodeView({ id, data, selected }: NodeProps<HeadingNode>) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(data.text)
  const ref = useRef<HTMLInputElement>(null)
  const actions = useCanvasActions()
  useEffect(() => setText(data.text), [data.text])
  useEffect(() => {
    if (editing) ref.current?.select()
  }, [editing])
  const commit = () => {
    setEditing(false)
    if (text !== data.text) actions.renameHeading(id, text)
  }
  return (
    <div
      className={`flex items-center gap-2 rounded-xl px-2.5 py-1.5 transition ${selected ? 'bg-white shadow-card ring-2 ring-indigo-400' : 'hover:bg-white/70'} ${data.aiMark === 'add' ? 'ring-2 ring-green-500' : ''}`}
      onDoubleClick={() => !actions.previewing && setEditing(true)}
    >
      <Layers size={16} className="text-indigo-500" />
      {editing ? (
        <input
          ref={ref}
          className="nodrag w-72 rounded-md border border-indigo-200 bg-white px-1.5 py-0.5 text-[17px] font-semibold text-slate-800 outline-none"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit()
            if (e.key === 'Escape') {
              setText(data.text)
              setEditing(false)
            }
          }}
        />
      ) : (
        <span className="whitespace-nowrap text-[17px] font-semibold tracking-tight text-slate-800">{data.text || 'Workflow'}</span>
      )}
    </div>
  )
}

export default memo(HeadingNodeView)
