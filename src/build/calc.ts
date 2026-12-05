/**
 * Exact arithmetic for workflow steps. Claude writes each key calculation as a
 * formula ("91515.23 + 22000 - 8420", "sum(1200.50, 300, -45.25)"); the app works
 * it out here instead of trusting Claude's mental arithmetic.
 *
 * Grammar: numbers (thousands separators and $£€ ignored, 5% = 0.05), + - * / and
 * parentheses, and the functions sum, total, min, max, abs, avg, round(x, places).
 * Arguments are separated by ", " (comma and space).
 */

type Tok = { t: 'num'; v: number } | { t: 'op'; v: string } | { t: 'id'; v: string }

/** Removes thousands separators ("1,234,567.89" → "1234567.89"); a comma followed by a space separates arguments. */
const stripThousands = (s: string) => {
  let prev = ''
  let cur = s
  while (prev !== cur) {
    prev = cur
    cur = cur.replace(/(\d),(\d{3})(?![\d])/g, '$1$2')
  }
  return cur
}

function tokenize(src: string): Tok[] {
  const s = stripThousands(src.replace(/[$£€]/g, ''))
  const out: Tok[] = []
  let i = 0
  while (i < s.length) {
    const c = s[i]
    if (/\s/.test(c)) {
      i++
      continue
    }
    const num = s.slice(i).match(/^(\d+(?:\.\d+)?|\.\d+)%?/)
    if (num) {
      const pct = num[0].endsWith('%')
      const v = Number(num[1])
      out.push({ t: 'num', v: pct ? v / 100 : v })
      i += num[0].length
      continue
    }
    const id = s.slice(i).match(/^[A-Za-z_]+/)
    if (id) {
      out.push({ t: 'id', v: id[0].toLowerCase() })
      i += id[0].length
      continue
    }
    if ('+-*/(),'.includes(c)) {
      out.push({ t: 'op', v: c })
      i++
      continue
    }
    throw new Error(`Unexpected "${c}"`)
  }
  return out
}

const FN: Record<string, (a: number[]) => number> = {
  sum: (a) => a.reduce((x, y) => x + y, 0),
  total: (a) => a.reduce((x, y) => x + y, 0),
  min: (a) => Math.min(...a),
  max: (a) => Math.max(...a),
  abs: (a) => Math.abs(a[0]),
  avg: (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0),
  average: (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0),
  round: (a) => {
    const p = Math.pow(10, a[1] ?? 2)
    return Math.round(a[0] * p) / p
  },
}

/** Evaluates a formula exactly (to 1e-9, then rounded to 6 places). Throws on anything else. */
export function evaluate(formula: string): number {
  const toks = tokenize(formula)
  let p = 0
  const peek = () => toks[p]
  const take = () => toks[p++]
  const isOp = (v: string) => peek()?.t === 'op' && peek()!.v === v
  const expr = (): number => {
    let v = term()
    while (isOp('+') || isOp('-')) v = take().v === '+' ? v + term() : v - term()
    return v
  }
  const term = (): number => {
    let v = unary()
    while (isOp('*') || isOp('/')) {
      const op = take().v
      const r = unary()
      if (op === '/' && r === 0) throw new Error('Division by zero')
      v = op === '*' ? v * r : v / r
    }
    return v
  }
  const unary = (): number => {
    if (isOp('-')) {
      take()
      return -unary()
    }
    if (isOp('+')) {
      take()
      return unary()
    }
    return atom()
  }
  const atom = (): number => {
    const t = take()
    if (!t) throw new Error('Formula ends too early')
    if (t.t === 'num') return t.v
    if (t.t === 'op' && t.v === '(') {
      const v = expr()
      if (!isOp(')')) throw new Error('Missing )')
      take()
      return v
    }
    if (t.t === 'id') {
      const f = FN[t.v]
      if (!f || !isOp('(')) throw new Error(`Unknown "${t.v}"`)
      take()
      const args: number[] = []
      if (!isOp(')')) {
        args.push(expr())
        while (isOp(',')) {
          take()
          args.push(expr())
        }
      }
      if (!isOp(')')) throw new Error('Missing )')
      take()
      return f(args)
    }
    throw new Error(`Unexpected "${t.v}"`)
  }
  const v = expr()
  if (p < toks.length) throw new Error(`Unexpected "${toks[p].v}"`)
  if (!Number.isFinite(v)) throw new Error('Not a finite number')
  return Math.round(v * 1e6) / 1e6
}

/** Parses a figure Claude wrote ("91,515.23", "(1,000.00)", "$45") to a number, if it is one. */
export function toNumber(s: string): number | undefined {
  const t = s.trim().replace(/[$£€\s]/g, '')
  const m = t.match(/^(-|\+)?(\()?([\d,]*\.?\d+)(\))?$/)
  if (!m || !!m[2] !== !!m[4]) return undefined
  const v = Number(stripThousands(m[3]).replace(/,/g, ''))
  if (Number.isNaN(v)) return undefined
  return m[1] === '-' || m[2] ? -v : v
}

/** Formats a computed amount the way figures are shown ("91515.23"). */
export const formatAmount = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(Math.abs(v * 100 - Math.round(v * 100)) < 1e-6 ? 2 : 4).replace(/0+$/, '').replace(/\.$/, ''))

export interface Calculation {
  label: string
  formula: string
  /** Figure key this calculation sets, if any */
  figure?: string
  /** What Claude said the answer was */
  claimed?: string
  /** What the app computed */
  result?: number
  error?: string
  /** Claude's answer disagreed with the exact result */
  mismatch?: boolean
}

/** Works out each calculation exactly and flags where Claude's own answer was off. */
export function runCalculations(raw: unknown): Calculation[] {
  const list = Array.isArray(raw) ? raw : []
  return list
    .filter((c): c is Record<string, unknown> => !!c && typeof c === 'object' && typeof (c as { formula?: unknown }).formula === 'string')
    .slice(0, 40)
    .map((c) => {
      const calc: Calculation = { label: String(c.label ?? c.formula), formula: String(c.formula), figure: typeof c.figure === 'string' && c.figure ? c.figure : undefined, claimed: c.result !== undefined && c.result !== null ? String(c.result) : undefined }
      try {
        calc.result = evaluate(calc.formula)
        const claimed = calc.claimed !== undefined ? toNumber(calc.claimed) : undefined
        if (claimed !== undefined && Math.abs(claimed - calc.result) > 0.005) calc.mismatch = true
      } catch (e) {
        calc.error = (e as Error).message
      }
      return calc
    })
}
