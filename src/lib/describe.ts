import type { AIAction } from '../ai/types'
import type { Project } from '../types'
import { isBlock } from '../types'
import { BLOCKS } from './blocks'

export type ChangeTone = 'add' | 'update' | 'remove' | 'link' | 'unlink' | 'layout' | 'app'

export interface ChangeLine {
  tone: ChangeTone
  text: string
  color?: string
}

export function describeActions(actions: AIAction[], project: Project): ChangeLine[] {
  const names = new Map<string, string>()
  project.nodes.forEach((n) => names.set(n.id, isBlock(n) ? n.data.name : n.data.text))
  actions.forEach((a) => {
    if (a.kind === 'addBlock') names.set(a.ref, a.block.name)
    if (a.kind === 'duplicateBlock') names.set(a.ref, `${names.get(a.id) ?? 'block'} (copy)`)
  })
  const nm = (id: string) => names.get(id) ?? 'block'
  const lines: ChangeLine[] = []
  for (const a of actions) {
    switch (a.kind) {
      case 'addBlock':
        lines.push({ tone: 'add', text: `${BLOCKS[a.block.type].label}: ${a.block.name}`, color: BLOCKS[a.block.type].color })
        break
      case 'duplicateBlock':
        lines.push({ tone: 'add', text: `Copy of ${nm(a.id)}` })
        break
      case 'updateBlock': {
        const what = [
          a.changes.name !== undefined && 'name',
          a.changes.instructions !== undefined && 'instructions',
          a.changes.considerations !== undefined && 'considerations',
          a.changes.fields && Object.keys(a.changes.fields).join(', '),
        ]
          .filter(Boolean)
          .join(', ')
        lines.push({ tone: 'update', text: `${nm(a.id)}${what ? ` — ${what}` : ''}` })
        break
      }
      case 'deleteBlock':
        lines.push({ tone: 'remove', text: nm(a.id) })
        break
      case 'connect':
        lines.push({ tone: 'link', text: `${nm(a.source)} → ${nm(a.target)}${a.label ? ` (${a.label})` : ''}` })
        break
      case 'disconnect':
        lines.push({ tone: 'unlink', text: `${nm(a.source)} ⇢ ${nm(a.target)}` })
        break
      case 'addHeading':
        lines.push({ tone: 'add', text: `Workflow label: ${a.text}` })
        break
      case 'rearrange':
        lines.push({ tone: 'layout', text: `Tidy layout of ${a.ids.length} blocks` })
        break
      case 'updateAppInstructions':
        lines.push({ tone: 'app', text: `App instructions — ${a.mode === 'append' ? 'add' : 'rewrite'}: “${a.text.slice(0, 90)}${a.text.length > 90 ? '…' : ''}”` })
        break
      case 'renameApp':
        lines.push({ tone: 'app', text: `Rename app to “${a.name}”` })
        break
    }
  }
  return lines
}
