/**
 * Root component of the web version: the single screen of the tool, framed by the header and the footer
 * shared with the website and the other tools. Inside `main`: the presentation, the workspace and the links.
 * The controllers are read, the design is built from them with the user's edits, and the HTTP layer is written
 * from the design with the project settings; everything in the browser.
 */
import { useDeferredValue, useMemo, useState } from 'react'
import { designInputOf, EMPTY_INPUT, readControllers, type ControllerInput } from './app/controllerInput.ts'
import { takeAtStart } from './app/handoff.ts'
import { ControllersPane } from './components/controllers/ControllersPane.tsx'
import { EndpointsPane } from './components/endpoints/EndpointsPane.tsx'
import { ProjectPane } from './components/project/ProjectPane.tsx'
import { buildDesign, editEndpoint, editResource, NO_EDITS, type DesignEdits } from './core/design/design.ts'
import { checkDesign } from './core/design/validate.ts'
import { generateHttp } from './core/generate/registry.ts'
import { DEFAULT_SETTINGS, normalizeSettings, type GenerationSettings } from './core/generate/settings.ts'
import { useHistory } from './hooks/useHistory.ts'
import { useStoredState } from './hooks/useStoredState.ts'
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
  // Controllers handed over by CRUD2Controller arrive loaded, saying where they come from
  const [input, setInput] = useState<ControllerInput>(() => takeAtStart() ?? EMPTY_INPUT)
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
  // The settings of the layer are a preference: they are remembered in this browser, the code is not
  const [stored, setStored] = useStoredState<Partial<GenerationSettings>>('controller2api.settings', () => DEFAULT_SETTINGS)
  const settings = useMemo(() => normalizeSettings(stored), [stored])
  const project = useMemo(() => {
    if (!design || read.state !== 'read' || !read.result.ok) return null
    const contract = read.contract.state === 'read' ? read.contract.contract : null
    return generateHttp(design, problems, read.result.surface, contract, settings)
  }, [design, problems, read, settings])
  const asksRoles =
    design?.resources.some((resource) => resource.endpoints.some((endpoint) => endpoint.exposed && endpoint.access === 'roles')) ?? false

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
              <ProjectPane
                language={read.state === 'read' && read.result.ok ? read.result.surface.language : null}
                settings={settings}
                plan={project?.plan ?? null}
                files={project?.files ?? []}
                asksRoles={asksRoles}
                onSettingsChange={(change) => setStored({ ...settings, ...change })}
              />
            ),
          }}
        />
        <LinksPanel />
      </main>
      <AppFooter />
    </div>
  )
}
