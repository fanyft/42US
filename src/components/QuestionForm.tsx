import { useState } from 'react'
import type { ChatQuestion } from '../ai/types'

interface Props {
  questions: ChatQuestion[]
  onSubmit: (answers: { question: string; answer: string }[]) => void
  disabled?: boolean
  idPrefix: string
}

/** Multiple-choice questions with Claude's recommendation pre-selected and a free-text option. */
export default function QuestionForm({ questions, onSubmit, disabled, idPrefix }: Props) {
  const [choice, setChoice] = useState<Record<number, number | 'other'>>({})
  const [other, setOther] = useState<Record<number, string>>({})
  const current = (i: number) => {
    const q = questions[i]
    return choice[i] ?? (q.recommended !== undefined ? q.recommended : q.options.length ? 0 : 'other')
  }
  const answerOf = (i: number) => {
    const c = current(i)
    return c === 'other' ? (other[i] ?? '').trim() : questions[i].options[c]
  }
  const complete = questions.every((_, i) => !!answerOf(i))
  const submit = (recommended: boolean) =>
    onSubmit(
      questions
        .map((q, i) => ({ question: q.question, answer: recommended && q.options.length ? q.options[q.recommended ?? 0] : answerOf(i) }))
        .filter((a) => a.answer),
    )
  return (
    <div className="space-y-3">
      {questions.map((q, i) => {
        const cur = current(i)
        return (
          <fieldset key={i} disabled={disabled}>
            <legend className="text-[12.5px] font-medium text-slate-800">{q.question}</legend>
            <div className="mt-1 space-y-1">
              {q.options.map((o, j) => (
                <label key={j} className={`flex cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-1.5 text-[12px] transition ${cur === j ? 'border-indigo-300 bg-white shadow-sm' : 'border-transparent hover:bg-white/70'}`}>
                  <input type="radio" name={`${idPrefix}-q${i}`} checked={cur === j} onChange={() => setChoice((c) => ({ ...c, [i]: j }))} className="mt-0.5 accent-indigo-600" />
                  <span className="flex-1 text-slate-700">{o}</span>
                  {q.recommended === j && <span className="shrink-0 rounded-full bg-indigo-100 px-1.5 py-px text-[10px] font-semibold text-indigo-700">Recommended</span>}
                </label>
              ))}
              <label className={`flex items-start gap-2 rounded-lg border px-2.5 py-1.5 text-[12px] ${cur === 'other' ? 'border-indigo-300 bg-white shadow-sm' : 'border-transparent'}`}>
                <input type="radio" name={`${idPrefix}-q${i}`} checked={cur === 'other'} onChange={() => setChoice((c) => ({ ...c, [i]: 'other' }))} className="mt-1 accent-indigo-600" />
                <input
                  id={`${idPrefix}-q${i}-other`}
                  value={other[i] ?? ''}
                  onFocus={() => setChoice((c) => ({ ...c, [i]: 'other' }))}
                  onChange={(e) => setOther((o) => ({ ...o, [i]: e.target.value }))}
                  placeholder="Something else…"
                  className="min-w-0 flex-1 bg-transparent text-slate-700 placeholder:text-slate-400 focus:outline-none"
                />
              </label>
            </div>
          </fieldset>
        )
      })}
      {!disabled && (
        <div className="flex flex-wrap gap-1.5 pt-1">
          <button disabled={!complete} onClick={() => submit(false)} className="rounded-lg bg-indigo-600 px-3 py-1.5 text-[12px] font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50">
            Send answers
          </button>
          {questions.some((q) => q.options.length) && (
            <button onClick={() => submit(true)} className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[12px] font-medium text-slate-600 hover:bg-slate-50">
              Use recommendations
            </button>
          )}
        </div>
      )}
    </div>
  )
}
