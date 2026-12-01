/**
 * The HTTP layer in Express 5 (TypeScript): one router per controller that calls it and answers (decision 14),
 * checks of each body and each value of the path in their kind (written here, without a dependency), the domain
 * errors as problem details, a guard with the body limit and the security headers, the authentication (an API key,
 * or a JWT with jose) and Vitest + Supertest tests over a fake controller (decision 26). Without an application,
 * a minimal one is written too (decision 21).
 */
import type { GeneratedFile } from '../export/files.ts'
import type { HttpPlan, PlanEndpoint, PlanField, PlanResource } from './plan.ts'
import {
  ANSWERS,
  brokenField,
  bodyFields,
  ERROR_ANSWERS,
  lowerFirst,
  MAX_BODY_BYTES,
  pageCheck,
  sampleBody,
  sampleUrl,
  TEST_API_KEY,
  TEST_JWT_SECRET,
  writtenEndpoints,
} from './samples.ts'
import { fileText, lines, type Line } from './text.ts'
import {
  argumentType,
  colonPath,
  fakeAnswer,
  inputImports,
  layerFolder,
  readsAsNumber,
  relativeImport,
  TS_VERSIONS,
  tsValue,
} from './typescriptCommon.ts'

const quote = (text: string) => tsValue(text)

const routesName = (resource: PlanResource) => `${lowerFirst(resource.resource)}Routes`
const routesPath = (folder: string, resource: PlanResource) => `${folder}/${lowerFirst(resource.resource)}.routes.ts`
const controllerKey = (resource: PlanResource) => lowerFirst(resource.controller)

/** The rules of a body, as `checkBody` reads them. */
function bodyRules(endpoint: PlanEndpoint, plan: HttpPlan): string {
  const fields = bodyFields(endpoint, plan)
  const rules = (field: PlanField) =>
    plan.settings.validation === 'rules' && field.rules
      ? Object.entries(field.rules)
          .map(([key, value]) => `, ${key}: ${value}`)
          .join('')
      : ''
  return `{ ${fields.map((field) => `${/^[A-Za-z_$][\w$]*$/.test(field.name) ? field.name : quote(field.name)}: { kind: ${field.kind ? quote(field.kind) : 'null'}, optional: ${field.optional}${rules(field)} }`).join(', ')} }`
}

/** How a value of the path or the query is read: as a number when its kind is one, else as text. */
function readValue(source: string, value: PlanEndpoint['arguments'][number]): string {
  if (value.page)
    return `pageQuery(req, ${quote(value.name)}, ${value.page.fallback}, ${value.page.minimum}${value.page.maximum === null ? '' : `, ${value.page.maximum}`})`
  if (value.in === 'path') return readsAsNumber(value) ? `numberParam(${source}, ${value.kind === 'integer'})` : `String(${source})`
  const reader = readsAsNumber(value)
    ? `numberQuery(req, ${quote(value.name)}, ${value.kind === 'integer'}`
    : `textQuery(req, ${quote(value.name)}`
  return `${reader}, ${value.optional ? 'true' : 'false'})`
}

function guardOf(endpoint: PlanEndpoint, plan: HttpPlan): string | null {
  if (plan.settings.auth === 'none' || endpoint.access === 'public') return null
  if (endpoint.access === 'roles') return `requireRoles(${endpoint.roles.map(quote).join(', ')})`
  return 'authenticated'
}

function handler(endpoint: PlanEndpoint, resource: PlanResource, plan: HttpPlan): Line[] {
  const reads: string[] = []
  const call: string[] = []
  endpoint.arguments.forEach((value, index) => {
    const type = argumentType(resource, endpoint, index)
    if (value.in === 'path') call.push(`${readValue(`req.params[${quote(value.name)}]`, value)} as ${type}`)
    else if (value.in === 'query') call.push(`${readValue('', value)} as ${type}`)
    else if (endpoint.body && 'type' in endpoint.body) call.push(`body as unknown as ${type}`)
    else call.push(`body[${quote(value.name)}] as ${type}`)
  })
  if (endpoint.body) reads.push(`    const body = checkBody(req.body, ${endpoint.name}Body, ${quote(plan.settings.validation)})`)
  const guard = guardOf(endpoint, plan)
  const invoke = `await controller.${endpoint.operation}(${call.join(', ')})`
  return [
    '',
    `  /** ${endpoint.summary}. Calls ${resource.controller}.${endpoint.operation}. */`,
    `  router.${endpoint.method.toLowerCase()}(${quote(colonPath(endpoint.fullPath))}, ${guard ? `${guard}, ` : ''}async (req, res) => {`,
    endpoint.ownership &&
      '    // TODO(security): check that what the key in the path names belongs to the caller; it depends on your business, so the code cannot say it.',
    reads,
    endpoint.response
      ? [`    const result = ${invoke}`, `    res.status(${endpoint.status}).json(result)`]
      : [`    ${invoke}`, `    res.status(${endpoint.status}).end()`],
    '  })',
  ]
}

function routesFile(resource: PlanResource, plan: HttpPlan, folder: string): GeneratedFile {
  const path = routesPath(folder, resource)
  const endpoints = writtenEndpoints(resource.endpoints)
  const handlers = endpoints.flatMap((endpoint) => handler(endpoint, resource, plan))
  const code = lines(...handlers).join('\n')
  const readers = ['checkBody', 'numberParam', 'numberQuery', 'pageQuery', 'textQuery'].filter((name) => code.includes(`${name}(`))
  const security = ['authenticated', 'requireRoles'].filter((name) => code.includes(name))
  return {
    path,
    content: fileText([
      '/**',
      ` * HTTP routes of ${resource.resource}: each one takes the request, calls ${resource.controller} and answers.`,
      ` * Written by Controller2API; ${resource.controller} itself knows nothing of HTTP.`,
      ' */',
      "import { Router } from 'express'",
      inputImports(plan, path, [resource.controller], new Set([resource.controller])),
      security.length > 0 && `import { ${security.join(', ')} } from './security'`,
      readers.length > 0 &&
        `import { ${[...readers, ...(endpoints.some((endpoint) => endpoint.body) ? ['type BodyRules'] : [])].join(', ')} } from './validate'`,
      endpoints
        .filter((endpoint) => endpoint.body)
        .map((endpoint) => ['', `const ${endpoint.name}Body: BodyRules = ${bodyRules(endpoint, plan)}`]),
      '',
      `/** The routes of ${resource.resource}, over the controller that answers them. */`,
      `export function ${routesName(resource)}(controller: ${resource.controller}): Router {`,
      '  const router = Router()',
      handlers,
      '  return router',
      '}',
    ]),
  }
}

function validateFile(folder: string): GeneratedFile {
  return {
    path: `${folder}/validate.ts`,
    content: fileText([
      '/**',
      ' * Checks of what a request carries, before the controller gets it: each field of a body in its kind, no field',
      " * the body's type does not have, and the values of the path and the query. A failed check is answered as 400.",
      ' */',
      "import type { Request } from 'express'",
      "import { BadRequest, RuleBroken } from './errors'",
      '',
      "export type Kind = 'string' | 'integer' | 'number' | 'decimal' | 'boolean' | 'date' | 'datetime' | 'uuid' | 'array' | 'object'",
      '',
      '/** The fields a body may hold: each with its kind (null when any value is accepted) and whether it may be left out. */',
      'export type BodyRules = Record<',
      '  string,',
      '  { kind: Kind | null; optional: boolean; minLength?: number; maxLength?: number; minimum?: number; maximum?: number; email?: boolean }',
      '>',
      '',
      '/** A simple shape of an e-mail address: something, an at sign, a domain with a dot. */',
      'const EMAIL = /^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/',
      '',
      '/** Whether a value keeps the rules of its field (lengths, range, e-mail). */',
      'function keepsRules(value: unknown, rule: BodyRules[string]): boolean {',
      "  if (typeof value === 'string') {",
      '    if (rule.minLength !== undefined && value.length < rule.minLength) return false',
      '    if (rule.maxLength !== undefined && value.length > rule.maxLength) return false',
      '    if (rule.email && !EMAIL.test(value)) return false',
      '  }',
      "  if (typeof value === 'number') {",
      '    if (rule.minimum !== undefined && value < rule.minimum) return false',
      '    if (rule.maximum !== undefined && value > rule.maximum) return false',
      '  }',
      '  return true',
      '}',
      '',
      '/** How much is checked: types and unknown fields (http, rules), or only that it is an object (none). */',
      "export type Level = 'http' | 'rules' | 'none'",
      '',
      'const DATE = /^\\d{4}-\\d{2}-\\d{2}$/',
      'const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i',
      '',
      '/** Whether a value is of a kind, as JSON carries it. */',
      'function isOfKind(value: unknown, kind: Kind): boolean {',
      '  switch (kind) {',
      "    case 'string':",
      "      return typeof value === 'string'",
      "    case 'integer':",
      "      return typeof value === 'number' && Number.isInteger(value)",
      "    case 'number':",
      "    case 'decimal':",
      "      return typeof value === 'number' && Number.isFinite(value)",
      "    case 'boolean':",
      "      return typeof value === 'boolean'",
      "    case 'date':",
      "      return typeof value === 'string' && DATE.test(value) && !Number.isNaN(Date.parse(value))",
      "    case 'datetime':",
      "      return typeof value === 'string' && !Number.isNaN(Date.parse(value))",
      "    case 'uuid':",
      "      return typeof value === 'string' && UUID.test(value)",
      "    case 'array':",
      '      return Array.isArray(value)',
      "    case 'object':",
      "      return typeof value === 'object' && value !== null && !Array.isArray(value)",
      '  }',
      '}',
      '',
      '/** The body, checked against its rules; BadRequest when it does not fit them. */',
      'export function checkBody(body: unknown, rules: BodyRules, level: Level): Record<string, unknown> {',
      "  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new BadRequest('The body must be a JSON object')",
      '  const values = body as Record<string, unknown>',
      "  if (level === 'none') return values",
      '  for (const name of Object.keys(values)) if (!(name in rules)) throw new BadRequest(`Unknown field: ${name}`)',
      '  for (const [name, rule] of Object.entries(rules)) {',
      '    const value = values[name]',
      '    if (value === undefined || value === null) {',
      '      if (!rule.optional) throw new BadRequest(`Missing field: ${name}`)',
      '    } else if (rule.kind && !isOfKind(value, rule.kind)) throw new BadRequest(`Wrong type: ${name}`)',
      '    else if (!keepsRules(value, rule)) throw new RuleBroken(`A rule of ${name} is broken`)',
      '  }',
      '  return values',
      '}',
      '',
      '/** A number of the path; BadRequest when the text is not one. */',
      'export function numberParam(text: string | string[] | undefined, integer: boolean): number {',
      '  const value = Number(text)',
      "  if (typeof text !== 'string' || text.trim() === '' || !Number.isFinite(value) || (integer && !Number.isInteger(value)))",
      "    throw new BadRequest('A value of the path is not a number')",
      '  return value',
      '}',
      '',
      '/** A text of the query; BadRequest when it is required and missing. */',
      'export function textQuery(req: Request, name: string, optional: boolean): string | undefined {',
      '  const value = req.query[name]',
      '  if (value === undefined && optional) return undefined',
      "  if (typeof value !== 'string') throw new BadRequest(`Missing or repeated query value: ${name}`)",
      '  return value',
      '}',
      '',
      '/** A number of the query; BadRequest when it is not one, or required and missing. */',
      'export function numberQuery(req: Request, name: string, integer: boolean, optional: boolean): number | undefined {',
      '  const text = textQuery(req, name, optional)',
      '  return text === undefined ? undefined : numberParam(text, integer)',
      '}',
      '',
      '/** A value that pages a list: the fallback when it is left out, and never past its limits. */',
      'export function pageQuery(req: Request, name: string, fallback: number, minimum: number, maximum?: number): number {',
      '  const value = numberQuery(req, name, true, true) ?? fallback',
      '  return Math.min(Math.max(value, minimum), maximum ?? Number.POSITIVE_INFINITY)',
      '}',
    ]),
  }
}

function errorsFile(plan: HttpPlan, folder: string): GeneratedFile {
  const path = `${folder}/errors.ts`
  return {
    path,
    content: fileText([
      '/**',
      ' * Every error of the API as a problem detail (RFC 9457), with the status openapi.json describes. The domain',
      ' * errors of the controllers become 404, 409 and 422; anything unexpected is logged and answered without internal',
      ' * details.',
      ' */',
      "import type { ErrorRequestHandler, RequestHandler, Response } from 'express'",
      inputImports(
        plan,
        path,
        plan.errors.map((error) => error.name),
      ),
      '',
      '/** A request the API refuses before calling the controller. */',
      'export class BadRequest extends Error {}',
      '',
      '/** A body whose values break a rule of its type: answered as 422. */',
      'export class RuleBroken extends Error {}',
      '',
      '/** A request without valid credentials. */',
      'export class Unauthorized extends Error {}',
      '',
      '/** A request whose credentials do not allow it. */',
      'export class Forbidden extends Error {}',
      '',
      '/** Answers a problem detail. */',
      'export function problem(res: Response, status: number, title: string, detail: string): void {',
      "  res.status(status).type('application/problem+json').json({ title, status, detail })",
      '}',
      '',
      '/** The answer to an address the API does not have. */',
      'export const notFound: RequestHandler = (_req, res) => {',
      `  problem(res, 404, ${quote(ANSWERS.notFound.title)}, ${quote(ANSWERS.notFound.detail)})`,
      '}',
      '',
      '/** The answer to every error of the routes. */',
      'export const apiErrors: ErrorRequestHandler = (error, _req, res, _next) => {',
      plan.errors.map((error) => [
        `  if (error instanceof ${error.name}) return problem(res, ${ERROR_ANSWERS[error.kind].code}, ${quote(ERROR_ANSWERS[error.kind].title)}, error.message)`,
      ]),
      plan.unplacedErrors.map(
        (error) =>
          `  // TODO: the controllers throw ${error.name}, but the input does not say its file. Import it and answer it with ${ERROR_ANSWERS[error.kind].code}.`,
      ),
      `  if (error instanceof BadRequest) return problem(res, 400, ${quote(ANSWERS.badRequest.title)}, error.message)`,
      `  if (error instanceof RuleBroken) return problem(res, 422, ${quote(ANSWERS.rule.title)}, error.message)`,
      `  if (error instanceof Unauthorized) return problem(res, 401, ${quote(ANSWERS.unauthorized.title)}, ${quote(ANSWERS.unauthorized.detail)})`,
      `  if (error instanceof Forbidden) return problem(res, 403, ${quote(ANSWERS.forbidden.title)}, ${quote(ANSWERS.forbidden.detail)})`,
      '  // The errors of the body parser carry their own type',
      "  if (error?.type === 'entity.too.large') return problem(res, 413, " +
        `${quote(ANSWERS.tooLarge.title)}, ${quote(ANSWERS.tooLarge.detail)})`,
      "  if (error?.type === 'entity.parse.failed') return problem(res, 400, " +
        `${quote(ANSWERS.badRequest.title)}, ${quote(ANSWERS.badRequest.detail)})`,
      "  console.error('Unexpected error', error)",
      `  problem(res, 500, ${quote(ANSWERS.unexpected.title)}, ${quote(ANSWERS.unexpected.detail)})`,
      '}',
    ]),
  }
}

function guardFile(folder: string): GeneratedFile {
  return {
    path: `${folder}/guard.ts`,
    content: fileText([
      '/**',
      ' * Guards every request: reads a JSON body of MAX_BODY_BYTES at most (larger is answered as 413) and sets the',
      ' * security headers of an API (no sniffing, no framing, no caching, no referrer).',
      ' */',
      "import express, { type RequestHandler } from 'express'",
      '',
      `export const MAX_BODY_BYTES = ${MAX_BODY_BYTES}`,
      '',
      'export const securityHeaders: RequestHandler = (_req, res, next) => {',
      "  res.set('X-Content-Type-Options', 'nosniff')",
      "  res.set('X-Frame-Options', 'DENY')",
      "  res.set('Cache-Control', 'no-store')",
      "  res.set('Referrer-Policy', 'no-referrer')",
      '  next()',
      '}',
      '',
      'export const jsonBody = express.json({ limit: MAX_BODY_BYTES })',
    ]),
  }
}

function securityFile(plan: HttpPlan, folder: string): GeneratedFile | null {
  const auth = plan.settings.auth
  if (auth === 'none') return null
  return {
    path: `${folder}/security.ts`,
    content: fileText(
      auth === 'apiKey'
        ? [
            '/**',
            ' * API key authentication: a request with one of the keys in API_KEYS (header X-API-Key) is authenticated.',
            ' * Without API_KEYS, no request is. Keys are compared in constant time.',
            ' */',
            "import { createHash, timingSafeEqual } from 'node:crypto'",
            "import type { RequestHandler } from 'express'",
            "import { Unauthorized } from './errors'",
            '',
            "const digest = (text: string) => createHash('sha256').update(text).digest()",
            '',
            '/** The keys of API_KEYS, separated by commas. */',
            'const acceptedKeys = () =>',
            "  (process.env.API_KEYS ?? '')",
            "    .split(',')",
            '    .map((key) => key.trim())',
            "    .filter((key) => key !== '')",
            '',
            'export const authenticated: RequestHandler = (req, _res, next) => {',
            "  const key = req.get('X-API-Key')",
            '  if (key && acceptedKeys().some((valid) => timingSafeEqual(digest(key), digest(valid)))) return next()',
            '  next(new Unauthorized())',
            '}',
          ]
        : [
            '/**',
            ' * Bearer token authentication. Tokens are issued by your identity provider; this API only verifies them with',
            ' * JWT_SECRET (and JWT_AUDIENCE / JWT_ISSUER when set), requires an expiry and reads the roles from the "roles"',
            ' * claim. Without JWT_SECRET, every token is rejected.',
            ' */',
            "import type { RequestHandler } from 'express'",
            "import { jwtVerify, type JWTPayload } from 'jose'",
            "import { Forbidden, Unauthorized } from './errors'",
            '',
            '/** The claims of a valid token, or null. */',
            'async function claimsOf(header: string | undefined): Promise<JWTPayload | null> {',
            "  const secret = process.env.JWT_SECRET ?? ''",
            "  if (!secret || !header?.startsWith('Bearer ')) return null",
            '  try {',
            "    const { payload } = await jwtVerify(header.slice('Bearer '.length), new TextEncoder().encode(secret), {",
            "      algorithms: ['HS256'],",
            "      requiredClaims: ['exp'],",
            '      audience: process.env.JWT_AUDIENCE || undefined,',
            '      issuer: process.env.JWT_ISSUER || undefined,',
            '    })',
            '    return payload',
            '  } catch {',
            '    return null',
            '  }',
            '}',
            '',
            'export const authenticated: RequestHandler = async (req, res, next) => {',
            "  const claims = await claimsOf(req.get('Authorization'))",
            '  if (!claims) return next(new Unauthorized())',
            '  res.locals.claims = claims',
            '  next()',
            '}',
            '',
            '/** Lets in a valid token with one of the roles; 401 without one, 403 with other roles. */',
            'export function requireRoles(...roles: string[]): RequestHandler {',
            '  return async (req, res, next) => {',
            "    const claims = await claimsOf(req.get('Authorization'))",
            '    if (!claims) return next(new Unauthorized())',
            '    res.locals.claims = claims',
            '    const held = claims.roles',
            '    if (Array.isArray(held) && roles.some((role) => held.includes(role))) return next()',
            '    next(new Forbidden())',
            '  }',
            '}',
          ],
    ),
  }
}

function indexFile(plan: HttpPlan, folder: string): GeneratedFile {
  const path = `${folder}/index.ts`
  const written = plan.resources.filter((resource) => writtenEndpoints(resource.endpoints).length > 0)
  return {
    path,
    content: fileText([
      '/**',
      ' * The HTTP layer of the controllers, written by Controller2API. Call installHttp(app, controllers) on your',
      ' * Express application, after your own routes: it adds the routes, the guard of every request and the answers',
      ' * to errors.',
      ' */',
      "import type { Express, Router } from 'express'",
      inputImports(
        plan,
        path,
        written.map((resource) => resource.controller),
        new Set(written.map((resource) => resource.controller)),
      ),
      "import { apiErrors, notFound } from './errors'",
      "import { jsonBody, securityHeaders } from './guard'",
      written.map((resource) => `import { ${routesName(resource)} } from '${relativeImport(path, routesPath(folder, resource))}'`),
      '',
      '/** The controllers the routes call. */',
      'export interface Controllers {',
      written.map((resource) => `  ${controllerKey(resource)}: ${resource.controller}`),
      '}',
      '',
      '/** Mounts routers behind the guard, with the answers to errors after them. */',
      'export function mountHttp(app: Express, routers: Router[]): void {',
      "  app.disable('x-powered-by')",
      '  app.use(securityHeaders, jsonBody)',
      '  for (const router of routers) app.use(router)',
      '  app.use(notFound, apiErrors)',
      '}',
      '',
      '/** Adds the HTTP layer to an application. */',
      'export function installHttp(app: Express, controllers: Controllers): void {',
      `  mountHttp(app, [${written.map((resource) => `${routesName(resource)}(controllers.${controllerKey(resource)})`).join(', ')}])`,
      '}',
    ]),
  }
}

function testFile(resource: PlanResource, plan: HttpPlan, folder: string): GeneratedFile {
  const path = `test/${lowerFirst(resource.resource)}.routes.test.ts`
  const auth = plan.settings.auth
  const endpoints = writtenEndpoints(resource.endpoints)
  const tests: Line[] = []
  const send = (endpoint: PlanEndpoint, headers: string | null, body: string | null) =>
    `await request(app).${endpoint.method.toLowerCase()}(${quote(sampleUrl(endpoint))})${headers ? `.set(${headers})` : ''}${body ? body : ''}`
  for (const endpoint of endpoints) {
    const json = endpoint.body ? `.send(${tsValue(sampleBody(endpoint, plan))})` : null
    const credentials = endpoint.access === 'public' ? null : 'await credentials()'
    const fake = `fake.${endpoint.operation}`
    tests.push(
      '',
      `  it('${endpoint.name} answers ${endpoint.status}', async () => {`,
      `    ${fake}.mockResolvedValue(${fakeAnswer(endpoint, plan)})`,
      `    const response = ${send(endpoint, credentials, json)}`,
      `    expect(response.status).toBe(${endpoint.status})`,
      `    expect(${fake}).toHaveBeenCalled()`,
      '  })',
    )
    const page = pageCheck(endpoint)
    if (page)
      tests.push(
        '',
        `  it('${endpoint.name} keeps a page within its limits', async () => {`,
        `    ${fake}.mockResolvedValue(${fakeAnswer(endpoint, plan)})`,
        `    const response = await request(app).${endpoint.method.toLowerCase()}(${quote(page.url)})${credentials ? `.set(${credentials})` : ''}`,
        `    expect(response.status).toBe(${endpoint.status})`,
        `    expect(${fake}).toHaveBeenCalledWith(${page.expected.join(', ')})`,
        '  })',
      )
    for (const error of plan.errors.filter((item) => endpoint.errors.includes(item.kind)))
      tests.push(
        '',
        `  it('${endpoint.name} answers ${ERROR_ANSWERS[error.kind].code} on ${error.name}', async () => {`,
        `    ${fake}.mockRejectedValue(Object.create(${error.name}.prototype))`,
        `    const response = ${send(endpoint, credentials, json)}`,
        `    expect(response.status).toBe(${ERROR_ANSWERS[error.kind].code})`,
        "    expect(response.headers['content-type']).toContain('application/problem+json')",
        '  })',
      )
    if (endpoint.body && plan.settings.validation !== 'none')
      tests.push(
        '',
        `  it('${endpoint.name} rejects an unknown field', async () => {`,
        `    const response = ${send(endpoint, credentials, `.send(${tsValue({ ...sampleBody(endpoint, plan), unknownField: true })})`)}`,
        '    expect(response.status).toBe(400)',
        `    expect(${fake}).not.toHaveBeenCalled()`,
        '  })',
      )
    const broken = plan.settings.validation === 'rules' ? brokenField(endpoint, plan) : null
    if (broken)
      tests.push(
        '',
        `  it('${endpoint.name} rejects a value that breaks a rule', async () => {`,
        `    const response = ${send(endpoint, credentials, `.send(${tsValue({ ...sampleBody(endpoint, plan), [broken.name]: broken.value })})`)}`,
        '    expect(response.status).toBe(422)',
        `    expect(${fake}).not.toHaveBeenCalled()`,
        '  })',
      )
    if (endpoint.body)
      tests.push(
        '',
        `  it('${endpoint.name} rejects malformed JSON', async () => {`,
        `    const response = ${send(endpoint, credentials, `.set('Content-Type', 'application/json').send('{"unclosed": ')`)}`,
        '    expect(response.status).toBe(400)',
        '  })',
        '',
        `  it('${endpoint.name} rejects a too large body', async () => {`,
        `    const response = ${send(endpoint, credentials, `.set('Content-Type', 'application/json').send(JSON.stringify('a'.repeat(MAX_BODY_BYTES)))`)}`,
        '    expect(response.status).toBe(413)',
        '  })',
      )
    if (endpoint.access !== 'public')
      tests.push(
        '',
        `  it('${endpoint.name} needs credentials', async () => {`,
        `    const response = ${send(endpoint, null, json)}`,
        '    expect(response.status).toBe(401)',
        `    expect(${fake}).not.toHaveBeenCalled()`,
        '  })',
      )
    if (endpoint.access !== 'public' && auth === 'apiKey')
      tests.push(
        '',
        `  it('${endpoint.name} rejects a wrong key', async () => {`,
        `    const response = ${send(endpoint, "'X-API-Key', 'wrong-key'", json)}`,
        '    expect(response.status).toBe(401)',
        '  })',
      )
    if (endpoint.access !== 'public' && auth === 'jwt')
      tests.push(
        '',
        `  it('${endpoint.name} rejects an expired token', async () => {`,
        `    const response = ${send(endpoint, "'Authorization', `Bearer ${await token(ROLES, -60)}`", json)}`,
        '    expect(response.status).toBe(401)',
        '  })',
        '',
        `  it('${endpoint.name} rejects a token signed with another secret', async () => {`,
        `    const response = ${send(endpoint, "'Authorization', `Bearer ${await token(ROLES, 60, 'another-secret-with-at-least-32-bytes')}`", json)}`,
        '    expect(response.status).toBe(401)',
        '  })',
      )
    if (endpoint.access === 'roles' && auth === 'jwt')
      tests.push(
        '',
        `  it('${endpoint.name} needs its role', async () => {`,
        `    const response = ${send(endpoint, "'Authorization', `Bearer ${await token(['someone-else'])}`", json)}`,
        '    expect(response.status).toBe(403)',
        `    expect(${fake}).not.toHaveBeenCalled()`,
        '  })',
      )
  }
  const first = endpoints[0]
  if (first)
    tests.push(
      '',
      "  it('hides the details of an unexpected error', async () => {",
      `    fake.${first.operation}.mockRejectedValue(new Error('internal detail'))`,
      "    vi.spyOn(console, 'error').mockImplementation(() => {})",
      `    const response = ${send(first, first.access === 'public' ? null : 'await credentials()', first.body ? `.send(${tsValue(sampleBody(first, plan))})` : null)}`,
      '    expect(response.status).toBe(500)',
      "    expect(response.text).not.toContain('internal detail')",
      "    expect(response.headers['x-content-type-options']).toBe('nosniff')",
      '  })',
    )
  const roles = [...new Set(endpoints.flatMap((endpoint) => endpoint.roles))]
  const code = lines(...tests).join('\n')
  const operations = [...new Set(endpoints.map((endpoint) => endpoint.operation))]
  return {
    path,
    content: fileText([
      '/**',
      ` * Tests of the routes of ${resource.resource} over a fake ${resource.controller}: each status, each domain error,`,
      ' * the body checks and who may call them. Written by Controller2API.',
      ' */',
      "import express from 'express'",
      auth === 'jwt' && "import { SignJWT } from 'jose'",
      "import request from 'supertest'",
      "import { beforeEach, describe, expect, it, vi } from 'vitest'",
      inputImports(
        plan,
        path,
        [resource.controller, ...plan.errors.filter((error) => code.includes(`${error.name}.prototype`)).map((error) => error.name)],
        new Set([resource.controller]),
      ),
      code.includes('MAX_BODY_BYTES') && `import { MAX_BODY_BYTES } from '${relativeImport(path, `${folder}/guard.ts`)}'`,
      `import { mountHttp } from '${relativeImport(path, `${folder}/index.ts`)}'`,
      `import { ${routesName(resource)} } from '${relativeImport(path, routesPath(folder, resource))}'`,
      '',
      auth === 'apiKey' && `const API_KEY = ${quote(TEST_API_KEY)}`,
      auth === 'jwt' && [`const SECRET = ${quote(TEST_JWT_SECRET)}`, `const ROLES: string[] = [${roles.map(quote).join(', ')}]`],
      auth === 'jwt' && [
        '',
        "/** A token signed with the tests' secret, with these roles. */",
        'function token(roles: string[], expiresIn = 60, secret = SECRET): Promise<string> {',
        '  const now = Math.floor(Date.now() / 1000)',
        "  return new SignJWT({ roles }).setProtectedHeader({ alg: 'HS256' }).setSubject('test').setExpirationTime(now + expiresIn).sign(new TextEncoder().encode(secret))",
        '}',
      ],
      auth !== 'none' && [
        '',
        '/** The headers of a caller that may call every route here. */',
        auth === 'apiKey'
          ? ['async function credentials(): Promise<Record<string, string>> {', "  return { 'X-API-Key': API_KEY }", '}']
          : [
              'async function credentials(): Promise<Record<string, string>> {',
              '  return { Authorization: `Bearer ${await token(ROLES)}` }',
              '}',
            ],
      ],
      '',
      `/** A fake ${resource.controller}: each test says what it returns or throws. */`,
      `const fake = { ${operations.map((operation) => `${operation}: vi.fn()`).join(', ')} }`,
      '',
      'const app = express()',
      `mountHttp(app, [${routesName(resource)}(fake as unknown as ${resource.controller})])`,
      '',
      `describe('${resource.resource} routes', () => {`,
      '  beforeEach(() => {',
      '    vi.restoreAllMocks()',
      '    for (const method of Object.values(fake)) method.mockReset()',
      auth === 'apiKey' && '    process.env.API_KEYS = API_KEY',
      auth === 'jwt' && ['    process.env.JWT_SECRET = SECRET', '    delete process.env.JWT_AUDIENCE', '    delete process.env.JWT_ISSUER'],
      '  })',
      tests,
      '})',
    ]),
  }
}

function applicationFiles(plan: HttpPlan, folder: string): GeneratedFile[] {
  const auth = plan.settings.auth
  const written = plan.resources.filter((resource) => writtenEndpoints(resource.endpoints).length > 0)
  const main = 'src/main.ts'
  return [
    {
      path: 'package.json',
      content: `${JSON.stringify(
        {
          name: 'api',
          version: '0.1.0',
          private: true,
          description: 'REST API of the controllers, written by Controller2API',
          type: 'module',
          scripts: { start: 'tsx src/main.ts', typecheck: 'tsc --noEmit', test: 'vitest run' },
          dependencies: { express: '^5.1.0', ...(auth === 'jwt' ? { jose: TS_VERSIONS.jose } : {}) },
          devDependencies: {
            '@types/express': '^5.0.3',
            '@types/node': TS_VERSIONS.node,
            '@types/supertest': TS_VERSIONS.typesSupertest,
            supertest: TS_VERSIONS.supertest,
            tsx: TS_VERSIONS.tsx,
            typescript: TS_VERSIONS.typescript,
            vitest: TS_VERSIONS.vitest,
          },
        },
        null,
        2,
      )}\n`,
    },
    {
      path: 'tsconfig.json',
      content: `${JSON.stringify(
        {
          compilerOptions: {
            target: 'ES2023',
            module: 'ESNext',
            moduleResolution: 'bundler',
            strict: true,
            esModuleInterop: true,
            skipLibCheck: true,
            noEmit: true,
            types: ['node'],
          },
          include: ['src', 'test'],
        },
        null,
        2,
      )}\n`,
    },
    {
      path: main,
      content: fileText([
        '/**',
        ' * Starts the API: npm start. Written by Controller2API: the minimal Express application around the HTTP layer.',
        ' */',
        "import express from 'express'",
        inputImports(
          plan,
          main,
          written.map((resource) => resource.controller),
          new Set(written.map((resource) => resource.controller)),
        ),
        `import { installHttp } from '${relativeImport(main, `${folder}/index.ts`)}'`,
        written.map((resource) => [
          '',
          `/** ${resource.controller}, built with ${resource.dependencies.length > 0 ? resource.dependencies.map((dependency) => `${dependency.name}: ${dependency.type}`).join(', ') : 'nothing'}. */`,
          `function build${resource.controller}(): ${resource.controller} {`,
          `  // TODO: return new ${resource.controller}(${resource.dependencies.map((dependency) => dependency.name).join(', ')}) from your application.`,
          `  throw new Error(${quote(`Build ${resource.controller} in ${main}`)})`,
          '}',
        ]),
        '',
        'const app = express()',
        `installHttp(app, { ${written.map((resource) => `${controllerKey(resource)}: build${resource.controller}()`).join(', ')} })`,
        "const port = Number(process.env.PORT ?? '3000')",
        'app.listen(port, () => console.log(`API listening on port ${port}`))',
      ]),
    },
    {
      path: '.env.example',
      content: fileText([
        '# Environment of the API. Export these variables before running it. Never commit real values.',
        '',
        '# Port the API listens on',
        'PORT=3000',
        auth === 'apiKey' && [
          '',
          '# Accepted API keys, separated by commas. Use long random values. Without them no request is accepted.',
          'API_KEYS=',
        ],
        auth === 'jwt' && [
          '',
          '# Secret that signs the tokens of your identity provider (at least 32 bytes). Without it every protected request is rejected.',
          'JWT_SECRET=',
          '# Optional: expected audience and issuer of the tokens',
          'JWT_AUDIENCE=',
          'JWT_ISSUER=',
        ],
      ]),
    },
    { path: '.gitignore', content: fileText(['node_modules/', 'dist/', '.env']) },
  ]
}

/** What the user adds to their own application for the layer to work, when they have one. */
export function expressNeeds(plan: HttpPlan): string[] {
  const folder = layerFolder(plan)
  return lines(
    `Dependencies: \`express\` 5${plan.settings.auth === 'jwt' ? ' and `jose`' : ''}; for the tests, \`vitest\` and \`supertest\`.`,
    `Call \`installHttp(app, controllers)\` from \`${folder}/index.ts\` after your own routes, with each controller built by your application.`,
    plan.settings.auth === 'apiKey' && 'The accepted keys in the environment variable `API_KEYS`.',
    plan.settings.auth === 'jwt' && 'The secret of the tokens in `JWT_SECRET` (and `JWT_AUDIENCE`, `JWT_ISSUER` when you use them).',
  )
}

/** Writes the Express HTTP layer of a plan. */
export function writeExpress(plan: HttpPlan): GeneratedFile[] {
  const folder = layerFolder(plan)
  const written = plan.resources.filter((resource) => writtenEndpoints(resource.endpoints).length > 0)
  const security = securityFile(plan, folder)
  const files: GeneratedFile[] = [
    indexFile(plan, folder),
    ...written.map((resource) => routesFile(resource, plan, folder)),
    validateFile(folder),
    errorsFile(plan, folder),
    guardFile(folder),
    ...(security ? [security] : []),
    ...written.map((resource) => testFile(resource, plan, folder)),
  ]
  if (!plan.settings.hasApp) files.push(...applicationFiles(plan, folder))
  return files
}
