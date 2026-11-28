/**
 * Root component of the web version: the single screen of the tool, framed by the header and the footer
 * shared with the website and the other tools. Inside `main`: the presentation, the workspace and the links.
 *
 * The panes wait for the stages that fill them: reading the controllers, designing the endpoints and writing
 * the HTTP layer (local-data ROADMAP, phases 2 to 4).
 */
import type { ReactNode } from 'react'
import { Pane } from './components/common/Pane.tsx'
import { AppFooter } from './components/layout/AppFooter.tsx'
import { AppHeader } from './components/layout/AppHeader.tsx'
import { IntroPanel } from './components/layout/IntroPanel.tsx'
import { LinksPanel } from './components/layout/LinksPanel.tsx'
import { Workspace } from './components/layout/Workspace.tsx'
import { WORKSPACE_PARTS, type WorkspacePart } from './app/workspaceParts.ts'
import { useI18n } from './i18n/useI18n.ts'
import './App.css'

export default function App() {
  const { t } = useI18n()
  const panes = Object.fromEntries(
    WORKSPACE_PARTS.map((part) => [
      part,
      <Pane key={part} title={t.workspaceParts[part]}>
        <p className="pane-empty">{t.emptyParts[part]}</p>
      </Pane>,
    ]),
  ) as Record<WorkspacePart, ReactNode>

  return (
    <div className="app">
      <AppHeader />
      <main className="app__main">
        <IntroPanel />
        <Workspace panes={panes} />
        <LinksPanel />
      </main>
      <AppFooter />
    </div>
  )
}
