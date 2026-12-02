import { useCallback, useState } from 'react'
import { ReactFlowProvider } from '@xyflow/react'
import App from './App'
import ProjectsMenu from './components/ProjectsMenu'
import { createProject, deleteProject, duplicateProject, loadIndex, switchProject, touchProject, type NewProjectKind } from './state/projects'
import { useIsMobile } from './lib/useIsMobile'
import type { Project } from './types'

/** Owns the project list; remounts the builder for each project so state never leaks between them. */
export default function Root() {
  const [index, setIndex] = useState(loadIndex)
  const [startWithAI, setStartWithAI] = useState<string | null>(null)
  const isMobile = useIsMobile()
  const activeId = index.activeId

  const onSaved = useCallback((p: Project) => setIndex((ix) => touchProject(ix, ix.activeId, p.appName)), [])

  const menu = (
    <ProjectsMenu
      projects={index.list}
      activeId={activeId}
      compact={isMobile}
      onOpen={(id) => setIndex(switchProject(index, id))}
      onCreate={(kind: NewProjectKind, name: string) => {
        const next = createProject(index, kind, name)
        setStartWithAI(kind === 'describe' ? next.activeId : null)
        setIndex(next)
      }}
      onDuplicate={(id) => setIndex(duplicateProject(index, id))}
      onDelete={(id) => setIndex(deleteProject(index, id))}
    />
  )

  return (
    <ReactFlowProvider key={activeId}>
      <App projectId={activeId} projectsMenu={menu} onSaved={onSaved} startWithAI={startWithAI === activeId} />
    </ReactFlowProvider>
  )
}
