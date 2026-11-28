/**
 * The HTTP a controller already has (decision 15): routes declared on the controller and its methods with the
 * annotations, decorators or attributes of its framework. A controller of CRUD2Controller has none; a
 * hand-written one may. What is found is respected, the routes that are missing are added, and what does not
 * match is reported.
 *
 * Only what the code declares is read. Laravel's routes live in route files, not in the controller, so a
 * Laravel controller shows no HTTP of its own here.
 */
import type { Annotation } from '../code/declarations.ts'
import type { ControllerComponent, LanguageId, Operation } from '../surface/types.ts'

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

/** A route a method declares: its verb and its path below the controller's, with parameters in braces. */
export interface DeclaredRoute {
  method: HttpMethod
  /** As written, with parameters normalized to `{name}`; '' for the controller's own path */
  path: string
  /** The annotation it was read from, to explain it (`GetMapping`, `HttpGet`, `Route`) */
  from: string
}

/** The HTTP of one controller: its base path and the route of each method that declares one. */
export interface ControllerHttp {
  /** The path every route of the controller starts with, when it declares one */
  base: string | null
  /** By operation name */
  routes: Record<string, DeclaredRoute>
}

const simple = (name: string) => name.split(/[.\\]/).pop()!

/** The first string literal of an annotation's arguments: `"/products"`, `'{id}'`, `value = "/x"`. */
function firstString(args: string | undefined): string | null {
  if (!args) return null
  const match = /(?:^|[(,=:\s])\s*(?:path\s*[=:]\s*|value\s*[=:]\s*|template\s*[=:]\s*)?["'`]([^"'`]*)["'`]/.exec(args)
  return match ? match[1] : null
}

/** A path with its parameters in braces, whatever the framework writes: `:id` and `<int:id>` give `{id}`. */
export function normalizePath(path: string): string {
  return path
    .replace(/<(?:\w+:)?([A-Za-z_]\w*)>/g, '{$1}')
    .replace(/\{([A-Za-z_]\w*)(?::[^}]*)?\}/g, '{$1}')
    .replace(/(^|\/):([A-Za-z_]\w*)/g, '$1{$2}')
}

/** Verbs named by an annotation (Spring, NestJS, ASP.NET Core) or by the decorator of a Python router. */
const VERB_OF: Record<string, HttpMethod> = {
  GetMapping: 'GET',
  PostMapping: 'POST',
  PutMapping: 'PUT',
  PatchMapping: 'PATCH',
  DeleteMapping: 'DELETE',
  Get: 'GET',
  Post: 'POST',
  Put: 'PUT',
  Patch: 'PATCH',
  Delete: 'DELETE',
  HttpGet: 'GET',
  HttpPost: 'POST',
  HttpPut: 'PUT',
  HttpPatch: 'PATCH',
  HttpDelete: 'DELETE',
  get: 'GET',
  post: 'POST',
  put: 'PUT',
  patch: 'PATCH',
  delete: 'DELETE',
}

/** Annotations that give a path, and a verb through their arguments (`method = RequestMethod.GET`, `methods: ['GET']`). */
const ROUTE_ANNOTATIONS = new Set(['RequestMapping', 'Route', 'Controller', 'api_view'])

/** The verb named in the arguments of a generic route annotation. */
function verbIn(args: string | undefined): HttpMethod | null {
  const match = args && /\b(GET|POST|PUT|PATCH|DELETE)\b/i.exec(args)
  return match ? (match[1].toUpperCase() as HttpMethod) : null
}

/** The route an operation declares, if any. */
function routeOf(operation: Operation, language: LanguageId): DeclaredRoute | null {
  for (const annotation of operation.annotations) {
    const name = simple(annotation.name)
    // Python's routers are written `@router.get(…)`: a lower-case verb counts only as the last part of a name
    const lower = name === name.toLowerCase()
    const verb = VERB_OF[name] && (!lower || (language === 'python' && annotation.name.includes('.'))) ? VERB_OF[name] : null
    if (verb) return { method: verb, path: normalizePath(firstString(annotation.args) ?? ''), from: name }
    if (ROUTE_ANNOTATIONS.has(name)) {
      const method = verbIn(annotation.args)
      if (method) return { method, path: normalizePath(firstString(annotation.args) ?? ''), from: name }
    }
  }
  return null
}

/** Methods of Django REST Framework's view sets, which are routes by their names. */
const VIEW_SET_METHODS: Record<string, { method: HttpMethod; path: string }> = {
  list: { method: 'GET', path: '' },
  create: { method: 'POST', path: '' },
  retrieve: { method: 'GET', path: '{pk}' },
  update: { method: 'PUT', path: '{pk}' },
  partial_update: { method: 'PATCH', path: '{pk}' },
  destroy: { method: 'DELETE', path: '{pk}' },
}

const VIEW_SETS = new Set(['ViewSet', 'GenericViewSet', 'ModelViewSet', 'ReadOnlyModelViewSet'])

/** The path a controller declares for all its routes. */
function baseOf(annotations: Annotation[]): string | null {
  for (const annotation of annotations) {
    if (!ROUTE_ANNOTATIONS.has(simple(annotation.name))) continue
    const path = firstString(annotation.args)
    if (path !== null) return normalizePath(path)
  }
  return null
}

/** Reads the HTTP a controller declares. */
export function httpOf(component: ControllerComponent, language: LanguageId): ControllerHttp {
  const routes: Record<string, DeclaredRoute> = {}
  const viewSet = component.signal.kind === 'framework' && VIEW_SETS.has(component.signal.base)
  for (const operation of component.operations) {
    const route = routeOf(operation, language)
    if (route) routes[operation.name] = route
    else if (viewSet && VIEW_SET_METHODS[operation.name])
      routes[operation.name] = {
        ...VIEW_SET_METHODS[operation.name],
        from: component.signal.kind === 'framework' ? component.signal.base : '',
      }
  }
  return { base: baseOf(component.declaration.annotations), routes }
}

/** Whether a controller already has HTTP of its own. */
export const hasHttp = (http: ControllerHttp) => http.base !== null || Object.keys(http.routes).length > 0
