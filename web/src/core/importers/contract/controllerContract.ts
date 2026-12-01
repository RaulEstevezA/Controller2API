/**
 * The `controller-contract.json` CRUD2Controller writes next to the controllers it generates (its
 * docs/interoperability.md, version 1). It says what each operation of each controller is, so nothing has to be
 * guessed about them: every operation it lists is `exact`. It goes with the code, which Controller2API reads
 * too: the code gives the signatures and the types, the contract what each operation is, the errors it raises,
 * how an update takes its changes and the field each lookup goes by.
 *
 * Controllers and operations are matched by name. Anything the contract does not list keeps what the analysis
 * of the code found.
 */
import { countPending, type ComponentAnalysis, type SurfaceAnalysis } from '../../analysis/analyze.ts'
import type { DomainError, DomainErrorKind, OperationAnalysis, OperationKind, UpdateStyle } from '../../analysis/operations.ts'
import type { ResourceInfo } from '../../analysis/resource.ts'
import type { LanguageId } from '../../surface/types.ts'

/** What a field holds, the same in every language (the contract's `kind`). */
export type FieldKind = 'string' | 'integer' | 'number' | 'decimal' | 'boolean' | 'date' | 'datetime' | 'uuid' | 'array' | 'object'

/** A parameter as the contract lists it. */
export interface ContractParameter {
  name: string
  role: 'key' | 'body' | 'filter' | 'paging' | 'other'
  type: string | null
  kind: FieldKind | null
  optional: boolean
  /** For a filter, the field of the entity it looks rows up by */
  field?: string
}

/** An operation as the contract lists it. */
export interface ContractOperation {
  name: string
  kind: OperationKind
  parameters: ContractParameter[]
  returns: { type: string | null; shape: string }
  errors: DomainErrorKind[]
  updates?: UpdateStyle
  todo: boolean
}

/** A controller as the contract lists it. */
export interface ContractController {
  name: string
  module: string
  resource: string | null
  key: { fields: string[]; type: string | null } | null
  operations: ContractOperation[]
}

/** A field of a type the controllers take or return. */
export interface ContractField {
  name: string
  type: string | null
  kind: FieldKind | null
  optional: boolean
}

export interface ControllerContract {
  language: LanguageId
  container: string
  paging: 'offset' | 'cursor' | 'page' | 'none'
  /** The types it lists, with the module CRUD2Controller wrote them in ('' when it does not say) */
  types: { name: string; module: string; fields: ContractField[] }[]
  errors: DomainError[]
  controllers: ContractController[]
}

export type ContractRead =
  | { ok: true; contract: ControllerContract }
  | { ok: false; error: 'notJson' | 'notContract' | 'newerVersion' | 'language'; language?: string }

const KINDS = new Set(['create', 'get', 'list', 'update', 'delete', 'find', 'listByParent', 'link', 'unlink', 'custom'])
const ERROR_KINDS = new Set(['notFound', 'conflict', 'validation'])
const UPDATE_STYLES = new Set(['patch', 'optional', 'full', 'partial'])
const ROLES = new Set(['key', 'body', 'filter', 'paging', 'other'])
const FIELD_KINDS = new Set(['string', 'integer', 'number', 'decimal', 'boolean', 'date', 'datetime', 'uuid', 'array', 'object'])
const PAGING = new Set(['offset', 'cursor', 'page', 'none'])
const LANGUAGES = new Set(['python', 'java', 'csharp', 'php', 'typescript'])

type Json = Record<string, unknown>

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)
const objects = (value: unknown): Json[] => (Array.isArray(value) ? value.filter(isObject) : [])
const text = (value: unknown): string | null => (typeof value === 'string' ? value : null)
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [])
const kindOf = (value: unknown): FieldKind | null => (typeof value === 'string' && FIELD_KINDS.has(value) ? (value as FieldKind) : null)

function readParameter(value: Json): ContractParameter | null {
  const name = text(value.name)
  if (!name) return null
  const parameter: ContractParameter = {
    name,
    role: typeof value.role === 'string' && ROLES.has(value.role) ? (value.role as ContractParameter['role']) : 'other',
    type: text(value.type),
    kind: kindOf(value.kind),
    optional: value.optional === true,
  }
  const field = text(value.field)
  if (field) parameter.field = field
  return parameter
}

function readOperation(value: Json): ContractOperation | null {
  const name = text(value.name)
  if (!name || typeof value.kind !== 'string' || !KINDS.has(value.kind)) return null
  const returns = isObject(value.returns) ? value.returns : {}
  const operation: ContractOperation = {
    name,
    kind: value.kind as OperationKind,
    parameters: objects(value.parameters)
      .map(readParameter)
      .filter((parameter): parameter is ContractParameter => parameter !== null),
    returns: { type: text(returns.type), shape: text(returns.shape) ?? 'none' },
    errors: strings(value.errors).filter((kind): kind is DomainErrorKind => ERROR_KINDS.has(kind)),
    todo: value.todo === true,
  }
  if (typeof value.updates === 'string' && UPDATE_STYLES.has(value.updates)) operation.updates = value.updates as UpdateStyle
  return operation
}

/**
 * Reads a `controller-contract.json` of version 1.
 *
 * @param language The language of the code it goes with: a contract of another one is refused.
 */
export function readControllerContract(json: string, language: LanguageId | null): ContractRead {
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch {
    return { ok: false, error: 'notJson' }
  }
  if (!isObject(value) || value.format !== 'controller-contract' || !Array.isArray(value.controllers))
    return { ok: false, error: 'notContract' }
  if (typeof value.version !== 'number' || value.version > 1) return { ok: false, error: 'newerVersion' }
  const stack = isObject(value.stack) ? value.stack : {}
  const contractLanguage = text(stack.language) ?? ''
  if (!LANGUAGES.has(contractLanguage)) return { ok: false, error: 'notContract' }
  if (language && contractLanguage !== language) return { ok: false, error: 'language', language: contractLanguage }
  const controllers = objects(value.controllers)
    .filter((controller) => typeof controller.name === 'string')
    .map((controller): ContractController => {
      const key = isObject(controller.key) ? controller.key : null
      return {
        name: controller.name as string,
        module: text(controller.module) ?? '',
        resource: text(controller.resource),
        key: key ? { fields: strings(key.fields), type: text(key.type) } : null,
        operations: objects(controller.operations)
          .map(readOperation)
          .filter((operation): operation is ContractOperation => operation !== null),
      }
    })
  const errors = objects(value.errors)
    .filter((error) => typeof error.kind === 'string' && ERROR_KINDS.has(error.kind) && typeof error.name === 'string')
    .map((error): DomainError => ({ kind: error.kind as DomainErrorKind, name: error.name as string, module: text(error.module) ?? '' }))
  const types = objects(value.types)
    .filter((type) => typeof type.name === 'string')
    .map((type) => ({
      name: type.name as string,
      module: text(type.module) ?? '',
      fields: objects(type.fields)
        .filter((field) => typeof field.name === 'string')
        .map((field): ContractField => ({
          name: field.name as string,
          type: text(field.type),
          kind: kindOf(field.kind),
          optional: field.optional === true,
        })),
    }))
  return {
    ok: true,
    contract: {
      language: contractLanguage as LanguageId,
      container: text(stack.container) ?? 'none',
      paging: typeof value.paging === 'string' && PAGING.has(value.paging) ? (value.paging as ControllerContract['paging']) : 'none',
      types,
      errors,
      controllers,
    },
  }
}

/** The resource of a controller with what the contract says: sure when the code found the same one. */
function withContract(resource: ResourceInfo | null, controller: ContractController): ResourceInfo | null {
  if (!resource || !controller.resource || controller.resource !== resource.name) return resource
  const sure: ResourceInfo = { ...resource, confidence: 'exact', reason: 'contract' }
  if (!controller.key || controller.key.fields.length === 0) return sure
  const fields = controller.key.fields
  const field = fields.length === 1 ? resource.type?.fields.find((candidate) => candidate.name === fields[0]) : undefined
  const type = field?.type ?? resource.key?.type ?? null
  return { ...sure, key: { fields, type, confidence: 'exact', reason: 'contract' } }
}

/** How many operations of the code the contract made sure of. */
export interface ContractApplied {
  analysis: SurfaceAnalysis
  matched: number
}

/**
 * The analysis with what the contract says: the operations it lists get its kind, `exact`, with the contract as
 * their reason, its errors, its update style and the fields its lookups go by. The rest is kept as the code gave it.
 */
export function applyControllerContract(analysis: SurfaceAnalysis, contract: ControllerContract): ContractApplied {
  let matched = 0
  const components = analysis.components.map((item): ComponentAnalysis => {
    const controller = contract.controllers.find((candidate) => candidate.name === item.component.name)
    if (!controller) return item
    const resource = withContract(item.resource, controller)
    const operations = item.operations.map((operation) => {
      const listed = controller.operations.find((candidate) => candidate.name === operation.operation.name)
      if (!listed) return operation
      matched++
      const applied: OperationAnalysis = { ...operation, kind: listed.kind, confidence: 'exact', reasons: [{ code: 'contract' }] }
      delete applied.by
      const by = listed.parameters
        .filter((parameter) => parameter.role === 'filter' && parameter.field)
        .map((parameter) => parameter.field!)
      if (by.length > 0) applied.by = by
      const errors = listed.errors
        .map((kind) => contract.errors.find((error) => error.kind === kind) ?? { kind, name: '', module: '' })
        .filter((error, index, all) => all.findIndex((other) => other.kind === error.kind) === index)
      if (errors.length > 0) applied.errors = errors
      if (listed.updates) applied.updates = listed.updates
      return applied
    })
    return { ...item, resource, operations }
  })
  return { analysis: { components, pending: countPending(components) }, matched }
}
