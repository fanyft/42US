import type { AppEdge, AppNode, BlockData, BlockType, Project } from '../types'
import { BLOCKS } from './blocks'
import { uid } from './id'

export const NODE_W = 248
export const NODE_H = 132
export const COL_GAP = 296
export const ROW_GAP = 180

export function makeBlockData(type: BlockType, partial: Partial<BlockData> = {}): BlockData {
  const fields: Record<string, string> = {}
  for (const f of BLOCKS[type].fields) fields[f.key] = ''
  return {
    type,
    name: partial.name ?? BLOCKS[type].defaultName,
    instructions: partial.instructions ?? '',
    considerations: partial.considerations ?? '',
    fields: { ...fields, ...(partial.fields ?? {}) },
    ...(partial.spec ? { spec: partial.spec } : {}),
  }
}

export const edgeDefaults = {
  type: 'smoothstep' as const,
}

export function makeEdge(source: string, target: string, label?: string, sourceHandle = 'r', targetHandle = 'l'): AppEdge {
  return {
    id: uid('e'),
    source,
    target,
    sourceHandle,
    targetHandle,
    label,
    ...edgeDefaults,
  }
}

export const SAMPLE_INSTRUCTIONS =
  'Create a professional application for an audit team to review draft financial statements. Users should upload a PDF, run an AI-assisted review, inspect the identified exceptions, and generate an annotated PDF.'

export function sampleProject(): Project {
  const y = 140
  const x0 = 40
  const ids = ['s_doc', 's_proc', 's_ui', 's_out']
  const nodes: AppNode[] = [
    {
      id: 'h_main',
      type: 'heading',
      position: { x: x0, y: y - 74 },
      data: { text: 'Financial statement review' },
    },
    {
      id: ids[0],
      type: 'block',
      position: { x: x0, y },
      data: makeBlockData('document', {
        name: 'Upload Financial Statements',
        instructions: 'Allow the user to upload draft financial statements in PDF format.',
        fields: { example: 'A draft annual report (balance sheet, income statement, cash flows and notes).' },
      }),
    },
    {
      id: ids[1],
      type: 'block',
      position: { x: x0 + COL_GAP, y },
      data: makeBlockData('process', {
        name: 'Review Financial Statements',
        instructions:
          'Proof and foot the financial statements. Check calculations, internal consistency, dates, note references, and whether amounts in the notes agree to the face statements. Identify potential errors and review comments.',
        fields: { produces: 'A list of potential errors and review comments, each with its page and location.' },
      }),
    },
    {
      id: ids[2],
      type: 'block',
      position: { x: x0 + COL_GAP * 2, y },
      data: makeBlockData('ui', {
        name: 'Review Results',
        instructions:
          'Display the original financial statements next to a list of identified issues. Allow the user to approve, dismiss, or edit each issue.',
        fields: { actions: 'Approve, dismiss or edit each issue' },
      }),
    },
    {
      id: ids[3],
      type: 'block',
      position: { x: x0 + COL_GAP * 3, y },
      data: makeBlockData('output', {
        name: 'Annotated Financial Statements',
        instructions: 'Generate an annotated PDF containing the approved proof marks and review comments.',
        fields: { format: 'PDF' },
      }),
    },
  ]
  const edges: AppEdge[] = [
    { ...makeEdge(ids[0], ids[1]), id: 'se1' },
    { ...makeEdge(ids[1], ids[2]), id: 'se2' },
    { ...makeEdge(ids[2], ids[3]), id: 'se3' },
  ]
  return {
    appName: 'Financial Statement Review Tool',
    appInstructions: SAMPLE_INSTRUCTIONS,
    nodes,
    edges,
  }
}

export function blankProject(): Project {
  return { appName: 'Untitled App', appInstructions: '', nodes: [], edges: [] }
}
