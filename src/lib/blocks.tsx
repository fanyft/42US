import {
  FileText,
  Sparkles,
  Download,
  Plug,
  AppWindow,
  GitFork,
  type LucideIcon,
} from 'lucide-react'
import type { BlockType } from '../types'

export interface FieldDef {
  key: string
  label: string
  placeholder: string
  rows?: number
  options?: string[]
}

export interface BlockDef {
  type: BlockType
  label: string
  short: string
  icon: LucideIcon
  color: string
  tint: string
  instructionsLabel: string
  instructionsPlaceholder: string
  fields: FieldDef[]
  defaultName: string
}

export const BLOCKS: Record<BlockType, BlockDef> = {
  document: {
    type: 'document',
    label: 'Document',
    short: 'Files or data coming in',
    icon: FileText,
    color: '#2563eb',
    tint: '#eff6ff',
    instructionsLabel: 'What comes in?',
    instructionsPlaceholder: 'e.g. The user uploads one or more PDF financial statements.',
    defaultName: 'New Document',
    fields: [
      { key: 'example', label: 'Example document or data', placeholder: 'e.g. A 40-page draft annual report in PDF', rows: 2 },
      { key: 'notes', label: 'Notes', placeholder: 'Anything else to keep in mind', rows: 2 },
    ],
  },
  process: {
    type: 'process',
    label: 'Process',
    short: 'What the app should do',
    icon: Sparkles,
    color: '#7c3aed',
    tint: '#f5f3ff',
    instructionsLabel: 'What should happen?',
    instructionsPlaceholder: 'e.g. Extract the vendor, invoice date, amount and PO number.',
    defaultName: 'New Process',
    fields: [
      { key: 'uses', label: 'Information it uses', placeholder: 'e.g. The uploaded statements and prior-year figures', rows: 2 },
      { key: 'produces', label: 'What it produces, in your words', placeholder: 'e.g. A list of issues with page, amount and explanation', rows: 2 },
      { key: 'notes', label: 'Notes', placeholder: 'Anything else to keep in mind', rows: 2 },
    ],
  },
  output: {
    type: 'output',
    label: 'Output',
    short: 'A file or result produced',
    icon: Download,
    color: '#059669',
    tint: '#ecfdf5',
    instructionsLabel: 'Describe the output',
    instructionsPlaceholder: 'e.g. Generate an Excel workbook with the extracted information.',
    defaultName: 'New Output',
    fields: [
      { key: 'format', label: 'Format', placeholder: '', options: ['PDF', 'Word', 'Excel', 'CSV', 'HTML', 'Other'] },
      { key: 'template', label: 'Template to follow', placeholder: 'Name of a template attached in the AI assistant (optional)' },
      { key: 'notes', label: 'Notes', placeholder: 'Anything else to keep in mind', rows: 2 },
    ],
  },
  connector: {
    type: 'connector',
    label: 'Connector',
    short: 'Another app, tool or service',
    icon: Plug,
    color: '#d97706',
    tint: '#fffbeb',
    instructionsLabel: 'How should it connect?',
    instructionsPlaceholder: 'e.g. Pull Excel files from a selected SharePoint folder.',
    defaultName: 'New Connector',
    fields: [
      { key: 'tool', label: 'Tool or application', placeholder: 'e.g. SharePoint, Outlook, DocuSign' },
      { key: 'details', label: 'What is pulled or pushed', placeholder: 'e.g. The final PDF report and a short summary', rows: 2 },
      { key: 'notes', label: 'Notes', placeholder: 'Anything else to keep in mind', rows: 2 },
    ],
  },
  ui: {
    type: 'ui',
    label: 'UI / Page',
    short: 'A page or screen people see',
    icon: AppWindow,
    color: '#db2777',
    tint: '#fdf2f8',
    instructionsLabel: 'What should appear on the page?',
    instructionsPlaceholder: 'e.g. Show all exceptions in a table and let the user approve or dismiss each one.',
    defaultName: 'New Page',
    fields: [
      { key: 'displays', label: 'Information shown', placeholder: 'e.g. Document name, status, number of issues', rows: 2 },
      { key: 'actions', label: 'What users can do, in your words', placeholder: 'e.g. Approve, dismiss, add a comment', rows: 2 },
      { key: 'design', label: 'Design instructions', placeholder: 'e.g. Put the document on the left and findings on the right', rows: 2 },
    ],
  },
  decision: {
    type: 'decision',
    label: 'Decision',
    short: 'A branch or condition',
    icon: GitFork,
    color: '#0891b2',
    tint: '#ecfeff',
    instructionsLabel: 'What is the condition?',
    instructionsPlaceholder: 'e.g. If exceptions are found, send to review. Otherwise create the final report.',
    defaultName: 'New Decision',
    fields: [
      { key: 'paths', label: 'Possible paths', placeholder: 'e.g. Yes → Review page; No → Final report', rows: 3 },
      { key: 'notes', label: 'Notes', placeholder: 'Anything else to keep in mind', rows: 2 },
    ],
  },
}

export const BLOCK_ORDER: BlockType[] = ['document', 'process', 'ui', 'output', 'connector', 'decision']

export const blockBadge = (type: BlockType, fields: Record<string, string>): string | undefined => {
  if (type === 'output') return fields.format || undefined
  if (type === 'connector') return fields.tool || undefined
  return undefined
}
