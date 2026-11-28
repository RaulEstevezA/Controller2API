/**
 * Checks of a design before any code is written. An endpoint with an error is left out of the HTTP layer and the
 * reason is shown; a warning is shown and the endpoint is kept. The security warnings say what Controller2API
 * cannot decide from the code (decision 29): they are repeated as comments in the generated code.
 */
import type { ApiDesign, Endpoint, ResourceDesign } from './design.ts'

export type ProblemCode =
  /** Two exposed endpoints answer the same verb and path */
  | 'duplicateRoute'
  /** The path names a parameter the controller's method does not take */
  | 'unknownPathParameter'
  /** A parameter of the method that belongs in the path is not in it */
  | 'missingPathParameter'
  /** The path is not a path: it must start with `/` and have no spaces or other characters a URL does not take */
  | 'invalidPath'
  /** A GET or DELETE that takes a body, which many clients and proxies drop */
  | 'bodyWithoutPayload'
  /** The route the controller declares uses a verb its kind does not usually use */
  | 'unusualVerb'
  /** The access of a resource was confirmed, but none of its endpoints is exposed */
  | 'nothingExposed'
  /** Security: whether the object of a request belongs to the caller depends on the business, not on the code */
  | 'ownership'
  /** Security: an endpoint that writes is open to anyone */
  | 'publicWrite'

export interface Problem {
  severity: 'error' | 'warning'
  code: ProblemCode
  /** The controller of the resource it is about */
  controller: string
  /** The endpoint it is about, when it is one */
  endpoint?: string
  params?: Record<string, string>
}

/** The parameters a path names: `/products/{id}/lines/{lineId}` gives `id` and `lineId`. */
export const pathParameters = (path: string) => [...path.matchAll(/\{([^}]+)\}/g)].map((match) => match[1])

/** A path with its parameters unnamed, so `/products/{id}` and `/products/{productId}` are the same route. */
const routeShape = (path: string) =>
  path
    .replace(/\{[^}]+\}/g, '{}')
    .replace(/\/+$/, '')
    .toLowerCase()

const VALID_PATH = /^\/[A-Za-z0-9\-._~{}/]*$/

/** The verbs each kind usually takes. */
const USUAL: Record<string, string[]> = {
  get: ['GET'],
  list: ['GET'],
  find: ['GET'],
  listByParent: ['GET'],
  create: ['POST', 'PUT'],
  update: ['PUT', 'PATCH', 'POST'],
  delete: ['DELETE', 'POST'],
}

function endpointProblems(resource: ResourceDesign, endpoint: Endpoint): Problem[] {
  const problems: Problem[] = []
  const at = { controller: resource.controller, endpoint: endpoint.id }
  if (!VALID_PATH.test(endpoint.path)) problems.push({ severity: 'error', code: 'invalidPath', ...at, params: { path: endpoint.path } })
  const named = pathParameters(endpoint.path)
  const inPath = endpoint.parameters.filter((parameter) => parameter.in === 'path').map((parameter) => parameter.name)
  for (const name of named)
    if (!inPath.includes(name)) problems.push({ severity: 'error', code: 'unknownPathParameter', ...at, params: { name } })
  for (const name of inPath)
    if (!named.includes(name)) problems.push({ severity: 'error', code: 'missingPathParameter', ...at, params: { name } })
  if ((endpoint.method === 'GET' || endpoint.method === 'DELETE') && endpoint.parameters.some((parameter) => parameter.in === 'body'))
    problems.push({ severity: 'warning', code: 'bodyWithoutPayload', ...at, params: { method: endpoint.method } })
  const usual = USUAL[endpoint.kind]
  if (endpoint.declared && usual && !usual.includes(endpoint.method))
    problems.push({ severity: 'warning', code: 'unusualVerb', ...at, params: { method: endpoint.method, kind: endpoint.kind } })
  const writes = endpoint.method !== 'GET'
  if (endpoint.exposed && writes && endpoint.access === 'public') problems.push({ severity: 'warning', code: 'publicWrite', ...at })
  return problems
}

/**
 * Checks a design.
 *
 * @returns Every problem, errors first, in the order of the resources and endpoints.
 */
export function checkDesign(design: ApiDesign): Problem[] {
  const problems: Problem[] = []
  const routes = new Map<string, Endpoint>()
  for (const resource of design.resources) {
    for (const endpoint of resource.endpoints) {
      if (!endpoint.included) continue
      problems.push(...endpointProblems(resource, endpoint))
      if (!endpoint.exposed) continue
      const route = `${endpoint.method} ${routeShape(endpoint.path)}`
      const other = routes.get(route)
      if (other)
        problems.push({
          severity: 'error',
          code: 'duplicateRoute',
          controller: resource.controller,
          endpoint: endpoint.id,
          params: { route: `${endpoint.method} ${endpoint.path}`, other: other.id },
        })
      else routes.set(route, endpoint)
    }
    const exposed = resource.endpoints.filter((endpoint) => endpoint.exposed)
    if (resource.access.confirmed && exposed.length === 0 && resource.endpoints.length > 0)
      problems.push({ severity: 'warning', code: 'nothingExposed', controller: resource.controller })
    // Whose object it is cannot be read from the code: every exposed endpoint with a key gets the warning once
    if (exposed.some((endpoint) => endpoint.parameters.some((parameter) => parameter.in === 'path')))
      problems.push({ severity: 'warning', code: 'ownership', controller: resource.controller })
  }
  return [...problems.filter((problem) => problem.severity === 'error'), ...problems.filter((problem) => problem.severity === 'warning')]
}

/** The endpoints an error leaves out of the HTTP layer. */
export function blockedEndpoints(problems: Problem[]): Set<string> {
  return new Set(problems.filter((problem) => problem.severity === 'error' && problem.endpoint).map((problem) => problem.endpoint!))
}
