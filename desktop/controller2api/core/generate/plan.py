"""The plan of the HTTP layer, the same for every framework: which endpoints are written (exposed and without an
error), what each one takes and returns, the domain errors it answers, who may call it, and the types the OpenAPI
contract describes. Each framework's writer only spells it in its own way (Strategy pattern)
(web: core/generate/plan.ts, where each field of the plan is explained)."""

from __future__ import annotations

import re

from ..analysis.words import words
from ..design.validate import blocked_endpoints
from .kinds import error_kind_of, field_kind, is_wrapper, optional_field
from .rules import rules_of
from .settings import framework_for

# The largest page the API answers; a larger one is taken as this
MAX_PAGE_SIZE = 100

# The usual size of a page when neither the request nor the method says it
DEFAULT_PAGE_SIZE = 20

# Paging values by what they say: where the page starts, or how long it is
_PAGE_STARTS = {"offset", "skip", "page"}
_PAGE_SIZES = {"limit", "size", "per page", "page size", "take", "first"}


def _page_of(name: str, kind: str | None, declared: str | None) -> dict | None:
    """How a value that pages a list is read when the request leaves it out or goes too far: the method's own default
    or a usual one, kept between a minimum and, for the size of a page, a maximum (decision 29, API4). None for any
    other value (a cursor)."""
    said = " ".join(words(name))
    if kind not in ("integer", "number") or (said not in _PAGE_STARTS and said not in _PAGE_SIZES):
        return None
    size = said in _PAGE_SIZES
    minimum = 1 if size or said == "page" else 0
    if declared is not None and re.fullmatch(r"-?\d+", declared.strip()):
        fallback = int(declared.strip())
    else:
        fallback = DEFAULT_PAGE_SIZE if size else minimum
    return {"fallback": fallback, "minimum": minimum, "maximum": MAX_PAGE_SIZE if size else None}


def _simple(name: str) -> str:
    return re.split(r"[.\\]", name)[-1]


def _contract_module(contract: dict | None, name: str) -> str:
    """The module the contract gives a name, or ''."""
    listed = [
        *(contract or {}).get("types", []),
        *(contract or {}).get("controllers", []),
        *(contract or {}).get("errors", []),
    ]
    found = next((item for item in listed if item["name"] == name), None)
    return found.get("module", "") if found else ""


def _with_rules(rules: dict | None) -> dict:
    return {"rules": rules} if rules else {}


# Types that carry an error: their names end like one, or they extend an exception
_ERROR_BASES = re.compile(r"(Exception|Error|Throwable)$")


def _domain_errors(surface: dict, contract: dict | None) -> list[dict]:
    """The domain errors of the input: the contract's, else the types whose names say their kind."""
    if contract and contract["errors"]:
        return contract["errors"]
    errors = []
    for type_ in surface["types"]:
        if _ERROR_BASES.search(type_["name"]) or any(
            _ERROR_BASES.search(_simple(supertype["name"])) for supertype in type_["supertypes"]
        ):
            kind = error_kind_of(type_["name"])
            if kind is not None:
                location = surface["locations"].get(type_["name"])
                errors.append({"kind": kind, "name": type_["name"], "module": location["module"] if location else ""})
    return errors


def _modules_of(surface: dict, contract: dict | None) -> dict:
    """The module of every name the input declares or the contract lists: the code's first, then the contract's."""
    modules: dict = {}
    listed = [
        *(contract or {}).get("types", []),
        *(contract or {}).get("controllers", []),
        *(contract or {}).get("errors", []),
    ]
    for item in listed:
        if item.get("module", "") != "":
            modules[item["name"]] = item["module"]
    for name, location in surface["locations"].items():
        if location["module"] != "":
            modules[name] = location["module"]
        elif surface["language"] == "python" and (location.get("file") or "").endswith(".py"):
            # A Python file is its module: `controllers/book.py` → `controllers.book`
            path = re.sub(r"(^|/)__init__$", "", re.sub(r"\.py$", "", location["file"]))
            modules[name] = ".".join(part for part in path.split("/") if part != "")
    for name in surface["locations"]:
        modules.setdefault(name, "")
    return modules


# Annotations of a relation an ORM loads (JPA, Doctrine): the related object does not travel in a request, its key
# does (`productId` beside `product`)
_RELATIONS = {"ManyToOne", "OneToMany", "OneToOne", "ManyToMany"}


def _fields_of(type_: dict, contract: dict | None, classes: set[str]) -> list[dict]:
    """The fields of a type: the contract's when it lists the type, else read from its declaration."""
    listed = (
        next((item for item in (contract or {}).get("types", []) if item["name"] == type_["name"]), None)
        if contract
        else None
    )
    fields = []
    for field in type_["fields"]:
        if field.get("static"):
            continue
        if any(_simple(annotation["name"]) in _RELATIONS for annotation in field.get("annotations") or []):
            continue
        # A wrapper (`Patch<String>`) says more than the contract, which may take it for an object
        from_contract = (
            next((item for item in listed["fields"] if item["name"] == field["name"]), None)
            if listed and not is_wrapper(field.get("type"))
            else None
        )
        kind = (
            from_contract["kind"]
            if from_contract and from_contract.get("kind") is not None
            else field_kind(field.get("type"), classes)
        )
        optional = (
            from_contract["optional"]
            if from_contract and from_contract.get("optional") is not None
            else optional_field(field)
        )
        fields.append(
            {
                "name": field["name"],
                "type": field["typeText"] or None,
                "kind": kind,
                "optional": optional,
                **_with_rules(rules_of(field)),
            }
        )
    return fields


def _is_list(text: str) -> bool:
    """Whether a type name is a list: `List<X>`, `X[]`, `list[X]`."""
    return (
        re.search(
            r"^(List|list|Iterable|Collection|Set|IEnumerable|IList|IReadOnlyList|Array|ReadonlyArray|Sequence)\b|\[\]$",
            text,
        )
        is not None
    )


# Bases of Django REST framework's views: a controller on them declares its HTTP in DRF, not in FastAPI
_DRF_BASES = {"APIView", "GenericAPIView", "ViewSet", "GenericViewSet", "ModelViewSet", "ReadOnlyModelViewSet"}


def _declaring_framework(language: str, component: dict) -> str:
    """The framework a controller's own HTTP is written in: its routes only exist when that framework is chosen."""
    if language == "python":
        signal = component["signal"]
        return "djangoRest" if signal["kind"] == "framework" and signal.get("base") in _DRF_BASES else "fastapi"
    return {"java": "springBoot", "csharp": "aspnetCore", "php": "symfony", "typescript": "nestjs"}[language]


def _plan_endpoint(endpoint: dict, base: str, surface: dict, settings: dict, component: dict) -> dict:
    classes = {type_["name"] for type_ in surface["types"]}
    operation = next(item for item in component["operations"] if item["name"] == endpoint["operation"])
    values = []
    for parameter in endpoint["parameters"]:
        declared = next((item for item in operation["parameters"] if item["name"] == parameter["name"]), None)
        value = {
            "name": parameter["name"],
            "type": parameter["type"],
            "kind": field_kind(declared.get("type"), classes) if declared else None,
            "optional": parameter["optional"],
            "in": parameter["in"],
        }
        if declared and declared.get("default") is not None:
            value["default"] = declared["default"]
        value.update(_with_rules(rules_of(declared) if declared else None))
        page = (
            _page_of(parameter["name"], value["kind"], declared.get("default") if declared else None)
            if parameter.get("paging")
            else None
        )
        if page:
            value["page"] = page
        values.append(value)
    body_values = [value for value in values if value["in"] == "body"]
    if endpoint["body"]:
        body = {"type": endpoint["body"]}
    elif body_values:
        body = {"fields": [{key: value[key] for key in ("name", "type", "kind", "optional")} for value in body_values]}
    else:
        body = None
    auth = settings["auth"] != "none"
    # An API key has no roles: an endpoint for some roles needs any key (the design warns about it)
    chosen = settings["defaultAccess"] if endpoint["access"] == "default" else endpoint["access"]
    access = "public" if not auth else "authenticated" if chosen == "roles" and settings["auth"] != "jwt" else chosen
    response_type = endpoint["response"]["type"]
    shape = endpoint["response"]["shape"]
    many = shape in ("many", "page") or _is_list(operation["returnsText"])
    path = endpoint["path"]
    if path == base:
        relative_path = ""
    elif path.startswith(base + "/"):
        relative_path = path[len(base) :]
    else:
        relative_path = path
    if endpoint["status"] == 204 or shape == "none":
        response = None
    else:
        if response_type:
            kind = "object" if response_type in classes else field_kind({"name": response_type, "args": []}, classes)
        else:
            kind = None
        response = {"type": response_type, "kind": kind, "many": many}
    return {
        "id": endpoint["id"],
        "name": endpoint["name"],
        "summary": endpoint["summary"],
        "method": endpoint["method"],
        "path": relative_path,
        "fullPath": path,
        "status": endpoint["status"],
        "operation": endpoint["operation"],
        "returns": operation["returnsText"],
        "async": operation["async"],
        "arguments": values,
        "body": body,
        "response": response,
        "errors": endpoint["errors"],
        "access": "authenticated" if access == "roles" and not endpoint["roles"] else access,
        "roles": endpoint["roles"] if access == "roles" else [],
        "ownership": any(
            parameter["in"] == "path" and parameter.get("field") is None for parameter in endpoint["parameters"]
        ),
        "declared": endpoint["declared"]
        and _declaring_framework(surface["language"], component) == framework_for(surface["language"], settings),
    }


def plan_http(design: dict, problems: list[dict], surface: dict, contract: dict | None, settings: dict) -> dict:
    """Plans the HTTP layer of a design: its endpoints, types, errors and roles, for the chosen framework."""
    blocked = blocked_endpoints(problems)
    classes = {type_["name"] for type_ in surface["types"]}
    resources = []
    for resource in design["resources"]:
        component = next(item for item in surface["components"] if item["name"] == resource["controller"])
        constructor = next(
            (method for method in component["declaration"]["methods"] if method.get("constructor")), None
        )
        location = surface["locations"].get(resource["controller"]) or {}
        planned = {
            "controller": resource["controller"],
            "module": location.get("module") or _contract_module(contract, resource["controller"]),
        }
        if location.get("file"):
            planned["file"] = location["file"]
        planned.update(
            {
                "resource": resource.get("resource") or re.sub(r"Controller$", "", resource["controller"]),
                "base": resource["base"],
                "dependencies": [
                    {"name": parameter["name"], "type": parameter["typeText"]}
                    for parameter in (constructor or {}).get("parameters", [])
                ],
                "endpoints": [
                    _plan_endpoint(endpoint, resource["base"], surface, settings, component)
                    for endpoint in resource["endpoints"]
                    if endpoint["exposed"] and endpoint["id"] not in blocked
                ],
            }
        )
        if planned["endpoints"]:
            resources.append(planned)
    endpoints = [endpoint for resource in resources for endpoint in resource["endpoints"]]
    # The types the endpoints take and return, in the order they are first used
    used: list[str] = []

    def collect(name: str | None) -> None:
        if name and name in classes and name not in used:
            used.append(name)

    for endpoint in endpoints:
        if endpoint["body"] and "type" in endpoint["body"]:
            collect(endpoint["body"]["type"])
        collect(endpoint["response"]["type"] if endpoint["response"] else None)
    # Types inside the used ones (an address in a customer) are described too
    index = 0
    while index < len(used):
        type_ = next(item for item in surface["types"] if item["name"] == used[index])
        for field in type_["fields"]:
            inner = [field["type"], *field["type"].get("args", [])] if field.get("type") else []
            for ref in inner:
                collect(_simple(ref["name"]))
        index += 1
    types = []
    for name in used:
        declaration = next(type_ for type_ in surface["types"] if type_["name"] == name)
        location = surface["locations"].get(name) or {}
        planned_type = {"name": name, "module": location.get("module") or _contract_module(contract, name)}
        if location.get("file"):
            planned_type["file"] = location["file"]
        planned_type["fields"] = _fields_of(declaration, contract, classes)
        planned_type["declaration"] = declaration
        types.append(planned_type)
    kinds = {kind for endpoint in endpoints for kind in endpoint["errors"]}
    answered = [error for error in _domain_errors(surface, contract) if error["name"] != "" and error["kind"] in kinds]

    # Code that names a type nobody can import does not build: such an error is left for the user to place
    def placed(error: dict) -> bool:
        return (
            error.get("module", "") != ""
            or error["name"] in surface["locations"]
            or any(_simple(line) == error["name"] for line in surface["imports"])
        )

    roles: list[str] = []
    for endpoint in endpoints:
        for role in endpoint["roles"]:
            if role not in roles:
                roles.append(role)
    return {
        "language": surface["language"],
        "framework": framework_for(surface["language"], settings),
        "settings": settings,
        "container": contract["container"] if contract else "none",
        "resources": resources,
        "errors": [error for error in answered if placed(error)],
        "unplacedErrors": [error for error in answered if not placed(error)],
        "types": types,
        "roles": roles,
        "locations": surface["locations"],
        "modules": _modules_of(surface, contract),
        "imports": surface["imports"],
    }
