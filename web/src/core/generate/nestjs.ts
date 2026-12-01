/**
 * The HTTP layer in NestJS 11: one `<Resource>Endpoints` controller per controller of the input that calls it and
 * answers (decision 14), only for the routes it does not serve itself (decision 15); class-validator bodies with
 * unknown fields rejected, a filter that answers every error as a problem detail, a guard with the body limit and
 * the security headers, an access guard (an API key, or a JWT with jose) and Vitest + Supertest tests over a fake
 * controller (decision 26). Without an application, a minimal one is written too (decision 21).
 */
import type { GeneratedFile } from '../export/files.ts'
import type { HttpPlan, PlanEndpoint, PlanResource, PlanValue } from './plan.ts'
import type { FieldRules } from './rules.ts'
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
  upperFirst,
  writtenEndpoints,
} from './samples.ts'
import { fileText, lines, type Line } from './text.ts'
import { argumentType, colonPath, fakeAnswer, inputImports, layerFolder, relativeImport, TS_VERSIONS, tsValue } from './typescriptCommon.ts'

const quote = (text: string) => tsValue(text)

const endpointsClass = (resource: PlanResource) => `${upperFirst(resource.resource)}Endpoints`
const endpointsPath = (folder: string, resource: PlanResource) => `${folder}/${lowerFirst(resource.resource)}.endpoints.ts`
const bodyClass = (endpoint: PlanEndpoint) => `${upperFirst(endpoint.name)}Body`

const VALIDATORS: Record<string, string> = {
  string: '@IsString()',
  integer: '@IsInt()',
  number: '@IsNumber()',
  decimal: '@IsNumber()',
  boolean: '@IsBoolean()',
  date: "@Matches(/^\\d{4}-\\d{2}-\\d{2}$/, { message: 'must be a date' })",
  datetime: '@IsISO8601()',
  uuid: '@IsUUID()',
  array: '@IsArray()',
  object: '@IsObject()',
}

const TS_TYPES: Record<string, string> = {
  string: 'string',
  integer: 'number',
  number: 'number',
  decimal: 'number',
  boolean: 'boolean',
  date: 'string',
  datetime: 'string',
  uuid: 'string',
  array: 'unknown[]',
  object: 'Record<string, unknown>',
}

/** The pipe a value of the path is read with, by its kind. */
function pipeOf(value: PlanValue): string | null {
  if (value.kind === 'integer') return 'ParseIntPipe'
  if (value.kind === 'number' || value.kind === 'decimal') return 'ParseFloatPipe'
  if (value.kind === 'uuid') return 'ParseUUIDPipe'
  if (value.kind === 'boolean') return 'ParseBoolPipe'
  return null
}

function accessOf(endpoint: PlanEndpoint, plan: HttpPlan): string | null {
  if (plan.settings.auth === 'none') return null
  if (endpoint.access === 'public') return "@Access('public')"
  if (endpoint.access === 'roles') return `@Access('roles', ${endpoint.roles.map(quote).join(', ')})`
  return "@Access('authenticated')"
}

/** The class-validator decorators of a field's rules; their names are the ones answered as 422. */
function ruleDecorators(rules: FieldRules): string[] {
  return lines(
    rules.minLength !== undefined && `  @MinLength(${rules.minLength})`,
    rules.maxLength !== undefined && `  @MaxLength(${rules.maxLength})`,
    rules.minimum !== undefined && `  @Min(${rules.minimum})`,
    rules.maximum !== undefined && `  @Max(${rules.maximum})`,
    rules.email && '  @IsEmail()',
  )
}

function bodyClassLines(endpoint: PlanEndpoint, plan: HttpPlan): Line[] {
  return [
    '',
    `/** The body of ${endpoint.name}: each field in its kind, and no other. */`,
    `export class ${bodyClass(endpoint)} {`,
    bodyFields(endpoint, plan).map((field) => [
      field.optional && '  @IsOptional()',
      `  ${field.kind ? VALIDATORS[field.kind] : '@Allow()'}`,
      plan.settings.validation === 'rules' && field.rules && ruleDecorators(field.rules),
      `  ${/^[A-Za-z_$][\w$]*$/.test(field.name) ? field.name : quote(field.name)}${field.optional ? '?' : '!'}: ${field.kind ? TS_TYPES[field.kind] : 'unknown'}`,
    ]),
    '}',
  ]
}

function handler(endpoint: PlanEndpoint, resource: PlanResource, plan: HttpPlan): Line[] {
  const parameters: string[] = []
  const call: string[] = []
  const checked = plan.settings.validation !== 'none'
  endpoint.arguments.forEach((value, index) => {
    const type = argumentType(resource, endpoint, index)
    if (value.in === 'path') {
      const pipe = pipeOf(value)
      parameters.push(
        `@Param(${quote(value.name)}${pipe ? `, ${pipe}` : ''}) ${value.name}: ${pipe === 'ParseIntPipe' || pipe === 'ParseFloatPipe' ? 'number' : pipe === 'ParseBoolPipe' ? 'boolean' : 'string'}`,
      )
      call.push(`${value.name} as ${type}`)
    } else if (value.in === 'query' && value.page) {
      // A paging value left out is the method's default or a usual one, and a page never goes past its limits
      const page = value.page
      parameters.push(`@Query(${quote(value.name)}, new DefaultValuePipe(${page.fallback}), ParseIntPipe) ${value.name}: number`)
      const atLeast = `Math.max(${value.name}, ${page.minimum})`
      call.push(`${page.maximum === null ? atLeast : `Math.min(${atLeast}, ${page.maximum})`} as ${type}`)
    } else if (value.in === 'query') {
      const pipe = pipeOf(value)
      const read = pipe && pipe !== 'ParseUUIDPipe' ? `, new ${pipe}({ optional: ${value.optional} })` : ''
      parameters.push(
        `@Query(${quote(value.name)}${read}) ${value.name}${value.optional ? '?' : ''}: ${pipe === 'ParseIntPipe' || pipe === 'ParseFloatPipe' ? 'number' : pipe === 'ParseBoolPipe' ? 'boolean' : 'string'}`,
      )
      call.push(`${value.name} as ${type}`)
    } else if (endpoint.body && 'type' in endpoint.body) call.push(`body as unknown as ${type}`)
    else call.push(`body.${value.name} as ${type}`)
  })
  if (endpoint.body) parameters.push(`@Body(${checked ? `checkedBody(${bodyClass(endpoint)})` : ''}) body: ${bodyClass(endpoint)}`)
  const invoke = `this.controller.${endpoint.operation}(${call.join(', ')})`
  return [
    '',
    `  /** ${endpoint.summary}. Calls ${resource.controller}.${endpoint.operation}. */`,
    `  @${upperFirst(endpoint.method.toLowerCase())}(${quote(colonPath(endpoint.fullPath))})`,
    `  @HttpCode(${endpoint.status})`,
    accessOf(endpoint, plan) && `  ${accessOf(endpoint, plan)}`,
    `  async ${endpoint.name}(${parameters.join(', ')}): Promise<${endpoint.response ? 'unknown' : 'void'}> {`,
    endpoint.ownership &&
      '    // TODO(security): check that what the key in the path names belongs to the caller; it depends on your business, so the code cannot say it.',
    endpoint.response ? `    return await ${invoke}` : `    await ${invoke}`,
    '  }',
  ]
}

function endpointsFile(resource: PlanResource, plan: HttpPlan, folder: string): GeneratedFile {
  const path = endpointsPath(folder, resource)
  const endpoints = writtenEndpoints(resource.endpoints)
  const handlers = endpoints.flatMap((endpoint) => handler(endpoint, resource, plan))
  const bodies = endpoints.filter((endpoint) => endpoint.body).flatMap((endpoint) => bodyClassLines(endpoint, plan))
  const code = lines(...handlers, ...bodies).join('\n')
  const common = [
    'Body',
    'Controller',
    'DefaultValuePipe',
    'Delete',
    'Get',
    'HttpCode',
    'Inject',
    'Param',
    'ParseBoolPipe',
    'ParseFloatPipe',
    'ParseIntPipe',
    'ParseUUIDPipe',
    'Patch',
    'Post',
    'Put',
    'Query',
    'UseGuards',
  ].filter(
    (name) =>
      name === 'Controller' ||
      name === 'Inject' ||
      (name === 'UseGuards' ? plan.settings.auth !== 'none' : new RegExp(`\\b${name}\\b`).test(code)),
  )
  const validators = [
    'Allow',
    'IsArray',
    'IsBoolean',
    'IsEmail',
    'IsInt',
    'IsISO8601',
    'IsNumber',
    'IsObject',
    'IsOptional',
    'IsString',
    'IsUUID',
    'Matches',
    'Max',
    'MaxLength',
    'Min',
    'MinLength',
  ].filter((name) => code.includes(`@${name}(`))
  return {
    path,
    content: fileText([
      '/**',
      ` * HTTP endpoints of ${resource.resource}: each one takes the request, calls ${resource.controller} and answers.`,
      ` * Written by Controller2API; ${resource.controller} itself knows nothing of these routes.`,
      ' */',
      `import { ${common.join(', ')} } from '@nestjs/common'`,
      validators.length > 0 && `import { ${validators.join(', ')} } from 'class-validator'`,
      inputImports(plan, path, [resource.controller]),
      plan.settings.auth !== 'none' && "import { Access, ApiAuthGuard } from './access'",
      code.includes('checkedBody(') && "import { checkedBody } from './body'",
      bodies,
      '',
      `/** The routes of ${resource.resource} that ${resource.controller} does not serve itself. */`,
      '@Controller()',
      plan.settings.auth !== 'none' && '@UseGuards(ApiAuthGuard)',
      `export class ${endpointsClass(resource)} {`,
      `  constructor(@Inject(${resource.controller}) private readonly controller: ${resource.controller}) {}`,
      handlers,
      '}',
    ]),
  }
}

function accessFile(plan: HttpPlan, folder: string): GeneratedFile | null {
  const auth = plan.settings.auth
  if (auth === 'none') return null
  return {
    path: `${folder}/access.ts`,
    content: fileText([
      '/**',
      auth === 'apiKey'
        ? [
            ' * Who may call each endpoint (@Access) and the guard that checks it: a request with one of the keys in API_KEYS',
            ' * (header X-API-Key) is authenticated; without API_KEYS, no request is. Keys are compared in constant time.',
          ]
        : [
            ' * Who may call each endpoint (@Access) and the guard that checks it, with bearer tokens issued by your identity',
            ' * provider: verified with JWT_SECRET (and JWT_AUDIENCE / JWT_ISSUER when set), with a required expiry and the',
            ' * roles in the "roles" claim. Without JWT_SECRET, every token is rejected.',
          ],
      ' */',
      auth === 'apiKey' && "import { createHash, timingSafeEqual } from 'node:crypto'",
      "import { type CanActivate, type ExecutionContext, ForbiddenException, Injectable, SetMetadata, UnauthorizedException } from '@nestjs/common'",
      "import { Reflector } from '@nestjs/core'",
      "import type { Request } from 'express'",
      auth === 'jwt' && "import { jwtVerify, type JWTPayload } from 'jose'",
      '',
      "export type AccessLevel = 'public' | 'authenticated' | 'roles'",
      '',
      "const ACCESS = 'controller2api:access'",
      '',
      '/** Who may call an endpoint: anyone, any authenticated caller, or the callers with one of the roles. */',
      'export const Access = (level: AccessLevel, ...roles: string[]) => SetMetadata(ACCESS, { level, roles })',
      '',
      auth === 'apiKey'
        ? [
            "const digest = (text: string) => createHash('sha256').update(text).digest()",
            '',
            '/** Whether the request carries one of the keys of API_KEYS. */',
            'function hasValidKey(request: Request): boolean {',
            "  const key = request.get('X-API-Key')",
            "  const keys = (process.env.API_KEYS ?? '').split(',').map((item) => item.trim()).filter((item) => item !== '')",
            '  return Boolean(key) && keys.some((valid) => timingSafeEqual(digest(key!), digest(valid)))',
            '}',
          ]
        : [
            '/** The claims of a valid token, or null. */',
            'async function claimsOf(request: Request): Promise<JWTPayload | null> {',
            "  const header = request.get('Authorization')",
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
          ],
      '',
      '/** Checks the access of each endpoint; one without @Access needs an authenticated caller. */',
      '@Injectable()',
      'export class ApiAuthGuard implements CanActivate {',
      '  constructor(private readonly reflector: Reflector) {}',
      '',
      '  async canActivate(context: ExecutionContext): Promise<boolean> {',
      "    const access = this.reflector.get<{ level: AccessLevel; roles: string[] }>(ACCESS, context.getHandler()) ?? { level: 'authenticated', roles: [] }",
      "    if (access.level === 'public') return true",
      '    const request = context.switchToHttp().getRequest<Request>()',
      auth === 'apiKey'
        ? [
            `    if (!hasValidKey(request)) throw new UnauthorizedException(${quote(ANSWERS.unauthorized.detail)})`,
            '    // An API key carries no roles: an endpoint for some roles takes any valid key',
            '    return true',
          ]
        : [
            '    const claims = await claimsOf(request)',
            `    if (!claims) throw new UnauthorizedException(${quote(ANSWERS.unauthorized.detail)})`,
            "    if (access.level === 'authenticated') return true",
            '    const held = claims.roles',
            `    if (Array.isArray(held) && access.roles.some((role) => held.includes(role))) return true`,
            `    throw new ForbiddenException(${quote(ANSWERS.forbidden.detail)})`,
          ],
      '  }',
      '}',
    ]),
  }
}

function errorsFile(plan: HttpPlan, folder: string): GeneratedFile {
  const path = `${folder}/api-errors.filter.ts`
  return {
    path,
    content: fileText([
      '/**',
      ' * Every error of the API as a problem detail (RFC 9457), with the status openapi.json describes. The domain',
      ' * errors of the controllers become 404, 409 and 422; anything unexpected is logged and answered without internal',
      ' * details.',
      ' */',
      "import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, Logger } from '@nestjs/common'",
      "import type { Response } from 'express'",
      inputImports(
        plan,
        path,
        plan.errors.map((error) => error.name),
      ),
      '',
      'const TITLES: Record<number, string> = {',
      `  400: ${quote(ANSWERS.badRequest.title)},`,
      `  401: ${quote(ANSWERS.unauthorized.title)},`,
      `  403: ${quote(ANSWERS.forbidden.title)},`,
      `  404: ${quote(ANSWERS.notFound.title)},`,
      `  405: ${quote(ANSWERS.method.title)},`,
      `  413: ${quote(ANSWERS.tooLarge.title)},`,
      `  422: ${quote(ANSWERS.rule.title)},`,
      '}',
      '',
      '/** Answers a problem detail. */',
      'export function problem(response: Response, status: number, title: string, detail: string): void {',
      "  response.status(status).type('application/problem+json').json({ title, status, detail })",
      '}',
      '',
      '@Catch()',
      'export class ApiErrorsFilter implements ExceptionFilter {',
      '  private readonly logger = new Logger(ApiErrorsFilter.name)',
      '',
      '  catch(error: unknown, host: ArgumentsHost): void {',
      '    const response = host.switchToHttp().getResponse<Response>()',
      plan.errors.map(
        (error) =>
          `    if (error instanceof ${error.name}) return problem(response, ${ERROR_ANSWERS[error.kind].code}, ${quote(ERROR_ANSWERS[error.kind].title)}, error.message)`,
      ),
      plan.unplacedErrors.map(
        (error) =>
          `    // TODO: the controllers throw ${error.name}, but the input does not say its file. Import it and answer it with ${ERROR_ANSWERS[error.kind].code}.`,
      ),
      '    if (error instanceof HttpException) {',
      '      const status = error.getStatus()',
      '      // The details of a 400 (which field failed) help the caller; the others say only what happened',
      '      const body = error.getResponse()',
      "      const message = typeof body === 'object' && body !== null && 'message' in body ? body.message : error.message",
      "      const detail = status === 400 && Array.isArray(message) ? message.join('; ') : String(message)",
      "      return problem(response, status, TITLES[status] ?? 'The request cannot be answered', detail)",
      '    }',
      "    this.logger.error('Unexpected error', error instanceof Error ? error.stack : String(error))",
      `    problem(response, 500, ${quote(ANSWERS.unexpected.title)}, ${quote(ANSWERS.unexpected.detail)})`,
      '  }',
      '}',
    ]),
  }
}

function httpFile(plan: HttpPlan, folder: string): GeneratedFile {
  const path = `${folder}/http.ts`
  const written = plan.resources.filter((resource) => writtenEndpoints(resource.endpoints).length > 0)
  return {
    path,
    content: fileText([
      '/**',
      ' * The HTTP layer of the controllers, written by Controller2API: the endpoints to add to your module',
      ' * (HTTP_ENDPOINTS) and configureHttp(app), which reads each JSON body of MAX_BODY_BYTES at most, sets the',
      ' * security headers of an API and answers every error as a problem detail. Create the application with',
      ' * { bodyParser: false }, so this limit is the one that applies.',
      ' */',
      "import type { INestApplication } from '@nestjs/common'",
      "import express, { type NextFunction, type Request, type Response } from 'express'",
      "import { ApiErrorsFilter, problem } from './api-errors.filter'",
      written.map((resource) => `import { ${endpointsClass(resource)} } from '${relativeImport(path, endpointsPath(folder, resource))}'`),
      '',
      `export const MAX_BODY_BYTES = ${MAX_BODY_BYTES}`,
      '',
      '/** The endpoints of the layer, for the controllers of your module. */',
      `export const HTTP_ENDPOINTS = [${written.map(endpointsClass).join(', ')}]`,
      '',
      'const json = express.json({ limit: MAX_BODY_BYTES })',
      '',
      '/** Reads a JSON body; a too large or malformed one is answered here, as a problem detail. */',
      'function jsonBody(request: Request, response: Response, next: NextFunction): void {',
      '  json(request, response, (error?: { type?: string }) => {',
      "    if (error?.type === 'entity.too.large') return problem(response, 413, " +
        `${quote(ANSWERS.tooLarge.title)}, ${quote(ANSWERS.tooLarge.detail)})`,
      `    if (error) return problem(response, 400, ${quote(ANSWERS.badRequest.title)}, ${quote(ANSWERS.badRequest.detail)})`,
      '    next()',
      '  })',
      '}',
      '',
      '/** The security headers of an API: no sniffing, no framing, no caching, no referrer. */',
      'function securityHeaders(_request: Request, response: Response, next: NextFunction): void {',
      "  response.set('X-Content-Type-Options', 'nosniff')",
      "  response.set('X-Frame-Options', 'DENY')",
      "  response.set('Cache-Control', 'no-store')",
      "  response.set('Referrer-Policy', 'no-referrer')",
      "  response.removeHeader('X-Powered-By')",
      '  next()',
      '}',
      '',
      '/** Adds the guard of every request and the answers to errors to an application. */',
      'export function configureHttp(app: INestApplication): void {',
      '  app.use(securityHeaders, jsonBody)',
      '  app.useGlobalFilters(new ApiErrorsFilter())',
      '}',
    ]),
  }
}

function bodyFile(folder: string): GeneratedFile {
  return {
    path: `${folder}/body.ts`,
    content: fileText([
      '/** How the endpoints read a body: into its class, checked, with wrong types and unknown fields answered as 400. */',
      "import { BadRequestException, type Type, UnprocessableEntityException, ValidationPipe } from '@nestjs/common'",
      "import type { ValidationError } from 'class-validator'",
      '',
      '/** The checks that are rules of the DTO (lengths, range, e-mail): when only they fail, the answer is 422. */',
      "const RULES = new Set(['minLength', 'maxLength', 'min', 'max', 'isEmail'])",
      '',
      '/** Whether every failed check of a body is a rule of the DTO. */',
      'const onlyRules = (errors: ValidationError[]): boolean =>',
      '  errors.every((error) => Object.keys(error.constraints ?? {}).every((name) => RULES.has(name)) && onlyRules(error.children ?? []))',
      '',
      'export const checkedBody = (type: Type) =>',
      '  new ValidationPipe({',
      '    expectedType: type,',
      '    whitelist: true,',
      '    forbidNonWhitelisted: true,',
      '    transform: false,',
      '    exceptionFactory: (errors) =>',
      '      onlyRules(errors)',
      '        ? new UnprocessableEntityException(errors.flatMap((error) => Object.values(error.constraints ?? {})))',
      '        : new BadRequestException(errors.flatMap((error) => Object.values(error.constraints ?? {}))),',
      '  })',
    ]),
  }
}

function testFile(resource: PlanResource, plan: HttpPlan, folder: string): GeneratedFile {
  const path = `test/${lowerFirst(resource.resource)}.endpoints.test.ts`
  const auth = plan.settings.auth
  const endpoints = writtenEndpoints(resource.endpoints)
  const tests: Line[] = []
  const send = (endpoint: PlanEndpoint, headers: string | null, body: string | null) =>
    `await request(app.getHttpServer()).${endpoint.method.toLowerCase()}(${quote(sampleUrl(endpoint))})${headers ? `.set(${headers})` : ''}${body ?? ''}`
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
        `    const response = await request(app.getHttpServer()).${endpoint.method.toLowerCase()}(${quote(page.url)})${credentials ? `.set(${credentials})` : ''}`,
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
      ` * Tests of the endpoints of ${resource.resource} over a fake ${resource.controller}: each status, each domain error,`,
      ' * the body checks and who may call them. Written by Controller2API.',
      ' */',
      "import { Logger, type INestApplication } from '@nestjs/common'",
      "import { Test } from '@nestjs/testing'",
      auth === 'jwt' && "import { SignJWT } from 'jose'",
      "import request from 'supertest'",
      "import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'",
      inputImports(plan, path, [
        resource.controller,
        ...plan.errors.filter((error) => code.includes(`${error.name}.prototype`)).map((error) => error.name),
      ]),
      `import { configureHttp${code.includes('MAX_BODY_BYTES') ? ', MAX_BODY_BYTES' : ''} } from '${relativeImport(path, `${folder}/http.ts`)}'`,
      `import { ${endpointsClass(resource)} } from '${relativeImport(path, endpointsPath(folder, resource))}'`,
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
        '/** The headers of a caller that may call every endpoint here. */',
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
      `describe('${resource.resource} endpoints', () => {`,
      '  let app: INestApplication',
      '',
      '  beforeAll(async () => {',
      '    const moduleRef = await Test.createTestingModule({',
      `      controllers: [${endpointsClass(resource)}],`,
      `      providers: [{ provide: ${resource.controller}, useValue: fake }],`,
      '    }).compile()',
      '    app = moduleRef.createNestApplication({ bodyParser: false, logger: false })',
      '    configureHttp(app)',
      '    await app.init()',
      '  })',
      '',
      '  afterAll(async () => {',
      '    await app.close()',
      '  })',
      '',
      '  beforeEach(() => {',
      "    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {})",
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
  const declaring = plan.resources.filter((resource) => resource.endpoints.some((endpoint) => endpoint.declared))
  const moduleFile = 'src/app.module.ts'
  return [
    {
      path: 'package.json',
      content: `${JSON.stringify(
        {
          name: 'api',
          version: '0.1.0',
          private: true,
          description: 'REST API of the controllers, written by Controller2API',
          scripts: { build: 'tsc -p tsconfig.build.json', start: 'node dist/main.js', typecheck: 'tsc --noEmit', test: 'vitest run' },
          dependencies: {
            '@nestjs/common': '^11.1.0',
            '@nestjs/core': '^11.1.0',
            '@nestjs/platform-express': '^11.1.0',
            'class-transformer': '^0.5.1',
            'class-validator': '^0.14.2',
            express: '^5.1.0',
            ...(auth === 'jwt' ? { jose: TS_VERSIONS.jose } : {}),
            'reflect-metadata': '^0.2.2',
            rxjs: '^7.8.2',
          },
          devDependencies: {
            '@nestjs/testing': '^11.1.0',
            '@types/express': '^5.0.3',
            '@types/node': TS_VERSIONS.node,
            '@types/supertest': TS_VERSIONS.typesSupertest,
            supertest: TS_VERSIONS.supertest,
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
            module: 'commonjs',
            moduleResolution: 'node10',
            strict: true,
            esModuleInterop: true,
            experimentalDecorators: true,
            emitDecoratorMetadata: true,
            skipLibCheck: true,
            outDir: 'dist',
            types: ['node'],
            ignoreDeprecations: '6.0',
          },
          include: ['src', 'test'],
        },
        null,
        2,
      )}\n`,
    },
    {
      path: 'tsconfig.build.json',
      content: `${JSON.stringify({ extends: './tsconfig.json', compilerOptions: { rootDir: 'src' }, include: ['src'] }, null, 2)}\n`,
    },
    {
      path: moduleFile,
      content: fileText([
        "import { Module } from '@nestjs/common'",
        inputImports(
          plan,
          moduleFile,
          plan.resources.map((resource) => resource.controller),
        ),
        `import { HTTP_ENDPOINTS } from '${relativeImport(moduleFile, `${folder}/http.ts`)}'`,
        '',
        '/**',
        ' * The minimal module around the HTTP layer, written by Controller2API.',
        ' * TODO: provide each controller with what its constructor takes, from your application.',
        declaring.length > 0 &&
          ` * TODO: ${declaring.map((resource) => resource.controller).join(', ')} also serve${declaring.length === 1 ? 's' : ''} routes of ${declaring.length === 1 ? 'its' : 'their'} own: add ${declaring.length === 1 ? 'it' : 'them'} to controllers once ${declaring.length === 1 ? 'its' : 'their'} dependencies are provided.`,
        ' */',
        '@Module({',
        '  controllers: [...HTTP_ENDPOINTS],',
        '  providers: [',
        plan.resources.map((resource) => [
          '    {',
          `      provide: ${resource.controller},`,
          `      useFactory: (): ${resource.controller} => {`,
          `        throw new Error(${quote(`Build ${resource.controller} (${resource.dependencies.map((dependency) => dependency.type).join(', ') || 'no dependencies'}) in ${moduleFile}`)})`,
          '      },',
          '    },',
        ]),
        '  ],',
        '})',
        'export class AppModule {}',
      ]),
    },
    {
      path: 'src/main.ts',
      content: fileText([
        '/**',
        ' * Starts the API: npm run build && npm start. Written by Controller2API: the minimal NestJS application around the',
        ' * HTTP layer.',
        ' */',
        "import 'reflect-metadata'",
        "import { NestFactory } from '@nestjs/core'",
        "import { AppModule } from './app.module'",
        `import { configureHttp } from '${relativeImport('src/main.ts', `${folder}/http.ts`)}'`,
        '',
        'async function start(): Promise<void> {',
        '  const app = await NestFactory.create(AppModule, { bodyParser: false })',
        '  configureHttp(app)',
        "  await app.listen(Number(process.env.PORT ?? '3000'))",
        '}',
        '',
        'void start()',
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
export function nestNeeds(plan: HttpPlan): string[] {
  const folder = layerFolder(plan)
  return lines(
    `Dependencies: \`class-validator\` and \`class-transformer\`${plan.settings.auth === 'jwt' ? ', `jose`' : ''}; for the tests, \`@nestjs/testing\`, \`vitest\` and \`supertest\`.`,
    `Add \`HTTP_ENDPOINTS\` from \`${folder}/http.ts\` to the controllers of the module that provides your controllers.`,
    'Create the application with `{ bodyParser: false }` and call `configureHttp(app)` before `listen`.',
    plan.settings.auth === 'apiKey' && 'The accepted keys in the environment variable `API_KEYS`.',
    plan.settings.auth === 'jwt' && 'The secret of the tokens in `JWT_SECRET` (and `JWT_AUDIENCE`, `JWT_ISSUER` when you use them).',
  )
}

/** Writes the NestJS HTTP layer of a plan. */
export function writeNest(plan: HttpPlan): GeneratedFile[] {
  const folder = layerFolder(plan)
  const written = plan.resources.filter((resource) => writtenEndpoints(resource.endpoints).length > 0)
  const access = accessFile(plan, folder)
  const files: GeneratedFile[] = [
    httpFile(plan, folder),
    ...written.map((resource) => endpointsFile(resource, plan, folder)),
    ...(plan.settings.validation !== 'none' ? [bodyFile(folder)] : []),
    errorsFile(plan, folder),
    ...(access ? [access] : []),
    ...written.map((resource) => testFile(resource, plan, folder)),
  ]
  if (!plan.settings.hasApp) files.push(...applicationFiles(plan, folder))
  return files
}
