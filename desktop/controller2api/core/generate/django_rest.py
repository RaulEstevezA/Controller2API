"""The HTTP layer in Django REST framework (Django 5.2+): an `api` package with one view per path that calls the
controller and answers (decision 14), serializers that check each body with unknown fields rejected, every error
answered as a problem detail by DRF's exception handler, a middleware with the body limit and the security headers,
an authentication class (an API key, or a JWT with PyJWT) with a permission that reads who may call each method, and
pytest tests over a fake controller (decision 26). The controllers are given to the views by `api/dependencies.py`,
which the user fills in. Without an application, a minimal Django project is written too (decision 21)
(web: core/generate/djangoRest.ts)."""

from __future__ import annotations

import functools
import re

from .fastapi import docstring, fake_answer, input_imports, layer_package, path_of, provider_of, py, py_value
from .samples import (
    ANSWERS,
    ERROR_ANSWERS,
    MAX_BODY_BYTES,
    TEST_API_KEY,
    TEST_JWT_SECRET,
    body_fields,
    broken_field,
    page_check,
    pascal,
    sample_body,
    sample_url,
    snake,
    upper_first,
    written_endpoints,
)
from .text import file_text, js_number, lines

_FIELDS = {
    "string": "serializers.CharField(allow_blank=True, trim_whitespace=False",
    "integer": "serializers.IntegerField(",
    "number": "serializers.FloatField(",
    "decimal": "serializers.DecimalField(max_digits=None, decimal_places=None",
    "boolean": "serializers.BooleanField(",
    "date": "serializers.DateField(",
    "datetime": "serializers.DateTimeField(",
    "uuid": "serializers.UUIDField(",
    "array": "serializers.ListField(",
    "object": "serializers.DictField(",
}


def _serializer_field(field: dict, with_rules: bool) -> str:
    """A serializer field of a kind; optional ones may be left out or be null."""
    start = _FIELDS[field["kind"]] if field["kind"] else "serializers.JSONField("
    rules = (field.get("rules") or {}) if with_rules else {}
    numeric = field["kind"] in ("integer", "number", "decimal")
    options = ", ".join(
        lines(
            field["optional"] and "required=False, allow_null=True",
            rules.get("minLength") is not None and not numeric and f"min_length={js_number(rules.get('minLength'))}",
            rules.get("maxLength") is not None and not numeric and f"max_length={js_number(rules.get('maxLength'))}",
            rules.get("minimum") is not None and numeric and f"min_value={js_number(rules.get('minimum'))}",
            rules.get("maximum") is not None and numeric and f"max_value={js_number(rules.get('maximum'))}",
            bool(rules.get("email")) and "validators=[EMAIL_RULE]",
        )
    )
    if start.endswith("("):
        return f"{start}{options})"
    return f"{start}{', ' + options if options else ''})"


def _converter(kind: str | None) -> str:
    """The Django path converter of a value of the path, by its kind."""
    return "int" if kind == "integer" else "uuid" if kind == "uuid" else "str"


def _views_of(resource: dict) -> list[dict]:
    """The endpoints of a resource grouped by path: one view answers all the methods of a path."""
    groups: dict[str, list[dict]] = {}
    for endpoint in written_endpoints(resource["endpoints"]):
        groups.setdefault(endpoint["fullPath"], []).append(endpoint)
    return [
        {"path": path, "name": f"{pascal(endpoints[0]['name'])}View", "endpoints": endpoints}
        for path, endpoints in groups.items()
    ]


def _serializer_name(endpoint: dict) -> str:
    return f"{upper_first(endpoint['name'])}Body"


def _views_module(resource: dict) -> str:
    return f"{snake(resource['resource'])}_views"


def _view_method(endpoint: dict, resource: dict, plan: dict) -> list:
    path = [value for value in endpoint["arguments"] if value["in"] == "path"]
    call: list[str] = []
    body = endpoint["body"]
    for value in endpoint["arguments"]:
        if value["in"] == "path":
            call.append(value["name"])
        elif value["in"] == "query" and value.get("page"):
            page = value["page"]
            maximum = "" if page["maximum"] is None else f", {page['maximum']}"
            call.append(f"page_query(request, {py(value['name'])}, {page['fallback']}, {page['minimum']}{maximum})")
        elif value["in"] == "query":
            call.append(
                f"request.query_params.get({py(value['name'])})"
                if value["optional"]
                else f"required_query(request, {py(value['name'])}{', int' if value['kind'] == 'integer' else ''})"
            )
        elif body and "type" in body:
            type_ = body["type"]
            call.append(f"{type_}(**body)" if any(item["name"] == type_ for item in plan["types"]) else "body")
        else:
            call.append(f"body[{py(value['name'])}]")
    invoke = f"{provider_of(resource)}().{endpoint['operation']}({', '.join(call)})"
    arguments = "".join(
        f", {value['name']}: {'int' if _converter(value['kind']) == 'int' else 'str'}" for value in path
    )
    return [
        "",
        f"    def {endpoint['method'].lower()}(self, request: Request{arguments}) -> Response:",
        *docstring(f"{endpoint['summary']}. Calls {resource['controller']}.{endpoint['operation']}.", "        "),
        endpoint["ownership"]
        and "        # TODO(security): check that what the key in the path names belongs to the caller; it depends on your business, so the code cannot say it.",
        bool(body) and f"        body = checked({_serializer_name(endpoint)}, request.data)",
        f"        return Response(as_json(dependencies.{invoke}), status={endpoint['status']})"
        if endpoint["response"]
        else [f"        dependencies.{invoke}", f"        return Response(status={endpoint['status']})"],
    ]


def _views_file(resource: dict, plan: dict, pkg: str) -> dict:
    views = _views_of(resource)
    endpoints = written_endpoints(resource["endpoints"])
    auth = plan["settings"]["auth"] != "none"
    known = {type_["name"] for type_ in plan["types"]}
    body_types = [
        endpoint["body"]["type"]
        for endpoint in endpoints
        if endpoint["body"] and "type" in endpoint["body"] and endpoint["body"]["type"] in known
    ]
    serializers = [
        [
            "",
            "",
            f"class {_serializer_name(endpoint)}(ClosedSerializer):",
            *docstring(
                f"The body of {snake(endpoint['name'])}: each field in its kind{', and no other' if plan['settings']['validation'] != 'none' else ''}.",
                "    ",
            ),
            "",
            not body_fields(endpoint, plan) and "    pass",
            [
                f"    {field['name']} = {_serializer_field(field, plan['settings']['validation'] == 'rules')}"
                for field in body_fields(endpoint, plan)
            ],
        ]
        for endpoint in endpoints
        if endpoint["body"]
    ]
    code = "\n".join(
        lines(*[_view_method(endpoint, resource, plan) for view in views for endpoint in view["endpoints"]])
    )
    imported = ", ".join(
        lines(
            "as_json",
            bool(serializers) and "checked",
            bool(serializers) and "ClosedSerializer",
            "EMAIL_RULE" in "\n".join(lines(*serializers)) and "EMAIL_RULE",
            "required_query(" in code and "required_query",
            "page_query(" in code and "page_query",
        )
    )

    def access(endpoint: dict) -> str:
        return f"{py(endpoint['method'])}: ({py(endpoint['access'])}, [{', '.join(py(role) for role in endpoint['roles'])}])"

    return {
        "path": path_of(pkg, _views_module(resource)),
        "content": file_text(
            [
                *docstring(
                    f"HTTP views of {resource['resource']}: each one takes the request, calls {resource['controller']} and answers.\n\nWritten by Controller2API; {resource['controller']} itself knows nothing of HTTP."
                ),
                "",
                bool(serializers) and "from rest_framework import serializers",
                "from rest_framework.request import Request",
                "from rest_framework.response import Response",
                "from rest_framework.views import APIView",
                "",
                bool(body_types) and input_imports(plan, body_types),
                bool(body_types) and "",
                "from . import dependencies",
                f"from .body import {imported}",
                auth and "from .security import EndpointAccess",
                serializers,
                [
                    [
                        "",
                        "",
                        f"class {view['name']}(APIView):",
                        *docstring(
                            f"{view['path']}: {', '.join(endpoint['method'] for endpoint in view['endpoints'])}.",
                            "    ",
                        ),
                        "",
                        auth
                        and [
                            "    permission_classes = [EndpointAccess]",
                            f"    access = {{{', '.join(access(endpoint) for endpoint in view['endpoints'])}}}",
                        ],
                        not auth and "    permission_classes = []",
                        [_view_method(endpoint, resource, plan) for endpoint in view["endpoints"]],
                    ]
                    for view in views
                ],
            ]
        ),
    }


def _body_file(plan: dict, pkg: str) -> dict:
    closed = plan["settings"]["validation"] != "none"
    return {
        "path": path_of(pkg, "body"),
        "content": file_text(
            [
                *docstring(
                    "What the views read and answer: a body checked by its serializer, a value of the query, and an answer as JSON."
                ),
                "",
                "import dataclasses",
                "from typing import Any",
                "",
                "from rest_framework import serializers",
                "from django.core.validators import RegexValidator",
                "from rest_framework.exceptions import APIException, ParseError, ValidationError",
                "from rest_framework.request import Request",
                "",
                "# The error codes of the rules of a DTO (lengths, range, e-mail): when only they fail, the answer is 422",
                'RULE_CODES = {"min_length", "max_length", "min_value", "max_value", "email"}',
                "",
                "# A simple shape of an e-mail address: something, an at sign, a domain with a dot",
                'EMAIL_RULE = RegexValidator(r"^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", message="Not an e-mail address", code="email")',
                "",
                "",
                "class RuleBroken(APIException):",
                '    """Values that break a rule of the body\'s type: answered as 422."""',
                "",
                "    status_code = 422",
                f"    default_detail = {py(ANSWERS['rule']['detail'])}",
                "",
                "",
                "def codes_of(errors: Any) -> set[str]:",
                '    """Every error code in the errors of a serializer."""',
                "    if isinstance(errors, dict):",
                "        return set().union(*(codes_of(item) for item in errors.values()))",
                "    if isinstance(errors, list):",
                "        return set().union(*(codes_of(item) for item in errors))",
                '    return {getattr(errors, "code", "invalid")}',
                "",
                "",
                "class ClosedSerializer(serializers.Serializer):",
                *docstring(
                    "A serializer that rejects the fields it does not have (no mass assignment)."
                    if closed
                    else "A serializer that keeps only the fields it has.",
                    "    ",
                ),
                "",
                "    def to_internal_value(self, data: Any) -> Any:",
                closed
                and [
                    "        if isinstance(data, dict):",
                    "            unknown = sorted(set(data) - set(self.fields))",
                    "            if unknown:",
                    '                raise ValidationError({name: ["Unknown field"] for name in unknown})',
                ],
                "        return super().to_internal_value(data)",
                "",
                "",
                "def checked(serializer: type[serializers.Serializer], data: Any) -> dict[str, Any]:",
                '    """The body, checked by its serializer; 400 when it does not fit."""',
                "    if not isinstance(data, dict):",
                '        raise ParseError("The body must be a JSON object")',
                "    reader = serializer(data=data)",
                "    if not reader.is_valid():",
                "        codes = codes_of(reader.errors)",
                "        if codes and codes <= RULE_CODES:",
                "            raise RuleBroken()",
                "        raise ValidationError(reader.errors)",
                "    return dict(reader.validated_data)",
                "",
                "",
                "def required_query(request: Request, name: str, kind: type = str) -> Any:",
                '    """A value of the query that must be there; 400 when it is missing or not of its kind."""',
                "    value = request.query_params.get(name)",
                "    if value is None:",
                '        raise ParseError(f"Missing query value: {name}")',
                "    try:",
                "        return kind(value)",
                "    except ValueError as error:",
                '        raise ParseError(f"Wrong query value: {name}") from error',
                "",
                "",
                "def page_query(request: Request, name: str, fallback: int, minimum: int, maximum: int | None = None) -> int:",
                '    """A value that pages a list: the fallback when it is left out, and never past its limits."""',
                "    text = request.query_params.get(name)",
                "    if text is None:",
                "        return fallback",
                "    try:",
                "        value = int(text)",
                "    except ValueError as error:",
                '        raise ParseError(f"Wrong query value: {name}") from error',
                "    return max(value, minimum) if maximum is None else min(max(value, minimum), maximum)",
                "",
                "",
                "def as_json(value: Any) -> Any:",
                '    """What the controller returned, as JSON can hold it: dataclasses and objects become their fields."""',
                "    if dataclasses.is_dataclass(value) and not isinstance(value, type):",
                "        return as_json(dataclasses.asdict(value))",
                "    if isinstance(value, dict):",
                "        return {key: as_json(item) for key, item in value.items()}",
                "    if isinstance(value, (list, tuple, set)):",
                "        return [as_json(item) for item in value]",
                '    if hasattr(value, "model_dump"):',
                '        return value.model_dump(mode="json")',
                '    if hasattr(value, "__dict__") and not isinstance(value, type):',
                '        return {key: as_json(item) for key, item in vars(value).items() if not key.startswith("_")}',
                "    return value",
            ]
        ),
    }


def _errors_file(plan: dict, pkg: str) -> dict:
    titles = ", ".join(
        f"{code}: {py(ANSWERS[name]['title'])}"
        for code, name in [
            (400, "badRequest"),
            (401, "unauthorized"),
            (403, "forbidden"),
            (404, "notFound"),
            (405, "method"),
            (413, "tooLarge"),
            (422, "rule"),
        ]
    )
    return {
        "path": path_of(pkg, "errors"),
        "content": file_text(
            [
                *docstring(
                    "Every error of the API as a problem detail (RFC 9457), with the status openapi.json describes. The domain\nerrors of the controllers become 404, 409 and 422; anything unexpected is logged and answered without internal\ndetails. It is DRF's EXCEPTION_HANDLER, and Django's handler404 and handler500."
                ),
                "",
                "import logging",
                "from typing import Any",
                "",
                "from django.http import HttpRequest, JsonResponse",
                "from rest_framework import exceptions",
                "",
                input_imports(plan, [error["name"] for error in plan["errors"]]),
                "",
                "LOG = logging.getLogger(__name__)",
                "",
                f"TITLES = {{{titles}}}",
                "",
                "",
                "def problem(status: int, title: str, detail: str) -> JsonResponse:",
                '    """A problem detail answer."""',
                '    return JsonResponse({"title": title, "status": status, "detail": detail}, status=status, content_type="application/problem+json")',
                "",
                "",
                "def exception_handler(error: Exception, context: dict[str, Any]) -> JsonResponse:",
                '    """Answers an error of a view."""',
                [
                    [
                        f"    if isinstance(error, {error['name']}):",
                        f"        return problem({ERROR_ANSWERS[error['kind']]['code']}, {py(ERROR_ANSWERS[error['kind']]['title'])}, str(error))",
                    ]
                    for error in plan["errors"]
                ],
                [
                    f"    # TODO: the controllers raise {error['name']}, but the input does not say its module. Import it and answer it with {ERROR_ANSWERS[error['kind']]['code']}."
                    for error in plan["unplacedErrors"]
                ],
                "    if isinstance(error, exceptions.ValidationError):",
                f"        return problem(400, {py(ANSWERS['badRequest']['title'])}, {py(ANSWERS['badRequest']['detail'])})",
                "    if isinstance(error, (exceptions.NotAuthenticated, exceptions.AuthenticationFailed)):",
                f"        return problem(401, {py(ANSWERS['unauthorized']['title'])}, {py(ANSWERS['unauthorized']['detail'])})",
                "    if isinstance(error, exceptions.APIException):",
                "        status = error.status_code",
                '        return problem(status, TITLES.get(status, "The request cannot be answered"), str(error.detail))',
                '    LOG.error("Unexpected error", exc_info=error)',
                f"    return problem(500, {py(ANSWERS['unexpected']['title'])}, {py(ANSWERS['unexpected']['detail'])})",
                "",
                "",
                "def not_found(request: HttpRequest, exception: Exception | None = None) -> JsonResponse:",
                '    """An address the API does not have."""',
                f"    return problem(404, {py(ANSWERS['notFound']['title'])}, {py(ANSWERS['notFound']['detail'])})",
                "",
                "",
                "def server_error(request: HttpRequest) -> JsonResponse:",
                '    """An error outside the views."""',
                f"    return problem(500, {py(ANSWERS['unexpected']['title'])}, {py(ANSWERS['unexpected']['detail'])})",
            ]
        ),
    }


def _guard_file(pkg: str) -> dict:
    return {
        "path": path_of(pkg, "guard"),
        "content": file_text(
            [
                *docstring(
                    "Guards every request: refuses a body larger than MAX_BODY_BYTES with 413 and sets the security headers of an\nAPI (no sniffing, no framing, no caching, no referrer). Add it first in MIDDLEWARE."
                ),
                "",
                "from collections.abc import Callable",
                "",
                "from django.http import HttpRequest, HttpResponse",
                "",
                "from .errors import problem",
                "",
                f"MAX_BODY_BYTES = {MAX_BODY_BYTES}",
                "",
                "",
                "class HttpGuard:",
                '    """Django middleware: the body limit and the security headers."""',
                "",
                "    def __init__(self, get_response: Callable[[HttpRequest], HttpResponse]) -> None:",
                "        self.get_response = get_response",
                "",
                "    def __call__(self, request: HttpRequest) -> HttpResponse:",
                '        length = request.headers.get("Content-Length", "")',
                "        if length.isdigit() and int(length) > MAX_BODY_BYTES:",
                f"            response: HttpResponse = problem(413, {py(ANSWERS['tooLarge']['title'])}, {py(ANSWERS['tooLarge']['detail'])})",
                "        else:",
                "            response = self.get_response(request)",
                '        response["X-Content-Type-Options"] = "nosniff"',
                '        response["X-Frame-Options"] = "DENY"',
                '        response["Cache-Control"] = "no-store"',
                '        response["Referrer-Policy"] = "no-referrer"',
                "        return response",
            ]
        ),
    }


def _security_file(plan: dict, pkg: str) -> dict | None:
    auth = plan["settings"]["auth"]
    if auth == "none":
        return None
    return {
        "path": path_of(pkg, "security"),
        "content": file_text(
            [
                *docstring(
                    "API key authentication: a request with one of the keys in API_KEYS (header X-API-Key) is authenticated.\nWithout API_KEYS, no request is. Keys are compared in constant time. EndpointAccess reads who may call each\nmethod of a view from its `access`."
                    if auth == "apiKey"
                    else 'Bearer token authentication. Tokens are issued by your identity provider; this API only verifies them with\nJWT_SECRET (and JWT_AUDIENCE / JWT_ISSUER when set), requires an expiry and reads the roles from the "roles"\nclaim. Without JWT_SECRET, every token is rejected. EndpointAccess reads who may call each method of a view\nfrom its `access`.'
                ),
                "",
                auth == "apiKey" and "import hmac",
                "import os",
                "from typing import Any",
                "",
                auth == "jwt" and "import jwt",
                "from rest_framework.authentication import BaseAuthentication",
                "from rest_framework.permissions import BasePermission",
                "from rest_framework.request import Request",
                "",
                "",
                "class Caller:",
                '    """Who calls, once authenticated: the roles their credentials carry."""',
                "",
                "    is_authenticated = True",
                "",
                "    def __init__(self, roles: list[str]) -> None:",
                "        self.roles = roles",
                "",
                "",
                f"class {'ApiKeyAuthentication' if auth == 'apiKey' else 'JwtAuthentication'}(BaseAuthentication):",
                '    """The caller of a request with valid credentials; none otherwise."""',
                "",
                "    def authenticate(self, request: Request) -> tuple[Caller, Any] | None:",
                [
                    '        key = request.headers.get("X-API-Key", "")',
                    '        keys = [item.strip() for item in os.environ.get("API_KEYS", "").split(",") if item.strip()]',
                    "        if key and any(hmac.compare_digest(key.encode(), valid.encode()) for valid in keys):",
                    "            # An API key carries no roles: an endpoint for some roles takes any valid key",
                    "            return Caller([]), key",
                    "        return None",
                ]
                if auth == "apiKey"
                else [
                    '        header = request.headers.get("Authorization", "")',
                    '        secret = os.environ.get("JWT_SECRET", "")',
                    '        if not secret or not header.startswith("Bearer "):',
                    "            return None",
                    '        audience = os.environ.get("JWT_AUDIENCE") or None',
                    '        issuer = os.environ.get("JWT_ISSUER") or None',
                    "        try:",
                    "            claims = jwt.decode(",
                    '                header.removeprefix("Bearer "),',
                    "                secret,",
                    '                algorithms=["HS256"],',
                    "                audience=audience,",
                    "                issuer=issuer,",
                    '                options={"require": ["exp"], "verify_aud": audience is not None},',
                    "            )",
                    "        except jwt.PyJWTError:",
                    "            return None",
                    '        roles = claims.get("roles", [])',
                    "        return Caller(roles if isinstance(roles, list) else []), claims",
                ],
                "",
                "    def authenticate_header(self, request: Request) -> str:",
                f"        return {'"ApiKey"' if auth == 'apiKey' else '"Bearer"'}",
                "",
                "",
                "class EndpointAccess(BasePermission):",
                '    """Who may call a method of a view, as its `access` says: anyone, any caller, or callers with a role."""',
                "",
                "    def has_permission(self, request: Request, view: Any) -> bool:",
                '        level, roles = view.access.get(request.method, ("authenticated", []))',
                '        if level == "public":',
                "            return True",
                "        caller = request.user",
                "        if not isinstance(caller, Caller):",
                "            return False",
                '        return level != "roles" or bool(set(roles) & set(caller.roles))'
                if auth == "jwt"
                else "        return True",
            ]
        ),
    }


def _literal_first(a: str, b: str) -> int:
    """Django tries the routes in order, so `loans/lend-book` must come before `loans/<loan_id>`. Each path is
    compared as the sequence of its parts, a fixed part (0) before a parameter (1); equal sequences keep their order."""

    def shape(path: str) -> list[int]:
        return [1 if part.startswith("{") else 0 for part in path.split("/")]

    left, right = shape(a), shape(b)
    for index in range(min(len(left), len(right))):
        if left[index] != right[index]:
            return left[index] - right[index]
    return len(left) - len(right)


def _urls_file(plan: dict, pkg: str) -> dict:
    written = [resource for resource in plan["resources"] if written_endpoints(resource["endpoints"])]

    def route(path: str, endpoints: list[dict]) -> str:
        values = [value for value in endpoints[0]["arguments"] if value["in"] == "path"]

        def replace(match: re.Match) -> str:
            name = match.group(1)
            found = next((value for value in values if value["name"] == name), None)
            return f"<{_converter(found['kind'] if found else None)}:{name}>"

        return re.sub(r"\{([^}]+)\}", replace, path[1:])

    views = [(resource, view) for resource in written for view in _views_of(resource)]
    views.sort(key=functools.cmp_to_key(lambda a, b: _literal_first(a[1]["path"], b[1]["path"])))
    return {
        "path": path_of(pkg, "urls"),
        "content": file_text(
            [
                *docstring(
                    "The routes of the HTTP layer, written by Controller2API: include them without a prefix, as openapi.json describes them."
                ),
                "",
                "from django.urls import path",
                "",
                [f"from . import {_views_module(resource)}" for resource in written],
                "",
                "urlpatterns = [",
                [
                    f"    path({py(route(view['path'], view['endpoints']))}, {_views_module(resource)}.{view['name']}.as_view()),"
                    for resource, view in views
                ],
                "]",
            ]
        ),
    }


def _rest_settings(plan: dict, pkg: str) -> list[str]:
    """The REST framework settings the layer needs."""
    auth = plan["settings"]["auth"]
    authentication = (
        ""
        if auth == "none"
        else f'"{pkg}.security.{"ApiKeyAuthentication" if auth == "apiKey" else "JwtAuthentication"}"'
    )
    return [
        "REST_FRAMEWORK = {",
        f'    "EXCEPTION_HANDLER": "{pkg}.errors.exception_handler",',
        f'    "DEFAULT_AUTHENTICATION_CLASSES": [{authentication}],',
        '    "DEFAULT_PERMISSION_CLASSES": [],',
        '    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],',
        '    "DEFAULT_PARSER_CLASSES": ["rest_framework.parsers.JSONParser"],',
        '    "UNAUTHENTICATED_USER": None,',
        "}",
    ]


_TOO_LARGE = "'\"' + \"a\" * MAX_BODY_BYTES + '\"'"
_EXPIRED = '{"Authorization": f"Bearer {token(*ROLES, expires_in=-60)}"}'
_OTHER_SECRET = """{"Authorization": f"Bearer {token(*ROLES, secret='another-secret-with-at-least-32-bytes')}"}"""
_OTHER_ROLE = """{"Authorization": f"Bearer {token('someone-else')}"}"""


def _test_file(resource: dict, plan: dict, pkg: str) -> dict:
    auth = plan["settings"]["auth"]
    validation = plan["settings"]["validation"]
    endpoints = written_endpoints(resource["endpoints"])
    tests: list = []

    def send(endpoint: dict, headers: str, body: str | None) -> str:
        sent = f', {body}, content_type="application/json"' if body else ""
        return f"client.generic({py(endpoint['method'])}, {py(sample_url(endpoint))}{sent}{f', headers={headers}' if headers else ''})"

    def as_json(value) -> str:
        return f"json.dumps({py_value(value)})"

    for endpoint in endpoints:
        name = snake(endpoint["name"])
        body = as_json(sample_body(endpoint, plan)) if endpoint["body"] else None
        credentials = "" if endpoint["access"] == "public" else "credentials()"
        fake = f"fake.{endpoint['operation']}"
        tests += [
            "",
            "",
            f"def test_{name}_answers_{endpoint['status']}(client: APIClient, fake: MagicMock) -> None:",
            f"    {fake}.return_value = {fake_answer(endpoint, plan)}",
            f"    response = {send(endpoint, credentials, body)}",
            f"    assert response.status_code == {endpoint['status']}",
            f"    assert {fake}.called",
        ]
        page = page_check(endpoint)
        if page:
            headers = f", headers={credentials}" if credentials else ""
            tests += [
                "",
                "",
                f"def test_{name}_keeps_a_page_within_its_limits(client: APIClient, fake: MagicMock) -> None:",
                f"    {fake}.return_value = {fake_answer(endpoint, plan)}",
                f"    response = client.generic({py(endpoint['method'])}, {py(page['url'])}{headers})",
                f"    assert response.status_code == {endpoint['status']}",
                f"    {fake}.assert_called_once_with({', '.join(str(item) for item in page['expected'])})",
            ]
        for error in [item for item in plan["errors"] if item["kind"] in endpoint["errors"]]:
            code = ERROR_ANSWERS[error["kind"]]["code"]
            tests += [
                "",
                "",
                f"def test_{name}_answers_{code}_on_{snake(error['name'])}(client: APIClient, fake: MagicMock) -> None:",
                f"    {fake}.side_effect = {error['name']}.__new__({error['name']})",
                f"    response = {send(endpoint, credentials, body)}",
                f"    assert response.status_code == {code}",
                '    assert response["Content-Type"] == "application/problem+json"',
            ]
        if endpoint["body"] and validation != "none":
            tests += [
                "",
                "",
                f"def test_{name}_rejects_an_unknown_field(client: APIClient, fake: MagicMock) -> None:",
                f"    response = {send(endpoint, credentials, as_json({**sample_body(endpoint, plan), 'unknownField': True}))}",
                "    assert response.status_code == 400",
                f"    assert not {fake}.called",
            ]
        broken = broken_field(endpoint, plan) if validation == "rules" else None
        if broken:
            tests += [
                "",
                "",
                f"def test_{name}_rejects_a_value_that_breaks_a_rule(client: APIClient, fake: MagicMock) -> None:",
                f"    response = {send(endpoint, credentials, as_json({**sample_body(endpoint, plan), broken['name']: broken['value']}))}",
                "    assert response.status_code == 422",
                f"    assert not {fake}.called",
            ]
        if endpoint["body"]:
            tests += [
                "",
                "",
                f"def test_{name}_rejects_malformed_json(client: APIClient, fake: MagicMock) -> None:",
                f"    response = {send(endpoint, credentials, py('{"unclosed": '))}",
                "    assert response.status_code == 400",
                "",
                "",
                f"def test_{name}_rejects_a_too_large_body(client: APIClient, fake: MagicMock) -> None:",
                f"    response = {send(endpoint, credentials, _TOO_LARGE)}",
                "    assert response.status_code == 413",
            ]
        if endpoint["access"] != "public":
            tests += [
                "",
                "",
                f"def test_{name}_needs_credentials(client: APIClient, fake: MagicMock) -> None:",
                f"    response = {send(endpoint, '', body)}",
                "    assert response.status_code == 401",
                f"    assert not {fake}.called",
            ]
        if endpoint["access"] != "public" and auth == "apiKey":
            tests += [
                "",
                "",
                f"def test_{name}_rejects_a_wrong_key(client: APIClient, fake: MagicMock) -> None:",
                f"    response = {send(endpoint, '{"X-API-Key": "wrong-key"}', body)}",
                "    assert response.status_code == 401",
            ]
        if endpoint["access"] != "public" and auth == "jwt":
            tests += [
                "",
                "",
                f"def test_{name}_rejects_an_expired_token(client: APIClient, fake: MagicMock) -> None:",
                f"    response = {send(endpoint, _EXPIRED, body)}",
                "    assert response.status_code == 401",
                "",
                "",
                f"def test_{name}_rejects_a_token_signed_with_another_secret(client: APIClient, fake: MagicMock) -> None:",
                f"    response = {send(endpoint, _OTHER_SECRET, body)}",
                "    assert response.status_code == 401",
            ]
        if endpoint["access"] == "roles" and auth == "jwt":
            tests += [
                "",
                "",
                f"def test_{name}_needs_its_role(client: APIClient, fake: MagicMock) -> None:",
                f"    response = {send(endpoint, _OTHER_ROLE, body)}",
                "    assert response.status_code == 403",
                f"    assert not {fake}.called",
            ]
    if endpoints:
        first = endpoints[0]
        tests += [
            "",
            "",
            "def test_an_unexpected_error_hides_its_details(client: APIClient, fake: MagicMock) -> None:",
            f'    fake.{first["operation"]}.side_effect = RuntimeError("internal detail")',
            f"    response = {send(first, '' if first['access'] == 'public' else 'credentials()', as_json(sample_body(first, plan)) if first['body'] else None)}",
            "    assert response.status_code == 500",
            '    assert b"internal detail" not in response.content',
            '    assert response["X-Content-Type-Options"] == "nosniff"',
        ]
    roles = list(dict.fromkeys(role for endpoint in endpoints for role in endpoint["roles"]))
    code = "\n".join(lines(*tests))
    return {
        "path": f"tests/test_{_views_module(resource)}.py",
        "content": file_text(
            [
                *docstring(
                    f"Tests of the views of {resource['resource']} over a fake {resource['controller']}: each status, each domain error, the\nbody checks and who may call them. Written by Controller2API."
                ),
                "",
                "import json",
                auth == "jwt" and "import time",
                "from unittest.mock import MagicMock",
                "",
                auth == "jwt" and "import jwt",
                "import pytest",
                "from rest_framework.test import APIClient",
                "",
                input_imports(
                    plan,
                    [
                        resource["controller"],
                        *[error["name"] for error in plan["errors"] if f"{error['name']}.__new__" in code],
                    ],
                ),
                "",
                f"from {pkg} import dependencies",
                "MAX_BODY_BYTES" in code and f"from {pkg}.guard import MAX_BODY_BYTES",
                "",
                f'pytestmark = pytest.mark.urls("{pkg}.urls")',
                "",
                auth == "apiKey" and f"API_KEY = {py(TEST_API_KEY)}",
                auth == "jwt"
                and [
                    f"SECRET = {py(TEST_JWT_SECRET)}",
                    f"ROLES = ({', '.join(py(role) for role in roles)}{',' if len(roles) == 1 else ''})",
                ],
                auth == "jwt"
                and [
                    "",
                    "",
                    "def token(*roles: str, expires_in: int = 60, secret: str = SECRET) -> str:",
                    '    """A token signed with the tests\' secret, with these roles."""',
                    '    claims = {"sub": "test", "exp": int(time.time()) + expires_in, "roles": list(roles)}',
                    '    return jwt.encode(claims, secret, algorithm="HS256")',
                ],
                auth != "none"
                and [
                    "",
                    "",
                    "def credentials() -> dict[str, str]:",
                    '    """The headers of a caller that may call every route here."""',
                    '    return {"X-API-Key": API_KEY}'
                    if auth == "apiKey"
                    else '    return {"Authorization": f"Bearer {token(*ROLES)}"}',
                ],
                "",
                "",
                "@pytest.fixture",
                "def fake(monkeypatch: pytest.MonkeyPatch) -> MagicMock:",
                f'    """A fake {resource["controller"]} the views get instead of the real one: each test says what it returns or raises."""',
                f"    controller = MagicMock(spec={resource['controller']})",
                f"    monkeypatch.setattr(dependencies, {py(provider_of(resource))}, lambda: controller)",
                auth == "apiKey" and '    monkeypatch.setenv("API_KEYS", API_KEY)',
                auth == "jwt"
                and [
                    '    monkeypatch.setenv("JWT_SECRET", SECRET)',
                    '    monkeypatch.delenv("JWT_AUDIENCE", raising=False)',
                    '    monkeypatch.delenv("JWT_ISSUER", raising=False)',
                ],
                "    return controller",
                "",
                "",
                "@pytest.fixture",
                "def client() -> APIClient:",
                "    return APIClient()",
                tests,
            ]
        ),
    }


def _dependencies_file(plan: dict, pkg: str) -> dict:
    def built_with(resource: dict) -> str:
        dependencies = resource["dependencies"]
        if not dependencies:
            return "nothing"
        return ", ".join(f"{dependency['name']}: {dependency['type'] or 'Any'}" for dependency in dependencies)

    return {
        "path": path_of(pkg, "dependencies"),
        "content": file_text(
            [
                *docstring(
                    "The controllers the views call, one function each; the tests replace them with fakes.\n\nTODO: build each controller from your application, with what its constructor takes."
                ),
                "",
                input_imports(plan, [resource["controller"] for resource in plan["resources"]]),
                [
                    [
                        "",
                        "",
                        f"def {provider_of(resource)}() -> {resource['controller']}:",
                        *docstring(f"{resource['controller']}, built with {built_with(resource)}.", "    "),
                        f"    # TODO: return {resource['controller']}({', '.join(f'{dependency["name"]}=...' for dependency in resource['dependencies'])}) from your application.",
                        f"    raise NotImplementedError({py(f'Build {resource["controller"]} in {path_of(pkg, "dependencies")}')})",
                    ]
                    for resource in plan["resources"]
                ],
            ]
        ),
    }


def _application_files(plan: dict, pkg: str) -> list[dict]:
    auth = plan["settings"]["auth"]
    return [
        {"path": "config/__init__.py", "content": ""},
        {
            "path": "config/settings.py",
            "content": file_text(
                [
                    *docstring(
                        "Settings of the minimal Django project around the HTTP layer, written by Controller2API. Every secret comes from\nthe environment; debugging is off."
                    ),
                    "",
                    "import os",
                    "",
                    'SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY", "")',
                    "DEBUG = False",
                    'ALLOWED_HOSTS = [host for host in os.environ.get("ALLOWED_HOSTS", "localhost").split(",") if host]',
                    "",
                    'INSTALLED_APPS = ["rest_framework"]',
                    f'MIDDLEWARE = ["{pkg}.guard.HttpGuard"]',
                    'ROOT_URLCONF = "config.urls"',
                    'WSGI_APPLICATION = "config.wsgi.application"',
                    "DATABASES: dict[str, dict[str, str]] = {}",
                    "USE_TZ = True",
                    f"DATA_UPLOAD_MAX_MEMORY_SIZE = {MAX_BODY_BYTES}",
                    "",
                    *_rest_settings(plan, pkg),
                ]
            ),
        },
        {
            "path": "config/urls.py",
            "content": file_text(
                [
                    '"""The routes of the project: the HTTP layer, without a prefix."""',
                    "",
                    "from django.urls import include, path",
                    "",
                    f'urlpatterns = [path("", include("{pkg}.urls"))]',
                    "",
                    f'handler404 = "{pkg}.errors.not_found"',
                    f'handler500 = "{pkg}.errors.server_error"',
                ]
            ),
        },
        {
            "path": "config/wsgi.py",
            "content": file_text(
                [
                    '"""The WSGI entry point: gunicorn config.wsgi."""',
                    "",
                    "import os",
                    "",
                    "from django.core.wsgi import get_wsgi_application",
                    "",
                    'os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")',
                    "application = get_wsgi_application()",
                ]
            ),
        },
        {
            "path": "manage.py",
            "content": file_text(
                [
                    '"""Django\'s command line for the project."""',
                    "",
                    "import os",
                    "import sys",
                    "",
                    'if __name__ == "__main__":',
                    '    os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")',
                    "    from django.core.management import execute_from_command_line",
                    "",
                    "    execute_from_command_line(sys.argv)",
                ]
            ),
        },
        {
            "path": "pytest.ini",
            "content": file_text(["[pytest]", "DJANGO_SETTINGS_MODULE = config.settings", "pythonpath = ."]),
        },
        {
            "path": "requirements.txt",
            "content": file_text(
                [
                    "django>=5.2,<7",
                    "djangorestframework>=3.16,<4",
                    "gunicorn>=23,<25",
                    auth == "jwt" and "pyjwt>=2.10,<3",
                ]
            ),
        },
        {
            "path": "requirements-dev.txt",
            "content": file_text(["-r requirements.txt", "pytest>=8,<10", "pytest-django>=4.11,<5"]),
        },
        {
            "path": ".env.example",
            "content": file_text(
                [
                    "# Environment of the API. Export these variables before running it. Never commit real values.",
                    "DJANGO_SECRET_KEY=",
                    "ALLOWED_HOSTS=localhost",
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
        {"path": ".gitignore", "content": file_text(["__pycache__/", ".venv/", ".env", ".pytest_cache/"])},
    ]


def django_rest_needs(plan: dict) -> list[str]:
    """What the user adds to their own application for the layer to work, when they have one."""
    pkg = layer_package(plan)
    auth = plan["settings"]["auth"]
    settings = re.sub(r"\s+", " ", " ".join(_rest_settings(plan, pkg)))
    return lines(
        f"Dependencies: `djangorestframework`{' and `pyjwt`' if auth == 'jwt' else ''}; for the tests, `pytest-django`.",
        f'`path("", include("{pkg}.urls"))` in your root URLs, without a prefix; and `handler404 = "{pkg}.errors.not_found"`.',
        f"`{pkg}.guard.HttpGuard` first in `MIDDLEWARE`, and these REST framework settings: `{settings}`.",
        f"Build each controller in `{path_of(pkg, 'dependencies')}`, where the code says `TODO`.",
        auth == "apiKey" and "The accepted keys in the environment variable `API_KEYS`.",
        auth == "jwt"
        and "The secret of the tokens in `JWT_SECRET` (and `JWT_AUDIENCE`, `JWT_ISSUER` when you use them).",
    )


def write_django_rest(plan: dict) -> list[dict]:
    """Writes the Django REST framework HTTP layer of a plan."""
    pkg = layer_package(plan)
    written = [resource for resource in plan["resources"] if written_endpoints(resource["endpoints"])]
    security = _security_file(plan, pkg)
    files = [
        {
            "path": path_of(pkg, "__init__"),
            "content": file_text(['"""The HTTP layer of the controllers, written by Controller2API."""']),
        },
        _urls_file(plan, pkg),
        *[_views_file(resource, plan, pkg) for resource in written],
        _body_file(plan, pkg),
        _dependencies_file(plan, pkg),
        _errors_file(plan, pkg),
        _guard_file(pkg),
        *([security] if security else []),
        {"path": "tests/__init__.py", "content": ""},
        *[_test_file(resource, plan, pkg) for resource in written],
    ]
    if not plan["settings"]["hasApp"]:
        files += _application_files(plan, pkg)
    return files
