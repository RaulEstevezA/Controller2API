/**
 * What every framework's tests send and expect, from the plan: a body that fits an endpoint, the URL with samples
 * in its path, and the parts of an answer. The same values in every language, so the generated tests read alike.
 */
import type { HttpPlan, PlanEndpoint, PlanField, PlanValue } from './plan.ts'
import { brokenSample, numberSample, stringSample } from './rules.ts'
import { sampleOf } from './text.ts'

/** A sample of a value that keeps the rules it declares. */
export function valueSample(value: PlanValue): unknown {
  if (value.kind === 'string' || (value.kind === null && value.rules)) return stringSample(value.rules)
  const sample = sampleOf(value.kind)
  return typeof sample === 'number' ? numberSample(value.rules, sample) : sample
}

/** A sample of a value as the path or the query carries it. */
export function textSample(value: PlanValue): string {
  const sample = valueSample(value)
  return typeof sample === 'string' ? sample : String(sample)
}

/** The first field of an endpoint's body whose rules can be broken, with a value that breaks them. */
export function brokenField(endpoint: PlanEndpoint, plan: HttpPlan): { name: string; value: unknown } | null {
  for (const field of bodyFields(endpoint, plan)) {
    const value = brokenSample(field.rules, field.kind)
    if (value !== null) return { name: jsonName(plan, field.name), value }
  }
  return null
}

/** The fields an endpoint's body holds: its type's, or the values that travel together in it. */
export function bodyFields(endpoint: PlanEndpoint, plan: HttpPlan): PlanField[] {
  if (!endpoint.body) return []
  if ('fields' in endpoint.body) return endpoint.body.fields
  const name = endpoint.body.type
  return plan.types.find((type) => type.name === name)?.fields ?? []
}

/**
 * The name a field travels with in JSON: as declared, except in C#, whose serializer writes camelCase
 * (`CustomerId` → `customerId`).
 */
export const jsonName = (plan: HttpPlan, name: string) => (plan.language === 'csharp' ? name[0].toLowerCase() + name.slice(1) : name)

/** A body that fits an endpoint: a sample of each required field. */
export function sampleBody(endpoint: PlanEndpoint, plan: HttpPlan): Record<string, unknown> {
  return Object.fromEntries(
    bodyFields(endpoint, plan)
      .filter((field) => !field.optional)
      .map((field) => [jsonName(plan, field.name), valueSample(field)]),
  )
}

/** The URL of an endpoint with samples in its path parameters and its required query values. */
export function sampleUrl(endpoint: PlanEndpoint): string {
  let url = endpoint.fullPath
  for (const value of endpoint.arguments.filter((item) => item.in === 'path'))
    url = url.replace(`{${value.name}}`, encodeURIComponent(textSample(value)))
  const query = endpoint.arguments.filter((item) => item.in === 'query' && !item.optional && item.type !== 'Pageable')
  if (query.length > 0) url += `?${query.map((value) => `${value.name}=${encodeURIComponent(textSample(value))}`).join('&')}`
  return url
}

/** The endpoints the layer writes: the ones the controller does not serve with its own HTTP. */
export const writtenEndpoints = (endpoints: PlanEndpoint[]) => endpoints.filter((endpoint) => !endpoint.declared)

/** `getBookByIsbn` → `get_book_by_isbn`. */
export const snake = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1_$2')
    .replace(/-/g, '_')
    .toLowerCase()

/** `book_controller` or `bookController` → `BookController`. */
export const pascal = (name: string) =>
  name
    .split(/[_\-\s]+/)
    .filter((part) => part !== '')
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join('')

export const lowerFirst = (name: string) => name[0].toLowerCase() + name.slice(1)
export const upperFirst = (name: string) => name[0].toUpperCase() + name.slice(1)

/** The status of each domain error, and the title its problem detail says. */
export const ERROR_ANSWERS = {
  notFound: { code: 404, title: 'Not found' },
  conflict: { code: 409, title: 'It conflicts with the current state' },
  validation: { code: 422, title: 'The values break a rule' },
} as const

/** The titles and details of the answers every framework writes by hand. */
export const ANSWERS = {
  badRequest: {
    title: 'The request is not valid',
    detail: 'Malformed JSON, a value of the wrong type, an unknown field or a missing value',
  },
  rule: { title: 'The values break a rule', detail: 'Some values of the body break a rule of its type' },
  unauthorized: { title: 'No valid credentials', detail: 'Missing or invalid credentials' },
  forbidden: { title: 'The credentials do not allow it', detail: 'The credentials do not allow this operation' },
  tooLarge: { title: 'The body is too large', detail: 'The body may have 1048576 bytes at most' },
  notFound: { title: 'Not found', detail: 'There is nothing at this address' },
  method: { title: 'Method not allowed', detail: 'This address does not take that method' },
  unexpected: { title: 'Something went wrong on the server', detail: 'The error was logged' },
} as const

/** The largest body the API reads, in bytes. */
export const MAX_BODY_BYTES = 1048576

/** The API key and JWT secret the generated tests use; never valid outside them. */
export const TEST_API_KEY = 'test-api-key'
export const TEST_JWT_SECRET = 'test-secret-with-at-least-32-bytes!'

/**
 * For an endpoint whose values all page a list: a URL that asks for ten times the largest page, and what the
 * controller must get then (each start left out at its fallback, each size at its maximum). Null for any other.
 */
export function pageCheck(endpoint: PlanEndpoint): { url: string; expected: number[] } | null {
  const values = endpoint.arguments
  if (values.length === 0 || !values.every((value) => value.in === 'query' && value.page)) return null
  const sizes = values.filter((value) => value.page!.maximum !== null)
  if (sizes.length === 0) return null
  return {
    url: `${endpoint.fullPath}?${sizes.map((value) => `${value.name}=${value.page!.maximum! * 10}`).join('&')}`,
    expected: values.map((value) => value.page!.maximum ?? value.page!.fallback),
  }
}
