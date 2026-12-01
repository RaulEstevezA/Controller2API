/**
 * The plan of the HTTP layer, the same for every framework: which endpoints are written (exposed and without an
 * error), what each one takes and returns, the domain errors it answers, who may call it, and the types the
 * OpenAPI contract describes. Each framework's writer only spells it in its own way (Strategy pattern).
 */
import type { DomainError, DomainErrorKind } from '../analysis/operations.ts'
import type { TypeDecl } from '../code/declarations.ts'
import type { ApiDesign, Endpoint, HttpMethod } from '../design/design.ts'
import { blockedEndpoints, type Problem } from '../design/validate.ts'
import type { ControllerContract } from '../importers/contract/controllerContract.ts'
import type { ControllerSurface, LanguageId } from '../surface/types.ts'
import { words } from '../analysis/words.ts'
import { errorKindOf, fieldKind, isWrapper, optionalField, type FieldKind } from './kinds.ts'
import { rulesOf, type FieldRules } from './rules.ts'
import { frameworkFor, type FrameworkId, type GenerationSettings } from './settings.ts'

/**
 * How a value that pages a list is read when the request leaves it out or goes too far: the method's own default
 * or a usual one, kept between a minimum and, for the size of a page, a maximum (decision 29, API4).
 */
export interface PlanPage {
  fallback: number
  minimum: number
  maximum: number | null
}

/** The largest page the API answers; a larger one is taken as this. */
export const MAX_PAGE_SIZE = 100

/** The usual size of a page when neither the request nor the method says it. */
export const DEFAULT_PAGE_SIZE = 20

/** Paging values by what they say: where the page starts, or how long it is. */
const PAGE_STARTS = new Set(['offset', 'skip', 'page'])
const PAGE_SIZES = new Set(['limit', 'size', 'per page', 'page size', 'take', 'first'])

/** The paging of a value of the query: an integer that starts a page or sizes it; null for any other (a cursor). */
function pageOf(name: string, kind: FieldKind | null, declared: string | undefined): PlanPage | null {
  const said = words(name).join(' ')
  if ((kind !== 'integer' && kind !== 'number') || (!PAGE_STARTS.has(said) && !PAGE_SIZES.has(said))) return null
  const size = PAGE_SIZES.has(said)
  const minimum = size || said === 'page' ? 1 : 0
  const fallback = declared !== undefined && /^-?\d+$/.test(declared.trim()) ? Number(declared.trim()) : size ? DEFAULT_PAGE_SIZE : minimum
  return { fallback, minimum, maximum: size ? MAX_PAGE_SIZE : null }
}

/** A value the request carries, with its kind for checking and documenting it. */
export interface PlanValue {
  name: string
  /** As the language writes its type, when the code gives it */
  type: string | null
  kind: FieldKind | null
  optional: boolean
  /** The rules its annotations declare (lengths, ranges, e-mail), when it has any */
  rules?: FieldRules
  /** It pages a list: what it is when the request leaves it out, and its limits */
  page?: PlanPage
}

/** A field of a type the endpoints take or return. */
export type PlanField = PlanValue

/** A type the endpoints take or return, with where it is declared. */
export interface PlanType {
  name: string
  module: string
  /** The file it was read from, when the input names it */
  file?: string
  fields: PlanField[]
  /** Its declaration, for the writers that read more of it (constraints, records) */
  declaration: TypeDecl | null
}

export interface PlanEndpoint {
  id: string
  /** The handler's name and the operationId */
  name: string
  summary: string
  method: HttpMethod
  /** Below the resource's base, with parameters in braces; '' for the base itself */
  path: string
  /** The whole path */
  fullPath: string
  status: number
  /** The controller's method it calls, with its arguments in order */
  operation: string
  /** What the controller's method returns, as written (`ProductRead`, `List<ProductRead>`, `void`) */
  returns: string
  async: boolean
  /** In the order the controller's method takes them, with their default value as written when they have one */
  arguments: (PlanValue & { in: 'path' | 'query' | 'body'; default?: string })[]
  /** The type of the body when it is one parameter of the method; `fields` when several values travel in it */
  body: { type: string } | { fields: PlanValue[] } | null
  /** What a successful answer holds: nothing, one value or a list of them */
  response: { type: string | null; kind: FieldKind | null; many: boolean } | null
  errors: DomainErrorKind[]
  /** Who may call it, resolved from the project setting */
  access: 'public' | 'authenticated' | 'roles'
  roles: string[]
  /** Its object is chosen by a key in the path: whether it belongs to the caller is left as a security TODO */
  ownership: boolean
  /** The controller already serves this route with its own HTTP (decision 15): nothing is written for it */
  declared: boolean
}

export interface PlanResource {
  controller: string
  module: string
  file?: string
  resource: string
  base: string
  /** The parameters of the controller's constructor, to register it where the container needs it */
  dependencies: { name: string; type: string }[]
  endpoints: PlanEndpoint[]
}

export interface HttpPlan {
  language: LanguageId
  framework: FrameworkId
  settings: GenerationSettings
  /** The dependency container the controllers are registered in, as CRUD2Controller's contract says; `none` otherwise */
  container: string
  resources: PlanResource[]
  /** The domain errors the endpoints answer whose type can be imported: from the input's types, its imports or a module */
  errors: DomainError[]
  /** The domain errors named without saying where they live (a `throws` read by its name): left as a TODO */
  unplacedErrors: DomainError[]
  types: PlanType[]
  /** Every role an endpoint names */
  roles: string[]
  /** Where each type of the input is declared, by name, to import it */
  locations: ControllerSurface['locations']
  /**
   * The module of each name the layer imports (controllers, types, errors): the code's when it says it, else the
   * contract's; '' when neither says it, and each writer then imports it from where it expects the input to be
   */
  modules: Record<string, string>
  /** What the input's files import, as written, to import the same names */
  imports: string[]
}

/** The module the contract gives a name, or ''. */
const contractModule = (contract: ControllerContract | null, name: string) =>
  [...(contract?.types ?? []), ...(contract?.controllers ?? []), ...(contract?.errors ?? [])].find((item) => item.name === name)?.module ??
  ''

const simple = (name: string) => name.split(/[.\\]/).pop()!

/** The `rules` key of a value, only when it has rules. */
const withRules = (rules: FieldRules | undefined) => (rules ? { rules } : {})

/** Types that carry an error: their names end like one, or they extend an exception. */
const ERROR_BASES = /(Exception|Error|Throwable)$/

/** The domain errors of the input: the contract's, else the types whose names say their kind. */
function domainErrors(surface: ControllerSurface, contract: ControllerContract | null): DomainError[] {
  if (contract && contract.errors.length > 0) return contract.errors
  return surface.types
    .filter((type) => ERROR_BASES.test(type.name) || type.supertypes.some((supertype) => ERROR_BASES.test(simple(supertype.name))))
    .map((type) => ({ kind: errorKindOf(type.name), name: type.name, module: surface.locations[type.name]?.module ?? '' }))
    .filter((error): error is DomainError => error.kind !== null)
}

/** The module of every name the input declares or the contract lists: the code's first, then the contract's. */
function modulesOf(surface: ControllerSurface, contract: ControllerContract | null): Record<string, string> {
  const modules: Record<string, string> = {}
  const listed = [...(contract?.types ?? []), ...(contract?.controllers ?? []), ...(contract?.errors ?? [])]
  for (const item of listed) if (item.module !== '') modules[item.name] = item.module
  for (const [name, location] of Object.entries(surface.locations)) {
    if (location.module !== '') modules[name] = location.module
    // A Python file is its module: `controllers/book.py` → `controllers.book`, `controllers/__init__.py` → `controllers`
    else if (surface.language === 'python' && location.file?.endsWith('.py'))
      modules[name] = location.file
        .replace(/\.py$/, '')
        .replace(/(^|\/)__init__$/, '')
        .split('/')
        .filter((part) => part !== '')
        .join('.')
  }
  for (const name of Object.keys(surface.locations)) modules[name] ??= ''
  return modules
}

/** The fields of a type: the contract's when it lists the type, else read from its declaration. */
/**
 * Annotations of a relation an ORM loads (JPA, Doctrine): the related object does not travel in a request, its key
 * does (`productId` beside `product`).
 */
const RELATIONS = new Set(['ManyToOne', 'OneToMany', 'OneToOne', 'ManyToMany'])

function fieldsOf(type: TypeDecl, contract: ControllerContract | null, classes: ReadonlySet<string>): PlanField[] {
  const listed = contract?.types.find((item) => item.name === type.name)
  const declared = type.fields.filter(
    (field) => !field.static && !field.annotations.some((annotation) => RELATIONS.has(simple(annotation.name))),
  )
  return declared.map((field) => {
    // A wrapper (`Patch<String>`) says more than the contract, which may take it for an object
    const fromContract = isWrapper(field.type) ? undefined : listed?.fields.find((item) => item.name === field.name)
    return {
      name: field.name,
      type: field.typeText || null,
      kind: fromContract?.kind ?? fieldKind(field.type, classes),
      optional: fromContract?.optional ?? optionalField(field),
      ...withRules(rulesOf(field)),
    }
  })
}

/** Whether a type name is a list: `List<X>`, `X[]`, `list[X]`. */
const isList = (text: string) =>
  /^(List|list|Iterable|Collection|Set|IEnumerable|IList|IReadOnlyList|Array|ReadonlyArray|Sequence)\b|\[\]$/.test(text)

/** Bases of Django REST framework's views: a controller on them declares its HTTP in DRF, not in FastAPI. */
const DRF_BASES = new Set(['APIView', 'GenericAPIView', 'ViewSet', 'GenericViewSet', 'ModelViewSet', 'ReadOnlyModelViewSet'])

/** The framework a controller's own HTTP is written in: its routes only exist when that framework is chosen. */
function declaringFramework(language: LanguageId, component: ControllerSurface['components'][number]): FrameworkId {
  switch (language) {
    case 'java':
      return 'springBoot'
    case 'csharp':
      return 'aspnetCore'
    case 'php':
      return 'symfony'
    case 'typescript':
      return 'nestjs'
    case 'python':
      return component.signal.kind === 'framework' && DRF_BASES.has(component.signal.base) ? 'djangoRest' : 'fastapi'
  }
}

function planEndpoint(
  endpoint: Endpoint,
  base: string,
  surface: ControllerSurface,
  settings: GenerationSettings,
  component: ControllerSurface['components'][number],
): PlanEndpoint {
  const classes = new Set(surface.types.map((type) => type.name))
  const operation = component.operations.find((item) => item.name === endpoint.operation)!
  const values = endpoint.parameters.map((parameter) => {
    const declared = operation.parameters.find((item) => item.name === parameter.name)
    const kind = declared ? fieldKind(declared.type, classes) : null
    const page = parameter.paging ? pageOf(parameter.name, kind, declared?.default) : null
    return {
      name: parameter.name,
      type: parameter.type,
      kind,
      optional: parameter.optional,
      in: parameter.in,
      ...(declared?.default !== undefined ? { default: declared.default } : {}),
      ...withRules(declared ? rulesOf(declared) : undefined),
      ...(page ? { page } : {}),
    }
  })
  const bodyValues = values.filter((value) => value.in === 'body')
  const body = endpoint.body
    ? { type: endpoint.body }
    : bodyValues.length > 0
      ? { fields: bodyValues.map(({ name, type, kind, optional }) => ({ name, type, kind, optional })) }
      : null
  const auth = settings.auth !== 'none'
  // An API key has no roles: an endpoint for some roles needs any key (the design warns about it)
  const chosen = endpoint.access === 'default' ? settings.defaultAccess : endpoint.access
  const access = !auth ? 'public' : chosen === 'roles' && settings.auth !== 'jwt' ? 'authenticated' : chosen
  const responseType = endpoint.response.type
  const many = endpoint.response.shape === 'many' || endpoint.response.shape === 'page' || isList(operation.returnsText)
  return {
    id: endpoint.id,
    name: endpoint.name,
    summary: endpoint.summary,
    method: endpoint.method,
    path: endpoint.path === base ? '' : endpoint.path.startsWith(`${base}/`) ? endpoint.path.slice(base.length) : endpoint.path,
    fullPath: endpoint.path,
    status: endpoint.status,
    operation: endpoint.operation,
    returns: operation.returnsText,
    async: operation.async,
    arguments: values,
    body,
    response:
      endpoint.status === 204 || endpoint.response.shape === 'none'
        ? null
        : {
            type: responseType,
            kind: responseType ? (classes.has(responseType) ? 'object' : fieldKind({ name: responseType, args: [] }, classes)) : null,
            many,
          },
    errors: endpoint.errors,
    access: access === 'roles' && endpoint.roles.length === 0 ? 'authenticated' : access,
    roles: access === 'roles' ? endpoint.roles : [],
    ownership: endpoint.parameters.some((parameter) => parameter.in === 'path' && parameter.field === undefined),
    declared: endpoint.declared && declaringFramework(surface.language, component) === frameworkFor(surface.language, settings),
  }
}

/**
 * Plans the HTTP layer of a design.
 *
 * @param design The design, with the user's edits.
 * @param problems Its checks: an endpoint with an error is left out.
 * @param surface The controllers and the types read.
 * @param contract CRUD2Controller's contract, when given.
 * @param settings The settings of the layer.
 */
export function planHttp(
  design: ApiDesign,
  problems: Problem[],
  surface: ControllerSurface,
  contract: ControllerContract | null,
  settings: GenerationSettings,
): HttpPlan {
  const blocked = blockedEndpoints(problems)
  const classes = new Set(surface.types.map((type) => type.name))
  const resources = design.resources
    .map((resource): PlanResource => {
      const component = surface.components.find((item) => item.name === resource.controller)!
      const constructor = component.declaration.methods.find((method) => method.constructor)
      return {
        controller: resource.controller,
        module: surface.locations[resource.controller]?.module || contractModule(contract, resource.controller),
        ...(surface.locations[resource.controller]?.file ? { file: surface.locations[resource.controller]!.file } : {}),
        resource: resource.resource ?? resource.controller.replace(/Controller$/, ''),
        base: resource.base,
        dependencies: (constructor?.parameters ?? []).map((parameter) => ({ name: parameter.name, type: parameter.typeText })),
        endpoints: resource.endpoints
          .filter((endpoint) => endpoint.exposed && !blocked.has(endpoint.id))
          .map((endpoint) => planEndpoint(endpoint, resource.base, surface, settings, component)),
      }
    })
    .filter((resource) => resource.endpoints.length > 0)
  const endpoints = resources.flatMap((resource) => resource.endpoints)
  // The types the endpoints take and return, in the order they are first used
  const used: string[] = []
  const collect = (name: string | null | undefined) => {
    if (name && classes.has(name) && !used.includes(name)) used.push(name)
  }
  for (const endpoint of endpoints) {
    if (endpoint.body && 'type' in endpoint.body) collect(endpoint.body.type)
    collect(endpoint.response?.type)
  }
  // Types inside the used ones (an address in a customer) are described too
  for (let index = 0; index < used.length; index++) {
    const type = surface.types.find((item) => item.name === used[index])!
    for (const field of type.fields) {
      const inner = field.type ? [field.type, ...field.type.args] : []
      for (const ref of inner) collect(simple(ref.name))
    }
  }
  const types = used.map((name): PlanType => {
    const declaration = surface.types.find((type) => type.name === name)!
    const location = surface.locations[name]
    return {
      name,
      module: location?.module || contractModule(contract, name),
      ...(location?.file ? { file: location.file } : {}),
      fields: fieldsOf(declaration, contract, classes),
      declaration,
    }
  })
  const kinds = new Set(endpoints.flatMap((endpoint) => endpoint.errors))
  const answered = domainErrors(surface, contract).filter((error) => error.name !== '' && kinds.has(error.kind))
  // Code that names a type nobody can import does not build: such an error is left for the user to place
  const placed = (error: DomainError) =>
    error.module !== '' || surface.locations[error.name] !== undefined || surface.imports.some((line) => simple(line) === error.name)
  const errors = answered.filter(placed)
  const unplacedErrors = answered.filter((error) => !placed(error))
  const roles = [...new Set(endpoints.flatMap((endpoint) => endpoint.roles))]
  return {
    language: surface.language,
    framework: frameworkFor(surface.language, settings),
    settings,
    container: contract?.container ?? 'none',
    resources,
    errors,
    unplacedErrors,
    types,
    roles,
    locations: surface.locations,
    modules: modulesOf(surface, contract),
    imports: surface.imports,
  }
}
