/**
 * Endpoints pane: the proposed endpoints, one card per controller, which the user reviews before anything is
 * written (personal_web_style patterns/preview-before-action.md, "Interpretación editable"). Each card says
 * what the API may do with its resource, which waits for confirmation (decision 24); each endpoint can be left
 * out, given another verb, path or access, or decided when its kind waits for review. Every edit can be undone,
 * and Reset goes back to the proposal. The problems found are listed first, with the security warnings.
 */
import { useState, type KeyboardEvent } from 'react'
import type { OperationKind } from '../../core/analysis/operations.ts'
import {
  ACCESS_GROUPS,
  HTTP_METHODS,
  type AccessGroup,
  type ApiDesign,
  type Endpoint,
  type EndpointAccess,
  type EndpointEdit,
  type HttpMethod,
  type ResourceDesign,
  type ResourceEdit,
} from '../../core/design/design.ts'
import type { Problem } from '../../core/design/validate.ts'
import type { History } from '../../hooks/useHistory.ts'
import { useI18n } from '../../i18n/useI18n.ts'
import { ConfidenceBadge } from '../common/ConfidenceBadge.tsx'
import { Pane } from '../common/Pane.tsx'
import './EndpointsPane.css'

const KINDS: OperationKind[] = ['create', 'get', 'list', 'update', 'delete', 'find', 'listByParent', 'link', 'unlink', 'custom']
const ACCESSES: EndpointAccess[] = ['default', 'public', 'authenticated', 'roles']

interface EndpointsPaneProps {
  design: ApiDesign | null
  problems: Problem[]
  edited: boolean
  history: Pick<History<unknown>, 'undo' | 'redo' | 'canUndo' | 'canRedo'>
  onEditEndpoint: (id: string, change: EndpointEdit) => void
  onEditResource: (controller: string, change: ResourceEdit) => void
  onReset: () => void
}

export function EndpointsPane({ design, problems, edited, history, onEditEndpoint, onEditResource, onReset }: EndpointsPaneProps) {
  const { t } = useI18n()
  const actions = (
    <>
      <button type="button" className="button" disabled={!history.canUndo} title={t.undoShortcut} onClick={history.undo}>
        {t.undo}
      </button>
      <button type="button" className="button" disabled={!history.canRedo} title={t.redoShortcut} onClick={history.redo}>
        {t.redo}
      </button>
      <button type="button" className="button" disabled={!edited} onClick={onReset}>
        {t.reset}
      </button>
    </>
  )
  if (!design || design.resources.length === 0)
    return (
      <Pane title={t.workspaceParts.endpoints} actions={actions}>
        <p className="pane-empty">{t.endpointsWaiting}</p>
      </Pane>
    )

  // What waits for the user, listed before the cards: resources to confirm, then endpoints to decide
  const waiting = [
    ...design.resources
      .filter((resource) => !resource.access.confirmed && resource.endpoints.length > 0)
      .map((resource) => t.confirmAccessOf(resource.controller)),
    ...design.resources.flatMap((resource) =>
      resource.endpoints.filter((endpoint) => endpoint.included && endpoint.pending).map((endpoint) => endpoint.id),
    ),
  ]
  const errors = problems.filter((problem) => problem.severity === 'error')
  const warnings = problems.filter((problem) => problem.severity === 'warning')
  return (
    <Pane title={t.workspaceParts.endpoints} actions={actions}>
      <div className="endpoints">
        {waiting.length > 0 && (
          <details className="review-box">
            <summary>{t.pendingSummary(waiting.length)}</summary>
            <ul>
              {waiting.map((item) => (
                <li key={item} className="mono">
                  {item}
                </li>
              ))}
            </ul>
          </details>
        )}
        {errors.length > 0 && (
          <details className="review-box review-box--danger" open>
            <summary>{t.errorsSummary(errors.length)}</summary>
            <ul>
              {errors.map((problem, index) => (
                <li key={index}>{t.problem(problem)}</li>
              ))}
            </ul>
          </details>
        )}
        {warnings.length > 0 && (
          <details className="review-box">
            <summary>{t.warningsSummary(warnings.length)}</summary>
            <ul>
              {warnings.map((problem, index) => (
                <li key={index}>{t.problem(problem)}</li>
              ))}
            </ul>
          </details>
        )}
        {design.resources.map((resource) => (
          <ResourceCard
            key={resource.controller}
            resource={resource}
            problems={problems.filter((problem) => problem.controller === resource.controller)}
            onEditEndpoint={onEditEndpoint}
            onEditResource={(change) => onEditResource(resource.controller, change)}
          />
        ))}
      </div>
    </Pane>
  )
}

/** A text field that applies its value when the user leaves it or presses Enter, so each edit is one undo step. */
function CommitInput({
  value,
  label,
  onCommit,
  className,
}: {
  value: string
  label: string
  onCommit: (value: string) => void
  className?: string
}) {
  const [draft, setDraft] = useState<{ source: string; text: string }>({ source: value, text: value })
  // A new value from outside (undo, reset) replaces what is being shown
  const text = draft.source === value ? draft.text : value
  const commit = () => {
    if (text !== value) onCommit(text)
  }
  return (
    <input
      className={`input ${className ?? ''}`}
      aria-label={label}
      value={text}
      spellCheck={false}
      onChange={(event) => setDraft({ source: value, text: event.target.value })}
      onBlur={commit}
      onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key === 'Enter') commit()
        if (event.key === 'Escape') setDraft({ source: value, text: value })
      }}
    />
  )
}

interface ResourceCardProps {
  resource: ResourceDesign
  problems: Problem[]
  onEditEndpoint: (id: string, change: EndpointEdit) => void
  onEditResource: (change: ResourceEdit) => void
}

function ResourceCard({ resource, problems, onEditEndpoint, onEditResource }: ResourceCardProps) {
  const { t } = useI18n()
  const { access } = resource
  const name = resource.resource ?? resource.controller
  return (
    <section className="endpoints__card" aria-label={resource.controller}>
      <header className="endpoints__card-header">
        <h3 className="endpoints__name mono">{resource.controller}</h3>
        {resource.resource && <span className="badge">{resource.resource}</span>}
      </header>
      <p className="endpoints__resource">
        <span className="endpoints__label">{t.basePath}</span>
        <CommitInput
          className="endpoints__path mono"
          value={resource.base}
          label={t.basePathOf(resource.controller)}
          onCommit={(base) => onEditResource({ base })}
        />
        {resource.baseDeclared && <span className="badge badge--success">{t.declaredByController}</span>}
      </p>
      <fieldset className={`endpoints__access${access.confirmed ? '' : ' endpoints__access--pending'}`}>
        <legend>{t.accessOf(name)}</legend>
        {!access.confirmed && <p className="endpoints__access-note">{t.accessReview}</p>}
        <div className="endpoints__groups">
          {ACCESS_GROUPS.filter((group) => access.available.includes(group)).map((group: AccessGroup) => (
            <label key={group} className="endpoints__group">
              <input
                type="checkbox"
                checked={access.allowed[group]}
                onChange={(event) => onEditResource({ allowed: { [group]: event.target.checked } })}
              />
              {t.groups[group]}
              {access.allowed[group] !== access.recommended[group] && <span className="endpoints__label">{t.notRecommended}</span>}
            </label>
          ))}
        </div>
        <div className="endpoints__access-actions">
          {access.confirmed ? (
            <>
              <span className="badge badge--success">{t.accessConfirmed}</span>
              <button type="button" className="button button--small" onClick={() => onEditResource({ confirmed: false })}>
                {t.reviewAgain}
              </button>
            </>
          ) : (
            <button type="button" className="button button--small button--primary" onClick={() => onEditResource({ confirmed: true })}>
              {t.confirmAccess}
            </button>
          )}
        </div>
      </fieldset>
      <ul className="endpoints__list" aria-label={t.endpointsOf(resource.controller)}>
        {resource.endpoints.map((endpoint) => (
          <EndpointRow
            key={endpoint.id}
            endpoint={endpoint}
            allowed={endpoint.group === 'custom' || access.allowed[endpoint.group]}
            problems={problems.filter((problem) => problem.endpoint === endpoint.id)}
            onEdit={(change) => onEditEndpoint(endpoint.id, change)}
          />
        ))}
      </ul>
    </section>
  )
}

interface EndpointRowProps {
  endpoint: Endpoint
  allowed: boolean
  problems: Problem[]
  onEdit: (change: EndpointEdit) => void
}

function EndpointRow({ endpoint, allowed, problems, onEdit }: EndpointRowProps) {
  const { t } = useI18n()
  const name = endpoint.operation
  const out = !endpoint.included || !allowed
  return (
    <li className={`endpoints__endpoint${out ? ' endpoints__excluded' : ''}`}>
      <div className="endpoints__line">
        <input
          type="checkbox"
          checked={endpoint.included}
          aria-label={t.includeEndpoint(name)}
          onChange={(event) => onEdit({ included: event.target.checked })}
        />
        <select
          className={`select endpoints__method${endpoint.edited.includes('method') ? ' endpoints__kind--edited' : ''}`}
          aria-label={t.methodOf(name)}
          value={endpoint.method}
          onChange={(event) => onEdit({ method: event.target.value as HttpMethod })}
        >
          {HTTP_METHODS.map((method) => (
            <option key={method} value={method}>
              {method}
            </option>
          ))}
        </select>
        <CommitInput className="endpoints__path mono" value={endpoint.path} label={t.pathOf(name)} onCommit={(path) => onEdit({ path })} />
        <span className="endpoints__state">
          {endpoint.pending && endpoint.included && (
            <button type="button" className="button button--small" onClick={() => onEdit({ kind: endpoint.kind })}>
              {t.confirm}
            </button>
          )}
          {endpoint.declared && <span className="badge badge--success">{t.declared}</span>}
          <ConfidenceBadge
            confidence={
              endpoint.pending
                ? endpoint.confidence === 'conflict'
                  ? 'conflict'
                  : 'review'
                : endpoint.edited.length > 0
                  ? 'manual'
                  : endpoint.confidence
            }
            title={endpoint.reasons.map(t.reason).join(' ')}
          />
          {endpoint.exposed && <span className="badge badge--accent">{t.exposed}</span>}
        </span>
      </div>
      <div className="endpoints__line endpoints__line--details">
        <span className="endpoints__label mono" title={endpoint.summary}>
          {name} · {endpoint.status}
        </span>
        <select
          className={`select endpoints__kind${endpoint.edited.includes('kind') ? ' endpoints__kind--edited' : ''}`}
          aria-label={t.kindOf(name)}
          value={endpoint.kind}
          onChange={(event) => onEdit({ kind: event.target.value as OperationKind })}
        >
          {KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {t.kinds[kind]}
            </option>
          ))}
        </select>
        <select
          className="select endpoints__kind"
          aria-label={t.accessOfEndpoint(name)}
          value={endpoint.access}
          onChange={(event) => onEdit({ access: event.target.value as EndpointAccess })}
        >
          {ACCESSES.map((item) => (
            <option key={item} value={item}>
              {t.accesses[item]}
            </option>
          ))}
        </select>
        {endpoint.access === 'roles' && (
          <CommitInput
            className="endpoints__roles"
            value={endpoint.roles.join(', ')}
            label={t.rolesOf(name)}
            onCommit={(text) =>
              onEdit({
                roles: text
                  .split(',')
                  .map((role) => role.trim())
                  .filter((role) => role !== ''),
              })
            }
          />
        )}
      </div>
      {problems.map((problem, index) => (
        <p key={index} className={problem.severity === 'error' ? 'endpoints__error' : 'endpoints__warning'}>
          {t.problem(problem)}
        </p>
      ))}
    </li>
  )
}
