/**
 * The HTTP layer in Django REST framework (Django 5.2+): an `api` package with one view per path that calls the
 * controller and answers (decision 14), serializers that check each body with unknown fields rejected, every error
 * answered as a problem detail by DRF's exception handler, a middleware with the body limit and the security
 * headers, an authentication class (an API key, or a JWT with PyJWT) with a permission that reads who may call
 * each method, and pytest tests over a fake controller (decision 26). The controllers are given to the views by
 * `api/dependencies.py`, which the user fills in. Without an application, a minimal Django project is written too
 * (decision 21).
 */
import type { GeneratedFile } from '../export/files.ts'
import { docstring, inputImports, layerPackage, pathOf, providerOf, py, pyValue, fakeAnswer } from './fastapi.ts'
import type { HttpPlan, PlanEndpoint, PlanField, PlanResource } from './plan.ts'
import {
  ANSWERS,
  brokenField,
  bodyFields,
  ERROR_ANSWERS,
  MAX_BODY_BYTES,
  pageCheck,
  pascal,
  sampleBody,
  sampleUrl,
  snake,
  TEST_API_KEY,
  TEST_JWT_SECRET,
  upperFirst,
  writtenEndpoints,
} from './samples.ts'
import { fileText, lines, type Line } from './text.ts'

const FIELDS: Record<string, string> = {
  string: 'serializers.CharField(allow_blank=True, trim_whitespace=False',
  integer: 'serializers.IntegerField(',
  number: 'serializers.FloatField(',
  decimal: 'serializers.DecimalField(max_digits=None, decimal_places=None',
  boolean: 'serializers.BooleanField(',
  date: 'serializers.DateField(',
  datetime: 'serializers.DateTimeField(',
  uuid: 'serializers.UUIDField(',
  array: 'serializers.ListField(',
  object: 'serializers.DictField(',
}

/** A serializer field of a kind; optional ones may be left out or be null. */
function serializerField(field: PlanField, withRules: boolean): string {
  const start = field.kind ? FIELDS[field.kind] : 'serializers.JSONField('
  const rules = withRules ? field.rules : undefined
  const numeric = field.kind === 'integer' || field.kind === 'number' || field.kind === 'decimal'
  const options = lines(
    field.optional && 'required=False, allow_null=True',
    rules?.minLength !== undefined && !numeric && `min_length=${rules.minLength}`,
    rules?.maxLength !== undefined && !numeric && `max_length=${rules.maxLength}`,
    rules?.minimum !== undefined && numeric && `min_value=${rules.minimum}`,
    rules?.maximum !== undefined && numeric && `max_value=${rules.maximum}`,
    rules?.email && 'validators=[EMAIL_RULE]',
  ).join(', ')
  return `${start}${start.endsWith('(') ? options : options ? `, ${options}` : ''})`
}

/** The Django path converter of a value of the path, by its kind. */
const converter = (kind: string | null) => (kind === 'integer' ? 'int' : kind === 'uuid' ? 'uuid' : 'str')

/** The endpoints of a resource grouped by path: one view answers all the methods of a path. */
function viewsOf(resource: PlanResource): { path: string; name: string; endpoints: PlanEndpoint[] }[] {
  const groups = new Map<string, PlanEndpoint[]>()
  for (const endpoint of writtenEndpoints(resource.endpoints)) {
    if (!groups.has(endpoint.fullPath)) groups.set(endpoint.fullPath, [])
    groups.get(endpoint.fullPath)!.push(endpoint)
  }
  return [...groups.entries()].map(([path, endpoints]) => ({ path, name: `${pascal(endpoints[0].name)}View`, endpoints }))
}

const serializerName = (endpoint: PlanEndpoint) => `${upperFirst(endpoint.name)}Body`
const viewsModule = (resource: PlanResource) => `${snake(resource.resource)}_views`

function viewMethod(endpoint: PlanEndpoint, resource: PlanResource, plan: HttpPlan): Line[] {
  const path = endpoint.arguments.filter((value) => value.in === 'path')
  const call: string[] = []
  for (const value of endpoint.arguments) {
    if (value.in === 'path') call.push(value.name)
    else if (value.in === 'query' && value.page)
      call.push(
        `page_query(request, ${py(value.name)}, ${value.page.fallback}, ${value.page.minimum}${value.page.maximum === null ? '' : `, ${value.page.maximum}`})`,
      )
    else if (value.in === 'query')
      call.push(
        value.optional
          ? `request.query_params.get(${py(value.name)})`
          : `required_query(request, ${py(value.name)}${value.kind === 'integer' ? ', int' : ''})`,
      )
    else if (endpoint.body && 'type' in endpoint.body) {
      const type = endpoint.body.type
      call.push(plan.types.some((item) => item.name === type) ? `${type}(**body)` : 'body')
    } else call.push(`body[${py(value.name)}]`)
  }
  const invoke = `${providerOf(resource)}().${endpoint.operation}(${call.join(', ')})`
  return [
    '',
    `    def ${endpoint.method.toLowerCase()}(self, request: Request${path.map((value) => `, ${value.name}: ${converter(value.kind) === 'int' ? 'int' : 'str'}`).join('')}) -> Response:`,
    ...docstring(`${endpoint.summary}. Calls ${resource.controller}.${endpoint.operation}.`, '        '),
    endpoint.ownership &&
      '        # TODO(security): check that what the key in the path names belongs to the caller; it depends on your business, so the code cannot say it.',
    endpoint.body && `        body = checked(${serializerName(endpoint)}, request.data)`,
    endpoint.response
      ? `        return Response(as_json(dependencies.${invoke}), status=${endpoint.status})`
      : [`        dependencies.${invoke}`, `        return Response(status=${endpoint.status})`],
  ]
}

function viewsFile(resource: PlanResource, plan: HttpPlan, pkg: string): GeneratedFile {
  const views = viewsOf(resource)
  const endpoints = writtenEndpoints(resource.endpoints)
  const auth = plan.settings.auth !== 'none'
  const bodyTypes = endpoints.flatMap((endpoint) =>
    endpoint.body && 'type' in endpoint.body && plan.types.some((type) => type.name === (endpoint.body as { type: string }).type)
      ? [endpoint.body.type]
      : [],
  )
  const serializers: Line[] = endpoints
    .filter((endpoint) => endpoint.body)
    .map((endpoint) => [
      '',
      '',
      `class ${serializerName(endpoint)}(ClosedSerializer):`,
      ...docstring(
        `The body of ${snake(endpoint.name)}: each field in its kind${plan.settings.validation !== 'none' ? ', and no other' : ''}.`,
        '    ',
      ),
      '',
      bodyFields(endpoint, plan).length === 0 && '    pass',
      bodyFields(endpoint, plan).map((field) => `    ${field.name} = ${serializerField(field, plan.settings.validation === 'rules')}`),
    ])
  const code = lines(...views.flatMap((view) => view.endpoints.flatMap((endpoint) => viewMethod(endpoint, resource, plan)))).join('\n')
  return {
    path: pathOf(pkg, viewsModule(resource)),
    content: fileText([
      ...docstring(
        `HTTP views of ${resource.resource}: each one takes the request, calls ${resource.controller} and answers.\n\nWritten by Controller2API; ${resource.controller} itself knows nothing of HTTP.`,
      ),
      '',
      serializers.length > 0 && 'from rest_framework import serializers',
      'from rest_framework.request import Request',
      'from rest_framework.response import Response',
      'from rest_framework.views import APIView',
      '',
      bodyTypes.length > 0 && inputImports(plan, bodyTypes),
      bodyTypes.length > 0 && '',
      'from . import dependencies',
      `from .body import ${lines(
        'as_json',
        serializers.length > 0 && 'checked',
        serializers.length > 0 && 'ClosedSerializer',
        lines(...serializers)
          .join('\n')
          .includes('EMAIL_RULE') && 'EMAIL_RULE',
        code.includes('required_query(') && 'required_query',
        code.includes('page_query(') && 'page_query',
      ).join(', ')}`,
      auth && 'from .security import EndpointAccess',
      serializers,
      views.map((view) => [
        '',
        '',
        `class ${view.name}(APIView):`,
        ...docstring(`${view.path}: ${view.endpoints.map((endpoint) => endpoint.method).join(', ')}.`, '    '),
        '',
        auth && [
          '    permission_classes = [EndpointAccess]',
          `    access = {${view.endpoints.map((endpoint) => `${py(endpoint.method)}: (${py(endpoint.access)}, [${endpoint.roles.map(py).join(', ')}])`).join(', ')}}`,
        ],
        !auth && '    permission_classes = []',
        view.endpoints.flatMap((endpoint) => viewMethod(endpoint, resource, plan)),
      ]),
    ]),
  }
}

function bodyFileOf(plan: HttpPlan, pkg: string): GeneratedFile {
  const closed = plan.settings.validation !== 'none'
  return {
    path: pathOf(pkg, 'body'),
    content: fileText([
      ...docstring('What the views read and answer: a body checked by its serializer, a value of the query, and an answer as JSON.'),
      '',
      'import dataclasses',
      'from typing import Any',
      '',
      'from rest_framework import serializers',
      'from django.core.validators import RegexValidator',
      'from rest_framework.exceptions import APIException, ParseError, ValidationError',
      'from rest_framework.request import Request',
      '',
      '# The error codes of the rules of a DTO (lengths, range, e-mail): when only they fail, the answer is 422',
      'RULE_CODES = {"min_length", "max_length", "min_value", "max_value", "email"}',
      '',
      '# A simple shape of an e-mail address: something, an at sign, a domain with a dot',
      `EMAIL_RULE = RegexValidator(r"^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", message="Not an e-mail address", code="email")`,
      '',
      '',
      'class RuleBroken(APIException):',
      '    """Values that break a rule of the body\'s type: answered as 422."""',
      '',
      '    status_code = 422',
      `    default_detail = ${py(ANSWERS.rule.detail)}`,
      '',
      '',
      'def codes_of(errors: Any) -> set[str]:',
      '    """Every error code in the errors of a serializer."""',
      '    if isinstance(errors, dict):',
      '        return set().union(*(codes_of(item) for item in errors.values()))',
      '    if isinstance(errors, list):',
      '        return set().union(*(codes_of(item) for item in errors))',
      '    return {getattr(errors, "code", "invalid")}',
      '',
      '',
      'class ClosedSerializer(serializers.Serializer):',
      ...docstring(
        closed
          ? 'A serializer that rejects the fields it does not have (no mass assignment).'
          : 'A serializer that keeps only the fields it has.',
        '    ',
      ),
      '',
      '    def to_internal_value(self, data: Any) -> Any:',
      closed && [
        '        if isinstance(data, dict):',
        '            unknown = sorted(set(data) - set(self.fields))',
        '            if unknown:',
        '                raise ValidationError({name: ["Unknown field"] for name in unknown})',
      ],
      '        return super().to_internal_value(data)',
      '',
      '',
      'def checked(serializer: type[serializers.Serializer], data: Any) -> dict[str, Any]:',
      '    """The body, checked by its serializer; 400 when it does not fit."""',
      '    if not isinstance(data, dict):',
      '        raise ParseError("The body must be a JSON object")',
      '    reader = serializer(data=data)',
      '    if not reader.is_valid():',
      '        codes = codes_of(reader.errors)',
      '        if codes and codes <= RULE_CODES:',
      '            raise RuleBroken()',
      '        raise ValidationError(reader.errors)',
      '    return dict(reader.validated_data)',
      '',
      '',
      'def required_query(request: Request, name: str, kind: type = str) -> Any:',
      '    """A value of the query that must be there; 400 when it is missing or not of its kind."""',
      '    value = request.query_params.get(name)',
      '    if value is None:',
      '        raise ParseError(f"Missing query value: {name}")',
      '    try:',
      '        return kind(value)',
      '    except ValueError as error:',
      '        raise ParseError(f"Wrong query value: {name}") from error',
      '',
      '',
      'def page_query(request: Request, name: str, fallback: int, minimum: int, maximum: int | None = None) -> int:',
      '    """A value that pages a list: the fallback when it is left out, and never past its limits."""',
      '    text = request.query_params.get(name)',
      '    if text is None:',
      '        return fallback',
      '    try:',
      '        value = int(text)',
      '    except ValueError as error:',
      '        raise ParseError(f"Wrong query value: {name}") from error',
      '    return max(value, minimum) if maximum is None else min(max(value, minimum), maximum)',
      '',
      '',
      'def as_json(value: Any) -> Any:',
      '    """What the controller returned, as JSON can hold it: dataclasses and objects become their fields."""',
      '    if dataclasses.is_dataclass(value) and not isinstance(value, type):',
      '        return as_json(dataclasses.asdict(value))',
      '    if isinstance(value, dict):',
      '        return {key: as_json(item) for key, item in value.items()}',
      '    if isinstance(value, (list, tuple, set)):',
      '        return [as_json(item) for item in value]',
      '    if hasattr(value, "model_dump"):',
      '        return value.model_dump(mode="json")',
      '    if hasattr(value, "__dict__") and not isinstance(value, type):',
      '        return {key: as_json(item) for key, item in vars(value).items() if not key.startswith("_")}',
      '    return value',
    ]),
  }
}

function errorsFile(plan: HttpPlan, pkg: string): GeneratedFile {
  return {
    path: pathOf(pkg, 'errors'),
    content: fileText([
      ...docstring(
        "Every error of the API as a problem detail (RFC 9457), with the status openapi.json describes. The domain\nerrors of the controllers become 404, 409 and 422; anything unexpected is logged and answered without internal\ndetails. It is DRF's EXCEPTION_HANDLER, and Django's handler404 and handler500.",
      ),
      '',
      'import logging',
      'from typing import Any',
      '',
      'from django.http import HttpRequest, JsonResponse',
      'from rest_framework import exceptions',
      '',
      inputImports(
        plan,
        plan.errors.map((error) => error.name),
      ),
      '',
      'LOG = logging.getLogger(__name__)',
      '',
      `TITLES = {400: ${py(ANSWERS.badRequest.title)}, 401: ${py(ANSWERS.unauthorized.title)}, 403: ${py(ANSWERS.forbidden.title)}, 404: ${py(ANSWERS.notFound.title)}, 405: ${py(ANSWERS.method.title)}, 413: ${py(ANSWERS.tooLarge.title)}, 422: ${py(ANSWERS.rule.title)}}`,
      '',
      '',
      'def problem(status: int, title: str, detail: str) -> JsonResponse:',
      '    """A problem detail answer."""',
      '    return JsonResponse({"title": title, "status": status, "detail": detail}, status=status, content_type="application/problem+json")',
      '',
      '',
      'def exception_handler(error: Exception, context: dict[str, Any]) -> JsonResponse:',
      '    """Answers an error of a view."""',
      plan.errors.map((error) => [
        `    if isinstance(error, ${error.name}):`,
        `        return problem(${ERROR_ANSWERS[error.kind].code}, ${py(ERROR_ANSWERS[error.kind].title)}, str(error))`,
      ]),
      plan.unplacedErrors.map(
        (error) =>
          `    # TODO: the controllers raise ${error.name}, but the input does not say its module. Import it and answer it with ${ERROR_ANSWERS[error.kind].code}.`,
      ),
      '    if isinstance(error, exceptions.ValidationError):',
      `        return problem(400, ${py(ANSWERS.badRequest.title)}, ${py(ANSWERS.badRequest.detail)})`,
      '    if isinstance(error, (exceptions.NotAuthenticated, exceptions.AuthenticationFailed)):',
      `        return problem(401, ${py(ANSWERS.unauthorized.title)}, ${py(ANSWERS.unauthorized.detail)})`,
      '    if isinstance(error, exceptions.APIException):',
      '        status = error.status_code',
      '        return problem(status, TITLES.get(status, "The request cannot be answered"), str(error.detail))',
      '    LOG.error("Unexpected error", exc_info=error)',
      `    return problem(500, ${py(ANSWERS.unexpected.title)}, ${py(ANSWERS.unexpected.detail)})`,
      '',
      '',
      'def not_found(request: HttpRequest, exception: Exception | None = None) -> JsonResponse:',
      '    """An address the API does not have."""',
      `    return problem(404, ${py(ANSWERS.notFound.title)}, ${py(ANSWERS.notFound.detail)})`,
      '',
      '',
      'def server_error(request: HttpRequest) -> JsonResponse:',
      '    """An error outside the views."""',
      `    return problem(500, ${py(ANSWERS.unexpected.title)}, ${py(ANSWERS.unexpected.detail)})`,
    ]),
  }
}

function guardFile(pkg: string): GeneratedFile {
  return {
    path: pathOf(pkg, 'guard'),
    content: fileText([
      ...docstring(
        'Guards every request: refuses a body larger than MAX_BODY_BYTES with 413 and sets the security headers of an\nAPI (no sniffing, no framing, no caching, no referrer). Add it first in MIDDLEWARE.',
      ),
      '',
      'from collections.abc import Callable',
      '',
      'from django.http import HttpRequest, HttpResponse',
      '',
      'from .errors import problem',
      '',
      `MAX_BODY_BYTES = ${MAX_BODY_BYTES}`,
      '',
      '',
      'class HttpGuard:',
      '    """Django middleware: the body limit and the security headers."""',
      '',
      '    def __init__(self, get_response: Callable[[HttpRequest], HttpResponse]) -> None:',
      '        self.get_response = get_response',
      '',
      '    def __call__(self, request: HttpRequest) -> HttpResponse:',
      '        length = request.headers.get("Content-Length", "")',
      '        if length.isdigit() and int(length) > MAX_BODY_BYTES:',
      `            response: HttpResponse = problem(413, ${py(ANSWERS.tooLarge.title)}, ${py(ANSWERS.tooLarge.detail)})`,
      '        else:',
      '            response = self.get_response(request)',
      '        response["X-Content-Type-Options"] = "nosniff"',
      '        response["X-Frame-Options"] = "DENY"',
      '        response["Cache-Control"] = "no-store"',
      '        response["Referrer-Policy"] = "no-referrer"',
      '        return response',
    ]),
  }
}

function securityFile(plan: HttpPlan, pkg: string): GeneratedFile | null {
  const auth = plan.settings.auth
  if (auth === 'none') return null
  return {
    path: pathOf(pkg, 'security'),
    content: fileText([
      ...docstring(
        auth === 'apiKey'
          ? 'API key authentication: a request with one of the keys in API_KEYS (header X-API-Key) is authenticated.\nWithout API_KEYS, no request is. Keys are compared in constant time. EndpointAccess reads who may call each\nmethod of a view from its `access`.'
          : 'Bearer token authentication. Tokens are issued by your identity provider; this API only verifies them with\nJWT_SECRET (and JWT_AUDIENCE / JWT_ISSUER when set), requires an expiry and reads the roles from the "roles"\nclaim. Without JWT_SECRET, every token is rejected. EndpointAccess reads who may call each method of a view\nfrom its `access`.',
      ),
      '',
      auth === 'apiKey' && 'import hmac',
      'import os',
      'from typing import Any',
      '',
      auth === 'jwt' && 'import jwt',
      'from rest_framework.authentication import BaseAuthentication',
      'from rest_framework.permissions import BasePermission',
      'from rest_framework.request import Request',
      '',
      '',
      'class Caller:',
      '    """Who calls, once authenticated: the roles their credentials carry."""',
      '',
      '    is_authenticated = True',
      '',
      '    def __init__(self, roles: list[str]) -> None:',
      '        self.roles = roles',
      '',
      '',
      `class ${auth === 'apiKey' ? 'ApiKeyAuthentication' : 'JwtAuthentication'}(BaseAuthentication):`,
      '    """The caller of a request with valid credentials; none otherwise."""',
      '',
      '    def authenticate(self, request: Request) -> tuple[Caller, Any] | None:',
      auth === 'apiKey'
        ? [
            '        key = request.headers.get("X-API-Key", "")',
            '        keys = [item.strip() for item in os.environ.get("API_KEYS", "").split(",") if item.strip()]',
            '        if key and any(hmac.compare_digest(key.encode(), valid.encode()) for valid in keys):',
            '            # An API key carries no roles: an endpoint for some roles takes any valid key',
            '            return Caller([]), key',
            '        return None',
          ]
        : [
            '        header = request.headers.get("Authorization", "")',
            '        secret = os.environ.get("JWT_SECRET", "")',
            '        if not secret or not header.startswith("Bearer "):',
            '            return None',
            '        audience = os.environ.get("JWT_AUDIENCE") or None',
            '        issuer = os.environ.get("JWT_ISSUER") or None',
            '        try:',
            '            claims = jwt.decode(',
            '                header.removeprefix("Bearer "),',
            '                secret,',
            '                algorithms=["HS256"],',
            '                audience=audience,',
            '                issuer=issuer,',
            '                options={"require": ["exp"], "verify_aud": audience is not None},',
            '            )',
            '        except jwt.PyJWTError:',
            '            return None',
            '        roles = claims.get("roles", [])',
            '        return Caller(roles if isinstance(roles, list) else []), claims',
          ],
      '',
      '    def authenticate_header(self, request: Request) -> str:',
      `        return ${auth === 'apiKey' ? '"ApiKey"' : '"Bearer"'}`,
      '',
      '',
      'class EndpointAccess(BasePermission):',
      '    """Who may call a method of a view, as its `access` says: anyone, any caller, or callers with a role."""',
      '',
      '    def has_permission(self, request: Request, view: Any) -> bool:',
      '        level, roles = view.access.get(request.method, ("authenticated", []))',
      '        if level == "public":',
      '            return True',
      '        caller = request.user',
      '        if not isinstance(caller, Caller):',
      '            return False',
      auth === 'jwt' ? '        return level != "roles" or bool(set(roles) & set(caller.roles))' : '        return True',
    ]),
  }
}

/**
 * Django tries the routes in order, so `loans/lend-book` must come before `loans/<loan_id>`. Each path is compared as
 * the sequence of its parts, a fixed part (0) before a parameter (1); equal sequences keep their order.
 */
function literalFirst(a: string, b: string): number {
  const shape = (path: string) => path.split('/').map((part) => (part.startsWith('{') ? 1 : 0))
  const left = shape(a)
  const right = shape(b)
  for (let index = 0; index < Math.min(left.length, right.length); index++)
    if (left[index] !== right[index]) return left[index] - right[index]
  return left.length - right.length
}

function urlsFile(plan: HttpPlan, pkg: string): GeneratedFile {
  const written = plan.resources.filter((resource) => writtenEndpoints(resource.endpoints).length > 0)
  const route = (path: string, endpoints: PlanEndpoint[]) => {
    const values = endpoints[0].arguments.filter((value) => value.in === 'path')
    return path
      .slice(1)
      .replace(/\{([^}]+)\}/g, (_, name: string) => `<${converter(values.find((value) => value.name === name)?.kind ?? null)}:${name}>`)
  }
  return {
    path: pathOf(pkg, 'urls'),
    content: fileText([
      ...docstring(
        'The routes of the HTTP layer, written by Controller2API: include them without a prefix, as openapi.json describes them.',
      ),
      '',
      'from django.urls import path',
      '',
      written.map((resource) => `from . import ${viewsModule(resource)}`),
      '',
      'urlpatterns = [',
      written
        .flatMap((resource) => viewsOf(resource).map((view) => ({ resource, view })))
        .sort((a, b) => literalFirst(a.view.path, b.view.path))
        .map(({ resource, view }) => `    path(${py(route(view.path, view.endpoints))}, ${viewsModule(resource)}.${view.name}.as_view()),`),
      ']',
    ]),
  }
}

/** The REST framework settings the layer needs. */
function restSettings(plan: HttpPlan, pkg: string): string[] {
  const auth = plan.settings.auth
  return [
    'REST_FRAMEWORK = {',
    `    "EXCEPTION_HANDLER": "${pkg}.errors.exception_handler",`,
    `    "DEFAULT_AUTHENTICATION_CLASSES": [${auth === 'none' ? '' : `"${pkg}.security.${auth === 'apiKey' ? 'ApiKeyAuthentication' : 'JwtAuthentication'}"`}],`,
    '    "DEFAULT_PERMISSION_CLASSES": [],',
    '    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],',
    '    "DEFAULT_PARSER_CLASSES": ["rest_framework.parsers.JSONParser"],',
    '    "UNAUTHENTICATED_USER": None,',
    '}',
  ]
}

function testFile(resource: PlanResource, plan: HttpPlan, pkg: string): GeneratedFile {
  const auth = plan.settings.auth
  const endpoints = writtenEndpoints(resource.endpoints)
  const tests: Line[] = []
  const send = (endpoint: PlanEndpoint, headers: string, body: string | null) =>
    `client.generic(${py(endpoint.method)}, ${py(sampleUrl(endpoint))}${body ? `, ${body}, content_type="application/json"` : ''}${headers ? `, headers=${headers}` : ''})`
  const json = (value: unknown) => `json.dumps(${pyValue(value)})`
  for (const endpoint of endpoints) {
    const name = snake(endpoint.name)
    const body = endpoint.body ? json(sampleBody(endpoint, plan)) : null
    const credentials = endpoint.access === 'public' ? '' : 'credentials()'
    const fake = `fake.${endpoint.operation}`
    tests.push(
      '',
      '',
      `def test_${name}_answers_${endpoint.status}(client: APIClient, fake: MagicMock) -> None:`,
      `    ${fake}.return_value = ${fakeAnswer(endpoint, plan)}`,
      `    response = ${send(endpoint, credentials, body)}`,
      `    assert response.status_code == ${endpoint.status}`,
      `    assert ${fake}.called`,
    )
    const page = pageCheck(endpoint)
    if (page)
      tests.push(
        '',
        '',
        `def test_${name}_keeps_a_page_within_its_limits(client: APIClient, fake: MagicMock) -> None:`,
        `    ${fake}.return_value = ${fakeAnswer(endpoint, plan)}`,
        `    response = client.generic(${py(endpoint.method)}, ${py(page.url)}${credentials ? `, headers=${credentials}` : ''})`,
        `    assert response.status_code == ${endpoint.status}`,
        `    ${fake}.assert_called_once_with(${page.expected.join(', ')})`,
      )
    for (const error of plan.errors.filter((item) => endpoint.errors.includes(item.kind)))
      tests.push(
        '',
        '',
        `def test_${name}_answers_${ERROR_ANSWERS[error.kind].code}_on_${snake(error.name)}(client: APIClient, fake: MagicMock) -> None:`,
        `    ${fake}.side_effect = ${error.name}.__new__(${error.name})`,
        `    response = ${send(endpoint, credentials, body)}`,
        `    assert response.status_code == ${ERROR_ANSWERS[error.kind].code}`,
        '    assert response["Content-Type"] == "application/problem+json"',
      )
    if (endpoint.body && plan.settings.validation !== 'none')
      tests.push(
        '',
        '',
        `def test_${name}_rejects_an_unknown_field(client: APIClient, fake: MagicMock) -> None:`,
        `    response = ${send(endpoint, credentials, json({ ...sampleBody(endpoint, plan), unknownField: true }))}`,
        '    assert response.status_code == 400',
        `    assert not ${fake}.called`,
      )
    const broken = plan.settings.validation === 'rules' ? brokenField(endpoint, plan) : null
    if (broken)
      tests.push(
        '',
        '',
        `def test_${name}_rejects_a_value_that_breaks_a_rule(client: APIClient, fake: MagicMock) -> None:`,
        `    response = ${send(endpoint, credentials, json({ ...sampleBody(endpoint, plan), [broken.name]: broken.value }))}`,
        '    assert response.status_code == 422',
        `    assert not ${fake}.called`,
      )
    if (endpoint.body)
      tests.push(
        '',
        '',
        `def test_${name}_rejects_malformed_json(client: APIClient, fake: MagicMock) -> None:`,
        `    response = ${send(endpoint, credentials, py('{"unclosed": '))}`,
        '    assert response.status_code == 400',
        '',
        '',
        `def test_${name}_rejects_a_too_large_body(client: APIClient, fake: MagicMock) -> None:`,
        `    response = ${send(endpoint, credentials, '\'"\' + "a" * MAX_BODY_BYTES + \'"\'')}`,
        '    assert response.status_code == 413',
      )
    if (endpoint.access !== 'public')
      tests.push(
        '',
        '',
        `def test_${name}_needs_credentials(client: APIClient, fake: MagicMock) -> None:`,
        `    response = ${send(endpoint, '', body)}`,
        '    assert response.status_code == 401',
        `    assert not ${fake}.called`,
      )
    if (endpoint.access !== 'public' && auth === 'apiKey')
      tests.push(
        '',
        '',
        `def test_${name}_rejects_a_wrong_key(client: APIClient, fake: MagicMock) -> None:`,
        `    response = ${send(endpoint, '{"X-API-Key": "wrong-key"}', body)}`,
        '    assert response.status_code == 401',
      )
    if (endpoint.access !== 'public' && auth === 'jwt')
      tests.push(
        '',
        '',
        `def test_${name}_rejects_an_expired_token(client: APIClient, fake: MagicMock) -> None:`,
        `    response = ${send(endpoint, '{"Authorization": f"Bearer {token(*ROLES, expires_in=-60)}"}', body)}`,
        '    assert response.status_code == 401',
        '',
        '',
        `def test_${name}_rejects_a_token_signed_with_another_secret(client: APIClient, fake: MagicMock) -> None:`,
        `    response = ${send(endpoint, '{"Authorization": f"Bearer {token(*ROLES, secret=\'another-secret-with-at-least-32-bytes\')}"}', body)}`,
        '    assert response.status_code == 401',
      )
    if (endpoint.access === 'roles' && auth === 'jwt')
      tests.push(
        '',
        '',
        `def test_${name}_needs_its_role(client: APIClient, fake: MagicMock) -> None:`,
        `    response = ${send(endpoint, '{"Authorization": f"Bearer {token(\'someone-else\')}"}', body)}`,
        '    assert response.status_code == 403',
        `    assert not ${fake}.called`,
      )
  }
  const first = endpoints[0]
  if (first)
    tests.push(
      '',
      '',
      'def test_an_unexpected_error_hides_its_details(client: APIClient, fake: MagicMock) -> None:',
      `    fake.${first.operation}.side_effect = RuntimeError("internal detail")`,
      `    response = ${send(first, first.access === 'public' ? '' : 'credentials()', first.body ? json(sampleBody(first, plan)) : null)}`,
      '    assert response.status_code == 500',
      '    assert b"internal detail" not in response.content',
      '    assert response["X-Content-Type-Options"] == "nosniff"',
    )
  const roles = [...new Set(endpoints.flatMap((endpoint) => endpoint.roles))]
  const code = lines(...tests).join('\n')
  return {
    path: `tests/test_${viewsModule(resource)}.py`,
    content: fileText([
      ...docstring(
        `Tests of the views of ${resource.resource} over a fake ${resource.controller}: each status, each domain error, the\nbody checks and who may call them. Written by Controller2API.`,
      ),
      '',
      'import json',
      auth === 'jwt' && 'import time',
      'from unittest.mock import MagicMock',
      '',
      auth === 'jwt' && 'import jwt',
      'import pytest',
      'from rest_framework.test import APIClient',
      '',
      inputImports(plan, [
        resource.controller,
        ...plan.errors.filter((error) => code.includes(`${error.name}.__new__`)).map((error) => error.name),
      ]),
      '',
      `from ${pkg} import dependencies`,
      code.includes('MAX_BODY_BYTES') && `from ${pkg}.guard import MAX_BODY_BYTES`,
      '',
      `pytestmark = pytest.mark.urls("${pkg}.urls")`,
      '',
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
      'def fake(monkeypatch: pytest.MonkeyPatch) -> MagicMock:',
      `    """A fake ${resource.controller} the views get instead of the real one: each test says what it returns or raises."""`,
      `    controller = MagicMock(spec=${resource.controller})`,
      `    monkeypatch.setattr(dependencies, ${py(providerOf(resource))}, lambda: controller)`,
      auth === 'apiKey' && '    monkeypatch.setenv("API_KEYS", API_KEY)',
      auth === 'jwt' && [
        '    monkeypatch.setenv("JWT_SECRET", SECRET)',
        '    monkeypatch.delenv("JWT_AUDIENCE", raising=False)',
        '    monkeypatch.delenv("JWT_ISSUER", raising=False)',
      ],
      '    return controller',
      '',
      '',
      '@pytest.fixture',
      'def client() -> APIClient:',
      '    return APIClient()',
      tests,
    ]),
  }
}

function dependenciesFile(plan: HttpPlan, pkg: string): GeneratedFile {
  return {
    path: pathOf(pkg, 'dependencies'),
    content: fileText([
      ...docstring(
        'The controllers the views call, one function each; the tests replace them with fakes.\n\nTODO: build each controller from your application, with what its constructor takes.',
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

function applicationFiles(plan: HttpPlan, pkg: string): GeneratedFile[] {
  const auth = plan.settings.auth
  return [
    {
      path: 'config/__init__.py',
      content: '',
    },
    {
      path: 'config/settings.py',
      content: fileText([
        ...docstring(
          'Settings of the minimal Django project around the HTTP layer, written by Controller2API. Every secret comes from\nthe environment; debugging is off.',
        ),
        '',
        'import os',
        '',
        'SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY", "")',
        'DEBUG = False',
        'ALLOWED_HOSTS = [host for host in os.environ.get("ALLOWED_HOSTS", "localhost").split(",") if host]',
        '',
        'INSTALLED_APPS = ["rest_framework"]',
        `MIDDLEWARE = ["${pkg}.guard.HttpGuard"]`,
        'ROOT_URLCONF = "config.urls"',
        'WSGI_APPLICATION = "config.wsgi.application"',
        'DATABASES: dict[str, dict[str, str]] = {}',
        'USE_TZ = True',
        `DATA_UPLOAD_MAX_MEMORY_SIZE = ${MAX_BODY_BYTES}`,
        '',
        ...restSettings(plan, pkg),
      ]),
    },
    {
      path: 'config/urls.py',
      content: fileText([
        '"""The routes of the project: the HTTP layer, without a prefix."""',
        '',
        'from django.urls import include, path',
        '',
        `urlpatterns = [path("", include("${pkg}.urls"))]`,
        '',
        `handler404 = "${pkg}.errors.not_found"`,
        `handler500 = "${pkg}.errors.server_error"`,
      ]),
    },
    {
      path: 'config/wsgi.py',
      content: fileText([
        '"""The WSGI entry point: gunicorn config.wsgi."""',
        '',
        'import os',
        '',
        'from django.core.wsgi import get_wsgi_application',
        '',
        'os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")',
        'application = get_wsgi_application()',
      ]),
    },
    {
      path: 'manage.py',
      content: fileText([
        '"""Django\'s command line for the project."""',
        '',
        'import os',
        'import sys',
        '',
        'if __name__ == "__main__":',
        '    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")',
        '    from django.core.management import execute_from_command_line',
        '',
        '    execute_from_command_line(sys.argv)',
      ]),
    },
    { path: 'pytest.ini', content: fileText(['[pytest]', 'DJANGO_SETTINGS_MODULE = config.settings', 'pythonpath = .']) },
    {
      path: 'requirements.txt',
      content: fileText(['django>=5.2,<7', 'djangorestframework>=3.16,<4', 'gunicorn>=23,<25', auth === 'jwt' && 'pyjwt>=2.10,<3']),
    },
    { path: 'requirements-dev.txt', content: fileText(['-r requirements.txt', 'pytest>=8,<10', 'pytest-django>=4.11,<5']) },
    {
      path: '.env.example',
      content: fileText([
        '# Environment of the API. Export these variables before running it. Never commit real values.',
        'DJANGO_SECRET_KEY=',
        'ALLOWED_HOSTS=localhost',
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
export function djangoRestNeeds(plan: HttpPlan): string[] {
  const pkg = layerPackage(plan)
  return lines(
    `Dependencies: \`djangorestframework\`${plan.settings.auth === 'jwt' ? ' and `pyjwt`' : ''}; for the tests, \`pytest-django\`.`,
    `\`path("", include("${pkg}.urls"))\` in your root URLs, without a prefix; and \`handler404 = "${pkg}.errors.not_found"\`.`,
    `\`${pkg}.guard.HttpGuard\` first in \`MIDDLEWARE\`, and these REST framework settings: \`${restSettings(plan, pkg).join(' ').replace(/\s+/g, ' ')}\`.`,
    `Build each controller in \`${pathOf(pkg, 'dependencies')}\`, where the code says \`TODO\`.`,
    plan.settings.auth === 'apiKey' && 'The accepted keys in the environment variable `API_KEYS`.',
    plan.settings.auth === 'jwt' && 'The secret of the tokens in `JWT_SECRET` (and `JWT_AUDIENCE`, `JWT_ISSUER` when you use them).',
  )
}

/** Writes the Django REST framework HTTP layer of a plan. */
export function writeDjangoRest(plan: HttpPlan): GeneratedFile[] {
  const pkg = layerPackage(plan)
  const written = plan.resources.filter((resource) => writtenEndpoints(resource.endpoints).length > 0)
  const security = securityFile(plan, pkg)
  const files: GeneratedFile[] = [
    { path: pathOf(pkg, '__init__'), content: fileText(['"""The HTTP layer of the controllers, written by Controller2API."""']) },
    urlsFile(plan, pkg),
    ...written.map((resource) => viewsFile(resource, plan, pkg)),
    bodyFileOf(plan, pkg),
    dependenciesFile(plan, pkg),
    errorsFile(plan, pkg),
    guardFile(pkg),
    ...(security ? [security] : []),
    { path: 'tests/__init__.py', content: '' },
    ...written.map((resource) => testFile(resource, plan, pkg)),
  ]
  if (!plan.settings.hasApp) files.push(...applicationFiles(plan, pkg))
  return files
}
