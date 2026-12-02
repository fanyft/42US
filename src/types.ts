import type { Edge, Node } from '@xyflow/react'

export type BlockType = 'document' | 'process' | 'output' | 'connector' | 'ui' | 'decision'

export type AiMark = 'add' | 'update' | 'delete'

export interface BlockData {
  [key: string]: unknown
  type: BlockType
  name: string
  instructions: string
  considerations?: string
  /** Block-specific natural-language fields (see lib/blocks.ts) */
  fields: Record<string, string>
  /** Transient marker used while previewing AI proposals */
  aiMark?: AiMark
}

export interface HeadingData {
  [key: string]: unknown
  text: string
  aiMark?: AiMark
}

export type BlockNode = Node<BlockData, 'block'>
export type HeadingNode = Node<HeadingData, 'heading'>
export type AppNode = BlockNode | HeadingNode
export type AppEdge = Edge<{ aiMark?: AiMark }>

export interface ProjectTemplate {
  id: string
  name: string
  /** Extracted text of the file (sheets, cells, formulas / headings, tables) */
  text: string
  addedAt: number
}

export interface Project {
  appName: string
  appInstructions: string
  nodes: AppNode[]
  edges: AppEdge[]
  /** Templates uploaded through the AI assistant */
  templates?: ProjectTemplate[]
}

export const isBlock = (n: AppNode): n is BlockNode => n.type === 'block'
export const isHeading = (n: AppNode): n is HeadingNode => n.type === 'heading'
