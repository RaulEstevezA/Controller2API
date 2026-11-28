/**
 * What each operation of a component does: create, get, list, update, delete, find by a field, list by a
 * parent, or something of its own. Decision 4 (docs/decisions.md): the name and the signature are read
 * separately, and how they agree gives the confidence.
 *
 * | Signals                                          | Confidence |
 * |--------------------------------------------------|------------|
 * | Inherited from a framework interface             | exact      |
 * | Name and signature agree                         | probable   |
 * | Only the name (no types) or a field not found    | review     |
 * | The signature contradicts the name               | conflict   |
 * | No verb is recognized                            | none       |
 */
import type { ParameterDecl } from '../code/declarations.ts'
import type { ControllerComponent, Operation } from '../surface/types.ts'
import type { Confidence } from './confidence.ts'
import type { ResourceInfo } from './resource.ts'
import { resultShape, type Result } from './shape.ts'
import { camel, operationWords, singular, words } from './words.ts'

/** The operation kinds of the suite's contracts (DB2CRUD's `crud-contract`, CRUD2Controller's `controller-contract`), plus `custom`. */
export type OperationKind = 'create' | 'get' | 'list' | 'update' | 'delete' | 'find' | 'listByParent' | 'link' | 'unlink' | 'custom'

/** Why an operation got its kind and confidence; each one is explained to the user. */
export type Reason =
  | { code: 'framework'; base: string }
  | { code: 'verb'; verb: string }
  | { code: 'signature' }
  | { code: 'noTypes' }
  | { code: 'signatureMismatch'; expected: Result['shape'][] }
  | { code: 'field'; field: string }
  | { code: 'missingField'; field: string }
  | { code: 'noVerb' }
  | { code: 'duplicate'; others: string[] }
  /** CRUD2Controller's controller-contract says what the operation is */
  | { code: 'contract' }

export interface OperationAnalysis {
  operation: Operation
  kind: OperationKind
  confidence: Confidence
  reasons: Reason[]
  result: Result
  /** The fields a `find` or `listByParent` looks rows up by, as the entity names them when it was read */
  by?: string[]
  /** The domain errors the operation raises, when CRUD2Controller's controller-contract says them */
  errors?: DomainError[]
  /** How an `update` takes its changes, when CRUD2Controller's controller-contract says it */
  updates?: UpdateStyle
}

/** The three domain errors of the suite: what Controller2API turns into 404, 409 and 422. */
export type DomainErrorKind = 'notFound' | 'conflict' | 'validation'

/** A domain error and the type that carries it, where it is declared. */
export interface DomainError {
  kind: DomainErrorKind
  name: string
  module: string
}

/** How an update takes its changes (DB2CRUD's `types[].updates`): only the fields sent, or all of them. */
export type UpdateStyle = 'patch' | 'optional' | 'full' | 'partial'

/** First words that say what an operation does. `save` stores a new or a changed row: read as `create`. */
const VERBS: Record<string, OperationKind> = {
  create: 'create',
  add: 'create',
  insert: 'create',
  save: 'create',
  register: 'create',
  persist: 'create',
  store: 'create',
  get: 'get',
  find: 'get',
  fetch: 'get',
  read: 'get',
  load: 'get',
  retrieve: 'get',
  list: 'list',
  search: 'list',
  browse: 'list',
  all: 'list',
  paginate: 'list',
  update: 'update',
  edit: 'update',
  patch: 'update',
  modify: 'update',
  change: 'update',
  replace: 'update',
  delete: 'delete',
  remove: 'delete',
  destroy: 'delete',
  erase: 'delete',
  purge: 'delete',
}

/** Result shapes each kind may return. */
const SHAPES: Record<Exclude<OperationKind, 'custom'>, Result['shape'][]> = {
  create: ['one', 'none'],
  get: ['one', 'optional'],
  find: ['one', 'optional'],
  list: ['many', 'page'],
  listByParent: ['many', 'page'],
  update: ['one', 'none', 'optional'],
  delete: ['none', 'one', 'optional'],
  link: ['none', 'one', 'optional'],
  unlink: ['none', 'one', 'optional'],
}

/** Verbs that, naming another resource and taking two keys, add or remove a link between both
 * (`addTag(productId, tagId)`): a row of a many-to-many table, not a new resource. */
const LINK_VERBS: Record<string, 'link' | 'unlink'> = {
  add: 'link',
  attach: 'link',
  link: 'link',
  assign: 'link',
  remove: 'unlink',
  detach: 'unlink',
  unlink: 'unlink',
  unassign: 'unlink',
}

const simple = (name: string) => name.split(/[.\\]/).pop()!

/** The fields named after `by`: `findByCategoryIdAndStatus` gives `categoryId` and `status`. */
function byFields(rest: string[]): string[] {
  const at = rest.indexOf('by')
  if (at < 0) return []
  const fields: string[][] = [[]]
  const after = rest.slice(at + 1)
  for (const [index, word] of after.entries()) {
    if (word === 'order' && after[index + 1] === 'by') break
    // `OrderBy` of Spring Data derived queries sorts; it names no field
    if (word === 'and' || word === 'or') fields.push([])
    else fields.at(-1)!.push(word)
  }
  return fields.filter((field) => field.length > 0).map(camel)
}

/** Whether a parameter is the resource's key: its key type, or a name that ends in `id`. */
function isKey(parameter: ParameterDecl, resource: ResourceInfo | null): boolean {
  const keyType = resource?.key?.type
  if (keyType && parameter.type && simple(parameter.type.name) === simple(keyType.name)) return true
  const parameterWords = words(parameter.name)
  return parameterWords.at(-1) === 'id' || (resource?.key?.fields.includes(parameter.name) ?? false)
}

/** The kind the name of an operation says, with the fields it looks rows up by. */
function kindFromName(operation: Operation, resource: ResourceInfo | null): { kind: OperationKind; verb: string; by: string[] } | null {
  let list = operationWords(operation.name)
  // Django's asynchronous queries: aget, acreate
  if (operation.origin === 'inherited' && list.length === 1 && /^a[a-z]+$/.test(list[0]) && VERBS[list[0].slice(1)])
    list = [list[0].slice(1)]
  const verb = list[0]
  const kind = VERBS[verb]
  if (!kind) return null
  const rest = list.slice(1)
  const by = byFields(rest)
  const resourceWords = resource ? words(resource.name).map(singular) : []
  if (kind === 'get' || kind === 'list') {
    if (rest.includes('all') || kind === 'list') return { kind: 'list', verb, by }
    if (by.length > 0) {
      const keyFields = resource?.key?.fields ?? []
      const isKeyLookup = by.length === 1 && (by[0] === 'id' || keyFields.includes(by[0]) || by[0] === camel([...resourceWords, 'id']))
      return { kind: isKeyLookup ? 'get' : 'find', verb, by: isKeyLookup ? [] : by }
    }
    // `getProducts`: the plural of the resource names many of them
    const last = rest.at(-1)
    if (last && last !== singular(last) && resourceWords.includes(singular(last))) return { kind: 'list', verb, by }
    return { kind: 'get', verb, by }
  }
  return { kind, verb, by }
}

/** Whether the signature fits the kind: the shape of the result and the parameters it needs. */
function fits(kind: Exclude<OperationKind, 'custom'>, operation: Operation, result: Result, resource: ResourceInfo | null): boolean {
  if (!SHAPES[kind].includes(result.shape)) return false
  const parameters = operation.parameters.filter(
    (parameter) => !/^(CancellationToken|Pageable|Sort)$/.test(simple(parameter.type?.name ?? '')),
  )
  // Without a known key, any first parameter may be it: nothing contradicts the name
  if (kind === 'get') return parameters.length >= 1 && (!resource?.key || isKey(parameters[0], resource))
  if (kind === 'link' || kind === 'unlink') return parameters.length >= 2
  if (kind === 'create' || kind === 'find') return parameters.length >= 1
  if (kind === 'update') return parameters.length >= 1
  if (kind === 'delete') return parameters.length >= 1
  return true
}

/** Whether the code gives types to read the signature with (Python without hints does not). */
const typed = (operation: Operation) => operation.returns !== null || operation.parameters.some((parameter) => parameter.type !== null)

/** Field names of the resource, by their words, to find the field a derived query names. */
function resolveField(field: string, resource: ResourceInfo | null): string | null {
  const fields = resource?.type?.fields ?? []
  const wanted = camel(words(field))
  return fields.find((candidate) => camel(words(candidate.name)) === wanted)?.name ?? null
}

/**
 * Classifies one operation.
 *
 * @param operation An operation of a component.
 * @param resource The component's resource, which tells keys and fields apart.
 * @param frameworkBase The framework interface the component extends, for inherited operations.
 */
export function classify(
  operation: Operation,
  resource: ResourceInfo | null,
  frameworkBase?: string,
  otherResources: string[] = [],
): OperationAnalysis {
  const result = resultShape(operation.returns)
  const named = kindFromName(operation, resource)
  if (!named) return { operation, kind: 'custom', confidence: 'none', reasons: [{ code: 'noVerb' }], result }
  let kind = named.kind
  // A field that points to another resource: `categoryId`, or `kindCode` when `Kind` is a type of the input
  // The resource's own key is not a parent: `findAllById(ids)` lists rows by their keys
  const ownKeys = new Set(['id', ...(resource?.key?.fields ?? []), camel([...(resource ? words(resource.name).map(singular) : []), 'id'])])
  const isParent = (field: string) => {
    if (ownKeys.has(field)) return false
    const fieldWords = words(field)
    return fieldWords.at(-1) === 'id' || otherResources.some((other) => fieldWords.join(' ').startsWith(`${other} `))
  }
  // A list or a find whose result is many rows of a parent: `listByCategoryId`, `findByOrderId`
  if ((kind === 'find' || kind === 'list') && named.by.length > 0 && (result.shape === 'many' || result.shape === 'page')) {
    kind = named.by.every(isParent) ? 'listByParent' : 'list'
  }
  // `addTag(productId, tagId)`: the rest of the name is another resource
  const linkKind = LINK_VERBS[named.verb]
  const restWords = operationWords(operation.name).slice(1).map(singular).join(' ')
  if (linkKind && restWords !== '' && otherResources.includes(restWords) && operation.parameters.length >= 2) kind = linkKind
  const reasons: Reason[] = [{ code: 'verb', verb: named.verb }]
  const analysis: OperationAnalysis = { operation, kind, confidence: 'probable', reasons, result }
  if (named.by.length > 0) analysis.by = named.by.map((field) => resolveField(field, resource) ?? field)

  if (operation.origin === 'inherited' && frameworkBase) {
    analysis.confidence = 'exact'
    analysis.reasons = [{ code: 'framework', base: frameworkBase }]
    return analysis
  }
  if (!typed(operation)) {
    analysis.confidence = 'review'
    reasons.push({ code: 'noTypes' })
    return analysis
  }
  if (!fits(kind as Exclude<OperationKind, 'custom'>, operation, result, resource)) {
    analysis.confidence = 'conflict'
    reasons.push({ code: 'signatureMismatch', expected: SHAPES[kind as Exclude<OperationKind, 'custom'>] })
    return analysis
  }
  reasons.push({ code: 'signature' })
  // A derived query whose field the entity does not have may be misspelt or another table's
  if (resource?.type) {
    for (const field of named.by) {
      const found = resolveField(field, resource)
      if (found) reasons.push({ code: 'field', field: found })
      else {
        analysis.confidence = 'review'
        reasons.push({ code: 'missingField', field })
      }
    }
  }
  return analysis
}

/**
 * Classifies every operation of a component.
 *
 * @param types Names of the other types of the input, which tell a parent or a linked resource apart.
 */
export function classifyComponent(
  component: ControllerComponent,
  resource: ResourceInfo | null,
  types: string[] = [],
): OperationAnalysis[] {
  const base = component.signal.kind === 'framework' ? component.signal.base : undefined
  const own = resource ? words(resource.name).map(singular).join(' ') : ''
  const others = [...new Set(types.map((name) => words(name).map(singular).join(' ')))].filter((name) => name !== own && name !== '')
  const analyses = component.operations.map((operation) => classify(operation, resource, base, others))
  // Two declared ways to get a row by its key: neither is applied until the user chooses
  const gets = analyses.filter(
    (analysis) => analysis.kind === 'get' && analysis.operation.origin === 'declared' && analysis.confidence !== 'conflict',
  )
  if (gets.length > 1) {
    for (const analysis of gets) {
      analysis.confidence = 'conflict'
      analysis.reasons.push({ code: 'duplicate', others: gets.filter((other) => other !== analysis).map((other) => other.operation.name) })
    }
  }
  return analyses
}
