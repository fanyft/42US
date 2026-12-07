/**
 * Asking Claude from the page, on the viewer's own Claude account (the host's
 * `sample` capability). Every call is self-contained: instructions, data and the
 * answer's format all go in the prompt.
 */

export type Tier = 'quick' | 'default' | 'complex'

export interface PageTool {
  name: string
  description: string
  inputSchema?: Record<string, unknown>
  execute: (input: Record<string, unknown>) => Promise<unknown> | unknown
}

export interface AskOptions {
  tier?: Tier
  tools?: PageTool[]
  signal?: AbortSignal
  onText?: (text: string) => void
}

type SampleFn = {
  (input: string, opts?: Record<string, unknown>): Promise<{ text: string; truncated?: boolean }>
  json: <T>(input: string, opts?: Record<string, unknown>) => Promise<T>
}

export class ClaudeError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

const MESSAGES: Record<string, string> = {
  not_granted: 'Claude wasn’t allowed for this page. Allow it from the artifact’s Permissions menu.',
  sampling_disabled: 'Claude isn’t enabled for this account.',
  rate_limited: 'Claude is busy or a usage limit was reached. Try again in a little while.',
  invalid_json: 'Claude’s answer couldn’t be read. Try again.',
  prompt_too_large: 'Too much text to send to Claude in one go.',
  refused: 'Claude declined this request.',
  cancelled: 'Stopped.',
  tools_unavailable: 'Claude can’t use tools in this view.',
  unavailable: 'Claude isn’t available in this view.',
}

let samplePromise: Promise<SampleFn | null> | undefined
export function getSample(): Promise<SampleFn | null> {
  samplePromise ??= (async () => {
    const host = (window as unknown as { claude?: { use?: (n: string) => Promise<unknown> } }).claude
    if (!host?.use) return null
    try {
      return ((await host.use('sample')) as SampleFn | null) ?? null
    } catch {
      return null
    }
  })()
  return samplePromise
}

function options(o: AskOptions = {}): Record<string, unknown> {
  const tier = o.tier ?? 'default'
  const out: Record<string, unknown> = { modelTier: tier, cache: false }
  if (tier !== 'quick') out.effort = 'high'
  if (o.signal) out.signal = o.signal
  if (o.onText) out.onText = ({ text }: { text: string }) => o.onText!(text)
  if (o.tools?.length) {
    delete out.cache
    out.tools = o.tools.map((t) => ({
      name: t.name,
      description: t.description.slice(0, 1000),
      ...(t.inputSchema ? { inputSchema: t.inputSchema } : {}),
      execute: async (input: Record<string, unknown>) => {
        const r = await t.execute(input ?? {})
        return typeof r === 'string' ? r : JSON.stringify(r)
      },
    }))
  }
  return out
}

function wrapError(e: unknown): ClaudeError {
  if (e instanceof ClaudeError) return e
  const code = (e as { code?: string })?.code ?? 'upstream_error'
  return new ClaudeError(code, MESSAGES[code] ?? `Claude couldn’t be reached (${(e as Error)?.message ?? code}).`)
}

export async function askJson<T>(prompt: string, o?: AskOptions): Promise<T> {
  const sample = await getSample()
  if (!sample) throw new ClaudeError('unavailable', MESSAGES.unavailable)
  try {
    return await sample.json<T>(prompt, options(o))
  } catch (e) {
    throw wrapError(e)
  }
}

export async function askText(prompt: string, o?: AskOptions): Promise<string> {
  const sample = await getSample()
  if (!sample) throw new ClaudeError('unavailable', MESSAGES.unavailable)
  try {
    return (await sample(prompt, options(o))).text
  } catch (e) {
    throw wrapError(e)
  }
}

/** Runs async jobs a few at a time (the host allows a couple of Claude calls at once) */
export async function pool<T, R>(items: T[], n: number, fn: (t: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i], i)
    }
  }))
  return out
}
