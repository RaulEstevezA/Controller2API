"""The HTTP layer in NestJS 11: one `<Resource>Endpoints` controller per controller of the input that calls it and
answers (decision 14), only for the routes it does not serve itself (decision 15); class-validator bodies with
unknown fields rejected, a filter that answers every error as a problem detail, a guard with the body limit and the
security headers, an access guard (an API key, or a JWT with jose) and Vitest + Supertest tests over a fake
controller (decision 26). Without an application, a minimal one is written too (decision 21)
(web: core/generate/nestjs.ts)."""

from __future__ import annotations

import re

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
    upper_first,
    written_endpoints,
)
from .text import file_text, js_number, lines, to_json
from .typescript_common import (
    IDENTIFIER,
    TS_VERSIONS,
    argument_type,
    colon_path,
    fake_answer,
    input_imports,
    layer_folder,
    relative_import,
    ts_value,
)


def _quote(text: str) -> str:
    return ts_value(text)


def _endpoints_class(resource: dict) -> str:
    return f"{upper_first(resource['resource'])}Endpoints"


def _endpoints_path(folder: str, resource: dict) -> str:
    return f"{folder}/{lower_first(resource['resource'])}.endpoints.ts"


def _body_class(endpoint: dict) -> str:
    return f"{upper_first(endpoint['name'])}Body"


_VALIDATORS = {
    "string": "@IsString()",
    "integer": "@IsInt()",
    "number": "@IsNumber()",
    "decimal": "@IsNumber()",
    "boolean": "@IsBoolean()",
    "date": "@Matches(/^\\d{4}-\\d{2}-\\d{2}$/, { message: 'must be a date' })",
    "datetime": "@IsISO8601()",
    "uuid": "@IsUUID()",
    "array": "@IsArray()",
    "object": "@IsObject()",
}

_TS_TYPES = {
    "string": "string",
    "integer": "number",
    "number": "number",
    "decimal": "number",
    "boolean": "boolean",
    "date": "string",
    "datetime": "string",
    "uuid": "string",
    "array": "unknown[]",
    "object": "Record<string, unknown>",
}


def _pipe_of(value: dict) -> str | None:
    """The pipe a value of the path is read with, by its kind."""
    kind = value["kind"]
    if kind == "integer":
        return "ParseIntPipe"
    if kind in ("number", "decimal"):
        return "ParseFloatPipe"
    if kind == "uuid":
        return "ParseUUIDPipe"
    if kind == "boolean":
        return "ParseBoolPipe"
    return None


def _type_of_pipe(pipe: str | None) -> str:
    if pipe in ("ParseIntPipe", "ParseFloatPipe"):
        return "number"
    return "boolean" if pipe == "ParseBoolPipe" else "string"


def _access_of(endpoint: dict, plan: dict) -> str | None:
    if plan["settings"]["auth"] == "none":
        return None
    if endpoint["access"] == "public":
        return "@Access('public')"
    if endpoint["access"] == "roles":
        return f"@Access('roles', {', '.join(_quote(role) for role in endpoint['roles'])})"
    return "@Access('authenticated')"


def _rule_decorators(rules: dict) -> list[str]:
    """The class-validator decorators of a field's rules; their names are the ones answered as 422."""
    return lines(
        rules.get("minLength") is not None and f"  @MinLength({js_number(rules.get('minLength'))})",
        rules.get("maxLength") is not None and f"  @MaxLength({js_number(rules.get('maxLength'))})",
        rules.get("minimum") is not None and f"  @Min({js_number(rules.get('minimum'))})",
        rules.get("maximum") is not None and f"  @Max({js_number(rules.get('maximum'))})",
        bool(rules.get("email")) and "  @IsEmail()",
    )


def _body_class_lines(endpoint: dict, plan: dict) -> list:
    def field_lines(field: dict) -> list:
        name = field["name"] if IDENTIFIER.match(field["name"]) else _quote(field["name"])
        return [
            field["optional"] and "  @IsOptional()",
            f"  {_VALIDATORS[field['kind']] if field['kind'] else '@Allow()'}",
            plan["settings"]["validation"] == "rules" and bool(field.get("rules")) and _rule_decorators(field["rules"]),
            f"  {name}{'?' if field['optional'] else '!'}: {_TS_TYPES[field['kind']] if field['kind'] else 'unknown'}",
        ]

    return [
        "",
        f"/** The body of {endpoint['name']}: each field in its kind, and no other. */",
        f"export class {_body_class(endpoint)} {{",
        [field_lines(field) for field in body_fields(endpoint, plan)],
        "}",
    ]


def _handler(endpoint: dict, resource: dict, plan: dict) -> list:
    parameters: list[str] = []
    call: list[str] = []
    checked = plan["settings"]["validation"] != "none"
    body = endpoint["body"]
    for index, value in enumerate(endpoint["arguments"]):
        type_ = argument_type(resource, endpoint, index)
        if value["in"] == "path":
            pipe = _pipe_of(value)
            parameters.append(
                f"@Param({_quote(value['name'])}{f', {pipe}' if pipe else ''}) {value['name']}: {_type_of_pipe(pipe)}"
            )
            call.append(f"{value['name']} as {type_}")
        elif value["in"] == "query" and value.get("page"):
            # A paging value left out is the method's default or a usual one, and a page never goes past its limits
            page = value["page"]
            parameters.append(
                f"@Query({_quote(value['name'])}, new DefaultValuePipe({page['fallback']}), ParseIntPipe) {value['name']}: number"
            )
            at_least = f"Math.max({value['name']}, {page['minimum']})"
            bounded = at_least if page["maximum"] is None else f"Math.min({at_least}, {page['maximum']})"
            call.append(f"{bounded} as {type_}")
        elif value["in"] == "query":
            pipe = _pipe_of(value)
            optional = "true" if value["optional"] else "false"
            read = f", new {pipe}({{ optional: {optional} }})" if pipe and pipe != "ParseUUIDPipe" else ""
            parameters.append(
                f"@Query({_quote(value['name'])}{read}) {value['name']}{'?' if value['optional'] else ''}: {_type_of_pipe(pipe)}"
            )
            call.append(f"{value['name']} as {type_}")
        elif body and "type" in body:
            call.append(f"body as unknown as {type_}")
        else:
            call.append(f"body.{value['name']} as {type_}")
    if body:
        parameters.append(
            f"@Body({f'checkedBody({_body_class(endpoint)})' if checked else ''}) body: {_body_class(endpoint)}"
        )
    invoke = f"this.controller.{endpoint['operation']}({', '.join(call)})"
    access = _access_of(endpoint, plan)
    return [
        "",
        f"  /** {endpoint['summary']}. Calls {resource['controller']}.{endpoint['operation']}. */",
        f"  @{upper_first(endpoint['method'].lower())}({_quote(colon_path(endpoint['fullPath']))})",
        f"  @HttpCode({endpoint['status']})",
        bool(access) and f"  {access}",
        f"  async {endpoint['name']}({', '.join(parameters)}): Promise<{'unknown' if endpoint['response'] else 'void'}> {{",
        endpoint["ownership"]
        and "    // TODO(security): check that what the key in the path names belongs to the caller; it depends on your business, so the code cannot say it.",
        f"    return await {invoke}" if endpoint["response"] else f"    await {invoke}",
        "  }",
    ]


_COMMON = [
    "Body",
    "Controller",
    "DefaultValuePipe",
    "Delete",
    "Get",
    "HttpCode",
    "Inject",
    "Param",
    "ParseBoolPipe",
    "ParseFloatPipe",
    "ParseIntPipe",
    "ParseUUIDPipe",
    "Patch",
    "Post",
    "Put",
    "Query",
    "UseGuards",
]

_CLASS_VALIDATORS = [
    "Allow",
    "IsArray",
    "IsBoolean",
    "IsEmail",
    "IsInt",
    "IsISO8601",
    "IsNumber",
    "IsObject",
    "IsOptional",
    "IsString",
    "IsUUID",
    "Matches",
    "Max",
    "MaxLength",
    "Min",
    "MinLength",
]


def _endpoints_file(resource: dict, plan: dict, folder: str) -> dict:
    path = _endpoints_path(folder, resource)
    endpoints = written_endpoints(resource["endpoints"])
    auth = plan["settings"]["auth"]
    handlers = [_handler(endpoint, resource, plan) for endpoint in endpoints]
    bodies = [_body_class_lines(endpoint, plan) for endpoint in endpoints if endpoint["body"]]
    code = "\n".join(lines(*handlers, *bodies))

    def used(name: str) -> bool:
        if name in ("Controller", "Inject"):
            return True
        if name == "UseGuards":
            return auth != "none"
        return re.search(rf"\b{name}\b", code) is not None

    common = [name for name in _COMMON if used(name)]
    validators = [name for name in _CLASS_VALIDATORS if f"@{name}(" in code]
    return {
        "path": path,
        "content": file_text(
            [
                "/**",
                f" * HTTP endpoints of {resource['resource']}: each one takes the request, calls {resource['controller']} and answers.",
                f" * Written by Controller2API; {resource['controller']} itself knows nothing of these routes.",
                " */",
                f"import {{ {', '.join(common)} }} from '@nestjs/common'",
                bool(validators) and f"import {{ {', '.join(validators)} }} from 'class-validator'",
                input_imports(plan, path, [resource["controller"]]),
                auth != "none" and "import { Access, ApiAuthGuard } from './access'",
                "checkedBody(" in code and "import { checkedBody } from './body'",
                bodies,
                "",
                f"/** The routes of {resource['resource']} that {resource['controller']} does not serve itself. */",
                "@Controller()",
                auth != "none" and "@UseGuards(ApiAuthGuard)",
                f"export class {_endpoints_class(resource)} {{",
                f"  constructor(@Inject({resource['controller']}) private readonly controller: {resource['controller']}) {{}}",
                handlers,
                "}",
            ]
        ),
    }


def _access_file(plan: dict, folder: str) -> dict | None:
    auth = plan["settings"]["auth"]
    if auth == "none":
        return None
    return {
        "path": f"{folder}/access.ts",
        "content": file_text(
            [
                "/**",
                [
                    " * Who may call each endpoint (@Access) and the guard that checks it: a request with one of the keys in API_KEYS",
                    " * (header X-API-Key) is authenticated; without API_KEYS, no request is. Keys are compared in constant time.",
                ]
                if auth == "apiKey"
                else [
                    " * Who may call each endpoint (@Access) and the guard that checks it, with bearer tokens issued by your identity",
                    " * provider: verified with JWT_SECRET (and JWT_AUDIENCE / JWT_ISSUER when set), with a required expiry and the",
                    ' * roles in the "roles" claim. Without JWT_SECRET, every token is rejected.',
                ],
                " */",
                auth == "apiKey" and "import { createHash, timingSafeEqual } from 'node:crypto'",
                "import { type CanActivate, type ExecutionContext, ForbiddenException, Injectable, SetMetadata, UnauthorizedException } from '@nestjs/common'",
                "import { Reflector } from '@nestjs/core'",
                "import type { Request } from 'express'",
                auth == "jwt" and "import { jwtVerify, type JWTPayload } from 'jose'",
                "",
                "export type AccessLevel = 'public' | 'authenticated' | 'roles'",
                "",
                "const ACCESS = 'controller2api:access'",
                "",
                "/** Who may call an endpoint: anyone, any authenticated caller, or the callers with one of the roles. */",
                "export const Access = (level: AccessLevel, ...roles: string[]) => SetMetadata(ACCESS, { level, roles })",
                "",
                [
                    "const digest = (text: string) => createHash('sha256').update(text).digest()",
                    "",
                    "/** Whether the request carries one of the keys of API_KEYS. */",
                    "function hasValidKey(request: Request): boolean {",
                    "  const key = request.get('X-API-Key')",
                    "  const keys = (process.env.API_KEYS ?? '').split(',').map((item) => item.trim()).filter((item) => item !== '')",
                    "  return Boolean(key) && keys.some((valid) => timingSafeEqual(digest(key!), digest(valid)))",
                    "}",
                ]
                if auth == "apiKey"
                else [
                    "/** The claims of a valid token, or null. */",
                    "async function claimsOf(request: Request): Promise<JWTPayload | null> {",
                    "  const header = request.get('Authorization')",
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
                ],
                "",
                "/** Checks the access of each endpoint; one without @Access needs an authenticated caller. */",
                "@Injectable()",
                "export class ApiAuthGuard implements CanActivate {",
                "  constructor(private readonly reflector: Reflector) {}",
                "",
                "  async canActivate(context: ExecutionContext): Promise<boolean> {",
                "    const access = this.reflector.get<{ level: AccessLevel; roles: string[] }>(ACCESS, context.getHandler()) ?? { level: 'authenticated', roles: [] }",
                "    if (access.level === 'public') return true",
                "    const request = context.switchToHttp().getRequest<Request>()",
                [
                    f"    if (!hasValidKey(request)) throw new UnauthorizedException({_quote(ANSWERS['unauthorized']['detail'])})",
                    "    // An API key carries no roles: an endpoint for some roles takes any valid key",
                    "    return true",
                ]
                if auth == "apiKey"
                else [
                    "    const claims = await claimsOf(request)",
                    f"    if (!claims) throw new UnauthorizedException({_quote(ANSWERS['unauthorized']['detail'])})",
                    "    if (access.level === 'authenticated') return true",
                    "    const held = claims.roles",
                    "    if (Array.isArray(held) && access.roles.some((role) => held.includes(role))) return true",
                    f"    throw new ForbiddenException({_quote(ANSWERS['forbidden']['detail'])})",
                ],
                "  }",
                "}",
            ]
        ),
    }


def _errors_file(plan: dict, folder: str) -> dict:
    path = f"{folder}/api-errors.filter.ts"
    return {
        "path": path,
        "content": file_text(
            [
                "/**",
                " * Every error of the API as a problem detail (RFC 9457), with the status openapi.json describes. The domain",
                " * errors of the controllers become 404, 409 and 422; anything unexpected is logged and answered without internal",
                " * details.",
                " */",
                "import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, Logger } from '@nestjs/common'",
                "import type { Response } from 'express'",
                input_imports(plan, path, [error["name"] for error in plan["errors"]]),
                "",
                "const TITLES: Record<number, string> = {",
                f"  400: {_quote(ANSWERS['badRequest']['title'])},",
                f"  401: {_quote(ANSWERS['unauthorized']['title'])},",
                f"  403: {_quote(ANSWERS['forbidden']['title'])},",
                f"  404: {_quote(ANSWERS['notFound']['title'])},",
                f"  405: {_quote(ANSWERS['method']['title'])},",
                f"  413: {_quote(ANSWERS['tooLarge']['title'])},",
                f"  422: {_quote(ANSWERS['rule']['title'])},",
                "}",
                "",
                "/** Answers a problem detail. */",
                "export function problem(response: Response, status: number, title: string, detail: string): void {",
                "  response.status(status).type('application/problem+json').json({ title, status, detail })",
                "}",
                "",
                "@Catch()",
                "export class ApiErrorsFilter implements ExceptionFilter {",
                "  private readonly logger = new Logger(ApiErrorsFilter.name)",
                "",
                "  catch(error: unknown, host: ArgumentsHost): void {",
                "    const response = host.switchToHttp().getResponse<Response>()",
                [
                    f"    if (error instanceof {error['name']}) return problem(response, {ERROR_ANSWERS[error['kind']]['code']}, {_quote(ERROR_ANSWERS[error['kind']]['title'])}, error.message)"
                    for error in plan["errors"]
                ],
                [
                    f"    // TODO: the controllers throw {error['name']}, but the input does not say its file. Import it and answer it with {ERROR_ANSWERS[error['kind']]['code']}."
                    for error in plan["unplacedErrors"]
                ],
                "    if (error instanceof HttpException) {",
                "      const status = error.getStatus()",
                "      // The details of a 400 (which field failed) help the caller; the others say only what happened",
                "      const body = error.getResponse()",
                "      const message = typeof body === 'object' && body !== null && 'message' in body ? body.message : error.message",
                "      const detail = status === 400 && Array.isArray(message) ? message.join('; ') : String(message)",
                "      return problem(response, status, TITLES[status] ?? 'The request cannot be answered', detail)",
                "    }",
                "    this.logger.error('Unexpected error', error instanceof Error ? error.stack : String(error))",
                f"    problem(response, 500, {_quote(ANSWERS['unexpected']['title'])}, {_quote(ANSWERS['unexpected']['detail'])})",
                "  }",
                "}",
            ]
        ),
    }


def _http_file(plan: dict, folder: str) -> dict:
    path = f"{folder}/http.ts"
    written = [resource for resource in plan["resources"] if written_endpoints(resource["endpoints"])]
    return {
        "path": path,
        "content": file_text(
            [
                "/**",
                " * The HTTP layer of the controllers, written by Controller2API: the endpoints to add to your module",
                " * (HTTP_ENDPOINTS) and configureHttp(app), which reads each JSON body of MAX_BODY_BYTES at most, sets the",
                " * security headers of an API and answers every error as a problem detail. Create the application with",
                " * { bodyParser: false }, so this limit is the one that applies.",
                " */",
                "import type { INestApplication } from '@nestjs/common'",
                "import express, { type NextFunction, type Request, type Response } from 'express'",
                "import { ApiErrorsFilter, problem } from './api-errors.filter'",
                [
                    f"import {{ {_endpoints_class(resource)} }} from '{relative_import(path, _endpoints_path(folder, resource))}'"
                    for resource in written
                ],
                "",
                f"export const MAX_BODY_BYTES = {MAX_BODY_BYTES}",
                "",
                "/** The endpoints of the layer, for the controllers of your module. */",
                f"export const HTTP_ENDPOINTS = [{', '.join(_endpoints_class(resource) for resource in written)}]",
                "",
                "const json = express.json({ limit: MAX_BODY_BYTES })",
                "",
                "/** Reads a JSON body; a too large or malformed one is answered here, as a problem detail. */",
                "function jsonBody(request: Request, response: Response, next: NextFunction): void {",
                "  json(request, response, (error?: { type?: string }) => {",
                f"    if (error?.type === 'entity.too.large') return problem(response, 413, {_quote(ANSWERS['tooLarge']['title'])}, {_quote(ANSWERS['tooLarge']['detail'])})",
                f"    if (error) return problem(response, 400, {_quote(ANSWERS['badRequest']['title'])}, {_quote(ANSWERS['badRequest']['detail'])})",
                "    next()",
                "  })",
                "}",
                "",
                "/** The security headers of an API: no sniffing, no framing, no caching, no referrer. */",
                "function securityHeaders(_request: Request, response: Response, next: NextFunction): void {",
                "  response.set('X-Content-Type-Options', 'nosniff')",
                "  response.set('X-Frame-Options', 'DENY')",
                "  response.set('Cache-Control', 'no-store')",
                "  response.set('Referrer-Policy', 'no-referrer')",
                "  response.removeHeader('X-Powered-By')",
                "  next()",
                "}",
                "",
                "/** Adds the guard of every request and the answers to errors to an application. */",
                "export function configureHttp(app: INestApplication): void {",
                "  app.use(securityHeaders, jsonBody)",
                "  app.useGlobalFilters(new ApiErrorsFilter())",
                "}",
            ]
        ),
    }


def _body_file(folder: str) -> dict:
    return {
        "path": f"{folder}/body.ts",
        "content": file_text(
            [
                "/** How the endpoints read a body: into its class, checked, with wrong types and unknown fields answered as 400. */",
                "import { BadRequestException, type Type, UnprocessableEntityException, ValidationPipe } from '@nestjs/common'",
                "import type { ValidationError } from 'class-validator'",
                "",
                "/** The checks that are rules of the DTO (lengths, range, e-mail): when only they fail, the answer is 422. */",
                "const RULES = new Set(['minLength', 'maxLength', 'min', 'max', 'isEmail'])",
                "",
                "/** Whether every failed check of a body is a rule of the DTO. */",
                "const onlyRules = (errors: ValidationError[]): boolean =>",
                "  errors.every((error) => Object.keys(error.constraints ?? {}).every((name) => RULES.has(name)) && onlyRules(error.children ?? []))",
                "",
                "export const checkedBody = (type: Type) =>",
                "  new ValidationPipe({",
                "    expectedType: type,",
                "    whitelist: true,",
                "    forbidNonWhitelisted: true,",
                "    transform: false,",
                "    exceptionFactory: (errors) =>",
                "      onlyRules(errors)",
                "        ? new UnprocessableEntityException(errors.flatMap((error) => Object.values(error.constraints ?? {})))",
                "        : new BadRequestException(errors.flatMap((error) => Object.values(error.constraints ?? {}))),",
                "  })",
            ]
        ),
    }


_EXPIRED = "'Authorization', `Bearer ${await token(ROLES, -60)}`"
_OTHER_SECRET = "'Authorization', `Bearer ${await token(ROLES, 60, 'another-secret-with-at-least-32-bytes')}`"
_OTHER_ROLE = "'Authorization', `Bearer ${await token(['someone-else'])}`"
_MALFORMED = ".set('Content-Type', 'application/json').send('{\"unclosed\": ')"
_TOO_LARGE = ".set('Content-Type', 'application/json').send(JSON.stringify('a'.repeat(MAX_BODY_BYTES)))"


def _test_file(resource: dict, plan: dict, folder: str) -> dict:
    path = f"test/{lower_first(resource['resource'])}.endpoints.test.ts"
    auth = plan["settings"]["auth"]
    validation = plan["settings"]["validation"]
    endpoints = written_endpoints(resource["endpoints"])
    tests: list = []

    def send(endpoint: dict, headers: str | None, body: str | None) -> str:
        return f"await request(app.getHttpServer()).{endpoint['method'].lower()}({_quote(sample_url(endpoint))}){f'.set({headers})' if headers else ''}{body or ''}"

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
                f"    const response = await request(app.getHttpServer()).{endpoint['method'].lower()}({_quote(page['url'])}){headers}",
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
                f" * Tests of the endpoints of {resource['resource']} over a fake {resource['controller']}: each status, each domain error,",
                " * the body checks and who may call them. Written by Controller2API.",
                " */",
                "import { Logger, type INestApplication } from '@nestjs/common'",
                "import { Test } from '@nestjs/testing'",
                auth == "jwt" and "import { SignJWT } from 'jose'",
                "import request from 'supertest'",
                "import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'",
                input_imports(
                    plan,
                    path,
                    [
                        resource["controller"],
                        *[error["name"] for error in plan["errors"] if f"{error['name']}.prototype" in code],
                    ],
                ),
                f"import {{ configureHttp{', MAX_BODY_BYTES' if 'MAX_BODY_BYTES' in code else ''} }} from '{relative_import(path, f'{folder}/http.ts')}'",
                f"import {{ {_endpoints_class(resource)} }} from '{relative_import(path, _endpoints_path(folder, resource))}'",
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
                    "/** The headers of a caller that may call every endpoint here. */",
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
                f"describe('{resource['resource']} endpoints', () => {{",
                "  let app: INestApplication",
                "",
                "  beforeAll(async () => {",
                "    const moduleRef = await Test.createTestingModule({",
                f"      controllers: [{_endpoints_class(resource)}],",
                f"      providers: [{{ provide: {resource['controller']}, useValue: fake }}],",
                "    }).compile()",
                "    app = moduleRef.createNestApplication({ bodyParser: false, logger: false })",
                "    configureHttp(app)",
                "    await app.init()",
                "  })",
                "",
                "  afterAll(async () => {",
                "    await app.close()",
                "  })",
                "",
                "  beforeEach(() => {",
                "    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {})",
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
    declaring = [
        resource for resource in plan["resources"] if any(endpoint["declared"] for endpoint in resource["endpoints"])
    ]
    module_file = "src/app.module.ts"
    package = {
        "name": "api",
        "version": "0.1.0",
        "private": True,
        "description": "REST API of the controllers, written by Controller2API",
        "scripts": {
            "build": "tsc -p tsconfig.build.json",
            "start": "node dist/main.js",
            "typecheck": "tsc --noEmit",
            "test": "vitest run",
        },
        "dependencies": {
            "@nestjs/common": "^11.1.0",
            "@nestjs/core": "^11.1.0",
            "@nestjs/platform-express": "^11.1.0",
            "class-transformer": "^0.5.1",
            "class-validator": "^0.14.2",
            "express": "^5.1.0",
            **({"jose": TS_VERSIONS["jose"]} if auth == "jwt" else {}),
            "reflect-metadata": "^0.2.2",
            "rxjs": "^7.8.2",
        },
        "devDependencies": {
            "@nestjs/testing": "^11.1.0",
            "@types/express": "^5.0.3",
            "@types/node": TS_VERSIONS["node"],
            "@types/supertest": TS_VERSIONS["typesSupertest"],
            "supertest": TS_VERSIONS["supertest"],
            "typescript": TS_VERSIONS["typescript"],
            "vitest": TS_VERSIONS["vitest"],
        },
    }
    tsconfig = {
        "compilerOptions": {
            "target": "ES2023",
            "module": "commonjs",
            "moduleResolution": "node10",
            "strict": True,
            "esModuleInterop": True,
            "experimentalDecorators": True,
            "emitDecoratorMetadata": True,
            "skipLibCheck": True,
            "outDir": "dist",
            "types": ["node"],
            "ignoreDeprecations": "6.0",
        },
        "include": ["src", "test"],
    }
    build = {"extends": "./tsconfig.json", "compilerOptions": {"rootDir": "src"}, "include": ["src"]}
    one = len(declaring) == 1

    def provider(resource: dict) -> list[str]:
        needs = ", ".join(dependency["type"] for dependency in resource["dependencies"]) or "no dependencies"
        return [
            "    {",
            f"      provide: {resource['controller']},",
            f"      useFactory: (): {resource['controller']} => {{",
            f"        throw new Error({_quote(f'Build {resource["controller"]} ({needs}) in {module_file}')})",
            "      },",
            "    },",
        ]

    return [
        {"path": "package.json", "content": f"{to_json(package, 2)}\n"},
        {"path": "tsconfig.json", "content": f"{to_json(tsconfig, 2)}\n"},
        {"path": "tsconfig.build.json", "content": f"{to_json(build, 2)}\n"},
        {
            "path": module_file,
            "content": file_text(
                [
                    "import { Module } from '@nestjs/common'",
                    input_imports(plan, module_file, [resource["controller"] for resource in plan["resources"]]),
                    f"import {{ HTTP_ENDPOINTS }} from '{relative_import(module_file, f'{folder}/http.ts')}'",
                    "",
                    "/**",
                    " * The minimal module around the HTTP layer, written by Controller2API.",
                    " * TODO: provide each controller with what its constructor takes, from your application.",
                    bool(declaring)
                    and f" * TODO: {', '.join(resource['controller'] for resource in declaring)} also serve{'s' if one else ''} routes of {'its' if one else 'their'} own: add {'it' if one else 'them'} to controllers once {'its' if one else 'their'} dependencies are provided.",
                    " */",
                    "@Module({",
                    "  controllers: [...HTTP_ENDPOINTS],",
                    "  providers: [",
                    [provider(resource) for resource in plan["resources"]],
                    "  ],",
                    "})",
                    "export class AppModule {}",
                ]
            ),
        },
        {
            "path": "src/main.ts",
            "content": file_text(
                [
                    "/**",
                    " * Starts the API: npm run build && npm start. Written by Controller2API: the minimal NestJS application around the",
                    " * HTTP layer.",
                    " */",
                    "import 'reflect-metadata'",
                    "import { NestFactory } from '@nestjs/core'",
                    "import { AppModule } from './app.module'",
                    f"import {{ configureHttp }} from '{relative_import('src/main.ts', f'{folder}/http.ts')}'",
                    "",
                    "async function start(): Promise<void> {",
                    "  const app = await NestFactory.create(AppModule, { bodyParser: false })",
                    "  configureHttp(app)",
                    "  await app.listen(Number(process.env.PORT ?? '3000'))",
                    "}",
                    "",
                    "void start()",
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


def nest_needs(plan: dict) -> list[str]:
    """What the user adds to their own application for the layer to work, when they have one."""
    folder = layer_folder(plan)
    auth = plan["settings"]["auth"]
    return lines(
        f"Dependencies: `class-validator` and `class-transformer`{', `jose`' if auth == 'jwt' else ''}; for the tests, `@nestjs/testing`, `vitest` and `supertest`.",
        f"Add `HTTP_ENDPOINTS` from `{folder}/http.ts` to the controllers of the module that provides your controllers.",
        "Create the application with `{ bodyParser: false }` and call `configureHttp(app)` before `listen`.",
        auth == "apiKey" and "The accepted keys in the environment variable `API_KEYS`.",
        auth == "jwt"
        and "The secret of the tokens in `JWT_SECRET` (and `JWT_AUDIENCE`, `JWT_ISSUER` when you use them).",
    )


def write_nest(plan: dict) -> list[dict]:
    """Writes the NestJS HTTP layer of a plan."""
    folder = layer_folder(plan)
    written = [resource for resource in plan["resources"] if written_endpoints(resource["endpoints"])]
    access = _access_file(plan, folder)
    files = [
        _http_file(plan, folder),
        *[_endpoints_file(resource, plan, folder) for resource in written],
        *([_body_file(folder)] if plan["settings"]["validation"] != "none" else []),
        _errors_file(plan, folder),
        *([access] if access else []),
        *[_test_file(resource, plan, folder) for resource in written],
    ]
    if not plan["settings"]["hasApp"]:
        files += _application_files(plan, folder)
    return files
