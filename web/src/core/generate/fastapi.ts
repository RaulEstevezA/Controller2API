/**
 * The HTTP layer in FastAPI (Python 3.12): an `api` package with one router per controller that calls it and
 * answers (decision 14), pydantic models that check each body before the controller gets it, the domain errors
 * as problem details, an ASGI guard that limits the body and sets security headers, the authentication (an API key
 * or a JWT with PyJWT) and pytest tests over a fake controller (decision 26). The controllers are given to the
 * routes by `api/dependencies.py`, which the user fills in with their own construction. Without an application,
 * a minimal one is written too (decision 21).
 */
import type { GeneratedFile } from '../export/files.ts'
import type { HttpPlan, PlanEndpoint, PlanField, PlanResource, PlanValue } from './plan.ts'
import {
  ANSWERS,
  brokenField,
  ERROR_ANSWERS,
  MAX_BODY_BYTES,
  pageCheck,
  sampleBody,
  sampleUrl,
  snake,
  TEST_API_KEY,
  TEST_JWT_SECRET,
  writtenEndpoints,
} from './samples.ts'
import { fileText, lines, sampleOf, type Line } from './text.ts'

/** Where a name of the input is imported from when neither the code nor the contract says its module. */
export const PYTHON_INPUT_MODULE = 'controllers'

export const PY_TYPES: Record<string, string> = {
  string: 'str',
  integer: 'int',
  number: 'float',
  decimal: 'Decimal',
  boolean: 'bool',
  date: 'date',
  datetime: 'datetime',
  uuid: 'UUID',
  array: 'list[Any]',
  object: 'dict[str, Any]',
}

/** A Python string literal. */
export const py = (text: string) => JSON.stringify(text)

/** A Python literal of a JSON value (`true` → `True`). */
export function pyValue(value: unknown): string {
  if (value === null || value === undefined) return 'None'
  if (value === true) return 'True'
  if (value === false) return 'False'
  if (typeof value === 'string') return py(value)
  if (typeof value === 'number') return String(value)
  if (Array.isArray(value)) return `[${value.map(pyValue).join(', ')}]`
  return `{${Object.entries(value as Record<string, unknown>)
    .map(([key, item]) => `${py(key)}: ${pyValue(item)}`)
    .join(', ')}}`
}

/** A docstring; the text says its own blank lines. */
export const docstring = (text: string, indent = '') => {
  const [first, ...rest] = text.split('\n')
  return rest.length === 0
    ? [`${indent}"""${first}"""`]
    : [`${indent}"""${first}`, ...rest.map((line) => (line === '' ? '' : `${indent}${line}`)), `${indent}"""`]
}

/** The package the layer goes in: next to the controllers' package (`app.controllers` → `app.api`), else `api`. */
export function layerPackage(plan: HttpPlan): string {
  const modules = plan.resources.map((resource) => moduleOf(plan, resource.controller).split('.'))
  const common: string[] = []
  for (let index = 0; index < Math.min(...modules.map((module) => module.length)); index++) {
    const part = modules[0][index]
    if (modules.every((module) => module[index] === part)) common.push(part)
    else break
  }
  // `controllers.book` and `controllers.loan` share `controllers`: the layer is its sibling
  if (common.length === modules[0].length && modules.length === 1) common.pop()
  common.pop()
  return [...common, 'api'].join('.')
}

/** The module a name is imported from: the code's, the contract's, else the input's module. */
const moduleOf = (plan: HttpPlan, name: string) => plan.modules[name] || PYTHON_INPUT_MODULE

/** Whether neither the code nor the contract says where a name lives. */
const guessed = (plan: HttpPlan, name: string) => !plan.modules[name]

/** `from x import A, B` lines for names of the input, grouped by module, with a TODO for the guessed ones. */
export function inputImports(plan: HttpPlan, names: Iterable<string>): string[] {
  const byModule = new Map<string, Set<string>>()
  const unsure: string[] = []
  for (const name of new Set(names)) {
    const module = moduleOf(plan, name)
    if (!byModule.has(module)) byModule.set(module, new Set())
    byModule.get(module)!.add(name)
    if (guessed(plan, name)) unsure.push(name)
  }
  return lines(
    unsure.length > 0 &&
      `# TODO: the input does not say where ${unsure.join(', ')} ${unsure.length === 1 ? 'lives' : 'live'}: imported from ${PYTHON_INPUT_MODULE}; change it if not.`,
    [...byModule.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([module, found]) => `from ${module} import ${[...found].sort().join(', ')}`),
  )
}

export const pathOf = (pkg: string, name: string) => `${pkg.replace(/\./g, '/')}/${name}.py`

/** The name of a resource's routes module (`book_routes`) and of the function that gives its controller. */
const routesModule = (resource: PlanResource) => `${snake(resource.resource)}_routes`
export const providerOf = (resource: PlanResource) => snake(resource.controller)

/** The model a body is read into: `BookBody` for a type, `LendBookBody` for values that travel together. */
const bodyModel = (endpoint: PlanEndpoint) =>
  endpoint.body && 'type' in endpoint.body ? `${endpoint.body.type}Body` : `${endpoint.name[0].toUpperCase()}${endpoint.name.slice(1)}Body`

/** The Python type a field is checked as: a model of a type of the input, or its kind. */
function fieldType(field: PlanValue, plan: HttpPlan, checked: boolean): string {
  if (!checked) return 'Any'
  const known = plan.types.map((type) => type.name)
  const inner = field.type?.match(/([A-Za-z_]\w*)\W*$/)?.[1]
  let type: string
  if (field.kind === 'object' && inner && known.includes(inner)) type = `${inner}Body`
  else if (field.kind === 'array' && inner && known.includes(inner)) type = `list[${inner}Body]`
  else type = field.kind ? PY_TYPES[field.kind] : 'Any'
  return field.optional && type !== 'Any' ? `${type} | None` : type
}

/** A simple shape of an e-mail address: something, an at sign, a domain with a dot. */
export const EMAIL_PATTERN = '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$'

/** The arguments of pydantic's Field() that check a field's rules. */
function fieldConstraints(field: PlanField): string[] {
  const rules = field.rules
  if (!rules) return []
  return lines(
    rules.minLength !== undefined && `min_length=${rules.minLength}`,
    rules.maxLength !== undefined && `max_length=${rules.maxLength}`,
    rules.minimum !== undefined && `ge=${rules.minimum}`,
    rules.maximum !== undefined && `le=${rules.maximum}`,
    rules.email && `pattern=r"${EMAIL_PATTERN}"`,
  )
}

/** A pydantic model of a body: its fields, checked before the controller gets them. */
function modelLines(name: string, doc: string, fields: PlanField[], plan: HttpPlan): Line[] {
  const checked = plan.settings.validation !== 'none'
  const ordered = [...fields.filter((field) => !field.optional), ...fields.filter((field) => field.optional)]
  return [
    '',
    '',
    `class ${name}(BaseModel):`,
    ...docstring(doc, '    '),
    '',
    `    model_config = ConfigDict(extra=${checked ? '"forbid"' : '"ignore"'})`,
    '',
    ordered.length === 0 && '    pass',
    ordered.map((field) => {
      const constraints = plan.settings.validation === 'rules' ? fieldConstraints(field) : []
      const value =
        constraints.length > 0
          ? ` = Field(${[...(field.optional ? ['default=None'] : []), ...constraints].join(', ')})`
          : field.optional
            ? ' = None'
            : ''
      return `    ${field.name}: ${fieldType(field, plan, checked)}${value}`
    }),
  ]
}

/** The models of the types inside a body type (an address in a customer), so they are checked too. */
function nestedTypes(name: string, plan: HttpPlan, found: string[] = []): string[] {
  const type = plan.types.find((item) => item.name === name)
  if (!type || found.includes(name)) return found
  for (const field of type.fields) {
    const inner = field.type?.match(/([A-Za-z_]\w*)\W*$/)?.[1]
    if (inner && inner !== name && plan.types.some((item) => item.name === inner)) nestedTypes(inner, plan, found)
  }
  found.push(name)
  return found
}

function dependenciesOf(endpoint: PlanEndpoint, plan: HttpPlan): string | null {
  if (plan.settings.auth === 'none' || endpoint.access === 'public') return null
  if (endpoint.access === 'roles') return `[Depends(require_roles(${endpoint.roles.map(py).join(', ')}))]`
  return '[Depends(authenticated)]'
}

function route(endpoint: PlanEndpoint, resource: PlanResource, plan: HttpPlan): Line[] {
  const required: string[] = []
  const optional: string[] = []
  const call: string[] = []
  const bodyName = 'body'
  for (const value of endpoint.arguments) {
    const type = value.kind ? (PY_TYPES[value.kind] ?? 'str') : 'str'
    if (value.in === 'path') {
      required.push(`${value.name}: ${type}`)
      call.push(value.name)
    } else if (value.in === 'query' && value.page) {
      // A paging value left out is the method's default or a usual one, and a page never goes past its limits
      const page = value.page
      optional.push(`${value.name}: int = ${page.fallback}`)
      call.push(page.maximum === null ? `max(${value.name}, ${page.minimum})` : `min(max(${value.name}, ${page.minimum}), ${page.maximum})`)
    } else if (value.in === 'query') {
      if (value.optional) optional.push(`${value.name}: ${type} | None = None`)
      else required.push(`${value.name}: ${type}`)
      call.push(value.name)
    } else if (endpoint.body && 'type' in endpoint.body) {
      const bodyType = endpoint.body.type
      call.push(plan.types.some((type) => type.name === bodyType) ? `${bodyType}(**${bodyName}.model_dump())` : `${bodyName}.model_dump()`)
    } else call.push(`${bodyName}.${value.name}`)
  }
  if (endpoint.body) required.push(`${bodyName}: ${bodyModel(endpoint)}`)
  const parameters = [...required, 'controller: Controller', ...optional]
  const dependencies = dependenciesOf(endpoint, plan)
  const options = lines(`status_code=${endpoint.status}`, 'response_model=None', dependencies && `dependencies=${dependencies}`).join(', ')
  const invoke = `${endpoint.async ? 'await ' : ''}controller.${endpoint.operation}(${call.join(', ')})`
  const none = endpoint.response === null
  return [
    '',
    '',
    `@router.${endpoint.method.toLowerCase()}(${py(endpoint.fullPath)}, ${options})`,
    `${endpoint.async ? 'async ' : ''}def ${snake(endpoint.name)}(${parameters.join(', ')})${none ? ' -> Response' : ''}:`,
    ...docstring(`${endpoint.summary}. Calls ${resource.controller}.${endpoint.operation}.`, '    '),
    endpoint.ownership &&
      '    # TODO(security): check that what the key in the path names belongs to the caller; it depends on your business, so the code cannot say it.',
    none ? [`    ${invoke}`, `    return Response(status_code=${endpoint.status})`] : `    return ${invoke}`,
  ]
}

function routesFile(resource: PlanResource, plan: HttpPlan, pkg: string): GeneratedFile {
  const endpoints = writtenEndpoints(resource.endpoints)
  const models: Line[] = []
  const written = new Set<string>()
  const bodyTypes: string[] = []
  for (const endpoint of endpoints) {
    if (!endpoint.body) continue
    if ('type' in endpoint.body) {
      for (const name of nestedTypes(endpoint.body.type, plan)) {
        if (written.has(name)) continue
        written.add(name)
        bodyTypes.push(name)
        const type = plan.types.find((item) => item.name === name)!
        models.push(
          modelLines(
            `${name}Body`,
            `The body of a ${name}: its fields, checked before ${resource.controller} gets them.`,
            type.fields,
            plan,
          ),
        )
      }
      if (!plan.types.some((type) => type.name === (endpoint.body as { type: string }).type) && !written.has(bodyModel(endpoint))) {
        written.add(bodyModel(endpoint))
        models.push(
          modelLines(
            bodyModel(endpoint),
            `The body of ${snake(endpoint.name)}: its type is not in the input, so it is passed on as read.`,
            [],
            plan,
          ),
        )
      }
    } else
      models.push(
        modelLines(
          bodyModel(endpoint),
          `The body of ${snake(endpoint.name)}: the values it passes to ${resource.controller}.${endpoint.operation}.`,
          endpoint.body.fields,
          plan,
        ),
      )
  }
  const routes = endpoints.flatMap((endpoint) => route(endpoint, resource, plan))
  const code = lines(...models, ...routes).join('\n')
  const auth = plan.settings.auth !== 'none'
  const used = (pattern: string) => code.includes(pattern)
  const security = lines(used('Depends(authenticated)') && 'authenticated', used('require_roles(') && 'require_roles')
  return {
    path: pathOf(pkg, routesModule(resource)),
    content: fileText([
      ...docstring(
        `HTTP routes of ${resource.resource}: each one takes the request, calls ${resource.controller} and answers.\n\nWritten by Controller2API; ${resource.controller} itself knows nothing of HTTP.`,
      ),
      '',
      lines(
        used('Decimal') && 'from decimal import Decimal',
        (used(': date') || used('[date')) && (used('datetime') ? 'from datetime import date, datetime' : 'from datetime import date'),
        !(used(': date') || used('[date')) && used('datetime') && 'from datetime import datetime',
        'from typing ' + (used('Any') ? 'import Annotated, Any' : 'import Annotated'),
        used('UUID') && 'from uuid import UUID',
      ),
      '',
      `from fastapi import APIRouter, Depends${used('Response') ? ', Response' : ''}`,
      models.length > 0 &&
        (lines(...models)
          .join('\n')
          .includes('Field(')
          ? 'from pydantic import BaseModel, ConfigDict, Field'
          : 'from pydantic import BaseModel, ConfigDict'),
      '',
      inputImports(plan, [resource.controller, ...bodyTypes]),
      '',
      `from .dependencies import ${providerOf(resource)}`,
      auth && security.length > 0 && `from .security import ${security.join(', ')}`,
      '',
      `router = APIRouter(tags=[${py(resource.resource)}])`,
      '',
      `Controller = Annotated[${resource.controller}, Depends(${providerOf(resource)})]`,
      models,
      routes,
    ]),
  }
}

export function dependenciesFile(plan: HttpPlan, pkg: string): GeneratedFile {
  return {
    path: pathOf(pkg, 'dependencies'),
    content: fileText([
      ...docstring(
        'The controllers the routes call, one function each. FastAPI gives each route what its function returns\n(Depends), and the tests replace it with a fake.\n\nTODO: build each controller from your application, with what its constructor takes.',
      ),
      '',
      inputImports(
        plan,
        plan.resources.map((resource) => resource.controller),
      ),
      plan.resources.map((resource) => [
        '',
        '',
        `def ${providerOf(resource)}() -> ${resource.controller}:`,
        ...docstring(
          `${resource.controller}, built with ${resource.dependencies.length > 0 ? resource.dependencies.map((dependency) => `${dependency.name}: ${dependency.type || 'Any'}`).join(', ') : 'nothing'}.`,
          '    ',
        ),
        `    # TODO: return ${resource.controller}(${resource.dependencies.map((dependency) => `${dependency.name}=...`).join(', ')}) from your application.`,
        `    raise NotImplementedError(${py(`Build ${resource.controller} in ${pathOf(pkg, 'dependencies')}`)})`,
      ]),
    ]),
  }
}

/** The pydantic error types that say a rule of a field was broken, answered as 422 with the DTO's rules. */
const RULE_ERRORS = [
  'string_too_short',
  'string_too_long',
  'string_pattern_mismatch',
  'too_short',
  'too_long',
  'greater_than',
  'greater_than_equal',
  'less_than',
  'less_than_equal',
  'multiple_of',
  'value_error',
]

function errorsFile(plan: HttpPlan, pkg: string): GeneratedFile {
  const rules = plan.settings.validation === 'rules'
  return {
    path: pathOf(pkg, 'errors'),
    content: fileText([
      ...docstring(
        'Every error of the API as a problem detail (RFC 9457), with the status openapi.json describes. The domain\nerrors of the controllers become 404, 409 and 422; anything unexpected is answered by HttpGuard.',
      ),
      '',
      'from fastapi import FastAPI, Request',
      'from fastapi.exceptions import RequestValidationError',
      'from fastapi.responses import JSONResponse',
      'from starlette.exceptions import HTTPException',
      '',
      inputImports(
        plan,
        plan.errors.map((error) => error.name),
      ),
      '',
      `TITLES = {401: ${py(ANSWERS.unauthorized.title)}, 403: ${py(ANSWERS.forbidden.title)}, 404: ${py(ANSWERS.notFound.title)}, 405: ${py(ANSWERS.method.title)}, 413: ${py(ANSWERS.tooLarge.title)}}`,
      rules && ['', `RULES = {${RULE_ERRORS.map(py).join(', ')}}`],
      '',
      '',
      'def problem(status: int, title: str, detail: str, headers: dict[str, str] | None = None) -> JSONResponse:',
      '    """A problem detail answer."""',
      '    return JSONResponse(',
      '        {"title": title, "status": status, "detail": detail},',
      '        status_code=status,',
      '        media_type="application/problem+json",',
      '        headers=headers,',
      '    )',
      '',
      '',
      'def register_errors(app: FastAPI) -> None:',
      '    """Answers the errors of the routes as problem details."""',
      plan.errors.map((error) => [
        '',
        `    @app.exception_handler(${error.name})`,
        `    async def ${snake(error.name)}(request: Request, error: ${error.name}) -> JSONResponse:`,
        `        return problem(${ERROR_ANSWERS[error.kind].code}, ${py(ERROR_ANSWERS[error.kind].title)}, str(error))`,
      ]),
      plan.unplacedErrors.map((error) => [
        '',
        `    # TODO: the controllers raise ${error.name}, but the input does not say its module. Import it and add:`,
        `    # @app.exception_handler(${error.name})`,
        `    # async def ${snake(error.name)}(request: Request, error: ${error.name}) -> JSONResponse:`,
        `    #     return problem(${ERROR_ANSWERS[error.kind].code}, ${py(ERROR_ANSWERS[error.kind].title)}, str(error))`,
      ]),
      '',
      '    @app.exception_handler(RequestValidationError)',
      '    async def invalid(request: Request, error: RequestValidationError) -> JSONResponse:',
      rules && [
        '        if all(item["type"] in RULES for item in error.errors()):',
        `            return problem(422, ${py(ANSWERS.rule.title)}, ${py(ANSWERS.rule.detail)})`,
      ],
      `        return problem(400, ${py(ANSWERS.badRequest.title)}, ${py(ANSWERS.badRequest.detail)})`,
      '',
      '    @app.exception_handler(HTTPException)',
      '    async def http_error(request: Request, error: HTTPException) -> JSONResponse:',
      '        title = TITLES.get(error.status_code, "The request cannot be answered")',
      '        return problem(error.status_code, title, str(error.detail), getattr(error, "headers", None))',
    ]),
  }
}

function guardFile(pkg: string): GeneratedFile {
  return {
    path: pathOf(pkg, 'guard'),
    content: fileText([
      ...docstring(
        'Guards every request: refuses a body larger than MAX_BODY_BYTES with 413, whether it says its length or\nnot, sets the security headers of an API (no sniffing, no framing, no caching, no referrer), and answers an\nunexpected error with 500 and no internal details, after logging it.',
      ),
      '',
      'import json',
      'import logging',
      '',
      'from starlette.exceptions import HTTPException',
      'from starlette.types import ASGIApp, Message, Receive, Scope, Send',
      '',
      'LOG = logging.getLogger(__name__)',
      '',
      `MAX_BODY_BYTES = ${MAX_BODY_BYTES}`,
      '',
      `UNEXPECTED = json.dumps({"title": ${py(ANSWERS.unexpected.title)}, "status": 500, "detail": ${py(ANSWERS.unexpected.detail)}}).encode()`,
      '',
      'SECURITY_HEADERS = [',
      '    (b"x-content-type-options", b"nosniff"),',
      '    (b"x-frame-options", b"DENY"),',
      '    (b"cache-control", b"no-store"),',
      '    (b"referrer-policy", b"no-referrer"),',
      ']',
      '',
      '',
      'class HttpGuard:',
      '    """ASGI middleware: the body limit and the security headers."""',
      '',
      '    def __init__(self, app: ASGIApp, max_body: int = MAX_BODY_BYTES) -> None:',
      '        self.app = app',
      '        self.max_body = max_body',
      '',
      '    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:',
      '        if scope["type"] != "http":',
      '            await self.app(scope, receive, send)',
      '            return',
      '        length = dict(scope["headers"]).get(b"content-length", b"")',
      '        declared = int(length) if length.isdigit() else 0',
      '        received = 0',
      '',
      '        async def limited() -> Message:',
      '            nonlocal received',
      '            message = await receive()',
      '            if message["type"] == "http.request":',
      '                received += len(message.get("body", b""))',
      '            if declared > self.max_body or received > self.max_body:',
      `                raise HTTPException(413, ${py(ANSWERS.tooLarge.detail)})`,
      '            return message',
      '',
      '        started = False',
      '',
      '        async def secured(message: Message) -> None:',
      '            nonlocal started',
      '            if message["type"] == "http.response.start":',
      '                started = True',
      '                message = {**message, "headers": [*message.get("headers", []), *SECURITY_HEADERS]}',
      '            await send(message)',
      '',
      '        try:',
      '            await self.app(scope, limited, secured)',
      '        except Exception:',
      '            LOG.exception("Unexpected error")',
      '            if started:',
      '                raise',
      '            headers = [(b"content-type", b"application/problem+json"), *SECURITY_HEADERS]',
      '            await send({"type": "http.response.start", "status": 500, "headers": headers})',
      '            await send({"type": "http.response.body", "body": UNEXPECTED})',
    ]),
  }
}

function securityFile(plan: HttpPlan, pkg: string): GeneratedFile | null {
  const auth = plan.settings.auth
  if (auth === 'none') return null
  const unauthorized = `HTTPException(401, ${py(ANSWERS.unauthorized.detail)}, headers={"WWW-Authenticate": ${auth === 'jwt' ? '"Bearer"' : '"ApiKey"'}})`
  return {
    path: pathOf(pkg, 'security'),
    content: fileText(
      auth === 'apiKey'
        ? [
            ...docstring(
              'API key authentication: a request with one of the keys in API_KEYS (header X-API-Key) is authenticated.\nWithout API_KEYS, no request is. Keys are compared in constant time.',
            ),
            '',
            'import hmac',
            'import os',
            '',
            'from fastapi import HTTPException, Security',
            'from fastapi.security import APIKeyHeader',
            '',
            'HEADER = APIKeyHeader(name="X-API-Key", auto_error=False)',
            '',
            '',
            'def accepted_keys() -> list[str]:',
            '    """The keys of API_KEYS, separated by commas."""',
            '    return [key.strip() for key in os.environ.get("API_KEYS", "").split(",") if key.strip()]',
            '',
            '',
            'def authenticated(key: str | None = Security(HEADER)) -> str:',
            '    """The caller, when its key is accepted; 401 otherwise."""',
            '    if key is None or not any(hmac.compare_digest(key.encode(), valid.encode()) for valid in accepted_keys()):',
            `        raise ${unauthorized}`,
            '    return "api-key"',
          ]
        : [
            ...docstring(
              'Bearer token authentication. Tokens are issued by your identity provider; this API only verifies them with\nJWT_SECRET (and JWT_AUDIENCE / JWT_ISSUER when set), requires an expiry and reads the roles from the "roles"\nclaim. Without JWT_SECRET, every token is rejected.',
            ),
            '',
            'import os',
            'from collections.abc import Callable',
            'from typing import Any',
            '',
            'import jwt',
            'from fastapi import Depends, HTTPException, Security',
            'from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer',
            '',
            'BEARER = HTTPBearer(auto_error=False)',
            '',
            '',
            'def authenticated(credentials: HTTPAuthorizationCredentials | None = Security(BEARER)) -> dict[str, Any]:',
            '    """The claims of a valid token; 401 otherwise."""',
            '    secret = os.environ.get("JWT_SECRET", "")',
            '    if credentials is None or not secret:',
            `        raise ${unauthorized}`,
            '    audience = os.environ.get("JWT_AUDIENCE") or None',
            '    issuer = os.environ.get("JWT_ISSUER") or None',
            '    try:',
            '        return jwt.decode(',
            '            credentials.credentials,',
            '            secret,',
            '            algorithms=["HS256"],',
            '            audience=audience,',
            '            issuer=issuer,',
            '            options={"require": ["exp"], "verify_aud": audience is not None},',
            '        )',
            '    except jwt.PyJWTError as error:',
            `        raise ${unauthorized} from error`,
            '',
            '',
            'def require_roles(*roles: str) -> Callable[..., dict[str, Any]]:',
            '    """A dependency that lets in a token with one of the roles; 403 otherwise."""',
            '',
            '    def check(claims: dict[str, Any] = Depends(authenticated)) -> dict[str, Any]:',
            '        if not set(claims.get("roles", [])) & set(roles):',
            `            raise HTTPException(403, ${py(ANSWERS.forbidden.detail)})`,
            '        return claims',
            '',
            '    return check',
          ],
    ),
  }
}

function initFile(plan: HttpPlan, pkg: string): GeneratedFile {
  const written = plan.resources.filter((resource) => writtenEndpoints(resource.endpoints).length > 0)
  return {
    path: pathOf(pkg, '__init__'),
    content: fileText([
      ...docstring(
        'The HTTP layer of the controllers, written by Controller2API. Call install(app) on your FastAPI application:\nit adds the routes, the answers to errors and the guard of every request.',
      ),
      '',
      'from fastapi import FastAPI',
      '',
      'from .errors import register_errors',
      'from .guard import HttpGuard',
      written.map((resource) => `from .${routesModule(resource)} import router as ${routesModule(resource)}`),
      '',
      '',
      'def install(app: FastAPI) -> None:',
      '    """Adds the HTTP layer to an application."""',
      '    register_errors(app)',
      '    app.add_middleware(HttpGuard)',
      written.map((resource) => `    app.include_router(${routesModule(resource)})`),
    ]),
  }
}

/** The value a fake controller returns for an endpoint: a sample of its answer, as JSON gives it. */
export function fakeAnswer(endpoint: PlanEndpoint, plan: HttpPlan): string {
  if (!endpoint.response) return 'None'
  if (endpoint.response.many) return '[]'
  const type = plan.types.find((item) => item.name === endpoint.response!.type)
  if (type) return pyValue(Object.fromEntries(type.fields.map((field) => [field.name, sampleOf(field.kind)])))
  return endpoint.response.kind && endpoint.response.kind !== 'object' ? pyValue(sampleOf(endpoint.response.kind)) : '{}'
}

function testFile(resource: PlanResource, plan: HttpPlan, pkg: string): GeneratedFile {
  const auth = plan.settings.auth
  const tests: Line[] = []
  const endpoints = writtenEndpoints(resource.endpoints)
  for (const endpoint of endpoints) {
    const name = snake(endpoint.name)
    const url = py(sampleUrl(endpoint))
    const json = endpoint.body ? sampleBody(endpoint, plan) : null
    const send = (headers: string, body: string | null = json ? `json=${pyValue(json)}` : null) =>
      `client.request(${py(endpoint.method)}, ${url}${body ? `, ${body}` : ''}${headers ? `, headers=${headers}` : ''})`
    const credentials = endpoint.access === 'public' ? '' : 'credentials()'
    const fake = `fake.${endpoint.operation}`
    tests.push(
      '',
      '',
      `def test_${name}_answers_${endpoint.status}(client: TestClient, fake: MagicMock) -> None:`,
      `    ${fake}.return_value = ${fakeAnswer(endpoint, plan)}`,
      `    response = ${send(credentials)}`,
      `    assert response.status_code == ${endpoint.status}`,
      `    assert ${fake}.called`,
    )
    const page = pageCheck(endpoint)
    if (page)
      tests.push(
        '',
        '',
        `def test_${name}_keeps_a_page_within_its_limits(client: TestClient, fake: MagicMock) -> None:`,
        `    ${fake}.return_value = ${fakeAnswer(endpoint, plan)}`,
        `    response = client.request(${py(endpoint.method)}, ${py(page.url)}${credentials ? `, headers=${credentials}` : ''})`,
        `    assert response.status_code == ${endpoint.status}`,
        `    ${fake}.assert_called_once_with(${page.expected.join(', ')})`,
      )
    for (const error of plan.errors.filter((item) => endpoint.errors.includes(item.kind)))
      tests.push(
        '',
        '',
        `def test_${name}_answers_${ERROR_ANSWERS[error.kind].code}_on_${snake(error.name)}(client: TestClient, fake: MagicMock) -> None:`,
        `    ${fake}.side_effect = ${error.name}.__new__(${error.name})`,
        `    response = ${send(credentials)}`,
        `    assert response.status_code == ${ERROR_ANSWERS[error.kind].code}`,
        '    assert response.headers["content-type"] == "application/problem+json"',
      )
    if (endpoint.body && plan.settings.validation !== 'none')
      tests.push(
        '',
        '',
        `def test_${name}_rejects_an_unknown_field(client: TestClient, fake: MagicMock) -> None:`,
        `    response = ${send(credentials, `json=${pyValue({ ...json, unknownField: true })}`)}`,
        '    assert response.status_code == 400',
        `    assert not ${fake}.called`,
      )
    const broken = plan.settings.validation === 'rules' ? brokenField(endpoint, plan) : null
    if (broken)
      tests.push(
        '',
        '',
        `def test_${name}_rejects_a_value_that_breaks_a_rule(client: TestClient, fake: MagicMock) -> None:`,
        `    response = ${send(credentials, `json=${pyValue({ ...json, [broken.name]: broken.value })}`)}`,
        '    assert response.status_code == 422',
        `    assert not ${fake}.called`,
      )
    if (endpoint.body)
      tests.push(
        '',
        '',
        `def test_${name}_rejects_malformed_json(client: TestClient, fake: MagicMock) -> None:`,
        `    response = ${send(credentials ? `{**${credentials}, **JSON}` : 'JSON', 'content=b\'{"unclosed": \'')}`,
        '    assert response.status_code == 400',
        '',
        '',
        `def test_${name}_rejects_a_too_large_body(client: TestClient, fake: MagicMock) -> None:`,
        `    response = ${send(credentials ? `{**${credentials}, **JSON}` : 'JSON', 'content=b\'"\' + b"a" * MAX_BODY_BYTES + b\'"\'')}`,
        '    assert response.status_code == 413',
      )
    if (endpoint.access !== 'public')
      tests.push(
        '',
        '',
        `def test_${name}_needs_credentials(client: TestClient, fake: MagicMock) -> None:`,
        `    response = ${send('')}`,
        '    assert response.status_code == 401',
        `    assert not ${fake}.called`,
      )
    if (endpoint.access !== 'public' && auth === 'apiKey')
      tests.push(
        '',
        '',
        `def test_${name}_rejects_a_wrong_key(client: TestClient, fake: MagicMock) -> None:`,
        `    response = ${send('{"X-API-Key": "wrong-key"}')}`,
        '    assert response.status_code == 401',
      )
    if (endpoint.access !== 'public' && auth === 'jwt')
      tests.push(
        '',
        '',
        `def test_${name}_rejects_an_expired_token(client: TestClient, fake: MagicMock) -> None:`,
        `    response = ${send('{"Authorization": f"Bearer {token(*ROLES, expires_in=-60)}"}')}`,
        '    assert response.status_code == 401',
        '',
        '',
        `def test_${name}_rejects_a_token_signed_with_another_secret(client: TestClient, fake: MagicMock) -> None:`,
        `    response = ${send('{"Authorization": f"Bearer {token(*ROLES, secret=\'another-secret-with-at-least-32-bytes\')}"}')}`,
        '    assert response.status_code == 401',
      )
    if (endpoint.access === 'roles' && auth === 'jwt')
      tests.push(
        '',
        '',
        `def test_${name}_needs_its_role(client: TestClient, fake: MagicMock) -> None:`,
        `    response = ${send('{"Authorization": f"Bearer {token(\'someone-else\')}"}')}`,
        '    assert response.status_code == 403',
        `    assert not ${fake}.called`,
      )
  }
  // An unexpected error says nothing of what happened inside (decision 29)
  const first = endpoints[0]
  if (first)
    tests.push(
      '',
      '',
      'def test_an_unexpected_error_hides_its_details(client: TestClient, fake: MagicMock) -> None:',
      `    fake.${first.operation}.side_effect = RuntimeError("internal detail")`,
      `    response = client.request(${py(first.method)}, ${py(sampleUrl(first))}${first.body ? `, json=${pyValue(sampleBody(first, plan))}` : ''}${first.access !== 'public' ? ', headers=credentials()' : ''})`,
      '    assert response.status_code == 500',
      '    assert "internal detail" not in response.text',
      '    assert response.headers["x-content-type-options"] == "nosniff"',
    )
  const roles = [...new Set(endpoints.flatMap((endpoint) => endpoint.roles))]
  const code = lines(...tests).join('\n')
  return {
    path: `tests/test_${routesModule(resource)}.py`,
    content: fileText([
      ...docstring(
        `Tests of the routes of ${resource.resource} over a fake ${resource.controller}: each status, each domain error, the\nbody checks and who may call them. Written by Controller2API.`,
      ),
      '',
      auth === 'jwt' && 'import time',
      'from unittest.mock import MagicMock',
      '',
      auth === 'jwt' && 'import jwt',
      'import pytest',
      'from fastapi import FastAPI',
      'from fastapi.testclient import TestClient',
      '',
      inputImports(plan, [
        resource.controller,
        ...plan.errors.filter((error) => code.includes(`${error.name}.__new__`)).map((error) => error.name),
      ]),
      '',
      `from ${pkg} import install`,
      `from ${pkg}.dependencies import ${providerOf(resource)}`,
      code.includes('MAX_BODY_BYTES') && `from ${pkg}.guard import MAX_BODY_BYTES`,
      '',
      code.includes('JSON') && 'JSON = {"Content-Type": "application/json"}',
      auth === 'apiKey' && `API_KEY = ${py(TEST_API_KEY)}`,
      auth === 'jwt' && [`SECRET = ${py(TEST_JWT_SECRET)}`, `ROLES = (${roles.map(py).join(', ')}${roles.length === 1 ? ',' : ''})`],
      auth === 'jwt' && [
        '',
        '',
        'def token(*roles: str, expires_in: int = 60, secret: str = SECRET) -> str:',
        '    """A token signed with the tests\' secret, with these roles."""',
        '    claims = {"sub": "test", "exp": int(time.time()) + expires_in, "roles": list(roles)}',
        '    return jwt.encode(claims, secret, algorithm="HS256")',
      ],
      auth !== 'none' && [
        '',
        '',
        'def credentials() -> dict[str, str]:',
        '    """The headers of a caller that may call every route here."""',
        auth === 'apiKey' ? '    return {"X-API-Key": API_KEY}' : '    return {"Authorization": f"Bearer {token(*ROLES)}"}',
      ],
      '',
      '',
      '@pytest.fixture',
      'def fake() -> MagicMock:',
      `    """A fake ${resource.controller}: each test says what it returns or raises."""`,
      `    return MagicMock(spec=${resource.controller})`,
      '',
      '',
      '@pytest.fixture',
      'def client(fake: MagicMock, monkeypatch: pytest.MonkeyPatch) -> TestClient:',
      '    """The layer in an application of its own, with the fake controller."""',
      auth === 'apiKey' && '    monkeypatch.setenv("API_KEYS", API_KEY)',
      auth === 'jwt' && [
        '    monkeypatch.setenv("JWT_SECRET", SECRET)',
        '    monkeypatch.delenv("JWT_AUDIENCE", raising=False)',
        '    monkeypatch.delenv("JWT_ISSUER", raising=False)',
      ],
      '    app = FastAPI()',
      '    install(app)',
      `    app.dependency_overrides[${providerOf(resource)}] = lambda: fake`,
      '    return TestClient(app, raise_server_exceptions=False)',
      tests,
    ]),
  }
}

const FASTAPI_REQUIREMENTS = ['fastapi>=0.120,<1', 'uvicorn[standard]>=0.38,<1']
const JWT_REQUIREMENT = 'pyjwt>=2.10,<3'
const TEST_REQUIREMENTS = ['pytest>=8,<10', 'httpx2']

function applicationFiles(plan: HttpPlan, pkg: string, title: string): GeneratedFile[] {
  const auth = plan.settings.auth
  return [
    {
      path: 'main.py',
      content: fileText([
        ...docstring(
          'Starts the API: uvicorn main:app. Written by Controller2API: the minimal FastAPI application around the HTTP\nlayer. Its own documentation pages are off: openapi.json describes exactly what is exposed.',
        ),
        '',
        'from fastapi import FastAPI',
        '',
        `from ${pkg} import install`,
        '',
        `app = FastAPI(title=${py(title)}, openapi_url=None, docs_url=None, redoc_url=None)`,
        'install(app)',
      ]),
    },
    {
      path: 'requirements.txt',
      content: fileText([...FASTAPI_REQUIREMENTS, auth === 'jwt' && JWT_REQUIREMENT]),
    },
    { path: 'requirements-dev.txt', content: fileText(['-r requirements.txt', ...TEST_REQUIREMENTS]) },
    {
      path: '.env.example',
      content: fileText([
        '# Environment of the API. Export these variables before running it. Never commit real values.',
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
    { path: '.gitignore', content: fileText(['__pycache__/', '.venv/', '.env', '.pytest_cache/']) },
  ]
}

/** What the user adds to their own application for the layer to work, when they have one. */
export function fastapiNeeds(plan: HttpPlan): string[] {
  const pkg = layerPackage(plan)
  return lines(
    `Dependencies: \`fastapi\`${plan.settings.auth === 'jwt' ? ' and `pyjwt`' : ''}; for the tests, \`pytest\` and \`httpx2\`.`,
    `Call \`install(app)\` from \`${pkg}\` on your FastAPI application.`,
    `Build each controller in \`${pathOf(pkg, 'dependencies')}\`, where the code says \`TODO\`.`,
    plan.settings.auth === 'apiKey' && 'The accepted keys in the environment variable `API_KEYS`.',
    plan.settings.auth === 'jwt' && 'The secret of the tokens in `JWT_SECRET` (and `JWT_AUDIENCE`, `JWT_ISSUER` when you use them).',
  )
}

/** Writes the FastAPI HTTP layer of a plan. */
export function writeFastapi(plan: HttpPlan): GeneratedFile[] {
  const pkg = layerPackage(plan)
  const title = `${plan.resources.map((resource) => resource.resource).join(', ')} API`
  const written = plan.resources.filter((resource) => writtenEndpoints(resource.endpoints).length > 0)
  const security = securityFile(plan, pkg)
  const files: GeneratedFile[] = [
    initFile(plan, pkg),
    ...written.map((resource) => routesFile(resource, plan, pkg)),
    dependenciesFile(plan, pkg),
    errorsFile(plan, pkg),
    guardFile(pkg),
    ...(security ? [security] : []),
    { path: 'tests/__init__.py', content: '' },
    ...written.map((resource) => testFile(resource, plan, pkg)),
  ]
  if (!plan.settings.hasApp) files.push(...applicationFiles(plan, pkg, title))
  return files
}
