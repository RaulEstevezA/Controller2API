/**
 * Controllers pane: where the user pastes, opens or drops the controllers to read, with the types they take and
 * return, and chooses their language or lets it be detected. A second section takes CRUD2Controller's
 * controller-contract, when the controllers come from it. Its footer says what was read, or where and why it
 * could not be (personal_web_style patterns/data-input.md and patterns/validation.md).
 */
import { useEffect, useRef, useState, type DragEvent } from 'react'
import type { LanguageSupport } from '@codemirror/language'
import { languageOfName, type ControllerInput, type ControllersRead } from '../../app/controllerInput.ts'
import { hasHttp } from '../../core/analysis/http.ts'
import { LANGUAGES } from '../../core/importers/code/registry.ts'
import { useI18n } from '../../i18n/useI18n.ts'
import { CodeEditor } from '../common/CodeEditor.tsx'
import { onTabListKeyDown } from '../common/tabKeys.ts'
import { editorLanguage } from '../common/editorLanguages.ts'
import { Pane } from '../common/Pane.tsx'
import './ControllersPane.css'

/** Larger files are refused before reading, so a file dropped by mistake does not block the tab. */
const MAX_FILE_BYTES = 5 * 1024 * 1024

interface ControllersPaneProps {
  input: ControllerInput
  read: ControllersRead
  onChange: (input: ControllerInput) => void
}

/** The sections of the pane: the code, and the optional contract of CRUD2Controller. */
const SECTIONS = ['code', 'contract'] as const
type Section = (typeof SECTIONS)[number]

export function ControllersPane({ input, read, onChange }: ControllersPaneProps) {
  const { t } = useI18n()
  const [section, setSection] = useState<Section>('code')
  // The text of the section shown, and how to change it
  const current = section === 'code' ? input.text : (input.contract ?? '')
  const setCurrent = (text: string) => onChange(section === 'code' ? { ...input, text } : { ...input, contract: text })
  const fileInput = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [fileProblem, setFileProblem] = useState<string | null>(null)
  const language =
    section === 'contract' ? 'json' : read.state === 'read' ? read.language : input.language === 'auto' ? null : input.language
  const [highlighting, setHighlighting] = useState<{ id: string; support: LanguageSupport } | null>(null)

  useEffect(() => {
    let active = true
    const id = language ?? 'text'
    void editorLanguage(id).then((support) => {
      if (active) setHighlighting({ id, support })
    })
    return () => {
      active = false
    }
  }, [language])

  async function open(file: File) {
    setFileProblem(null)
    if (file.size > MAX_FILE_BYTES) {
      setFileProblem(t.fileTooLarge(file.name))
      return
    }
    try {
      const text = await file.text()
      // A contract opened from the code section goes to its own section
      if (file.name.endsWith('.json')) {
        onChange({ ...input, contract: text })
        setSection('contract')
      } else if (section === 'code') onChange({ ...input, text, language: languageOfName(file.name) ?? input.language })
      else setCurrent(text)
    } catch {
      setFileProblem(t.fileError(file.name))
    }
  }

  function drop(event: DragEvent) {
    event.preventDefault()
    setDragging(false)
    const file = event.dataTransfer.files[0]
    if (file) void open(file)
  }

  const actions = (
    <>
      <select
        className="select"
        aria-label={t.codeLanguageLabel}
        value={input.language}
        onChange={(event) => onChange({ ...input, language: event.target.value as ControllerInput['language'] })}
      >
        <option value="auto">{t.languageAuto}</option>
        {LANGUAGES.map((item) => (
          <option key={item.id} value={item.id}>
            {t.languageNames[item.id]}
          </option>
        ))}
      </select>
      <button type="button" className="button" onClick={() => fileInput.current?.click()}>
        {t.openFile}
      </button>
      <button type="button" className="button" disabled={current === ''} onClick={() => setCurrent('')}>
        {t.clear}
      </button>
      <input
        ref={fileInput}
        type="file"
        hidden
        accept=".py,.pyi,.ts,.mts,.cts,.java,.cs,.php,.json,text/plain"
        onChange={(event) => {
          const file = event.target.files?.[0]
          // Emptied so the same file can be opened again
          event.target.value = ''
          if (file) void open(file)
        }}
      />
    </>
  )

  return (
    <Pane
      title={t.workspaceParts.controllers}
      actions={actions}
      footer={
        section === 'code' ? (
          <Status read={read} problem={fileProblem} receivedFrom={input.receivedFrom} />
        ) : (
          <ContractStatus read={read} problem={fileProblem} />
        )
      }
    >
      <div className="controllers-pane__body">
        <div
          className="section-tabs"
          role="tablist"
          aria-label={t.inputSectionsLabel}
          onKeyDown={(event) => onTabListKeyDown(event, (index) => setSection(SECTIONS[index]))}
        >
          {SECTIONS.map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`controllers-tab-${id}`}
              aria-selected={section === id}
              aria-controls="controllers-editor"
              tabIndex={section === id ? 0 : -1}
              className="section-tabs__tab"
              onClick={() => setSection(id)}
            >
              {t.inputSections[id]}
            </button>
          ))}
        </div>
        <div
          id="controllers-editor"
          role="tabpanel"
          aria-labelledby={`controllers-tab-${section}`}
          className="controllers-pane__editor"
          onDragOver={(event) => {
            event.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDropCapture={drop}
        >
          <CodeEditor
            value={current}
            onChange={setCurrent}
            language={highlighting?.support ?? null}
            label={section === 'code' ? t.codeInputLabel : t.contractInputLabel}
            placeholder={section === 'code' ? t.codePlaceholder : t.contractPlaceholder}
            errorLine={
              section === 'code' && read.state === 'read' && !read.result.ok && 'line' in read.result.error
                ? (read.result.error.line ?? null)
                : null
            }
          />
          {dragging && <div className="controllers-pane__drop">{t.dropFile}</div>}
        </div>
      </div>
    </Pane>
  )
}

/** The footer line: waiting, what was read, or the problem and where it is. */
function Status({ read, problem, receivedFrom }: { read: ControllersRead; problem: string | null; receivedFrom?: string }) {
  const { t } = useI18n()
  if (problem)
    return (
      <p className="controllers-pane__status controllers-pane__status--error" role="alert">
        {problem}
      </p>
    )
  if (read.state === 'empty') return <p className="controllers-pane__status">{t.controllersWaiting}</p>
  if (!read.result.ok) {
    const { error } = read.result
    const position = 'line' in error && error.line !== undefined ? t.position(error.line, error.column ?? 1) : null
    return (
      <p className="controllers-pane__status controllers-pane__status--error" role="alert">
        {position && <strong>{position}</strong>}
        {position && ' · '}
        {t.readErrors[error.code]}
      </p>
    )
  }
  const { components, types } = read.result.surface
  if (components.length === 0) return <p className="controllers-pane__status controllers-pane__status--warning">{t.noControllers}</p>
  const withHttp = Object.values(read.http).filter(hasHttp).length
  return (
    <p className="controllers-pane__status controllers-pane__status--ok">
      {receivedFrom && `${t.receivedFrom(receivedFrom)} · `}
      {t.readSummary(t.languageNames[read.result.surface.language], components.length, types.length)}
      {withHttp > 0 && ` · ${t.withHttp(withHttp)}`}
    </p>
  )
}

/** The footer of the contract section: optional, waiting for the code, what it made sure of, or why it cannot be read. */
function ContractStatus({ read, problem }: { read: ControllersRead; problem: string | null }) {
  const { t } = useI18n()
  if (problem)
    return (
      <p className="controllers-pane__status controllers-pane__status--error" role="alert">
        {problem}
      </p>
    )
  if (read.state !== 'read' || !read.result.ok) return <p className="controllers-pane__status">{t.contractWaitCode}</p>
  const { contract } = read
  if (contract.state === 'empty') return <p className="controllers-pane__status">{t.contractWaiting}</p>
  if (contract.state === 'error')
    return (
      <p className="controllers-pane__status controllers-pane__status--error" role="alert">
        {t.contractErrors[contract.error.error]}
      </p>
    )
  return (
    <p
      className={`controllers-pane__status ${contract.matched > 0 ? 'controllers-pane__status--ok' : 'controllers-pane__status--warning'}`}
    >
      {t.contractSummary(contract.matched)}
    </p>
  )
}
