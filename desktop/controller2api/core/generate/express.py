"""The HTTP layer in Express 5 (TypeScript): one router per controller that calls it and answers (decision 14),
checks of each body and each value of the path in their kind (written here, without a dependency), the domain errors
as problem details, a guard with the body limit and the security headers, the authentication (an API key, or a JWT
with jose) and Vitest + Supertest tests over a fake controller (decision 26). Without an application, a minimal one
is written too (decision 21) (web: core/generate/express.ts)."""

from __future__ import annotations

from .samples import (
    ANSWERS,
    ERROR_ANSWERS,
    MAX_BODY_BYTES,
    TEST_API_KEY,
    TEST_JWT_SECRET,
    body_fields,
    broken_field,
    lower_first,
    page_check,
    sample_body,
    sample_url,
    written_endpoints,
)
from .text import file_text, js_string, lines, to_json
from .typescript_common import (
    IDENTIFIER,
    TS_VERSIONS,
    argument_type,
    colon_path,
    fake_answer,
    input_imports,
    layer_folder,
    reads_as_number,
    relative_import,
    ts_value,
)


def _quote(text: str) -> str:
    return ts_value(text)


def _bool(value: bool) -> str:
    return "true" if value else "false"


def _routes_name(resource: dict) -> str:
    return f"{lower_first(resource['resource'])}Routes"


def _routes_path(folder: str, resource: dict) -> str:
    return f"{folder}/{lower_first(resource['resource'])}.routes.ts"


def _controller_key(resource: dict) -> str:
    return lower_first(resource["controller"])


def _body_rules(endpoint: dict, plan: dict) -> str:
    """The rules of a body, as `checkBody` reads them."""

    def rules(field: dict) -> str:
        if plan["settings"]["validation"] != "rules" or not field.get("rules"):
            return ""
        return "".join(f", {key}: {js_string(value)}" for key, value in field["rules"].items())

    def entry(field: dict) -> str:
        name = field["name"] if IDENTIFIER.match(field["name"]) else _quote(field["name"])
        kind = _quote(field["kind"]) if field["kind"] else "null"
        return f"{name}: {{ kind: {kind}, optional: {_bool(field['optional'])}{rules(field)} }}"

    return f"{{ {', '.join(entry(field) for field in body_fields(endpoint, plan))} }}"


def _read_value(source: str, value: dict) -> str:
    """How a value of the path or the query is read: as a number when its kind is one, else as text."""
    page = value.get("page")
    if page:
        maximum = "" if page["maximum"] is None else f", {page['maximum']}"
        return f"pageQuery(req, {_quote(value['name'])}, {page['fallback']}, {page['minimum']}{maximum})"
    integer = _bool(value["kind"] == "integer")
    if value["in"] == "path":
        return f"numberParam({source}, {integer})" if reads_as_number(value) else f"String({source})"
    reader = (
        f"numberQuery(req, {_quote(value['name'])}, {integer}"
        if reads_as_number(value)
        else f"textQuery(req, {_quote(value['name'])}"
    )
    return f"{reader}, {'true' if value['optional'] else 'false'})"


def _guard_of(endpoint: dict, plan: dict) -> str | None:
    if plan["settings"]["auth"] == "none" or endpoint["access"] == "public":
        return None
    if endpoint["access"] == "roles":
        return f"requireRoles({', '.join(_quote(role) for role in endpoint['roles'])})"
    return "authenticated"


def _handler(endpoint: dict, resource: dict, plan: dict) -> list:
    reads: list[str] = []
    call: list[str] = []
    body = endpoint["body"]
    for index, value in enumerate(endpoint["arguments"]):
        type_ = argument_type(resource, endpoint, index)
        if value["in"] == "path":
            call.append(f"{_read_value(f'req.params[{_quote(value["name"])}]', value)} as {type_}")
        elif value["in"] == "query":
            call.append(f"{_read_value('', value)} as {type_}")
        elif body and "type" in body:
            call.append(f"body as unknown as {type_}")
        else:
            call.append(f"body[{_quote(value['name'])}] as {type_}")
    if body:
        reads.append(
            f"    const body = checkBody(req.body, {endpoint['name']}Body, {_quote(plan['settings']['validation'])})"
        )
    guard = _guard_of(endpoint, plan)
    invoke = f"await controller.{endpoint['operation']}({', '.join(call)})"
    return [
        "",
        f"  /** {endpoint['summary']}. Calls {resource['controller']}.{endpoint['operation']}. */",
        f"  router.{endpoint['method'].lower()}({_quote(colon_path(endpoint['fullPath']))}, {f'{guard}, ' if guard else ''}async (req, res) => {{",
        endpoint["ownership"]
        and "    // TODO(security): check that what the key in the path names belongs to the caller; it depends on your business, so the code cannot say it.",
        reads,
        [f"    const result = {invoke}", f"    res.status({endpoint['status']}).json(result)"]
        if endpoint["response"]
        else [f"    {invoke}", f"    res.status({endpoint['status']}).end()"],
        "  })",
    ]


def _routes_file(resource: dict, plan: dict, folder: str) -> dict:
    path = _routes_path(folder, resource)
    endpoints = written_endpoints(resource["endpoints"])
    handlers = [_handler(endpoint, resource, plan) for endpoint in endpoints]
    code = "\n".join(lines(*handlers))
    readers = [
        name for name in ("checkBody", "numberParam", "numberQuery", "pageQuery", "textQuery") if f"{name}(" in code
    ]
    security = [name for name in ("authenticated", "requireRoles") if name in code]
    has_body = any(endpoint["body"] for endpoint in endpoints)
    return {
        "path": path,
        "content": file_text(
            [
                "/**",
                f" * HTTP routes of {resource['resource']}: each one takes the request, calls {resource['controller']} and answers.",
                f" * Written by Controller2API; {resource['controller']} itself knows nothing of HTTP.",
                " */",
                "import { Router } from 'express'",
                input_imports(plan, path, [resource["controller"]], {resource["controller"]}),
                bool(security) and f"import {{ {', '.join(security)} }} from './security'",
                bool(readers)
                and f"import {{ {', '.join([*readers, *(['type BodyRules'] if has_body else [])])} }} from './validate'",
                [
                    ["", f"const {endpoint['name']}Body: BodyRules = {_body_rules(endpoint, plan)}"]
                    for endpoint in endpoints
                    if endpoint["body"]
                ],
                "",
                f"/** The routes of {resource['resource']}, over the controller that answers them. */",
                f"export function {_routes_name(resource)}(controller: {resource['controller']}): Router {{",
                "  const router = Router()",
                handlers,
                "  return router",
                "}",
            ]
        ),
    }


def _validate_file(folder: str) -> dict:
    return {
        "path": f"{folder}/validate.ts",
        "content": file_text(
            [
                "/**",
                " * Checks of what a request carries, before the controller gets it: each field of a body in its kind, no field",
                " * the body's type does not have, and the values of the path and the query. A failed check is answered as 400.",
                " */",
                "import type { Request } from 'express'",
                "import { BadRequest, RuleBroken } from './errors'",
                "",
                "export type Kind = 'string' | 'integer' | 'number' | 'decimal' | 'boolean' | 'date' | 'datetime' | 'uuid' | 'array' | 'object'",
                "",
                "/** The fields a body may hold: each with its kind (null when any value is accepted) and whether it may be left out. */",
                "export type BodyRules = Record<",
                "  string,",
                "  { kind: Kind | null; optional: boolean; minLength?: number; maxLength?: number; minimum?: number; maximum?: number; email?: boolean }",
                ">",
                "",
                "/** A simple shape of an e-mail address: something, an at sign, a domain with a dot. */",
                "const EMAIL = /^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/",
                "",
                "/** Whether a value keeps the rules of its field (lengths, range, e-mail). */",
                "function keepsRules(value: unknown, rule: BodyRules[string]): boolean {",
                "  if (typeof value === 'string') {",
                "    if (rule.minLength !== undefined && value.length < rule.minLength) return false",
                "    if (rule.maxLength !== undefined && value.length > rule.maxLength) return false",
                "    if (rule.email && !EMAIL.test(value)) return false",
                "  }",
                "  if (typeof value === 'number') {",
                "    if (rule.minimum !== undefined && value < rule.minimum) return false",
                "    if (rule.maximum !== undefined && value > rule.maximum) return false",
                "  }",
                "  return true",
                "}",
                "",
                "/** How much is checked: types and unknown fields (http, rules), or only that it is an object (none). */",
                "export type Level = 'http' | 'rules' | 'none'",
                "",
                "const DATE = /^\\d{4}-\\d{2}-\\d{2}$/",
                "const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i",
                "",
                "/** Whether a value is of a kind, as JSON carries it. */",
                "function isOfKind(value: unknown, kind: Kind): boolean {",
                "  switch (kind) {",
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
                "      return Array.isArray(value)",
                "    case 'object':",
                "      return typeof value === 'object' && value !== null && !Array.isArray(value)",
                "  }",
                "}",
                "",
                "/** The body, checked against its rules; BadRequest when it does not fit them. */",
                "export function checkBody(body: unknown, rules: BodyRules, level: Level): Record<string, unknown> {",
                "  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new BadRequest('The body must be a JSON object')",
                "  const values = body as Record<string, unknown>",
                "  if (level === 'none') return values",
                "  for (const name of Object.keys(values)) if (!(name in rules)) throw new BadRequest(`Unknown field: ${name}`)",
                "  for (const [name, rule] of Object.entries(rules)) {",
                "    const value = values[name]",
                "    if (value === undefined || value === null) {",
                "      if (!rule.optional) throw new BadRequest(`Missing field: ${name}`)",
                "    } else if (rule.kind && !isOfKind(value, rule.kind)) throw new BadRequest(`Wrong type: ${name}`)",
                "    else if (!keepsRules(value, rule)) throw new RuleBroken(`A rule of ${name} is broken`)",
                "  }",
                "  return values",
                "}",
                "",
                "/** A number of the path; BadRequest when the text is not one. */",
                "export function numberParam(text: string | string[] | undefined, integer: boolean): number {",
                "  const value = Number(text)",
                "  if (typeof text !== 'string' || text.trim() === '' || !Number.isFinite(value) || (integer && !Number.isInteger(value)))",
                "    throw new BadRequest('A value of the path is not a number')",
                "  return value",
                "}",
                "",
                "/** A text of the query; BadRequest when it is required and missing. */",
                "export function textQuery(req: Request, name: string, optional: boolean): string | undefined {",
                "  const value = req.query[name]",
                "  if (value === undefined && optional) return undefined",
                "  if (typeof value !== 'string') throw new BadRequest(`Missing or repeated query value: ${name}`)",
                "  return value",
                "}",
                "",
                "/** A number of the query; BadRequest when it is not one, or required and missing. */",
                "export function numberQuery(req: Request, name: string, integer: boolean, optional: boolean): number | undefined {",
                "  const text = textQuery(req, name, optional)",
                "  return text === undefined ? undefined : numberParam(text, integer)",
                "}",
                "",
                "/** A value that pages a list: the fallback when it is left out, and never past its limits. */",
                "export function pageQuery(req: Request, name: string, fallback: number, minimum: number, maximum?: number): number {",
                "  const value = numberQuery(req, name, true, true) ?? fallback",
                "  return Math.min(Math.max(value, minimum), maximum ?? Number.POSITIVE_INFINITY)",
                "}",
            ]
        ),
    }


def _errors_file(plan: dict, folder: str) -> dict:
    path = f"{folder}/errors.ts"
    return {
        "path": path,
        "content": file_text(
            [
                "/**",
                " * Every error of the API as a problem detail (RFC 9457), with the status openapi.json describes. The domain",
                " * errors of the controllers become 404, 409 and 422; anything unexpected is logged and answered without internal",
                " * details.",
                " */",
                "import type { ErrorRequestHandler, RequestHandler, Response } from 'express'",
                input_imports(plan, path, [error["name"] for error in plan["errors"]]),
                "",
                "/** A request the API refuses before calling the controller. */",
                "export class BadRequest extends Error {}",
                "",
                "/** A body whose values break a rule of its type: answered as 422. */",
                "export class RuleBroken extends Error {}",
                "",
                "/** A request without valid credentials. */",
                "export class Unauthorized extends Error {}",
                "",
                "/** A request whose credentials do not allow it. */",
                "export class Forbidden extends Error {}",
                "",
                "/** Answers a problem detail. */",
                "export function problem(res: Response, status: number, title: string, detail: string): void {",
                "  res.status(status).type('application/problem+json').json({ title, status, detail })",
                "}",
                "",
                "/** The answer to an address the API does not have. */",
                "export const notFound: RequestHandler = (_req, res) => {",
                f"  problem(res, 404, {_quote(ANSWERS['notFound']['title'])}, {_quote(ANSWERS['notFound']['detail'])})",
                "}",
                "",
                "/** The answer to every error of the routes. */",
                "export const apiErrors: ErrorRequestHandler = (error, _req, res, _next) => {",
                [
                    f"  if (error instanceof {error['name']}) return problem(res, {ERROR_ANSWERS[error['kind']]['code']}, {_quote(ERROR_ANSWERS[error['kind']]['title'])}, error.message)"
                    for error in plan["errors"]
                ],
                [
                    f"  // TODO: the controllers throw {error['name']}, but the input does not say its file. Import it and answer it with {ERROR_ANSWERS[error['kind']]['code']}."
                    for error in plan["unplacedErrors"]
                ],
                f"  if (error instanceof BadRequest) return problem(res, 400, {_quote(ANSWERS['badRequest']['title'])}, error.message)",
                f"  if (error instanceof RuleBroken) return problem(res, 422, {_quote(ANSWERS['rule']['title'])}, error.message)",
                f"  if (error instanceof Unauthorized) return problem(res, 401, {_quote(ANSWERS['unauthorized']['title'])}, {_quote(ANSWERS['unauthorized']['detail'])})",
                f"  if (error instanceof Forbidden) return problem(res, 403, {_quote(ANSWERS['forbidden']['title'])}, {_quote(ANSWERS['forbidden']['detail'])})",
                "  // The errors of the body parser carry their own type",
                f"  if (error?.type === 'entity.too.large') return problem(res, 413, {_quote(ANSWERS['tooLarge']['title'])}, {_quote(ANSWERS['tooLarge']['detail'])})",
                f"  if (error?.type === 'entity.parse.failed') return problem(res, 400, {_quote(ANSWERS['badRequest']['title'])}, {_quote(ANSWERS['badRequest']['detail'])})",
                "  console.error('Unexpected error', error)",
                f"  problem(res, 500, {_quote(ANSWERS['unexpected']['title'])}, {_quote(ANSWERS['unexpected']['detail'])})",
                "}",
            ]
        ),
    }


def _guard_file(folder: str) -> dict:
    return {
        "path": f"{folder}/guard.ts",
        "content": file_text(
            [
                "/**",
                " * Guards every request: reads a JSON body of MAX_BODY_BYTES at most (larger is answered as 413) and sets the",
                " * security headers of an API (no sniffing, no framing, no caching, no referrer).",
                " */",
                "import express, { type RequestHandler } from 'express'",
                "",
                f"export const MAX_BODY_BYTES = {MAX_BODY_BYTES}",
                "",
                "export const securityHeaders: RequestHandler = (_req, res, next) => {",
                "  res.set('X-Content-Type-Options', 'nosniff')",
                "  res.set('X-Frame-Options', 'DENY')",
                "  res.set('Cache-Control', 'no-store')",
                "  res.set('Referrer-Policy', 'no-referrer')",
                "  next()",
                "}",
                "",
                "export const jsonBody = express.json({ limit: MAX_BODY_BYTES })",
            ]
        ),
    }


def _security_file(plan: dict, folder: str) -> dict | None:
    auth = plan["settings"]["auth"]
    if auth == "none":
        return None
    api_key = [
        "/**",
        " * API key authentication: a request with one of the keys in API_KEYS (header X-API-Key) is authenticated.",
        " * Without API_KEYS, no request is. Keys are compared in constant time.",
        " */",
        "import { createHash, timingSafeEqual } from 'node:crypto'",
        "import type { RequestHandler } from 'express'",
        "import { Unauthorized } from './errors'",
        "",
        "const digest = (text: string) => createHash('sha256').update(text).digest()",
        "",
        "/** The keys of API_KEYS, separated by commas. */",
        "const acceptedKeys = () =>",
        "  (process.env.API_KEYS ?? '')",
        "    .split(',')",
        "    .map((key) => key.trim())",
        "    .filter((key) => key !== '')",
        "",
        "export const authenticated: RequestHandler = (req, _res, next) => {",
        "  const key = req.get('X-API-Key')",
        "  if (key && acceptedKeys().some((valid) => timingSafeEqual(digest(key), digest(valid)))) return next()",
        "  next(new Unauthorized())",
        "}",
    ]
    jwt = [
        "/**",
        " * Bearer token authentication. Tokens are issued by your identity provider; this API only verifies them with",
        ' * JWT_SECRET (and JWT_AUDIENCE / JWT_ISSUER when set), requires an expiry and reads the roles from the "roles"',
        " * claim. Without JWT_SECRET, every token is rejected.",
        " */",
        "import type { RequestHandler } from 'express'",
        "import { jwtVerify, type JWTPayload } from 'jose'",
        "import { Forbidden, Unauthorized } from './errors'",
        "",
        "/** The claims of a valid token, or null. */",
        "async function claimsOf(header: string | undefined): Promise<JWTPayload | null> {",
        "  const secret = process.env.JWT_SECRET ?? ''",
        "  if (!secret || !header?.startsWith('Bearer ')) return null",
        "  try {",
        "    const { payload } = await jwtVerify(header.slice('Bearer '.length), new TextEncoder().encode(secret), {",
        "      algorithms: ['HS256'],",
        "      requiredClaims: ['exp'],",
        "      audience: process.env.JWT_AUDIENCE || undefined,",
        "      issuer: process.env.JWT_ISSUER || undefined,",
        "    })",
        "    return payload",
        "  } catch {",
        "    return null",
        "  }",
        "}",
        "",
        "export const authenticated: RequestHandler = async (req, res, next) => {",
        "  const claims = await claimsOf(req.get('Authorization'))",
        "  if (!claims) return next(new Unauthorized())",
        "  res.locals.claims = claims",
        "  next()",
        "}",
        "",
        "/** Lets in a valid token with one of the roles; 401 without one, 403 with other roles. */",
        "export function requireRoles(...roles: string[]): RequestHandler {",
        "  return async (req, res, next) => {",
        "    const claims = await claimsOf(req.get('Authorization'))",
        "    if (!claims) return next(new Unauthorized())",
        "    res.locals.claims = claims",
        "    const held = claims.roles",
        "    if (Array.isArray(held) && roles.some((role) => held.includes(role))) return next()",
        "    next(new Forbidden())",
        "  }",
        "}",
    ]
    return {"path": f"{folder}/security.ts", "content": file_text(api_key if auth == "apiKey" else jwt)}


def _index_file(plan: dict, folder: str) -> dict:
    path = f"{folder}/index.ts"
    written = [resource for resource in plan["resources"] if written_endpoints(resource["endpoints"])]
    controllers = [resource["controller"] for resource in written]
    return {
        "path": path,
        "content": file_text(
            [
                "/**",
                " * The HTTP layer of the controllers, written by Controller2API. Call installHttp(app, controllers) on your",
                " * Express application, after your own routes: it adds the routes, the guard of every request and the answers",
                " * to errors.",
                " */",
                "import type { Express, Router } from 'express'",
                input_imports(plan, path, controllers, set(controllers)),
                "import { apiErrors, notFound } from './errors'",
                "import { jsonBody, securityHeaders } from './guard'",
                [
                    f"import {{ {_routes_name(resource)} }} from '{relative_import(path, _routes_path(folder, resource))}'"
                    for resource in written
                ],
                "",
                "/** The controllers the routes call. */",
                "export interface Controllers {",
                [f"  {_controller_key(resource)}: {resource['controller']}" for resource in written],
                "}",
                "",
                "/** Mounts routers behind the guard, with the answers to errors after them. */",
                "export function mountHttp(app: Express, routers: Router[]): void {",
                "  app.disable('x-powered-by')",
                "  app.use(securityHeaders, jsonBody)",
                "  for (const router of routers) app.use(router)",
                "  app.use(notFound, apiErrors)",
                "}",
                "",
                "/** Adds the HTTP layer to an application. */",
                "export function installHttp(app: Express, controllers: Controllers): void {",
                f"  mountHttp(app, [{', '.join(f'{_routes_name(resource)}(controllers.{_controller_key(resource)})' for resource in written)}])",
                "}",
            ]
        ),
    }


_EXPIRED = "'Authorization', `Bearer ${await token(ROLES, -60)}`"
_OTHER_SECRET = "'Authorization', `Bearer ${await token(ROLES, 60, 'another-secret-with-at-least-32-bytes')}`"
_OTHER_ROLE = "'Authorization', `Bearer ${await token(['someone-else'])}`"
_MALFORMED = ".set('Content-Type', 'application/json').send('{\"unclosed\": ')"
_TOO_LARGE = ".set('Content-Type', 'application/json').send(JSON.stringify('a'.repeat(MAX_BODY_BYTES)))"


def _test_file(resource: dict, plan: dict, folder: str) -> dict:
    path = f"test/{lower_first(resource['resource'])}.routes.test.ts"
    auth = plan["settings"]["auth"]
    validation = plan["settings"]["validation"]
    endpoints = written_endpoints(resource["endpoints"])
    tests: list = []

    def send(endpoint: dict, headers: str | None, body: str | None) -> str:
        return f"await request(app).{endpoint['method'].lower()}({_quote(sample_url(endpoint))}){f'.set({headers})' if headers else ''}{body or ''}"

    for endpoint in endpoints:
        name = endpoint["name"]
        json = f".send({ts_value(sample_body(endpoint, plan))})" if endpoint["body"] else None
        credentials = None if endpoint["access"] == "public" else "await credentials()"
        fake = f"fake.{endpoint['operation']}"
        tests += [
            "",
            f"  it('{name} answers {endpoint['status']}', async () => {{",
            f"    {fake}.mockResolvedValue({fake_answer(endpoint, plan)})",
            f"    const response = {send(endpoint, credentials, json)}",
            f"    expect(response.status).toBe({endpoint['status']})",
            f"    expect({fake}).toHaveBeenCalled()",
            "  })",
        ]
        page = page_check(endpoint)
        if page:
            headers = f".set({credentials})" if credentials else ""
            tests += [
                "",
                f"  it('{name} keeps a page within its limits', async () => {{",
                f"    {fake}.mockResolvedValue({fake_answer(endpoint, plan)})",
                f"    const response = await request(app).{endpoint['method'].lower()}({_quote(page['url'])}){headers}",
                f"    expect(response.status).toBe({endpoint['status']})",
                f"    expect({fake}).toHaveBeenCalledWith({', '.join(str(item) for item in page['expected'])})",
                "  })",
            ]
        for error in [item for item in plan["errors"] if item["kind"] in endpoint["errors"]]:
            code = ERROR_ANSWERS[error["kind"]]["code"]
            tests += [
                "",
                f"  it('{name} answers {code} on {error['name']}', async () => {{",
                f"    {fake}.mockRejectedValue(Object.create({error['name']}.prototype))",
                f"    const response = {send(endpoint, credentials, json)}",
                f"    expect(response.status).toBe({code})",
                "    expect(response.headers['content-type']).toContain('application/problem+json')",
                "  })",
            ]
        if endpoint["body"] and validation != "none":
            tests += [
                "",
                f"  it('{name} rejects an unknown field', async () => {{",
                f"    const response = {send(endpoint, credentials, f'.send({ts_value({**sample_body(endpoint, plan), "unknownField": True})})')}",
                "    expect(response.status).toBe(400)",
                f"    expect({fake}).not.toHaveBeenCalled()",
                "  })",
            ]
        broken = broken_field(endpoint, plan) if validation == "rules" else None
        if broken:
            tests += [
                "",
                f"  it('{name} rejects a value that breaks a rule', async () => {{",
                f"    const response = {send(endpoint, credentials, f'.send({ts_value({**sample_body(endpoint, plan), broken["name"]: broken["value"]})})')}",
                "    expect(response.status).toBe(422)",
                f"    expect({fake}).not.toHaveBeenCalled()",
                "  })",
            ]
        if endpoint["body"]:
            tests += [
                "",
                f"  it('{name} rejects malformed JSON', async () => {{",
                f"    const response = {send(endpoint, credentials, _MALFORMED)}",
                "    expect(response.status).toBe(400)",
                "  })",
                "",
                f"  it('{name} rejects a too large body', async () => {{",
                f"    const response = {send(endpoint, credentials, _TOO_LARGE)}",
                "    expect(response.status).toBe(413)",
                "  })",
            ]
        if endpoint["access"] != "public":
            tests += [
                "",
                f"  it('{name} needs credentials', async () => {{",
                f"    const response = {send(endpoint, None, json)}",
                "    expect(response.status).toBe(401)",
                f"    expect({fake}).not.toHaveBeenCalled()",
                "  })",
            ]
        if endpoint["access"] != "public" and auth == "apiKey":
            tests += [
                "",
                f"  it('{name} rejects a wrong key', async () => {{",
                f"    const response = {send(endpoint, "'X-API-Key', 'wrong-key'", json)}",
                "    expect(response.status).toBe(401)",
                "  })",
            ]
        if endpoint["access"] != "public" and auth == "jwt":
            tests += [
                "",
                f"  it('{name} rejects an expired token', async () => {{",
                f"    const response = {send(endpoint, _EXPIRED, json)}",
                "    expect(response.status).toBe(401)",
                "  })",
                "",
                f"  it('{name} rejects a token signed with another secret', async () => {{",
                f"    const response = {send(endpoint, _OTHER_SECRET, json)}",
                "    expect(response.status).toBe(401)",
                "  })",
            ]
        if endpoint["access"] == "roles" and auth == "jwt":
            tests += [
                "",
                f"  it('{name} needs its role', async () => {{",
                f"    const response = {send(endpoint, _OTHER_ROLE, json)}",
                "    expect(response.status).toBe(403)",
                f"    expect({fake}).not.toHaveBeenCalled()",
                "  })",
            ]
    if endpoints:
        first = endpoints[0]
        first_body = f".send({ts_value(sample_body(first, plan))})" if first["body"] else None
        tests += [
            "",
            "  it('hides the details of an unexpected error', async () => {",
            f"    fake.{first['operation']}.mockRejectedValue(new Error('internal detail'))",
            "    vi.spyOn(console, 'error').mockImplementation(() => {})",
            f"    const response = {send(first, None if first['access'] == 'public' else 'await credentials()', first_body)}",
            "    expect(response.status).toBe(500)",
            "    expect(response.text).not.toContain('internal detail')",
            "    expect(response.headers['x-content-type-options']).toBe('nosniff')",
            "  })",
        ]
    roles = list(dict.fromkeys(role for endpoint in endpoints for role in endpoint["roles"]))
    code = "\n".join(lines(*tests))
    operations = list(dict.fromkeys(endpoint["operation"] for endpoint in endpoints))
    return {
        "path": path,
        "content": file_text(
            [
                "/**",
                f" * Tests of the routes of {resource['resource']} over a fake {resource['controller']}: each status, each domain error,",
                " * the body checks and who may call them. Written by Controller2API.",
                " */",
                "import express from 'express'",
                auth == "jwt" and "import { SignJWT } from 'jose'",
                "import request from 'supertest'",
                "import { beforeEach, describe, expect, it, vi } from 'vitest'",
                input_imports(
                    plan,
                    path,
                    [
                        resource["controller"],
                        *[error["name"] for error in plan["errors"] if f"{error['name']}.prototype" in code],
                    ],
                    {resource["controller"]},
                ),
                "MAX_BODY_BYTES" in code
                and f"import {{ MAX_BODY_BYTES }} from '{relative_import(path, f'{folder}/guard.ts')}'",
                f"import {{ mountHttp }} from '{relative_import(path, f'{folder}/index.ts')}'",
                f"import {{ {_routes_name(resource)} }} from '{relative_import(path, _routes_path(folder, resource))}'",
                "",
                auth == "apiKey" and f"const API_KEY = {_quote(TEST_API_KEY)}",
                auth == "jwt"
                and [
                    f"const SECRET = {_quote(TEST_JWT_SECRET)}",
                    f"const ROLES: string[] = [{', '.join(_quote(role) for role in roles)}]",
                ],
                auth == "jwt"
                and [
                    "",
                    "/** A token signed with the tests' secret, with these roles. */",
                    "function token(roles: string[], expiresIn = 60, secret = SECRET): Promise<string> {",
                    "  const now = Math.floor(Date.now() / 1000)",
                    "  return new SignJWT({ roles }).setProtectedHeader({ alg: 'HS256' }).setSubject('test').setExpirationTime(now + expiresIn).sign(new TextEncoder().encode(secret))",
                    "}",
                ],
                auth != "none"
                and [
                    "",
                    "/** The headers of a caller that may call every route here. */",
                    [
                        "async function credentials(): Promise<Record<string, string>> {",
                        "  return { 'X-API-Key': API_KEY }",
                        "}",
                    ]
                    if auth == "apiKey"
                    else [
                        "async function credentials(): Promise<Record<string, string>> {",
                        "  return { Authorization: `Bearer ${await token(ROLES)}` }",
                        "}",
                    ],
                ],
                "",
                f"/** A fake {resource['controller']}: each test says what it returns or throws. */",
                f"const fake = {{ {', '.join(f'{operation}: vi.fn()' for operation in operations)} }}",
                "",
                "const app = express()",
                f"mountHttp(app, [{_routes_name(resource)}(fake as unknown as {resource['controller']})])",
                "",
                f"describe('{resource['resource']} routes', () => {{",
                "  beforeEach(() => {",
                "    vi.restoreAllMocks()",
                "    for (const method of Object.values(fake)) method.mockReset()",
                auth == "apiKey" and "    process.env.API_KEYS = API_KEY",
                auth == "jwt"
                and [
                    "    process.env.JWT_SECRET = SECRET",
                    "    delete process.env.JWT_AUDIENCE",
                    "    delete process.env.JWT_ISSUER",
                ],
                "  })",
                tests,
                "})",
            ]
        ),
    }


def _application_files(plan: dict, folder: str) -> list[dict]:
    auth = plan["settings"]["auth"]
    written = [resource for resource in plan["resources"] if written_endpoints(resource["endpoints"])]
    controllers = [resource["controller"] for resource in written]
    main = "src/main.ts"
    package = {
        "name": "api",
        "version": "0.1.0",
        "private": True,
        "description": "REST API of the controllers, written by Controller2API",
        "type": "module",
        "scripts": {"start": "tsx src/main.ts", "typecheck": "tsc --noEmit", "test": "vitest run"},
        "dependencies": {"express": "^5.1.0", **({"jose": TS_VERSIONS["jose"]} if auth == "jwt" else {})},
        "devDependencies": {
            "@types/express": "^5.0.3",
            "@types/node": TS_VERSIONS["node"],
            "@types/supertest": TS_VERSIONS["typesSupertest"],
            "supertest": TS_VERSIONS["supertest"],
            "tsx": TS_VERSIONS["tsx"],
            "typescript": TS_VERSIONS["typescript"],
            "vitest": TS_VERSIONS["vitest"],
        },
    }
    tsconfig = {
        "compilerOptions": {
            "target": "ES2023",
            "module": "ESNext",
            "moduleResolution": "bundler",
            "strict": True,
            "esModuleInterop": True,
            "skipLibCheck": True,
            "noEmit": True,
            "types": ["node"],
        },
        "include": ["src", "test"],
    }

    def built_with(resource: dict) -> str:
        dependencies = resource["dependencies"]
        return (
            ", ".join(f"{dependency['name']}: {dependency['type']}" for dependency in dependencies)
            if dependencies
            else "nothing"
        )

    return [
        {"path": "package.json", "content": f"{to_json(package, 2)}\n"},
        {"path": "tsconfig.json", "content": f"{to_json(tsconfig, 2)}\n"},
        {
            "path": main,
            "content": file_text(
                [
                    "/**",
                    " * Starts the API: npm start. Written by Controller2API: the minimal Express application around the HTTP layer.",
                    " */",
                    "import express from 'express'",
                    input_imports(plan, main, controllers, set(controllers)),
                    f"import {{ installHttp }} from '{relative_import(main, f'{folder}/index.ts')}'",
                    [
                        [
                            "",
                            f"/** {resource['controller']}, built with {built_with(resource)}. */",
                            f"function build{resource['controller']}(): {resource['controller']} {{",
                            f"  // TODO: return new {resource['controller']}({', '.join(dependency['name'] for dependency in resource['dependencies'])}) from your application.",
                            f"  throw new Error({_quote(f'Build {resource["controller"]} in {main}')})",
                            "}",
                        ]
                        for resource in written
                    ],
                    "",
                    "const app = express()",
                    f"installHttp(app, {{ {', '.join(f'{_controller_key(resource)}: build{resource["controller"]}()' for resource in written)} }})",
                    "const port = Number(process.env.PORT ?? '3000')",
                    "app.listen(port, () => console.log(`API listening on port ${port}`))",
                ]
            ),
        },
        {
            "path": ".env.example",
            "content": file_text(
                [
                    "# Environment of the API. Export these variables before running it. Never commit real values.",
                    "",
                    "# Port the API listens on",
                    "PORT=3000",
                    auth == "apiKey"
                    and [
                        "",
                        "# Accepted API keys, separated by commas. Use long random values. Without them no request is accepted.",
                        "API_KEYS=",
                    ],
                    auth == "jwt"
                    and [
                        "",
                        "# Secret that signs the tokens of your identity provider (at least 32 bytes). Without it every protected request is rejected.",
                        "JWT_SECRET=",
                        "# Optional: expected audience and issuer of the tokens",
                        "JWT_AUDIENCE=",
                        "JWT_ISSUER=",
                    ],
                ]
            ),
        },
        {"path": ".gitignore", "content": file_text(["node_modules/", "dist/", ".env"])},
    ]


def express_needs(plan: dict) -> list[str]:
    """What the user adds to their own application for the layer to work, when they have one."""
    folder = layer_folder(plan)
    auth = plan["settings"]["auth"]
    return lines(
        f"Dependencies: `express` 5{' and `jose`' if auth == 'jwt' else ''}; for the tests, `vitest` and `supertest`.",
        f"Call `installHttp(app, controllers)` from `{folder}/index.ts` after your own routes, with each controller built by your application.",
        auth == "apiKey" and "The accepted keys in the environment variable `API_KEYS`.",
        auth == "jwt"
        and "The secret of the tokens in `JWT_SECRET` (and `JWT_AUDIENCE`, `JWT_ISSUER` when you use them).",
    )


def write_express(plan: dict) -> list[dict]:
    """Writes the Express HTTP layer of a plan."""
    folder = layer_folder(plan)
    written = [resource for resource in plan["resources"] if written_endpoints(resource["endpoints"])]
    security = _security_file(plan, folder)
    files = [
        _index_file(plan, folder),
        *[_routes_file(resource, plan, folder) for resource in written],
        _validate_file(folder),
        _errors_file(plan, folder),
        _guard_file(folder),
        *([security] if security else []),
        *[_test_file(resource, plan, folder) for resource in written],
    ]
    if not plan["settings"]["hasApp"]:
        files += _application_files(plan, folder)
    return files
