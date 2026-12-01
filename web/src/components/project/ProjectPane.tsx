/**
 * Project pane: the settings of the HTTP layer (the framework, only among the ones of the controllers' language;
 * whether the user already has an application of it; the authentication; the validation; who may call an endpoint
 * left to the project), whether those settings are verified, the warnings of the security they leave to the user,
 * the tree of generated files with a viewer, and the ways to take them: copy, download one file or all of them as
 * a .zip. Everything is written in the browser.
 */
import type { LanguageSupport } from '@codemirror/language'
import { useEffect, useState } from 'react'
import { downloadBlob } from '../../app/download.ts'
import type { GeneratedFile } from '../../core/export/files.ts'
import { createZip } from '../../core/export/zip.ts'
import type { HttpPlan } from '../../core/generate/plan.ts'
import { FRAMEWORKS, frameworkFor, type AuthChoice, type GenerationSettings, type ValidationChoice } from '../../core/generate/settings.ts'
import { filesToMerge } from '../../core/generate/registry.ts'
import { isVerified } from '../../core/generate/verified.ts'
import type { LanguageId } from '../../core/surface/types.ts'
import { useCopy } from '../../hooks/useCopy.ts'
import { useI18n } from '../../i18n/useI18n.ts'
import { CodeEditor } from '../common/CodeEditor.tsx'
import { editorLanguage, languageOfFile } from '../common/editorLanguages.ts'
import { Pane } from '../common/Pane.tsx'
import { FileTree } from './FileTree.tsx'
import './ProjectPane.css'

export interface ProjectPaneProps {
  /** The language of the controllers; `null` while nothing is read */
  language: LanguageId | null
  settings: GenerationSettings
  /** The plan of the layer, when there is a design to write */
  plan: HttpPlan | null
  files: GeneratedFile[]
  /** The design gives some endpoint to some roles, which an API key cannot tell apart */
  asksRoles: boolean
  onSettingsChange: (change: Partial<GenerationSettings>) => void
}

const AUTHS: AuthChoice[] = ['apiKey', 'jwt', 'none']
const VALIDATIONS: ValidationChoice[] = ['http', 'rules', 'none']

/** Name of the .zip and of its folder. */
const ARCHIVE = 'api'

/** The notes of the project, shown first: they say what was written and what is left. */
const NOTES = 'HTTP-LAYER.md'

export function ProjectPane({ language, settings, plan, files, asksRoles, onSettingsChange }: ProjectPaneProps) {
  const { t } = useI18n()
  const [chosen, setChosen] = useState<string | null>(null)
  const [highlighting, setHighlighting] = useState<LanguageSupport | null>(null)
  const { copied, copy } = useCopy()
  const file = files.find((item) => item.path === chosen) ?? files.find((item) => item.path === NOTES) ?? files[0] ?? null
  const todos = files.reduce((total, item) => total + (item.content.match(/\bTODO\b/g)?.length ?? 0), 0)
  const framework = language ? frameworkFor(language, settings) : null
  const frameworks = language ? FRAMEWORKS[language] : []
  const verified = framework !== null && isVerified(framework, settings)
  const endpoints = plan?.resources.flatMap((resource) => resource.endpoints) ?? []
  // The warnings of decision 29: what the layer cannot do well is said beside the setting it depends on
  const keyWithRoles = settings.auth === 'apiKey' && asksRoles
  const ownership = endpoints.filter((endpoint) => endpoint.ownership && !endpoint.declared).length
  // Decision 30: the minimal application's own files must be merged into the project's, not replace them
  const merged = settings.hasApp ? [] : filesToMerge(files)

  useEffect(() => {
    let active = true
    void editorLanguage(file ? languageOfFile(file.path) : 'text').then((loaded) => {
      if (active) setHighlighting(loaded)
    })
    return () => {
      active = false
    }
  }, [file])

  function downloadZip() {
    const archive = createZip(files.map((item) => ({ name: `${ARCHIVE}/${item.path}`, content: item.content })))
    downloadBlob(new Blob([archive], { type: 'application/zip' }), `${ARCHIVE}.zip`)
  }

  function downloadFile(item: GeneratedFile) {
    downloadBlob(new Blob([item.content], { type: 'text/plain;charset=utf-8' }), item.path.split('/').pop() ?? item.path)
  }

  return (
    <Pane
      title={t.workspaceParts.project}
      footer={
        <div className="project__footer">
          <p className="project__file">
            {file ? <span className="mono">{file.path}</span> : <span>{plan === null ? t.projectEmpty : t.nothingToWrite}</span>}
            {files.length > 0 && todos > 0 && <span className="project__todos"> · {t.todoCount(todos)}</span>}
          </p>
          <div className="actions">
            <button type="button" className="button" disabled={!file} onClick={() => file && void copy(file.content)}>
              {copied ? t.copied : t.copy}
            </button>
            <button type="button" className="button" disabled={!file} onClick={() => file && downloadFile(file)}>
              {t.downloadFile}
            </button>
            <button type="button" className="button button--primary" disabled={files.length === 0} onClick={downloadZip}>
              {t.downloadZip(files.length)}
            </button>
          </div>
        </div>
      }
    >
      <div className="project">
        <div className="project__settings" role="group" aria-label={t.settingsLabel}>
          <label className="field">
            <span>{t.frameworkLabel}</span>
            <select
              className="select"
              value={framework ?? ''}
              disabled={frameworks.length < 2}
              onChange={(event) => onSettingsChange({ framework: event.target.value as GenerationSettings['framework'] })}
            >
              {framework === null && <option value="">{t.noLanguage}</option>}
              {frameworks.map((id) => (
                <option key={id} value={id}>
                  {t.frameworks[id]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{t.hasAppLabel(framework ? t.frameworks[framework] : '')}</span>
            <select
              className="select"
              value={settings.hasApp ? 'yes' : 'no'}
              onChange={(event) => onSettingsChange({ hasApp: event.target.value === 'yes' })}
            >
              <option value="yes">{t.hasAppYes}</option>
              <option value="no">{t.hasAppNo}</option>
            </select>
          </label>
          <label className="field">
            <span>{t.authLabel}</span>
            <select
              className="select"
              value={settings.auth}
              onChange={(event) => onSettingsChange({ auth: event.target.value as AuthChoice })}
            >
              {AUTHS.map((id) => (
                <option key={id} value={id}>
                  {t.auths[id]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{t.validationLabel}</span>
            <select
              className="select"
              value={settings.validation}
              onChange={(event) => onSettingsChange({ validation: event.target.value as ValidationChoice })}
            >
              {VALIDATIONS.map((id) => (
                <option key={id} value={id}>
                  {t.validations[id]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{t.defaultAccessLabel}</span>
            <select
              className="select"
              value={settings.defaultAccess}
              disabled={settings.auth === 'none'}
              onChange={(event) => onSettingsChange({ defaultAccess: event.target.value as GenerationSettings['defaultAccess'] })}
            >
              <option value="authenticated">{t.accesses.authenticated}</option>
              <option value="public">{t.accesses.public}</option>
            </select>
          </label>
          <p className="project__notice">{settings.hasApp ? t.hasAppNotice : t.noAppNotice}</p>
          {merged.length > 0 && (
            <p className="project__notice project__notice--warning" role="status">
              {t.mergeNotice(merged.map((path) => path.split('/').pop()!))}
            </p>
          )}
          {settings.auth === 'none' && (
            <p className="project__notice project__notice--warning" role="status">
              {t.noAuthNotice}
            </p>
          )}
          {keyWithRoles && (
            <p className="project__notice" role="status">
              {t.keyRolesNotice}
            </p>
          )}
          {ownership > 0 && (
            <p className="project__notice project__notice--warning" role="status">
              {t.ownershipNotice(ownership)}
            </p>
          )}
          <p className="project__notice">{t.notDoneNotice}</p>
        </div>
        {framework !== null && (
          <p className={verified ? 'project__verified project__verified--ok' : 'project__verified'}>
            {verified ? t.verified : t.notVerified}
          </p>
        )}
        {files.length === 0 ? (
          <p className="pane-empty">{plan === null ? t.projectEmpty : t.nothingToWrite}</p>
        ) : (
          <div className="project__browser">
            <FileTree files={files} selected={file?.path ?? null} onSelect={setChosen} />
            <div className="project__viewer">
              <CodeEditor value={file?.content ?? ''} language={highlighting} readOnly label={t.fileLabel(file?.path ?? '')} />
            </div>
          </div>
        )}
      </div>
    </Pane>
  )
}
