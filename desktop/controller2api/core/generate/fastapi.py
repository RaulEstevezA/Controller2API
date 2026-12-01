"""The HTTP layer in FastAPI (Python 3.12): an `api` package with one router per controller that calls it and answers
(decision 14), pydantic models that check each body before the controller gets it, the domain errors as problem
details, an ASGI guard that limits the body and sets security headers, the authentication (an API key or a JWT with
PyJWT) and pytest tests over a fake controller (decision 26). The controllers are given to the routes by
`api/dependencies.py`, which the user fills in. Without an application, a minimal one is written too (decision 21)
(web: core/generate/fastapi.ts)."""

from __future__ import annotations

import re

from .samples import (
    ANSWERS,
    ERROR_ANSWERS,
    MAX_BODY_BYTES,
    TEST_API_KEY,
    TEST_JWT_SECRET,
    broken_field,
    page_check,
    sample_body,
    sample_url,
    snake,
    written_endpoints,
)
from .text import file_text, js_number, lines, sample_of, to_json

# Where a name of the input is imported from when neither the code nor the contract says its module
PYTHON_INPUT_MODULE = "controllers"

PY_TYPES = {
    "string": "str",
    "integer": "int",
    "number": "float",
    "decimal": "Decimal",
    "boolean": "bool",
    "date": "date",
    "datetime": "datetime",
    "uuid": "UUID",
    "array": "list[Any]",
    "object": "dict[str, Any]",
}


def py(text: str) -> str:
    """A Python string literal."""
    return to_json(text)


def py_value(value) -> str:
    """A Python literal of a JSON value (`true` → `True`)."""
    if value is None:
        return "None"
    if value is True:
        return "True"
    if value is False:
        return "False"
    if isinstance(value, str):
        return py(value)
    if isinstance(value, (int, float)):
        return js_number(value)
    if isinstance(value, list):
        return "[" + ", ".join(py_value(item) for item in value) + "]"
    return "{" + ", ".join(f"{py(key)}: {py_value(item)}" for key, item in value.items()) + "}"


def docstring(text: str, indent: str = "") -> list[str]:
    """A docstring; the text says its own blank lines."""
    first, *rest = text.split("\n")
    if not rest:
        return [f'{indent}"""{first}"""']
    return [f'{indent}"""{first}', *("" if line == "" else f"{indent}{line}" for line in rest), f'{indent}"""']


def _module_of(plan: dict, name: str) -> str:
    """The module a name is imported from: the code's, the contract's, else the input's module."""
    return plan["modules"].get(name) or PYTHON_INPUT_MODULE


def layer_package(plan: dict) -> str:
    """The package the layer goes in: next to the controllers' package (`app.controllers` → `app.api`), else `api`."""
    modules = [_module_of(plan, resource["controller"]).split(".") for resource in plan["resources"]]
    common: list[str] = []
    for index in range(min(len(module) for module in modules)):
        part = modules[0][index]
        if all(module[index] == part for module in modules):
            common.append(part)
        else:
            break
    # `controllers.book` and `controllers.loan` share `controllers`: the layer is its sibling
    if len(common) == len(modules[0]) and len(modules) == 1 and common:
        common.pop()
    if common:
        common.pop()
    return ".".join([*common, "api"])


def input_imports(plan: dict, names) -> list[str]:
    """`from x import A, B` lines for names of the input, grouped by module, with a TODO for the guessed ones."""
    by_module: dict[str, list[str]] = {}
    unsure: list[str] = []
    for name in dict.fromkeys(names):
        module = _module_of(plan, name)
        found = by_module.setdefault(module, [])
        if name not in found:
            found.append(name)
        if not plan["modules"].get(name):
            unsure.append(name)
    return lines(
        bool(unsure)
        and f"# TODO: the input does not say where {', '.join(unsure)} {'lives' if len(unsure) == 1 else 'live'}: imported from {PYTHON_INPUT_MODULE}; change it if not.",
        [f"from {module} import {', '.join(sorted(found))}" for module, found in sorted(by_module.items())],
    )


def path_of(pkg: str, name: str) -> str:
    return f"{pkg.replace('.', '/')}/{name}.py"


def _routes_module(resource: dict) -> str:
    """The name of a resource's routes module (`book_routes`)."""
    return f"{snake(resource['resource'])}_routes"


def provider_of(resource: dict) -> str:
    """The name of the function that gives a resource's controller."""
    return snake(resource["controller"])


def _body_model(endpoint: dict) -> str:
    """The model a body is read into: `BookBody` for a type, `LendBookBody` for values that travel together."""
    body = endpoint["body"]
    if body and "type" in body:
        return f"{body['type']}Body"
    return f"{endpoint['name'][0].upper()}{endpoint['name'][1:]}Body"


def _inner_name(type_: str | None) -> str | None:
    match = re.search(r"([A-Za-z_]\w*)\W*$", type_, re.ASCII) if type_ else None
    return match.group(1) if match else None


def _field_type(field: dict, plan: dict, checked: bool) -> str:
    """The Python type a field is checked as: a model of a type of the input, or its kind."""
    if not checked:
        return "Any"
    known = [type_["name"] for type_ in plan["types"]]
    inner = _inner_name(field["type"])
    if field["kind"] == "object" and inner and inner in known:
        type_ = f"{inner}Body"
    elif field["kind"] == "array" and inner and inner in known:
        type_ = f"list[{inner}Body]"
    else:
        type_ = PY_TYPES[field["kind"]] if field["kind"] else "Any"
    return f"{type_} | None" if field["optional"] and type_ != "Any" else type_


# A simple shape of an e-mail address: something, an at sign, a domain with a dot
EMAIL_PATTERN = r"^[^@\s]+@[^@\s]+\.[^@\s]+$"


def _field_constraints(field: dict) -> list[str]:
    """The arguments of pydantic's Field() that check a field's rules."""
    rules = field.get("rules")
    if not rules:
        return []
    return lines(
        rules.get("minLength") is not None and f"min_length={js_number(rules['minLength'])}",
        rules.get("maxLength") is not None and f"max_length={js_number(rules['maxLength'])}",
        rules.get("minimum") is not None and f"ge={js_number(rules['minimum'])}",
        rules.get("maximum") is not None and f"le={js_number(rules['maximum'])}",
        bool(rules.get("email")) and f'pattern=r"{EMAIL_PATTERN}"',
    )


def _model_lines(name: str, doc: str, fields: list[dict], plan: dict) -> list:
    """A pydantic model of a body: its fields, checked before the controller gets them."""
    checked = plan["settings"]["validation"] != "none"
    ordered = [field for field in fields if not field["optional"]] + [field for field in fields if field["optional"]]

    def declared(field: dict) -> str:
        constraints = _field_constraints(field) if plan["settings"]["validation"] == "rules" else []
        if constraints:
            value = " = Field(" + ", ".join([*(["default=None"] if field["optional"] else []), *constraints]) + ")"
        else:
            value = " = None" if field["optional"] else ""
        return f"    {field['name']}: {_field_type(field, plan, checked)}{value}"

    return [
        "",
        "",
        f"class {name}(BaseModel):",
        *docstring(doc, "    "),
        "",
        f"    model_config = ConfigDict(extra={'"forbid"' if checked else '"ignore"'})",
        "",
        not ordered and "    pass",
        [declared(field) for field in ordered],
    ]


def _nested_types(name: str, plan: dict, found: list[str] | None = None) -> list[str]:
    """The models of the types inside a body type (an address in a customer), so they are checked too."""
    found = [] if found is None else found
    type_ = next((item for item in plan["types"] if item["name"] == name), None)
    if not type_ or name in found:
        return found
    for field in type_["fields"]:
        inner = _inner_name(field["type"])
        if inner and inner != name and any(item["name"] == inner for item in plan["types"]):
            _nested_types(inner, plan, found)
    found.append(name)
    return found


def _dependencies_of(endpoint: dict, plan: dict) -> str | None:
    if plan["settings"]["auth"] == "none" or endpoint["access"] == "public":
        return None
    if endpoint["access"] == "roles":
        return f"[Depends(require_roles({', '.join(py(role) for role in endpoint['roles'])}))]"
    return "[Depends(authenticated)]"


def _route(endpoint: dict, resource: dict, plan: dict) -> list:
    required: list[str] = []
    optional: list[str] = []
    call: list[str] = []
    body = endpoint["body"]
    for value in endpoint["arguments"]:
        type_ = PY_TYPES.get(value["kind"], "str") if value["kind"] else "str"
        if value["in"] == "path":
            required.append(f"{value['name']}: {type_}")
            call.append(value["name"])
        elif value["in"] == "query" and value.get("page"):
            # A paging value left out is the method's default or a usual one, and a page never goes past its limits
            page = value["page"]
            optional.append(f"{value['name']}: int = {page['fallback']}")
            at_least = f"max({value['name']}, {page['minimum']})"
            call.append(at_least if page["maximum"] is None else f"min({at_least}, {page['maximum']})")
        elif value["in"] == "query":
            if value["optional"]:
                optional.append(f"{value['name']}: {type_} | None = None")
            else:
                required.append(f"{value['name']}: {type_}")
            call.append(value["name"])
        elif body and "type" in body:
            body_type = body["type"]
            call.append(
                f"{body_type}(**body.model_dump())"
                if any(item["name"] == body_type for item in plan["types"])
                else "body.model_dump()"
            )
        else:
            call.append(f"body.{value['name']}")
    if body:
        required.append(f"body: {_body_model(endpoint)}")
    parameters = [*required, "controller: Controller", *optional]
    dependencies = _dependencies_of(endpoint, plan)
    options = ", ".join(
        lines(
            f"status_code={endpoint['status']}", "response_model=None", dependencies and f"dependencies={dependencies}"
        )
    )
    invoke = f"{'await ' if endpoint['async'] else ''}controller.{endpoint['operation']}({', '.join(call)})"
    none = endpoint["response"] is None
    return [
        "",
        "",
        f"@router.{endpoint['method'].lower()}({py(endpoint['fullPath'])}, {options})",
        f"{'async ' if endpoint['async'] else ''}def {snake(endpoint['name'])}({', '.join(parameters)}){' -> Response' if none else ''}:",
        *docstring(f"{endpoint['summary']}. Calls {resource['controller']}.{endpoint['operation']}.", "    "),
        endpoint["ownership"]
        and "    # TODO(security): check that what the key in the path names belongs to the caller; it depends on your business, so the code cannot say it.",
        [f"    {invoke}", f"    return Response(status_code={endpoint['status']})"] if none else f"    return {invoke}",
    ]


def _routes_file(resource: dict, plan: dict, pkg: str) -> dict:
    endpoints = written_endpoints(resource["endpoints"])
    models: list = []
    written: list[str] = []
    body_types: list[str] = []
    for endpoint in endpoints:
        body = endpoint["body"]
        if not body:
            continue
        if "type" in body:
            for name in _nested_types(body["type"], plan):
                if name in written:
                    continue
                written.append(name)
                body_types.append(name)
                type_ = next(item for item in plan["types"] if item["name"] == name)
                models.append(
                    _model_lines(
                        f"{name}Body",
                        f"The body of a {name}: its fields, checked before {resource['controller']} gets them.",
                        type_["fields"],
                        plan,
                    )
                )
            if not any(item["name"] == body["type"] for item in plan["types"]) and _body_model(endpoint) not in written:
                written.append(_body_model(endpoint))
                models.append(
                    _model_lines(
                        _body_model(endpoint),
                        f"The body of {snake(endpoint['name'])}: its type is not in the input, so it is passed on as read.",
                        [],
                        plan,
                    )
                )
        else:
            models.append(
                _model_lines(
                    _body_model(endpoint),
                    f"The body of {snake(endpoint['name'])}: the values it passes to {resource['controller']}.{endpoint['operation']}.",
                    body["fields"],
                    plan,
                )
            )
    routes = [line for endpoint in endpoints for line in _route(endpoint, resource, plan)]
    code = "\n".join(lines(*models, *routes))
    auth = plan["settings"]["auth"] != "none"

    def used(pattern: str) -> bool:
        return pattern in code

    security = lines(used("Depends(authenticated)") and "authenticated", used("require_roles(") and "require_roles")
    dates = used(": date") or used("[date")
    return {
        "path": path_of(pkg, _routes_module(resource)),
        "content": file_text(
            [
                *docstring(
                    f"HTTP routes of {resource['resource']}: each one takes the request, calls {resource['controller']} and answers.\n\nWritten by Controller2API; {resource['controller']} itself knows nothing of HTTP."
                ),
                "",
                lines(
                    used("Decimal") and "from decimal import Decimal",
                    dates
                    and ("from datetime import date, datetime" if used("datetime") else "from datetime import date"),
                    not dates and used("datetime") and "from datetime import datetime",
                    "from typing " + ("import Annotated, Any" if used("Any") else "import Annotated"),
                    used("UUID") and "from uuid import UUID",
                ),
                "",
                f"from fastapi import APIRouter, Depends{', Response' if used('Response') else ''}",
                bool(models)
                and (
                    "from pydantic import BaseModel, ConfigDict, Field"
                    if "Field(" in "\n".join(lines(*models))
                    else "from pydantic import BaseModel, ConfigDict"
                ),
                "",
                input_imports(plan, [resource["controller"], *body_types]),
                "",
                f"from .dependencies import {provider_of(resource)}",
                auth and bool(security) and f"from .security import {', '.join(security)}",
                "",
                f"router = APIRouter(tags=[{py(resource['resource'])}])",
                "",
                f"Controller = Annotated[{resource['controller']}, Depends({provider_of(resource)})]",
                models,
                routes,
            ]
        ),
    }


def _dependencies_file(plan: dict, pkg: str) -> dict:
    def built_with(resource: dict) -> str:
        if not resource["dependencies"]:
            return "nothing"
        return ", ".join(
            f"{dependency['name']}: {dependency['type'] or 'Any'}" for dependency in resource["dependencies"]
        )

    return {
        "path": path_of(pkg, "dependencies"),
        "content": file_text(
            [
                *docstring(
                    "The controllers the routes call, one function each. FastAPI gives each route what its function returns\n(Depends), and the tests replace it with a fake.\n\nTODO: build each controller from your application, with what its constructor takes."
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


# The pydantic error types that say a rule of a field was broken, answered as 422 with the DTO's rules
_RULE_ERRORS = [
    "string_too_short",
    "string_too_long",
    "string_pattern_mismatch",
    "too_short",
    "too_long",
    "greater_than",
    "greater_than_equal",
    "less_than",
    "less_than_equal",
    "multiple_of",
    "value_error",
]


def _errors_file(plan: dict, pkg: str) -> dict:
    rules = plan["settings"]["validation"] == "rules"
    return {
        "path": path_of(pkg, "errors"),
        "content": file_text(
            [
                *docstring(
                    "Every error of the API as a problem detail (RFC 9457), with the status openapi.json describes. The domain\nerrors of the controllers become 404, 409 and 422; anything unexpected is answered by HttpGuard."
                ),
                "",
                "from fastapi import FastAPI, Request",
                "from fastapi.exceptions import RequestValidationError",
                "from fastapi.responses import JSONResponse",
                "from starlette.exceptions import HTTPException",
                "",
                input_imports(plan, [error["name"] for error in plan["errors"]]),
                "",
                f"TITLES = {{401: {py(ANSWERS['unauthorized']['title'])}, 403: {py(ANSWERS['forbidden']['title'])}, 404: {py(ANSWERS['notFound']['title'])}, 405: {py(ANSWERS['method']['title'])}, 413: {py(ANSWERS['tooLarge']['title'])}}}",
                rules and ["", "RULES = {" + ", ".join(py(name) for name in _RULE_ERRORS) + "}"],
                "",
                "",
                "def problem(status: int, title: str, detail: str, headers: dict[str, str] | None = None) -> JSONResponse:",
                '    """A problem detail answer."""',
                "    return JSONResponse(",
                '        {"title": title, "status": status, "detail": detail},',
                "        status_code=status,",
                '        media_type="application/problem+json",',
                "        headers=headers,",
                "    )",
                "",
                "",
                "def register_errors(app: FastAPI) -> None:",
                '    """Answers the errors of the routes as problem details."""',
                [
                    [
                        "",
                        f"    @app.exception_handler({error['name']})",
                        f"    async def {snake(error['name'])}(request: Request, error: {error['name']}) -> JSONResponse:",
                        f"        return problem({ERROR_ANSWERS[error['kind']]['code']}, {py(ERROR_ANSWERS[error['kind']]['title'])}, str(error))",
                    ]
                    for error in plan["errors"]
                ],
                [
                    [
                        "",
                        f"    # TODO: the controllers raise {error['name']}, but the input does not say its module. Import it and add:",
                        f"    # @app.exception_handler({error['name']})",
                        f"    # async def {snake(error['name'])}(request: Request, error: {error['name']}) -> JSONResponse:",
                        f"    #     return problem({ERROR_ANSWERS[error['kind']]['code']}, {py(ERROR_ANSWERS[error['kind']]['title'])}, str(error))",
                    ]
                    for error in plan["unplacedErrors"]
                ],
                "",
                "    @app.exception_handler(RequestValidationError)",
                "    async def invalid(request: Request, error: RequestValidationError) -> JSONResponse:",
                rules
                and [
                    '        if all(item["type"] in RULES for item in error.errors()):',
                    f"            return problem(422, {py(ANSWERS['rule']['title'])}, {py(ANSWERS['rule']['detail'])})",
                ],
                f"        return problem(400, {py(ANSWERS['badRequest']['title'])}, {py(ANSWERS['badRequest']['detail'])})",
                "",
                "    @app.exception_handler(HTTPException)",
                "    async def http_error(request: Request, error: HTTPException) -> JSONResponse:",
                '        title = TITLES.get(error.status_code, "The request cannot be answered")',
                '        return problem(error.status_code, title, str(error.detail), getattr(error, "headers", None))',
            ]
        ),
    }


def _guard_file(pkg: str) -> dict:
    return {
        "path": path_of(pkg, "guard"),
        "content": file_text(
            [
                *docstring(
                    "Guards every request: refuses a body larger than MAX_BODY_BYTES with 413, whether it says its length or\nnot, sets the security headers of an API (no sniffing, no framing, no caching, no referrer), and answers an\nunexpected error with 500 and no internal details, after logging it."
                ),
                "",
                "import json",
                "import logging",
                "",
                "from starlette.exceptions import HTTPException",
                "from starlette.types import ASGIApp, Message, Receive, Scope, Send",
                "",
                "LOG = logging.getLogger(__name__)",
                "",
                f"MAX_BODY_BYTES = {MAX_BODY_BYTES}",
                "",
                f'UNEXPECTED = json.dumps({{"title": {py(ANSWERS["unexpected"]["title"])}, "status": 500, "detail": {py(ANSWERS["unexpected"]["detail"])}}}).encode()',
                "",
                "SECURITY_HEADERS = [",
                '    (b"x-content-type-options", b"nosniff"),',
                '    (b"x-frame-options", b"DENY"),',
                '    (b"cache-control", b"no-store"),',
                '    (b"referrer-policy", b"no-referrer"),',
                "]",
                "",
                "",
                "class HttpGuard:",
                '    """ASGI middleware: the body limit and the security headers."""',
                "",
                "    def __init__(self, app: ASGIApp, max_body: int = MAX_BODY_BYTES) -> None:",
                "        self.app = app",
                "        self.max_body = max_body",
                "",
                "    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:",
                '        if scope["type"] != "http":',
                "            await self.app(scope, receive, send)",
                "            return",
                '        length = dict(scope["headers"]).get(b"content-length", b"")',
                "        declared = int(length) if length.isdigit() else 0",
                "        received = 0",
                "",
                "        async def limited() -> Message:",
                "            nonlocal received",
                "            message = await receive()",
                '            if message["type"] == "http.request":',
                '                received += len(message.get("body", b""))',
                "            if declared > self.max_body or received > self.max_body:",
                f"                raise HTTPException(413, {py(ANSWERS['tooLarge']['detail'])})",
                "            return message",
                "",
                "        started = False",
                "",
                "        async def secured(message: Message) -> None:",
                "            nonlocal started",
                '            if message["type"] == "http.response.start":',
                "                started = True",
                '                message = {**message, "headers": [*message.get("headers", []), *SECURITY_HEADERS]}',
                "            await send(message)",
                "",
                "        try:",
                "            await self.app(scope, limited, secured)",
                "        except Exception:",
                '            LOG.exception("Unexpected error")',
                "            if started:",
                "                raise",
                '            headers = [(b"content-type", b"application/problem+json"), *SECURITY_HEADERS]',
                '            await send({"type": "http.response.start", "status": 500, "headers": headers})',
                '            await send({"type": "http.response.body", "body": UNEXPECTED})',
            ]
        ),
    }


def _security_file(plan: dict, pkg: str) -> dict | None:
    auth = plan["settings"]["auth"]
    if auth == "none":
        return None
    scheme = '"Bearer"' if auth == "jwt" else '"ApiKey"'
    unauthorized = (
        f'HTTPException(401, {py(ANSWERS["unauthorized"]["detail"])}, headers={{"WWW-Authenticate": {scheme}}})'
    )
    if auth == "apiKey":
        content = [
            *docstring(
                "API key authentication: a request with one of the keys in API_KEYS (header X-API-Key) is authenticated.\nWithout API_KEYS, no request is. Keys are compared in constant time."
            ),
            "",
            "import hmac",
            "import os",
            "",
            "from fastapi import HTTPException, Security",
            "from fastapi.security import APIKeyHeader",
            "",
            'HEADER = APIKeyHeader(name="X-API-Key", auto_error=False)',
            "",
            "",
            "def accepted_keys() -> list[str]:",
            '    """The keys of API_KEYS, separated by commas."""',
            '    return [key.strip() for key in os.environ.get("API_KEYS", "").split(",") if key.strip()]',
            "",
            "",
            "def authenticated(key: str | None = Security(HEADER)) -> str:",
            '    """The caller, when its key is accepted; 401 otherwise."""',
            "    if key is None or not any(hmac.compare_digest(key.encode(), valid.encode()) for valid in accepted_keys()):",
            f"        raise {unauthorized}",
            '    return "api-key"',
        ]
    else:
        content = [
            *docstring(
                'Bearer token authentication. Tokens are issued by your identity provider; this API only verifies them with\nJWT_SECRET (and JWT_AUDIENCE / JWT_ISSUER when set), requires an expiry and reads the roles from the "roles"\nclaim. Without JWT_SECRET, every token is rejected.'
            ),
            "",
            "import os",
            "from collections.abc import Callable",
            "from typing import Any",
            "",
            "import jwt",
            "from fastapi import Depends, HTTPException, Security",
            "from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer",
            "",
            "BEARER = HTTPBearer(auto_error=False)",
            "",
            "",
            "def authenticated(credentials: HTTPAuthorizationCredentials | None = Security(BEARER)) -> dict[str, Any]:",
            '    """The claims of a valid token; 401 otherwise."""',
            '    secret = os.environ.get("JWT_SECRET", "")',
            "    if credentials is None or not secret:",
            f"        raise {unauthorized}",
            '    audience = os.environ.get("JWT_AUDIENCE") or None',
            '    issuer = os.environ.get("JWT_ISSUER") or None',
            "    try:",
            "        return jwt.decode(",
            "            credentials.credentials,",
            "            secret,",
            '            algorithms=["HS256"],',
            "            audience=audience,",
            "            issuer=issuer,",
            '            options={"require": ["exp"], "verify_aud": audience is not None},',
            "        )",
            "    except jwt.PyJWTError as error:",
            f"        raise {unauthorized} from error",
            "",
            "",
            "def require_roles(*roles: str) -> Callable[..., dict[str, Any]]:",
            '    """A dependency that lets in a token with one of the roles; 403 otherwise."""',
            "",
            "    def check(claims: dict[str, Any] = Depends(authenticated)) -> dict[str, Any]:",
            '        if not set(claims.get("roles", [])) & set(roles):',
            f"            raise HTTPException(403, {py(ANSWERS['forbidden']['detail'])})",
            "        return claims",
            "",
            "    return check",
        ]
    return {"path": path_of(pkg, "security"), "content": file_text(content)}


def _init_file(plan: dict, pkg: str) -> dict:
    written = [resource for resource in plan["resources"] if written_endpoints(resource["endpoints"])]
    return {
        "path": path_of(pkg, "__init__"),
        "content": file_text(
            [
                *docstring(
                    "The HTTP layer of the controllers, written by Controller2API. Call install(app) on your FastAPI application:\nit adds the routes, the answers to errors and the guard of every request."
                ),
                "",
                "from fastapi import FastAPI",
                "",
                "from .errors import register_errors",
                "from .guard import HttpGuard",
                [
                    f"from .{_routes_module(resource)} import router as {_routes_module(resource)}"
                    for resource in written
                ],
                "",
                "",
                "def install(app: FastAPI) -> None:",
                '    """Adds the HTTP layer to an application."""',
                "    register_errors(app)",
                "    app.add_middleware(HttpGuard)",
                [f"    app.include_router({_routes_module(resource)})" for resource in written],
            ]
        ),
    }


def fake_answer(endpoint: dict, plan: dict) -> str:
    """The value a fake controller returns for an endpoint: a sample of its answer, as JSON gives it."""
    response = endpoint["response"]
    if not response:
        return "None"
    if response["many"]:
        return "[]"
    type_ = next((item for item in plan["types"] if item["name"] == response["type"]), None)
    if type_:
        return py_value({field["name"]: sample_of(field["kind"]) for field in type_["fields"]})
    return py_value(sample_of(response["kind"])) if response["kind"] and response["kind"] != "object" else "{}"


def _test_file(resource: dict, plan: dict, pkg: str) -> dict:
    auth = plan["settings"]["auth"]
    tests: list = []
    endpoints = written_endpoints(resource["endpoints"])
    for endpoint in endpoints:
        name = snake(endpoint["name"])
        url = py(sample_url(endpoint))
        json = sample_body(endpoint, plan) if endpoint["body"] else None
        default_body = f"json={py_value(json)}" if json is not None else None

        def send(headers: str, body: str | None = default_body, endpoint=endpoint, url=url) -> str:
            return f"client.request({py(endpoint['method'])}, {url}{', ' + body if body else ''}{', headers=' + headers if headers else ''})"

        credentials = "" if endpoint["access"] == "public" else "credentials()"
        fake = f"fake.{endpoint['operation']}"
        tests += [
            "",
            "",
            f"def test_{name}_answers_{endpoint['status']}(client: TestClient, fake: MagicMock) -> None:",
            f"    {fake}.return_value = {fake_answer(endpoint, plan)}",
            f"    response = {send(credentials)}",
            f"    assert response.status_code == {endpoint['status']}",
            f"    assert {fake}.called",
        ]
        page = page_check(endpoint)
        if page:
            headers = f", headers={credentials}" if credentials else ""
            tests += [
                "",
                "",
                f"def test_{name}_keeps_a_page_within_its_limits(client: TestClient, fake: MagicMock) -> None:",
                f"    {fake}.return_value = {fake_answer(endpoint, plan)}",
                f"    response = client.request({py(endpoint['method'])}, {py(page['url'])}{headers})",
                f"    assert response.status_code == {endpoint['status']}",
                f"    {fake}.assert_called_once_with({', '.join(str(item) for item in page['expected'])})",
            ]
        for error in [item for item in plan["errors"] if item["kind"] in endpoint["errors"]]:
            code = ERROR_ANSWERS[error["kind"]]["code"]
            tests += [
                "",
                "",
                f"def test_{name}_answers_{code}_on_{snake(error['name'])}(client: TestClient, fake: MagicMock) -> None:",
                f"    {fake}.side_effect = {error['name']}.__new__({error['name']})",
                f"    response = {send(credentials)}",
                f"    assert response.status_code == {code}",
                '    assert response.headers["content-type"] == "application/problem+json"',
            ]
        if endpoint["body"] and plan["settings"]["validation"] != "none":
            tests += [
                "",
                "",
                f"def test_{name}_rejects_an_unknown_field(client: TestClient, fake: MagicMock) -> None:",
                f"    response = {send(credentials, f'json={py_value({**(json or {}), "unknownField": True})}')}",
                "    assert response.status_code == 400",
                f"    assert not {fake}.called",
            ]
        broken = broken_field(endpoint, plan) if plan["settings"]["validation"] == "rules" else None
        if broken:
            tests += [
                "",
                "",
                f"def test_{name}_rejects_a_value_that_breaks_a_rule(client: TestClient, fake: MagicMock) -> None:",
                f"    response = {send(credentials, f'json={py_value({**(json or {}), broken["name"]: broken["value"]})}')}",
                "    assert response.status_code == 422",
                f"    assert not {fake}.called",
            ]
        if endpoint["body"]:
            headers = f"{{**{credentials}, **JSON}}" if credentials else "JSON"
            tests += [
                "",
                "",
                f"def test_{name}_rejects_malformed_json(client: TestClient, fake: MagicMock) -> None:",
                f"    response = {send(headers, 'content=b' + chr(39) + '{' + chr(34) + 'unclosed' + chr(34) + ': ' + chr(39))}",
                "    assert response.status_code == 400",
                "",
                "",
                f"def test_{name}_rejects_a_too_large_body(client: TestClient, fake: MagicMock) -> None:",
                f"    response = {send(headers, _TOO_LARGE)}",
                "    assert response.status_code == 413",
            ]
        if endpoint["access"] != "public":
            tests += [
                "",
                "",
                f"def test_{name}_needs_credentials(client: TestClient, fake: MagicMock) -> None:",
                f"    response = {send('')}",
                "    assert response.status_code == 401",
                f"    assert not {fake}.called",
            ]
        if endpoint["access"] != "public" and auth == "apiKey":
            tests += [
                "",
                "",
                f"def test_{name}_rejects_a_wrong_key(client: TestClient, fake: MagicMock) -> None:",
                f"    response = {send('{' + chr(34) + 'X-API-Key' + chr(34) + ': ' + chr(34) + 'wrong-key' + chr(34) + '}')}",
                "    assert response.status_code == 401",
            ]
        if endpoint["access"] != "public" and auth == "jwt":
            tests += [
                "",
                "",
                f"def test_{name}_rejects_an_expired_token(client: TestClient, fake: MagicMock) -> None:",
                f"    response = {send(_EXPIRED)}",
                "    assert response.status_code == 401",
                "",
                "",
                f"def test_{name}_rejects_a_token_signed_with_another_secret(client: TestClient, fake: MagicMock) -> None:",
                f"    response = {send(_OTHER_SECRET)}",
                "    assert response.status_code == 401",
            ]
        if endpoint["access"] == "roles" and auth == "jwt":
            tests += [
                "",
                "",
                f"def test_{name}_needs_its_role(client: TestClient, fake: MagicMock) -> None:",
                f"    response = {send(_OTHER_ROLE)}",
                "    assert response.status_code == 403",
                f"    assert not {fake}.called",
            ]
    # An unexpected error says nothing of what happened inside (decision 29)
    if endpoints:
        first = endpoints[0]
        tests += [
            "",
            "",
            "def test_an_unexpected_error_hides_its_details(client: TestClient, fake: MagicMock) -> None:",
            f'    fake.{first["operation"]}.side_effect = RuntimeError("internal detail")',
            f"    response = client.request({py(first['method'])}, {py(sample_url(first))}"
            + (f", json={py_value(sample_body(first, plan))}" if first["body"] else "")
            + (", headers=credentials()" if first["access"] != "public" else "")
            + ")",
            "    assert response.status_code == 500",
            '    assert "internal detail" not in response.text',
            '    assert response.headers["x-content-type-options"] == "nosniff"',
        ]
    roles = list(dict.fromkeys(role for endpoint in endpoints for role in endpoint["roles"]))
    code = "\n".join(lines(*tests))
    return {
        "path": f"tests/test_{_routes_module(resource)}.py",
        "content": file_text(
            [
                *docstring(
                    f"Tests of the routes of {resource['resource']} over a fake {resource['controller']}: each status, each domain error, the\nbody checks and who may call them. Written by Controller2API."
                ),
                "",
                auth == "jwt" and "import time",
                "from unittest.mock import MagicMock",
                "",
                auth == "jwt" and "import jwt",
                "import pytest",
                "from fastapi import FastAPI",
                "from fastapi.testclient import TestClient",
                "",
                input_imports(
                    plan,
                    [
                        resource["controller"],
                        *(error["name"] for error in plan["errors"] if f"{error['name']}.__new__" in code),
                    ],
                ),
                "",
                f"from {pkg} import install",
                f"from {pkg}.dependencies import {provider_of(resource)}",
                "MAX_BODY_BYTES" in code and f"from {pkg}.guard import MAX_BODY_BYTES",
                "",
                "JSON" in code and 'JSON = {"Content-Type": "application/json"}',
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
                "def fake() -> MagicMock:",
                f'    """A fake {resource["controller"]}: each test says what it returns or raises."""',
                f"    return MagicMock(spec={resource['controller']})",
                "",
                "",
                "@pytest.fixture",
                "def client(fake: MagicMock, monkeypatch: pytest.MonkeyPatch) -> TestClient:",
                '    """The layer in an application of its own, with the fake controller."""',
                auth == "apiKey" and '    monkeypatch.setenv("API_KEYS", API_KEY)',
                auth == "jwt"
                and [
                    '    monkeypatch.setenv("JWT_SECRET", SECRET)',
                    '    monkeypatch.delenv("JWT_AUDIENCE", raising=False)',
                    '    monkeypatch.delenv("JWT_ISSUER", raising=False)',
                ],
                "    app = FastAPI()",
                "    install(app)",
                f"    app.dependency_overrides[{provider_of(resource)}] = lambda: fake",
                "    return TestClient(app, raise_server_exceptions=False)",
                tests,
            ]
        ),
    }


# What the tests send to check the body limit and the tokens, as Python writes it
_TOO_LARGE = """content=b'"' + b"a" * MAX_BODY_BYTES + b'"'"""
_EXPIRED = '{"Authorization": f"Bearer {token(*ROLES, expires_in=-60)}"}'
_OTHER_SECRET = """{"Authorization": f"Bearer {token(*ROLES, secret='another-secret-with-at-least-32-bytes')}"}"""
_OTHER_ROLE = """{"Authorization": f"Bearer {token('someone-else')}"}"""

_FASTAPI_REQUIREMENTS = ["fastapi>=0.120,<1", "uvicorn[standard]>=0.38,<1"]
_JWT_REQUIREMENT = "pyjwt>=2.10,<3"
_TEST_REQUIREMENTS = ["pytest>=8,<10", "httpx2"]


def _application_files(plan: dict, pkg: str, title: str) -> list[dict]:
    auth = plan["settings"]["auth"]
    return [
        {
            "path": "main.py",
            "content": file_text(
                [
                    *docstring(
                        "Starts the API: uvicorn main:app. Written by Controller2API: the minimal FastAPI application around the HTTP\nlayer. Its own documentation pages are off: openapi.json describes exactly what is exposed."
                    ),
                    "",
                    "from fastapi import FastAPI",
                    "",
                    f"from {pkg} import install",
                    "",
                    f"app = FastAPI(title={py(title)}, openapi_url=None, docs_url=None, redoc_url=None)",
                    "install(app)",
                ]
            ),
        },
        {
            "path": "requirements.txt",
            "content": file_text([*_FASTAPI_REQUIREMENTS, auth == "jwt" and _JWT_REQUIREMENT]),
        },
        {"path": "requirements-dev.txt", "content": file_text(["-r requirements.txt", *_TEST_REQUIREMENTS])},
        {
            "path": ".env.example",
            "content": file_text(
                [
                    "# Environment of the API. Export these variables before running it. Never commit real values.",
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


def fastapi_needs(plan: dict) -> list[str]:
    """What the user adds to their own application for the layer to work, when they have one."""
    pkg = layer_package(plan)
    return lines(
        f"Dependencies: `fastapi`{' and `pyjwt`' if plan['settings']['auth'] == 'jwt' else ''}; for the tests, `pytest` and `httpx2`.",
        f"Call `install(app)` from `{pkg}` on your FastAPI application.",
        f"Build each controller in `{path_of(pkg, 'dependencies')}`, where the code says `TODO`.",
        plan["settings"]["auth"] == "apiKey" and "The accepted keys in the environment variable `API_KEYS`.",
        plan["settings"]["auth"] == "jwt"
        and "The secret of the tokens in `JWT_SECRET` (and `JWT_AUDIENCE`, `JWT_ISSUER` when you use them).",
    )


def write_fastapi(plan: dict) -> list[dict]:
    """Writes the FastAPI HTTP layer of a plan."""
    pkg = layer_package(plan)
    title = ", ".join(resource["resource"] for resource in plan["resources"]) + " API"
    written = [resource for resource in plan["resources"] if written_endpoints(resource["endpoints"])]
    security = _security_file(plan, pkg)
    files = [
        _init_file(plan, pkg),
        *(_routes_file(resource, plan, pkg) for resource in written),
        _dependencies_file(plan, pkg),
        _errors_file(plan, pkg),
        _guard_file(pkg),
        *([security] if security else []),
        {"path": "tests/__init__.py", "content": ""},
        *(_test_file(resource, plan, pkg) for resource in written),
    ]
    if not plan["settings"]["hasApp"]:
        files += _application_files(plan, pkg, title)
    return files
