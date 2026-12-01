/**
 * The OpenAPI 3.1 contract of the HTTP layer, built from its plan, the same for every framework: what each endpoint
 * takes and answers, its errors as problem details (RFC 9457), and who may call it. Written as JSON, which both
 * versions write the same way.
 */
import type { DomainErrorKind } from '../analysis/operations.ts'
import type { HttpPlan, PlanEndpoint, PlanPage, PlanType, PlanValue } from '../generate/plan.ts'
import type { FieldKind } from '../generate/kinds.ts'
import { jsonName } from '../generate/samples.ts'

type Schema = Record<string, unknown>

const STATUS_OF: Record<DomainErrorKind, string> = { notFound: '404', conflict: '409', validation: '422' }

const DESCRIPTION: Record<string, string> = {
  '200': 'OK',
  '201': 'Created',
  '204': 'No content',
  '400': 'The request is not valid: malformed JSON, a wrong type, an unknown field or a missing value',
  '401': 'No valid credentials',
  '403': 'The credentials do not allow it',
  '404': 'Not found',
  '409': 'It conflicts with the current state',
  '413': 'The body is too large',
  '422': 'The values break a rule',
}

/** The schema of a kind; a type of the input is a reference to its schema. */
function schemaOf(kind: FieldKind | null, type: string | null, known: ReadonlySet<string>): Schema {
  const inner = type
    ?.match(/[<[]\s*([A-Za-z_][\w.]*)/)?.[1]
    ?.split('.')
    .pop()
  switch (kind) {
    case 'string':
      return { type: 'string' }
    case 'integer':
      return { type: 'integer' }
    case 'number':
    case 'decimal':
      return { type: 'number' }
    case 'boolean':
      return { type: 'boolean' }
    case 'date':
      return { type: 'string', format: 'date' }
    case 'datetime':
      return { type: 'string', format: 'date-time' }
    case 'uuid':
      return { type: 'string', format: 'uuid' }
    case 'array':
      return { type: 'array', items: inner && known.has(inner) ? { $ref: `#/components/schemas/${inner}` } : {} }
    case 'object': {
      const name = type?.replace(/\?$/, '').split(/[.\\]/).pop()
      return name && known.has(name) ? { $ref: `#/components/schemas/${name}` } : { type: 'object' }
    }
    default:
      return {}
  }
}

/** The schema of a field; with the validation of the DTO's rules, with its lengths, range and format too. */
function propertyOf(field: PlanValue, plan: HttpPlan, known: ReadonlySet<string>): Schema {
  const schema = schemaOf(field.kind, field.type, known)
  const rules = field.rules
  if (!rules || plan.settings.validation !== 'rules') return schema
  return {
    ...schema,
    ...(rules.minLength !== undefined ? { minLength: rules.minLength } : {}),
    ...(rules.maxLength !== undefined ? { maxLength: rules.maxLength } : {}),
    ...(rules.minimum !== undefined ? { minimum: rules.minimum } : {}),
    ...(rules.maximum !== undefined ? { maximum: rules.maximum } : {}),
    ...(rules.email ? { format: 'email' } : {}),
  }
}

/** The schema of a type the endpoints take or return. */
function typeSchema(type: PlanType, plan: HttpPlan, known: ReadonlySet<string>, closed: boolean): Schema {
  const schema: Schema = {
    type: 'object',
    properties: Object.fromEntries(type.fields.map((field) => [jsonName(plan, field.name), propertyOf(field, plan, known)])),
  }
  const required = type.fields.filter((field) => !field.optional).map((field) => jsonName(plan, field.name))
  if (required.length > 0) schema.required = required
  if (closed) schema.additionalProperties = false
  return schema
}

/** The schema of the values that travel together in a body (`{"price": …}`). */
function fieldsSchema(fields: PlanValue[], plan: HttpPlan, known: ReadonlySet<string>, closed: boolean): Schema {
  const schema: Schema = {
    type: 'object',
    properties: Object.fromEntries(fields.map((field) => [jsonName(plan, field.name), propertyOf(field, plan, known)])),
  }
  const required = fields.filter((field) => !field.optional).map((field) => jsonName(plan, field.name))
  if (required.length > 0) schema.required = required
  if (closed) schema.additionalProperties = false
  return schema
}

const problemResponse = (status: string) => ({
  description: DESCRIPTION[status],
  content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } } },
})

/** A value that pages a list: an integer with its limits, and what it is when it is left out. */
function pageSchema(page: PlanPage): Schema {
  return { type: 'integer', minimum: page.minimum, ...(page.maximum !== null ? { maximum: page.maximum } : {}), default: page.fallback }
}

function operationOf(endpoint: PlanEndpoint, plan: HttpPlan, known: ReadonlySet<string>): Schema {
  const closed = plan.settings.validation !== 'none'
  const operation: Schema = { operationId: endpoint.name, summary: endpoint.summary }
  const parameters = endpoint.arguments
    .filter((value) => value.in !== 'body')
    .map((value) => ({
      name: value.name,
      in: value.in,
      required: value.in === 'path' || !value.optional,
      ...(value.page?.maximum != null ? { description: `A larger value is taken as ${value.page.maximum}.` } : {}),
      schema: value.page ? pageSchema(value.page) : schemaOf(value.kind, value.type, known),
    }))
  if (parameters.length > 0) operation.parameters = parameters
  if (endpoint.body) {
    const schema =
      'type' in endpoint.body ? schemaOf('object', endpoint.body.type, known) : fieldsSchema(endpoint.body.fields, plan, known, closed)
    operation.requestBody = { required: true, content: { 'application/json': { schema } } }
  }
  const responses: Schema = {}
  const status = String(endpoint.status)
  if (endpoint.response) {
    const one =
      endpoint.response.kind === 'object' || !endpoint.response.kind
        ? schemaOf('object', endpoint.response.type, known)
        : schemaOf(endpoint.response.kind, endpoint.response.type, known)
    responses[status] = {
      description: DESCRIPTION[status] ?? 'OK',
      content: { 'application/json': { schema: endpoint.response.many ? { type: 'array', items: one } : one } },
    }
  } else responses[status] = { description: DESCRIPTION[status] ?? 'OK' }
  const answers = new Set<string>(['400'])
  if (endpoint.body) answers.add('413')
  if (endpoint.access !== 'public') answers.add('401')
  if (endpoint.access === 'roles') answers.add('403')
  for (const kind of endpoint.errors) answers.add(STATUS_OF[kind])
  if (endpoint.body && plan.settings.validation === 'rules') answers.add('422')
  for (const code of [...answers].sort()) responses[code] = problemResponse(code)
  operation.responses = responses
  if (endpoint.access !== 'public') operation.security = [{ [plan.settings.auth === 'jwt' ? 'bearer' : 'apiKey']: [] }]
  else if (plan.settings.auth !== 'none') operation.security = []
  return operation
}

/** The OpenAPI document of a plan. */
export function buildOpenApi(plan: HttpPlan, title: string): Record<string, unknown> {
  const known = new Set(plan.types.map((type) => type.name))
  const closed = plan.settings.validation !== 'none'
  const paths: Record<string, Schema> = {}
  for (const resource of plan.resources)
    for (const endpoint of resource.endpoints) {
      const path = (paths[endpoint.fullPath] ??= {})
      path[endpoint.method.toLowerCase()] = operationOf(endpoint, plan, known)
    }
  const schemas: Record<string, Schema> = Object.fromEntries(plan.types.map((type) => [type.name, typeSchema(type, plan, known, closed)]))
  schemas.Problem = {
    type: 'object',
    properties: { type: { type: 'string' }, title: { type: 'string' }, status: { type: 'integer' }, detail: { type: 'string' } },
    required: ['title', 'status'],
  }
  const components: Schema = { schemas }
  if (plan.settings.auth === 'apiKey') components.securitySchemes = { apiKey: { type: 'apiKey', in: 'header', name: 'X-API-Key' } }
  if (plan.settings.auth === 'jwt') components.securitySchemes = { bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } }
  return { openapi: '3.1.0', info: { title, version: '1.0.0' }, paths, components }
}

/** The document as the file `openapi.json` holds it. */
export const openApiText = (document: Record<string, unknown>) => `${JSON.stringify(document, null, 2)}\n`
