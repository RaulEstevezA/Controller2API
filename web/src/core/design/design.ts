/**
 * The API design: the endpoints proposed for each controller, with what the user changed. It is built again from
 * the analysis and the user's edits every time either changes (`buildDesign`), so the edits survive a new reading
 * of the same code and undo or redo only keeps previous edits.
 *
 * Rules, all explained to the user:
 * - Each operation gets the route REST usually gives its kind (decision 25): `GET /products`, `GET /products/{id}`,
 *   `POST`, `PUT` or `PATCH`, `DELETE`, a lookup by a field as `GET /products/by-sku/{sku}`, a list by a parent as
 *   a nested route, `GET /categories/{categoryId}/products`, and an operation of its own as an action,
 *   `POST /products/{id}/archive`, which waits for review.
 * - A route the controller already declares is kept as it is (decision 15).
 * - What the API may do with each resource (read, create, change, delete) starts in review: nothing is exposed until
 *   the user confirms it (decision 24).
 * - An operation whose kind waits for review is not exposed until the user decides it.
 */
import type { SurfaceAnalysis } from '../analysis/analyze.ts'
import type { Confidence } from '../analysis/confidence.ts'
import type { ControllerHttp, HttpMethod } from '../analysis/http.ts'
import type { DomainErrorKind, OperationAnalysis, OperationKind, Reason, UpdateStyle } from '../analysis/operations.ts'
import { camel, kebab, operationWords, plural, singular, words } from '../analysis/words.ts'
import { errorKindOf } from '../generate/kinds.ts'
import type { ControllerContract } from '../importers/contract/controllerContract.ts'

export type { HttpMethod }

export const HTTP_METHODS: readonly HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']

/** What the API may do with a resource, the choice the user confirms (decision 24). */
export type AccessGroup = 'read' | 'create' | 'update' | 'delete'

export const ACCESS_GROUPS: readonly AccessGroup[] = ['read', 'create', 'update', 'delete']

/** Who may call an endpoint: the project's setting, anyone, any authenticated caller, or some roles. */
export type EndpointAccess = 'default' | 'public' | 'authenticated' | 'roles'

/** Where a parameter of the controller's method comes from in the request. */
export type ParameterSource = 'path' | 'query' | 'body'

export interface EndpointParameter {
  /** As the controller's method names it */
  name: string
  in: ParameterSource
  /** The type as written, when the code gives it */
  type: string | null
  optional: boolean
  /** For a lookup, the field of the resource it goes by */
  field?: string
  /** It pages a list (`offset`, `limit`, `page`…): the API may leave it out */
  paging?: true
}

export interface Endpoint {
  /** `<controller>.<operation>` */
  id: string
  /** The controller's method */
  operation: string
  kind: OperationKind
  /** The access group of its kind; `custom` operations are confirmed one by one */
  group: AccessGroup | 'custom'
  /** How sure the kind is, and why */
  confidence: Confidence
  reasons: Reason[]
  /** Waits for the user: its kind is in review or in conflict, or it is an action not confirmed yet */
  pending: boolean
  /** The user keeps it (true by default) */
  included: boolean
  /** In the HTTP layer: included, not pending, and allowed by the confirmed access of its resource */
  exposed: boolean
  method: HttpMethod
  /** Full path, with parameters in braces */
  path: string
  /** Status of a successful answer */
  status: number
  /** The operationId of OpenAPI and the name of the handler */
  name: string
  /** One line, in English like the generated code */
  summary: string
  access: EndpointAccess
  roles: string[]
  parameters: EndpointParameter[]
  /** The type of the body, when one parameter is the body; else the body holds the `body` parameters as fields */
  body: string | null
  /** What a successful answer holds */
  response: { type: string | null; shape: string }
  /** The domain errors the operation raises, as the contract or the code say */
  errors: DomainErrorKind[]
  updates?: UpdateStyle
  /** Lists only: the controller takes paging parameters */
  pagination: boolean
  /** Lists and lookups: the fields it filters by */
  filters: string[]
  /** The route comes from the controller's own HTTP */
  declared: boolean
  /** What the user changed, to mark it and to reset it */
  edited: (keyof EndpointEdit)[]
}

export interface ResourceDesign {
  /** The controller, by name */
  controller: string
  resource: string | null
  /** The path every route starts with */
  base: string
  /** It comes from the controller's own HTTP */
  baseDeclared: boolean
  access: {
    /** The groups its operations offer */
    available: AccessGroup[]
    /** What Controller2API recommends: everything the controller offers */
    recommended: Record<AccessGroup, boolean>
    /** What the API may do: the recommendation until the user changes it */
    allowed: Record<AccessGroup, boolean>
    /** Nothing of the resource is exposed until the user confirms its access */
    confirmed: boolean
  }
  endpoints: Endpoint[]
}

export interface ApiDesign {
  resources: ResourceDesign[]
  /** What waits for the user: resources to confirm and endpoints to decide */
  pending: number
}

/** What the user changed of an endpoint. */
export interface EndpointEdit {
  included?: boolean
  /** The kind chosen for an operation in review, or an action confirmed as it is */
  kind?: OperationKind
  method?: HttpMethod
  path?: string
  status?: number
  access?: EndpointAccess
  roles?: string[]
  summary?: string
}

/** What the user changed of a resource. */
export interface ResourceEdit {
  base?: string
  allowed?: Partial<Record<AccessGroup, boolean>>
  confirmed?: boolean
}

export interface DesignEdits {
  resources: Record<string, ResourceEdit>
  endpoints: Record<string, EndpointEdit>
}

export const NO_EDITS: DesignEdits = { resources: {}, endpoints: {} }

/** What the design is built from. */
export interface DesignInput {
  analysis: SurfaceAnalysis
  http: Record<string, ControllerHttp>
  contract: ControllerContract | null
  /** The names of the other types read, to tell a body from a value */
  typeNames: string[]
}

const GROUP_OF: Record<OperationKind, AccessGroup | 'custom'> = {
  get: 'read',
  list: 'read',
  find: 'read',
  listByParent: 'read',
  create: 'create',
  update: 'update',
  link: 'update',
  unlink: 'update',
  delete: 'delete',
  custom: 'custom',
}

const simple = (name: string) => name.split(/[.\\]/).pop()!

/** Parameter names and types that page a list (as CRUD2Controller reads them). */
const PAGING_NAMES = new Set([
  'offset',
  'limit',
  'page',
  'size',
  'per page',
  'page size',
  'cursor',
  'after',
  'before',
  'skip',
  'take',
  'first',
])
const PAGING_TYPES = new Set(['Pageable', 'PageRequest', 'Sort', 'CursorRequest'])
const KEYED: OperationKind[] = ['get', 'update', 'delete', 'link', 'unlink']

type Role = 'key' | 'body' | 'filter' | 'paging' | 'other'

/** Whether a parameter is named like a key (`id`, `productId`, `loan_id`, `pk`). */
const keyNamed = (name: string) => /(^|\s)(id|key|pk)$/.test(words(name).join(' '))

/**
 * The role of each parameter: the contract's while the kind is the contract's, or read from the kind of the
 * operation and the types, as CRUD2Controller does. An action's first parameter named like a key goes in its path.
 */
/** Names of a value that guards a change against a concurrent one: it travels beside the key, never in it. */
const VERSION_NAMES = new Set(['version', 'expected version', 'row version', 'etag', 'e tag', 'revision', 'if match'])

function rolesOf(
  operation: OperationAnalysis,
  kind: OperationKind,
  typeNames: Set<string>,
  listed: { role: Role }[] | null,
  keyFields: string[] | null,
): Role[] {
  const roles: Role[] =
    listed && listed.length === operation.operation.parameters.length
      ? listed.map((parameter) => parameter.role)
      : operation.operation.parameters.map((parameter, index) => {
          const type = parameter.type ? simple(parameter.type.name) : ''
          if (PAGING_TYPES.has(type) || PAGING_NAMES.has(words(parameter.name).join(' '))) return 'paging'
          if (typeNames.has(type) || /^(Partial|Mapping|Record|dict|Map|Request)$/.test(type)) return 'body'
          if (KEYED.includes(kind) && (index === 0 || ((kind === 'link' || kind === 'unlink') && index === 1))) return 'key'
          if (kind === 'find' || kind === 'listByParent') return 'filter'
          return 'other'
        })
  if (kind === 'custom' && roles[0] === 'other' && operation.operation.parameters[0] && keyNamed(operation.operation.parameters[0].name))
    roles[0] = 'key'
  // A composite key (`orderId, line`): the values right after the key of a get or a delete are part of it, and so
  // are the ones between the key and the body of an update (`update(orderId, line, changes)`). The contract's key
  // says which when it has one; else any value but a version (`delete(id, version)`) is
  const start = roles.indexOf('key') + 1
  const end = kind === 'update' ? roles.indexOf('body', start) : kind === 'get' || kind === 'delete' ? roles.length : -1
  const said = (name: string) => words(name).join(' ')
  const partOfKey = (name: string) =>
    keyFields && keyFields.length > 0 ? keyFields.some((field) => said(field) === said(name)) : !VERSION_NAMES.has(said(name))
  if (start > 0 && end > start)
    for (let index = start; index < end; index++)
      if (roles[index] === 'other' && partOfKey(operation.operation.parameters[index].name)) roles[index] = 'key'
  return roles
}

/** Joins path segments with single slashes, without a trailing one. */
export function joinPath(...parts: string[]): string {
  const joined = parts
    .map((part) => part.replace(/^\/+|\/+$/g, ''))
    .filter((part) => part !== '')
    .join('/')
  return `/${joined}`
}

/** The default path of a resource: its name in plural kebab-case (`OrderLine` → `/order-lines`). */
function defaultBase(resource: string | null, controller: string): string {
  const list = words(resource ?? controller.replace(/Controller$/, ''))
  if (list.length === 0) return '/'
  return `/${kebab([...list.slice(0, -1), plural(singular(list.at(-1)!))])}`
}

/**
 * The path of a list by a parent: nested under the parent when the field is its key (`categoryId` →
 * `/categories/{categoryId}/products`), else a lookup segment (`/products/by-status/{status}`).
 */
function parentPath(base: string, lookups: EndpointParameter[]): string {
  const [first, ...rest] = lookups
  if (!first) return base
  const fieldWords = words(first.field!)
  const segments = rest.flatMap((parameter) => [`by-${kebab(words(parameter.field!))}`, `{${parameter.name}}`])
  if (fieldWords.length > 1 && fieldWords.at(-1) === 'id') {
    const parent = fieldWords.slice(0, -1)
    return joinPath(kebab([...parent.slice(0, -1), plural(singular(parent.at(-1)!))]), `{${first.name}}`, base, ...segments)
  }
  return joinPath(base, `by-${kebab(fieldWords)}`, `{${first.name}}`, ...segments)
}

/** The action segment of an operation of its own: its words without those of the resource (`archiveProduct` → `archive`). */
function actionOf(operation: string, resource: string | null): string {
  const own = operationWords(operation)
  const resourceWords = new Set(words(resource ?? '').map(singular))
  const kept = own.filter((word) => !resourceWords.has(singular(word)))
  return kebab(kept.length > 0 ? kept : own)
}

/** What each kind does, in one line for the documentation. */
function summaryOf(kind: OperationKind, resource: string, by: string[], operation: string): string {
  const noun = words(resource).join(' ')
  // The article by the first letter: what a word sounds like is not known, so 'an' goes before a vowel
  const one = `${/^[aeiou]/i.test(noun) ? 'an' : 'a'} ${noun}`
  const many = [...words(resource).slice(0, -1), plural(singular(words(resource).at(-1) ?? noun))].join(' ')
  const fields = by.map((field) => words(field).join(' ')).join(' and ')
  switch (kind) {
    case 'get':
      return `Get ${one}`
    case 'list':
      return `List ${many}`
    case 'find':
      return `Find ${one} by ${fields}`
    case 'listByParent':
      return `List ${many} by ${fields}`
    case 'create':
      return `Create ${one}`
    case 'update':
      return `Update ${one}`
    case 'delete':
      return `Delete ${one}`
    case 'link':
      return `Link ${one}`
    case 'unlink':
      return `Unlink ${one}`
    default: {
      const said = operationWords(operation).join(' ')
      return `${said[0].toUpperCase()}${said.slice(1)}`
    }
  }
}

/** The operationId of a kind (`listProducts`, `getProductBySku`); an operation of its own keeps its name. */
function nameOf(kind: OperationKind, resource: string, by: string[], operation: string): string {
  const one = words(resource)
  const many = [...one.slice(0, -1), plural(singular(one.at(-1) ?? 'item'))]
  const byWords = by.length > 0 ? ['by', ...by.flatMap((field) => words(field))] : []
  switch (kind) {
    case 'get':
      return camel(['get', ...one])
    case 'list':
      return camel(['list', ...many])
    case 'find':
      return camel(['get', ...one, ...byWords])
    case 'listByParent':
      return camel(['list', ...many, ...byWords])
    case 'create':
    case 'update':
    case 'delete':
    case 'link':
    case 'unlink':
      return camel([kind, ...one])
    default:
      return camel(operationWords(operation))
  }
}

/** The usual status of a successful answer. */
function statusOf(kind: OperationKind, returnsNothing: boolean): number {
  if (kind === 'create') return 201
  if (returnsNothing) return 204
  return 200
}

/** The usual verb of a kind; an update by its style (a full replacement is `PUT`, changes only `PATCH`). */
function methodOf(kind: OperationKind, updates: UpdateStyle | undefined): HttpMethod {
  switch (kind) {
    case 'create':
    case 'link':
    case 'custom':
      return 'POST'
    case 'update':
      return updates && updates !== 'full' ? 'PATCH' : 'PUT'
    case 'delete':
    case 'unlink':
      return 'DELETE'
    default:
      return 'GET'
  }
}

/**
 * The errors an operation may answer: what the contract says; else what its kind usually raises, and the errors its
 * signature declares (`throws`, `@throws`) by the words of their names (`DuplicateSkuException` → conflict).
 */
function errorsOf(operation: OperationAnalysis, kind: OperationKind, hasKey: boolean): DomainErrorKind[] {
  if (operation.errors && operation.errors.length > 0) return [...new Set(operation.errors.map((error) => error.kind))]
  const kinds: DomainErrorKind[] = []
  if (hasKey || kind === 'find') kinds.push('notFound')
  for (const thrown of operation.operation.throws) {
    const declared = errorKindOf(thrown.name)
    if (declared && !kinds.includes(declared)) kinds.push(declared)
  }
  return kinds
}

const waits = (confidence: Confidence) => confidence === 'review' || confidence === 'conflict'

/** The proposed endpoint of an operation, before the user's edits. */
function propose(
  controller: string,
  resource: string | null,
  base: string,
  operation: OperationAnalysis,
  input: DesignInput,
  http: ControllerHttp | undefined,
  edit: EndpointEdit,
): Endpoint {
  const id = `${controller}.${operation.operation.name}`
  const decided = edit.kind !== undefined
  const kind = edit.kind ?? operation.kind
  const listed =
    input.contract?.controllers
      .find((item) => item.name === controller)
      ?.operations.find((item) => item.name === operation.operation.name) ?? null
  // The contract's roles hold for the contract's kind
  const keyFields = input.contract?.controllers.find((item) => item.name === controller)?.key?.fields ?? null
  const roles = rolesOf(operation, kind, new Set(input.typeNames), listed && listed.kind === kind ? listed.parameters : null, keyFields)
  const resourceName = resource ?? controller.replace(/Controller$/, '')
  const parameters: EndpointParameter[] = []
  let body: string | null = null
  const by = kind === operation.kind ? (operation.by ?? []) : []
  let filterIndex = 0
  const read = ['get', 'list', 'find', 'listByParent'].includes(kind)
  // A value beside a body of a type (`update(id, changes, version)`) cannot share its JSON object, and a DELETE has no
  // body: those values are query values
  const typedBody = roles.some((role, index) => role === 'body' && operation.operation.parameters[index].type !== null)
  for (const [index, parameter] of operation.operation.parameters.entries()) {
    const role = roles[index]
    const type = parameter.typeText || null
    const optional = parameter.default !== undefined || parameter.optional === true
    if (role === 'key') parameters.push({ name: parameter.name, in: 'path', type, optional: false })
    else if (role === 'paging') parameters.push({ name: parameter.name, in: 'query', type, optional: true, paging: true })
    else if (role === 'filter') {
      const field = listed?.parameters[index]?.field ?? by[filterIndex] ?? parameter.name
      filterIndex++
      parameters.push({
        name: parameter.name,
        in: kind === 'find' || kind === 'listByParent' ? 'path' : 'query',
        type,
        optional: false,
        field,
      })
    } else if (role === 'body' && body === null && parameter.type) {
      body = simple(parameter.type.name)
      parameters.push({ name: parameter.name, in: 'body', type, optional: false })
    } else parameters.push({ name: parameter.name, in: read || typedBody || kind === 'delete' ? 'query' : 'body', type, optional })
  }
  const keys = parameters.filter((parameter) => parameter.in === 'path' && parameter.field === undefined)
  const lookups = parameters.filter((parameter) => parameter.in === 'path' && parameter.field !== undefined)
  const keyPath = keys.map((parameter) => `{${parameter.name}}`)
  let path: string
  if (kind === 'find')
    path = joinPath(base, ...lookups.flatMap((parameter) => [`by-${kebab(words(parameter.field!))}`, `{${parameter.name}}`]))
  else if (kind === 'listByParent') path = parentPath(base, lookups)
  else if (kind === 'custom') path = joinPath(base, ...keyPath, actionOf(operation.operation.name, resource))
  else path = joinPath(base, ...keyPath)
  const returnsNothing = operation.result.shape === 'none'
  let method = methodOf(kind, operation.updates)
  const status = statusOf(kind, returnsNothing)
  let declared = false
  const route = http?.routes[operation.operation.name]
  if (route) {
    method = route.method
    path = joinPath(base, route.path)
    declared = true
  }
  const pending = !decided && (waits(operation.confidence) || (kind === 'custom' && !declared))
  const filters = parameters.filter((parameter) => parameter.field !== undefined).map((parameter) => parameter.field!)
  const endpoint: Endpoint = {
    id,
    operation: operation.operation.name,
    kind,
    group: GROUP_OF[kind],
    confidence: decided ? 'exact' : operation.confidence,
    reasons: operation.reasons,
    pending,
    included: true,
    exposed: false,
    method,
    path,
    status,
    name: nameOf(kind, resourceName, filters, operation.operation.name),
    summary: summaryOf(kind, resourceName, filters, operation.operation.name),
    access: 'default',
    roles: [],
    parameters,
    body,
    response: { type: operation.result.item ? simple(operation.result.item.name) : null, shape: operation.result.shape },
    errors: errorsOf(operation, kind, keys.length > 0),
    pagination: (kind === 'list' || kind === 'listByParent') && roles.includes('paging'),
    filters,
    declared,
    edited: [],
  }
  if (operation.updates && kind === 'update') endpoint.updates = operation.updates
  // The user's changes on top of the proposal
  const edited: (keyof EndpointEdit)[] = []
  if (edit.included !== undefined) {
    endpoint.included = edit.included
    edited.push('included')
  }
  if (decided) edited.push('kind')
  if (edit.method) {
    endpoint.method = edit.method
    edited.push('method')
  }
  if (edit.path !== undefined) {
    endpoint.path = edit.path
    edited.push('path')
  }
  if (edit.status !== undefined) {
    endpoint.status = edit.status
    edited.push('status')
  }
  if (edit.access) {
    endpoint.access = edit.access
    edited.push('access')
  }
  if (edit.roles) {
    endpoint.roles = edit.roles
    edited.push('roles')
  }
  if (edit.summary !== undefined) {
    endpoint.summary = edit.summary
    edited.push('summary')
  }
  endpoint.edited = edited
  return endpoint
}

/** Makes the operationIds unique: a repeated one gets a number (`getProduct2`). */
function uniqueNames(resources: ResourceDesign[]): void {
  const seen = new Map<string, number>()
  for (const resource of resources)
    for (const endpoint of resource.endpoints) {
      const count = (seen.get(endpoint.name) ?? 0) + 1
      seen.set(endpoint.name, count)
      if (count > 1) endpoint.name = `${endpoint.name}${count}`
    }
}

/**
 * Builds the design of every controller from its analysis and the user's edits.
 *
 * @param input What was read: the analysis, the HTTP each controller declares, the contract and the type names.
 * @param edits What the user changed.
 */
export function buildDesign(input: DesignInput, edits: DesignEdits): ApiDesign {
  const resources = input.analysis.components.map((item): ResourceDesign => {
    const controller = item.component.name
    const resource = item.resource?.name ?? null
    const http = input.http[controller]
    const edit = edits.resources[controller] ?? {}
    const declaredBase = http?.base ?? null
    const base = edit.base ?? (declaredBase !== null ? joinPath(declaredBase) : defaultBase(resource, controller))
    const endpoints = item.operations.map((operation) =>
      propose(controller, resource, base, operation, input, http, edits.endpoints[`${controller}.${operation.operation.name}`] ?? {}),
    )
    const available = ACCESS_GROUPS.filter((group) => endpoints.some((endpoint) => endpoint.group === group))
    const recommended = Object.fromEntries(ACCESS_GROUPS.map((group) => [group, available.includes(group)])) as Record<AccessGroup, boolean>
    const allowed = { ...recommended, ...edit.allowed }
    const confirmed = edit.confirmed === true
    for (const endpoint of endpoints)
      endpoint.exposed = confirmed && endpoint.included && !endpoint.pending && (endpoint.group === 'custom' || allowed[endpoint.group])
    return {
      controller,
      resource,
      base,
      baseDeclared: edit.base === undefined && declaredBase !== null,
      access: { available, recommended, allowed, confirmed },
      endpoints,
    }
  })
  uniqueNames(resources)
  const pending =
    resources.filter((resource) => !resource.access.confirmed && resource.endpoints.length > 0).length +
    resources.flatMap((resource) => resource.endpoints).filter((endpoint) => endpoint.included && endpoint.pending).length
  return { resources, pending }
}

// Edits: each returns new edits, so undo and redo keep the previous ones

/** Changes an endpoint; `undefined` values reset what they name to the proposal. */
export function editEndpoint(edits: DesignEdits, id: string, change: EndpointEdit): DesignEdits {
  const merged: EndpointEdit = { ...edits.endpoints[id], ...change }
  for (const key of Object.keys(change) as (keyof EndpointEdit)[]) if (change[key] === undefined) delete merged[key]
  return { ...edits, endpoints: { ...edits.endpoints, [id]: merged } }
}

/** Changes a resource: its base path, what the API may do, or its confirmation. */
export function editResource(edits: DesignEdits, controller: string, change: ResourceEdit): DesignEdits {
  const current = edits.resources[controller] ?? {}
  const merged: ResourceEdit = { ...current, ...change, allowed: { ...current.allowed, ...change.allowed } }
  if (Object.keys(merged.allowed ?? {}).length === 0) delete merged.allowed
  if ('base' in change && change.base === undefined) delete merged.base
  return { ...edits, resources: { ...edits.resources, [controller]: merged } }
}

/** Forgets every change of an endpoint. */
export function resetEndpoint(edits: DesignEdits, id: string): DesignEdits {
  const endpoints = { ...edits.endpoints }
  delete endpoints[id]
  return { ...edits, endpoints }
}
