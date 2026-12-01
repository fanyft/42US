import { useLayoutEffect, useRef, type ReactNode, type TextareaHTMLAttributes } from 'react'

export function AutoTextarea({ minRows = 2, className = '', ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & { minRows?: number }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.max(el.scrollHeight, minRows * 20 + 16)}px`
  }, [props.value, minRows])
  return (
    <textarea
      ref={ref}
      rows={minRows}
      className={`block w-full resize-none rounded-xl border border-slate-200 bg-white px-3 py-2 text-[13px] leading-[1.5] text-slate-800 placeholder:text-slate-400 transition focus:border-indigo-400 focus:outline-none focus:ring-4 focus:ring-indigo-100 ${className}`}
      {...props}
    />
  )
}

export function Label({ children, hint }: { children: ReactNode; hint?: string }) {
  return (
    <div className="mb-1.5 flex items-baseline justify-between">
      <span className="text-[12px] font-semibold text-slate-700">{children}</span>
      {hint && <span className="text-[11px] text-slate-400">{hint}</span>}
    </div>
  )
}

/** Very small markdown subset: **bold**, line breaks and bullet lines. */
export function RichText({ text }: { text: string }) {
  const lines = text.split('\n')
  return (
    <>
      {lines.map((line, i) => {
        const parts = line.split(/(\*\*[^*]+\*\*)/g).map((seg, j) =>
          seg.startsWith('**') && seg.endsWith('**') ? (
            <strong key={j} className="font-semibold text-slate-900">
              {seg.slice(2, -2)}
            </strong>
          ) : (
            <span key={j}>{seg}</span>
          ),
        )
        if (!line.trim()) return <div key={i} className="h-2" />
        return (
          <div key={i} className={/^(•|\d+\.)\s/.test(line) ? 'pl-1' : ''}>
            {parts}
          </div>
        )
      })}
    </>
  )
}

export function Modal({ open, onClose, children, width = 640 }: { open: boolean; onClose: () => void; children: ReactNode; width?: number }) {
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 p-6 backdrop-blur-[2px]" onMouseDown={onClose}>
      <div
        className="max-h-[90vh] w-full animate-fade-in overflow-hidden rounded-3xl bg-white shadow-2xl"
        style={{ maxWidth: width }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  )
}
