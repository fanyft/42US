import type { Project } from '../types'
import vouching from './examples/invoice-vouching.json'

/**
 * Example projects that ship with Flowbuild. Each is an ordinary project made in
 * Flowbuild: everything its app does is defined on its flowchart's blocks. Each is
 * stored as Flowbuild saved it: the flowchart, the app as built, Claude's brief and
 * the app's last run on Claude's sample files.
 */
export interface Example {
  /** Stable id: an example is added once, and not again after the user deletes it */
  key: string
  project: Project
  build?: unknown
  knowledge?: unknown
  appState?: unknown
}

export const EXAMPLES: Example[] = [{ key: 'invoice-vouching-v1', ...(vouching as unknown as Omit<Example, 'key'>) }]
