import { createContext, useContext } from 'react'
import type { Skill } from '../lib/skills'

/** Skill actions the builder's panels share (provided by App). */
export interface SkillsApi {
  library: Skill[]
  /** Claude is connected (drafting, refining and testing need it) */
  canAI: boolean
  /** Something long is happening (e.g. Claude drafting a skill from a document) */
  busy: string | null
  open: (skillId: string, tab?: SkillTab) => void
  create: () => void
  importFile: (file: File) => void
  fromDocument: (file: File) => void
  attach: (blockId: string, skillId: string) => void
  detach: (blockId: string, skillId: string) => void
  /** Move a block to the skill's latest version */
  updatePin: (blockId: string, skillId: string) => void
  saveBlockAsSkill: (blockId: string) => void
}

export type SkillTab = 'edit' | 'versions' | 'test' | 'refine' | 'usage'

export const SkillsContext = createContext<SkillsApi | null>(null)
export const useSkills = () => useContext(SkillsContext)
/** Drag-and-drop type for dragging a skill onto a block */
export const SKILL_DND = 'application/flowbuild-skill'
