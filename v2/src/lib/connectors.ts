import type { ToolUse } from '../model'
import type { PageTool } from './claude'

/**
 * Connectors: the viewer's claude.ai connectors, reached through the host's `mcp`
 * capability. Flowbuild declares which connector tools it may call when it is
 * published (DECLARED); any block can then use them. Adding a new outside app
 * means adding it here and publishing Flowbuild again; no block knows about any
 * particular app.
 */

export interface Declared extends ToolUse {
  /** What the tool is for, in a few words, for the builder */
  purpose: string
  /** The tool's input, used only if the connector can't describe itself */
  schema?: Record<string, unknown>
}

const str = { type: 'string' }
const strs = { type: 'array', items: str }

export const DECLARED: Declared[] = [
  { server: 'Parallel Search', tool: 'web_search', purpose: 'search the web; results come with excerpts and their URLs', schema: { type: 'object', properties: { objective: str, search_queries: strs }, required: ['objective', 'search_queries'] } },
  { server: 'Parallel Search', tool: 'web_fetch', purpose: 'read specific web pages (by URL) for one objective', schema: { type: 'object', properties: { urls: strs, objective: str }, required: ['urls'] } },
  { server: 'Parallel Search', tool: 'web_research', purpose: 'research one question on the web and get a cited answer (slower, deeper)', schema: { type: 'object', properties: { input: str }, required: ['input'] } },
]

/** Long tool results shortened evenly: every item kept, each long passage clipped */
export function shorten(v: unknown, budget = 15000): string {
  const whole = typeof v === 'string' ? v : JSON.stringify(v)
  if (whole.length <= budget || typeof v === 'string') return whole.length <= budget ? whole : whole.slice(0, budget) + '…(cut)'
  for (const max of [4000, 2000, 1000, 500, 250]) {
    const clip = (x: unknown): unknown => typeof x === 'string' ? (x.length > max ? x.slice(0, max) + '…' : x) : Array.isArray(x) ? x.map(clip) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, y]) => [k, clip(y)])) : x
    const s = JSON.stringify(clip(v))
    if (s.length <= budget) return s
  }
  return whole.slice(0, budget) + '…(cut)'
}

type CallResult = { payload?: unknown; content?: { type: string; text?: string }[] }
type Mcp = {
  listTools: (server?: string) => Promise<{ servers: { server: string; authStatus: string; tools: { name: string; description: string }[] }[] }>
  describeTool: (server: string, tool: string) => Promise<{ name: string; description: string; inputSchema: unknown }>
  callTool: (server: string, tool: string, input?: unknown, opts?: unknown) => Promise<CallResult>
}
type Permissions = { request: (names: string[]) => Promise<Record<string, string>>; state: (n: string) => Promise<string> }

const host = () => (window as unknown as { claude?: { use?: (n: string) => Promise<unknown> } }).claude

let mcpPromise: Promise<Mcp | null> | undefined
export function getMcp(): Promise<Mcp | null> {
  mcpPromise ??= (async () => {
    const h = host()
    if (!h?.use) return null
    try { return ((await h.use('mcp')) as Mcp | null) ?? null } catch { return null }
  })()
  return mcpPromise
}

export interface ConnectorState {
  server: string
  status: 'connected' | 'not-connected' | 'unknown' | 'unavailable'
  tools: Declared[]
}

/** Which declared connectors this viewer has */
export async function connectorStates(): Promise<ConnectorState[]> {
  const servers = [...new Set(DECLARED.map((d) => d.server))]
  const mcp = await getMcp()
  let listed: { server: string; authStatus: string }[] = []
  if (mcp) {
    try { listed = (await mcp.listTools()).servers } catch { /* none */ }
  }
  return servers.map((server) => {
    const l = listed.find((s) => s.server === server)
    return {
      server,
      status: !mcp ? 'unavailable' : !l ? 'not-connected' : l.authStatus === 'connected' ? 'connected' : 'unknown',
      tools: DECLARED.filter((d) => d.server === server),
    }
  })
}

export class ConnectorError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

function connectorMessage(server: string, code: string): string {
  switch (code) {
    case 'server_not_connected':
    case 'server_not_found':
      return `${server} isn’t connected. Add it in claude.ai under Settings → Connectors, then try again.`
    case 'needs_reauth':
      return `${server} needs you to sign in again (claude.ai → Settings → Connectors).`
    case 'not_granted':
    case 'not_in_manifest':
      return `${server} wasn’t allowed for this page. Allow it from the artifact’s Permissions menu.`
    case 'blocked_by_policy':
      return `Your organization doesn’t allow ${server} here.`
    case 'selection_required':
      return `Choose which ${server} account to use, then try again.`
    case 'rate_limited':
      return `${server} is busy. Try again shortly.`
    default:
      return `${server} didn’t answer (${code}).`
  }
}

const toolName = (u: ToolUse) => `${u.server.replace(/[^A-Za-z0-9]+/g, '_')}__${u.tool.replace(/[^A-Za-z0-9_-]+/g, '_')}`.slice(0, 128)

export async function callConnector(u: ToolUse, input: unknown): Promise<unknown> {
  const mcp = await getMcp()
  if (!mcp) throw new ConnectorError('unavailable', 'Connectors aren’t available in this view.')
  try {
    const r = await mcp.callTool(u.server, u.tool, input ?? {}, { cache: false })
    if (r.payload !== undefined) return r.payload
    return (r.content ?? []).map((c) => c.text ?? '').join('\n')
  } catch (e) {
    const code = (e as { code?: string })?.code ?? 'upstream_error'
    throw new ConnectorError(code, code === 'tool_error' ? `${u.server} reported an error: ${(e as Error)?.message ?? ''}` : connectorMessage(u.server, code))
  }
}

/** Connector tools handed to Claude for one step */
export async function connectorTools(uses: ToolUse[], onCall?: (u: ToolUse, input: unknown) => void): Promise<PageTool[]> {
  const mcp = await getMcp()
  if (!mcp || !uses.length) return []
  const perms = (await host()?.use?.('permissions').catch(() => null)) as Permissions | null
  const servers = [...new Set(uses.map((u) => u.server))]
  if (perms) await perms.request(servers.map((s) => `mcp:${s}`)).catch(() => null)
  const out: PageTool[] = []
  for (const u of uses) {
    const known = DECLARED.find((d) => d.server === u.server && d.tool === u.tool)
    let description = known?.purpose ?? u.tool
    let inputSchema: Record<string, unknown> | undefined
    try {
      const d = await mcp.describeTool(u.server, u.tool)
      description = d.description || description
      if (d.inputSchema && typeof d.inputSchema === 'object' && JSON.stringify(d.inputSchema).length < 4000) inputSchema = d.inputSchema as Record<string, unknown>
    } catch { /* no schema: Claude works from the description */ }
    out.push({
      name: toolName(u),
      description: `${u.server}: ${description}`.slice(0, 1000),
      inputSchema: inputSchema ?? known?.schema ?? { type: 'object', properties: { query: { type: 'string' } } },
      execute: async (input) => {
        onCall?.(u, input)
        try {
          let r = await callConnector(u, input)
          if (typeof r === 'string' && /^\s*[[{]/.test(r)) try { r = JSON.parse(r) } catch { /* plain text */ }
          return shorten(r)
        } catch (e) {
          return `Error: ${(e as Error).message}`
        }
      },
    })
  }
  return out
}
