/**
 * Root component of the web version: the single screen of the tool, framed by the header and the footer
 * shared with the website and the other tools. Inside `main`: the presentation, the workspace and the links.
 *
 * The Project pane waits for the stage that fills it: writing the HTTP layer (local-data ROADMAP, phase 4).
 */
import { useDeferredValue, useMemo, useState } from 'react'
import { designInputOf, EMPTY_INPUT, readControllers, type ControllerInput } from './app/controllerInput.ts'
import { Pane } from './components/common/Pane.tsx'
import { ControllersPane } from './components/controllers/ControllersPane.tsx'
import { EndpointsPane } from './components/endpoints/EndpointsPane.tsx'
import { buildDesign, editEndpoint, editResource, NO_EDITS, type DesignEdits } from './core/design/design.ts'
import { checkDesign } from './core/design/validate.ts'
import { useHistory } from './hooks/useHistory.ts'
import { useUndoShortcuts } from './hooks/useUndoShortcuts.ts'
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
  // The user's edits of the design, with undo and redo; the design is the proposal with them applied
  const edits = useHistory<DesignEdits>(NO_EDITS)
  useUndoShortcuts(edits)
  const design = useMemo(() => {
    const input = designInputOf(read)
    return input ? buildDesign(input, edits.present) : null
  }, [read, edits.present])
  const problems = useMemo(() => (design ? checkDesign(design) : []), [design])
  const errors = problems.filter((problem) => problem.severity === 'error').length

  /** A new input; emptying the code starts over, as the edits belonged to the old code, and forgets who handed it over. */
  function changeInput(next: ControllerInput) {
    if (next.text.trim() === '') {
      edits.reset(NO_EDITS)
      setInput({ ...next, receivedFrom: undefined })
      return
    }
    setInput(next)
  }

  function loadExample(id: ExampleId) {
    const example = exampleOf(id)
    // Replacing the user's own code needs their consent (personal_web_style components/modals.md)
    if (input.text.trim() !== '' && input.text !== example.text && !window.confirm(t.confirmReplace)) return
    edits.reset(NO_EDITS)
    setInput({ text: example.text, language: example.language, contract: example.contract ?? '' })
  }

  return (
    <div className="app">
      <AppHeader />
      <main className="app__main">
        <IntroPanel onExample={loadExample} />
        <Workspace
          counts={{ endpoints: (design?.pending ?? 0) + errors }}
          errors={{ controllers: read.state === 'read' && !read.result.ok }}
          panes={{
            controllers: <ControllersPane input={input} read={read} onChange={changeInput} />,
            endpoints: (
              <EndpointsPane
                design={design}
                problems={problems}
                edited={edits.present !== NO_EDITS}
                history={edits}
                onEditEndpoint={(id, change) => edits.push(editEndpoint(edits.present, id, change))}
                onEditResource={(controller, change) => edits.push(editResource(edits.present, controller, change))}
                onReset={() => edits.push(NO_EDITS)}
              />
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
