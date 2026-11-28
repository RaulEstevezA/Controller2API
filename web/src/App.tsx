/**
 * Root component of the web version: the single screen of the tool, framed by the header and the footer
 * shared with the website and the other tools. Inside `main`: the presentation, the workspace and the links.
 *
 * The Endpoints and Project panes wait for the stages that fill them: designing the endpoints and writing the
 * HTTP layer (local-data ROADMAP, phases 3 and 4).
 */
import { useDeferredValue, useMemo, useState } from 'react'
import { EMPTY_INPUT, readControllers, type ControllerInput } from './app/controllerInput.ts'
import { Pane } from './components/common/Pane.tsx'
import { ControllersPane } from './components/controllers/ControllersPane.tsx'
import { AppFooter } from './components/layout/AppFooter.tsx'
import { AppHeader } from './components/layout/AppHeader.tsx'
import { IntroPanel } from './components/layout/IntroPanel.tsx'
import { LinksPanel } from './components/layout/LinksPanel.tsx'
import { Workspace } from './components/layout/Workspace.tsx'
import { exampleOf, type ExampleId } from './examples/index.ts'
import { useI18n } from './i18n/useI18n.ts'
import './App.css'

export default function App() {
  const { t } = useI18n()
  // The input stays in memory only: it may be private code (personal_web_style UX_GUIDE.md)
  const [input, setInput] = useState<ControllerInput>(EMPTY_INPUT)
  // Reading waits a frame so typing in a large text stays fluid
  const deferred = useDeferredValue(input)
  const read = useMemo(() => readControllers(deferred), [deferred])

  /** A new input; emptying the code forgets who handed it over. */
  function changeInput(next: ControllerInput) {
    setInput(next.text.trim() === '' ? { ...next, receivedFrom: undefined } : next)
  }

  function loadExample(id: ExampleId) {
    const example = exampleOf(id)
    // Replacing the user's own code needs their consent (personal_web_style components/modals.md)
    if (input.text.trim() !== '' && input.text !== example.text && !window.confirm(t.confirmReplace)) return
    setInput({ text: example.text, language: example.language, contract: example.contract ?? '' })
  }

  return (
    <div className="app">
      <AppHeader />
      <main className="app__main">
        <IntroPanel onExample={loadExample} />
        <Workspace
          counts={{ endpoints: read.state === 'read' ? (read.analysis?.pending ?? 0) : 0 }}
          errors={{ controllers: read.state === 'read' && !read.result.ok }}
          panes={{
            controllers: <ControllersPane input={input} read={read} onChange={changeInput} />,
            endpoints: (
              <Pane title={t.workspaceParts.endpoints}>
                <p className="pane-empty">{t.emptyParts.endpoints}</p>
              </Pane>
            ),
            project: (
              <Pane title={t.workspaceParts.project}>
                <p className="pane-empty">{t.emptyParts.project}</p>
              </Pane>
            ),
          }}
        />
        <LinksPanel />
      </main>
      <AppFooter />
    </div>
  )
}
